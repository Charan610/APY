"""Bounded, retryable web-push dispatch; native Android alarms run on-device."""
import os
from time import monotonic
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from database import get_db

IST = ZoneInfo('Asia/Kolkata')
MAX_LATENESS_MINUTES = 60
CLAIM_LEASE_SECONDS = 300
MAX_ATTEMPTS = 3


def is_native_subscription(endpoint):
    return endpoint == 'android-native' or endpoint.startswith('android-native:')


def scheduler_status():
    with get_db() as db:
        row = db.execute('SELECT * FROM notification_scheduler_state WHERE id=1').fetchone()
    state = dict(row) if row else {}
    success = state.get('last_success_at')
    late = True
    if success:
        last = datetime.fromisoformat(success)
        late = (datetime.now(timezone.utc) - last).total_seconds() > 900
    return {
        'configured': bool(os.environ.get('CRON_SECRET') and os.environ.get('REMINDER_SCHEDULER_PROVIDER')),
        'provider': os.environ.get('REMINDER_SCHEDULER_PROVIDER', 'unconfigured'),
        'last_run_at': state.get('last_run_at'),
        'last_success_at': success,
        'last_error': state.get('last_error'),
        'late': late,
        'interval_minutes': 5,
    }


def dispatch_reminders(target_time_str=None, *, now=None, dry_run=False):
    from notifications import send_push_notification

    now = now or datetime.now(IST)
    if now.tzinfo is None:
        raise ValueError('Reminder clock must include a timezone.')
    now = now.astimezone(IST)
    epoch = int(now.timestamp())
    timestamp = now.astimezone(timezone.utc).isoformat()
    lower_bound = now - timedelta(minutes=MAX_LATENESS_MINUTES)
    deadline = monotonic() + 20
    results = {'ist_time': now.strftime('%H:%M'), 'date': now.date().isoformat(),
               'matched_reminders': 0, 'notifications_sent': 0, 'failed': 0,
               'native_skipped': 0, 'already_sent': 0, 'in_progress': 0, 'deferred': 0, 'dry_run': dry_run}

    try:
        with get_db() as db:
            cursor = db.cursor()
            if not dry_run:
                cursor.execute('''
                    INSERT INTO notification_scheduler_state(id,last_run_at) VALUES(1,?)
                    ON CONFLICT(id) DO UPDATE SET last_run_at=excluded.last_run_at
                ''', (timestamp,))
                db.commit()
            cursor.execute('''
                SELECT nt.id,nt.user_id,nt.time_of_day,nt.label,nt.last_sent_date
                FROM notification_times nt
                JOIN notification_preferences np ON np.user_id=nt.user_id
                WHERE np.enabled=1 ORDER BY nt.time_of_day,nt.id
            ''')
            reminders = cursor.fetchall()
            for reminder in reminders:
                if monotonic() >= deadline:
                    results['deferred'] += 1
                    break
                if target_time_str and reminder['time_of_day'] != target_time_str:
                    continue
                try:
                    hour, minute = map(int, reminder['time_of_day'].split(':'))
                    occurrence = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
                except (ValueError, TypeError):
                    continue
                if occurrence > now:
                    occurrence -= timedelta(days=1)
                if occurrence < lower_bound:
                    continue
                delivery_date = occurrence.date().isoformat()
                # Preserve receipts created by the previous scheduler on upgrade.
                if reminder['last_sent_date'] == delivery_date:
                    cursor.execute('SELECT id FROM notification_deliveries WHERE time_id=? AND delivery_date=? LIMIT 1',
                                   (reminder['id'], delivery_date))
                    if not cursor.fetchone():
                        continue
                results['matched_reminders'] += 1
                cursor.execute('SELECT * FROM notification_subscriptions WHERE user_id=? ORDER BY id', (reminder['user_id'],))
                subscriptions = cursor.fetchall()
                eligible = 0
                complete = True
                for sub in subscriptions:
                    if monotonic() >= deadline:
                        results['deferred'] += 1
                        complete = False
                        break
                    if is_native_subscription(sub['endpoint']):
                        results['native_skipped'] += 1
                        continue
                    eligible += 1
                    if dry_run:
                        continue
                    cursor.execute('''
                        INSERT INTO notification_deliveries
                            (time_id,subscription_id,delivery_date,status,claimed_at)
                        VALUES(?,?,?,'sending',?)
                        ON CONFLICT(time_id,subscription_id,delivery_date) DO UPDATE SET
                            status='sending',claimed_at=excluded.claimed_at,
                            attempts=notification_deliveries.attempts+1
                        WHERE notification_deliveries.attempts < ? AND
                            (notification_deliveries.status='failed' OR
                             (notification_deliveries.status='sending' AND notification_deliveries.claimed_at<=?))
                        RETURNING id
                    ''', (reminder['id'], sub['id'], delivery_date, epoch, MAX_ATTEMPTS, epoch - CLAIM_LEASE_SECONDS))
                    claimed = cursor.fetchone()
                    db.commit()  # Persist the atomic claim before contacting an external service.
                    if not claimed:
                        cursor.execute('SELECT status,attempts,claimed_at FROM notification_deliveries WHERE time_id=? AND subscription_id=? AND delivery_date=?',
                                       (reminder['id'], sub['id'], delivery_date))
                        receipt = cursor.fetchone()
                        if receipt and receipt['status'] == 'sent':
                            results['already_sent'] += 1
                        else:
                            complete = False
                            if receipt and (receipt['status'] == 'failed' or
                                    (receipt['attempts'] >= MAX_ATTEMPTS and receipt['claimed_at'] <= epoch - CLAIM_LEASE_SECONDS)):
                                results['failed'] += 1
                            else:
                                results['in_progress'] += 1
                        continue
                    payload = {
                        'title': f"APY: {reminder['label'] or 'Attendance reminder'}",
                        'body': 'Time to mark your class periods and check your attendance target.',
                        'url': '/?tab=today',
                        'tag': f"attendance-{reminder['id']}-{delivery_date}",
                        'timestamp': int(occurrence.timestamp() * 1000),
                        'data': {'type': 'attendance_reminder', 'url': '/?tab=today',
                                 'scheduled_time': reminder['time_of_day'], 'date': delivery_date},
                    }
                    try:
                        success, code, _ = send_push_notification(dict(sub), payload)
                    except Exception:
                        success, code = False, None
                    cursor.execute('''
                        UPDATE notification_deliveries SET status=?,delivered_at=?,last_error=? WHERE id=?
                    ''', ('sent' if success else 'failed', timestamp if success else None,
                          None if success else f'Push transport status: {code or "unavailable"}', claimed['id']))
                    db.commit()
                    if success:
                        results['notifications_sent'] += 1
                    else:
                        complete = False
                        results['failed'] += 1
                if eligible and complete and not dry_run:
                    cursor.execute('UPDATE notification_times SET last_sent_date=? WHERE id=?', (delivery_date, reminder['id']))
                    db.commit()
                if results['deferred']:
                    break
            if not dry_run:
                error = f"{results['failed']} browser push deliveries failed." if results['failed'] else None
                if not error and results['deferred']:
                    error = 'Remaining reminders deferred to the next scheduler check.'
                cursor.execute('''
                    UPDATE notification_scheduler_state SET last_success_at=CASE WHEN ? IS NULL THEN ? ELSE last_success_at END,
                        last_error=?,last_sent_count=?,last_failed_count=? WHERE id=1
                ''', (error, timestamp, error, results['notifications_sent'], results['failed']))
    except Exception as exc:
        # Do not return transport credentials, SQL parameters or endpoint tokens.
        results['error'] = f'Reminder dispatch failed ({type(exc).__name__}).'
    return results
