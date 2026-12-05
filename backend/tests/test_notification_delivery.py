"""Due-time delivery tests; only the external push transport is replaced."""
import os
from datetime import datetime
from zoneinfo import ZoneInfo

os.environ.setdefault('VERCEL', '1')

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import database
import notifications
from auth import get_current_user
from routers.notification_routes import router

NOW = datetime(2026, 10, 30, 9, 5, tzinfo=ZoneInfo('Asia/Kolkata'))


@pytest.fixture
def delivery(tmp_path, monkeypatch):
    monkeypatch.setattr(database, 'DB_PATH', str(tmp_path / 'reminders.db'))
    monkeypatch.setattr(database, 'TURSO_DATABASE_URL', '')
    monkeypatch.setattr(database, 'TURSO_AUTH_TOKEN', '')
    monkeypatch.setattr(database, '_local_schema_initialized', True)
    for flag in ('_extra_classes_schema_initialized', '_notification_delivery_schema_initialized'):
        if hasattr(database, flag):
            monkeypatch.setattr(database, flag, False)
    monkeypatch.setenv('CRON_SECRET', 'test-cron-secret-not-production')
    monkeypatch.setenv('REMINDER_SCHEDULER_PROVIDER', 'github-actions')
    database.init_db()
    with database.get_db() as db:
        db.execute("INSERT INTO sections(id,branch,section_label,effective_from) VALUES (1,'CSE','C','2026-01-01')")
        for user in (1, 2):
            db.execute("INSERT INTO users(id,register_number,pin_hash,section_id) VALUES (?,?,'unused',1)", (user, f'LOCAL{user}'))
            db.execute('INSERT INTO notification_preferences(user_id,enabled) VALUES (?,1)', (user,))
        db.execute("INSERT INTO notification_times(id,user_id,time_of_day,label,is_prebuilt) VALUES (1,1,'09:00','Morning',1)")
        db.execute("INSERT INTO notification_subscriptions(id,user_id,endpoint,keys_p256dh,keys_auth) VALUES (1,1,'https://push.example/one','key','auth')")
    app = FastAPI()
    app.include_router(router, prefix='/api')
    user = {'id': 1, 'section_id': 1, 'register_number': 'LOCAL1'}
    app.dependency_overrides[get_current_user] = lambda: user
    sent = []

    def accept(subscription, payload):
        sent.append((subscription['endpoint'], payload))
        return True, 201, 'accepted'

    monkeypatch.setattr(notifications, 'send_push_notification', accept)
    with TestClient(app) as client:
        yield client, user, sent


def test_due_reminder_is_delivered_once_across_repeated_checks(delivery):
    _, _, sent = delivery
    first = notifications.dispatch_scheduled_reminders(now=NOW)
    second = notifications.dispatch_scheduled_reminders(now=NOW)
    assert first['notifications_sent'] == 1
    assert second['notifications_sent'] == 0
    assert len(sent) == 1
    assert sent[0][1]['data']['type'] == 'attendance_reminder'


def test_failed_push_remains_retryable(delivery, monkeypatch):
    _, _, sent = delivery
    original = notifications.send_push_notification
    monkeypatch.setattr(notifications, 'send_push_notification', lambda sub, payload: (False, 503, 'temporary'))
    first = notifications.dispatch_scheduled_reminders(now=NOW)
    assert first['failed'] == 1
    with database.get_db() as db:
        assert db.execute('SELECT last_sent_date FROM notification_times WHERE id=1').fetchone()[0] is None
    monkeypatch.setattr(notifications, 'send_push_notification', original)
    second = notifications.dispatch_scheduled_reminders(now=NOW)
    assert second['notifications_sent'] == 1
    assert len(sent) == 1


def test_partial_failure_does_not_repeat_successful_endpoint(delivery, monkeypatch):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute("INSERT INTO notification_subscriptions(id,user_id,endpoint,keys_p256dh,keys_auth) VALUES (2,1,'https://push.example/two','key','auth')")
    original = notifications.send_push_notification

    def fail_second(sub, payload):
        return (False, 503, 'temporary') if sub['id'] == 2 else original(sub, payload)

    monkeypatch.setattr(notifications, 'send_push_notification', fail_second)
    notifications.dispatch_scheduled_reminders(now=NOW)
    monkeypatch.setattr(notifications, 'send_push_notification', original)
    notifications.dispatch_scheduled_reminders(now=NOW)
    assert [endpoint for endpoint, _ in sent] == ['https://push.example/one', 'https://push.example/two']


def test_old_and_future_times_do_not_produce_catchup_flood(delivery):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute("INSERT INTO notification_times(user_id,time_of_day) VALUES(1,'07:00')")
        db.execute("INSERT INTO notification_times(user_id,time_of_day) VALUES(1,'12:00')")
    notifications.dispatch_scheduled_reminders(now=NOW)
    assert len(sent) == 1


def test_midnight_due_window_uses_actual_occurrence_date(delivery):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute("UPDATE notification_times SET time_of_day='23:58' WHERE id=1")
    midnight = datetime(2026, 10, 31, 0, 3, tzinfo=ZoneInfo('Asia/Kolkata'))
    notifications.dispatch_scheduled_reminders(now=midnight)
    notifications.dispatch_scheduled_reminders(now=midnight)
    assert len(sent) == 1
    with database.get_db() as db:
        assert db.execute('SELECT last_sent_date FROM notification_times WHERE id=1').fetchone()[0] == '2026-10-30'


@pytest.mark.parametrize('endpoint', ['android-native', 'android-native:1'])
def test_native_markers_are_not_sent_as_web_push(delivery, endpoint):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute('UPDATE notification_subscriptions SET endpoint=?', (endpoint,))
    result = notifications.dispatch_scheduled_reminders(now=NOW)
    assert result['notifications_sent'] == 0
    assert sent == []
    with database.get_db() as db:
        assert db.execute('SELECT last_sent_date FROM notification_times WHERE id=1').fetchone()[0] is None


def test_resaving_preferences_preserves_delivery_identity_and_deduplicates_times(delivery):
    client, _, sent = delivery
    notifications.dispatch_scheduled_reminders(now=NOW)
    result = client.post('/api/notifications/preferences', json={'enabled': True, 'times': [
        {'time_of_day': '09:00', 'is_prebuilt': True}, {'time_of_day': '09:00', 'is_prebuilt': False}]})
    assert result.status_code == 200
    with database.get_db() as db:
        rows = db.execute('SELECT id,last_sent_date FROM notification_times WHERE user_id=1').fetchall()
        assert len(rows) == 1
        assert rows[0]['id'] == 1
        assert rows[0]['last_sent_date'] == '2026-10-30'
    notifications.dispatch_scheduled_reminders(now=NOW)
    assert len(sent) == 1


@pytest.mark.parametrize('time', ['24:00', '12:60', '99:99', '9:00'])
def test_invalid_clock_times_are_rejected_before_saving(delivery, time):
    client, _, _ = delivery
    result = client.post('/api/notifications/preferences', json={'enabled': True, 'times': [{'time_of_day': time}]})
    assert result.status_code == 422


def test_cron_requires_secret_and_dry_run_sends_nothing(delivery, monkeypatch):
    client, _, sent = delivery
    assert client.get('/api/notifications/cron').status_code == 401
    assert client.get('/api/notifications/cron', headers={'Authorization': 'Bearer wrong'}).status_code == 401
    response = client.get('/api/notifications/cron?dry_run=true', headers={'Authorization': 'Bearer test-cron-secret-not-production'})
    assert response.status_code == 200
    assert response.json()['execution']['dry_run'] is True
    assert not sent
    monkeypatch.delenv('CRON_SECRET')
    assert client.get('/api/notifications/cron').status_code == 503


def test_native_registration_is_scoped_to_each_user(delivery):
    client, user, _ = delivery
    payload = {'endpoint': 'android-native', 'keys': {'p256dh': 'native', 'auth': 'native'}}
    assert client.post('/api/notifications/subscribe', json=payload).status_code == 200
    user['id'] = 2
    assert client.post('/api/notifications/subscribe', json=payload).status_code == 200
    with database.get_db() as db:
        rows = db.execute("SELECT user_id FROM notification_subscriptions WHERE endpoint LIKE 'android-native%' ORDER BY user_id").fetchall()
        assert [r['user_id'] for r in rows] == [1, 2]
    assert client.post('/api/notifications/unsubscribe', json={'endpoint': 'android-native'}).status_code == 200
    with database.get_db() as db:
        rows = db.execute("SELECT user_id FROM notification_subscriptions WHERE endpoint LIKE 'android-native%'").fetchall()
        assert [r['user_id'] for r in rows] == [1]


def test_config_distinguishes_native_marker_and_reports_scheduler_health(delivery):
    client, _, _ = delivery
    notifications.dispatch_scheduled_reminders(now=NOW)
    with database.get_db() as db:
        db.execute("INSERT INTO notification_subscriptions(user_id,endpoint,keys_p256dh,keys_auth) VALUES(1,'android-native:1','native','native')")
    config = client.get('/api/notifications/config').json()
    assert config['browser_subscription_count'] == 1
    assert config['native_registration_count'] == 1
    assert config['scheduler_status']['configured'] is True
    assert config['scheduler_status']['last_success_at']


def test_broadcast_does_not_count_native_marker_as_delivered_push(delivery):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute("UPDATE notification_subscriptions SET endpoint='android-native'")
    result = notifications.broadcast_apk_update_notification('1.4.7')
    assert result['notifications_sent'] == 0
    assert result['native_registrations'] == 1
    assert sent == []


def test_overlapping_check_cannot_claim_an_inflight_delivery(delivery, monkeypatch):
    _, _, sent = delivery
    original = notifications.send_push_notification
    nested = []

    def overlap(sub, payload):
        nested.append(notifications.dispatch_scheduled_reminders(now=NOW))
        return original(sub, payload)

    monkeypatch.setattr(notifications, 'send_push_notification', overlap)
    result = notifications.dispatch_scheduled_reminders(now=NOW)
    assert result['notifications_sent'] == 1
    assert len(sent) == 1
    assert nested[0]['in_progress'] == 1


def test_failed_delivery_has_a_bounded_retry_limit(delivery, monkeypatch):
    calls = []
    def fail(sub, payload):
        calls.append(1)
        return False, 503, 'failed'
    monkeypatch.setattr(notifications, 'send_push_notification', fail)
    for _ in range(6):
        result = notifications.dispatch_scheduled_reminders(now=NOW)
    assert len(calls) == 3
    assert result['failed'] == 1


def test_next_day_has_its_own_delivery_receipt(delivery):
    _, _, sent = delivery
    notifications.dispatch_scheduled_reminders(now=NOW)
    tomorrow = NOW.replace(day=31)
    notifications.dispatch_scheduled_reminders(now=tomorrow)
    assert len(sent) == 2
    assert sent[0][1]['tag'] != sent[1][1]['tag']


def test_disabled_preferences_produce_no_scheduled_push(delivery):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute('UPDATE notification_preferences SET enabled=0')
    notifications.dispatch_scheduled_reminders(now=NOW)
    assert sent == []


def test_cron_time_budget_defers_work_instead_of_timing_out(delivery, monkeypatch):
    _, _, sent = delivery
    import reminder_delivery
    times = iter([0, 30, 30, 30])
    monkeypatch.setattr(reminder_delivery, 'monotonic', lambda: next(times, 30), raising=False)
    result = notifications.dispatch_scheduled_reminders(now=NOW)
    assert result['deferred'] > 0
    assert sent == []


def test_exhausted_crashed_claim_reports_failure_instead_of_false_health(delivery):
    _, _, sent = delivery
    with database.get_db() as db:
        db.execute("INSERT INTO notification_deliveries(time_id,subscription_id,delivery_date,status,attempts,claimed_at) VALUES(1,1,'2026-10-30','sending',3,?)", (int(NOW.timestamp()) - 600,))
    result = notifications.dispatch_scheduled_reminders(now=NOW)
    assert result['failed'] == 1
    assert sent == []
