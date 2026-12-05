from fastapi import APIRouter, Depends, HTTPException, Query, Header
from pydantic import BaseModel, Field, model_validator
from typing import List, Optional, Dict, Any
from datetime import datetime
import re
import os
import hmac
from database import get_db
from reminder_delivery import is_native_subscription, scheduler_status
from auth import get_current_user
from notifications import (
    get_vapid_public_key,
    PREBUILT_TIMES,
    send_push_notification,
    dispatch_scheduled_reminders,
    get_latest_apk_broadcast
)

router = APIRouter(prefix="/notifications", tags=["Notifications"])

class NotificationTimeItem(BaseModel):
    time_of_day: str = Field(..., pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    label: Optional[str] = Field(None, max_length=100)
    is_prebuilt: bool = False

class NotificationPreferencesRequest(BaseModel):
    enabled: bool
    times: List[NotificationTimeItem] = Field(default_factory=list, max_length=48)

class PushSubscriptionKeys(BaseModel):
    p256dh: str = ''
    auth: str = ''

class PushSubscriptionRequest(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=2048)
    keys: PushSubscriptionKeys

    @model_validator(mode='after')
    def validate_web_keys(self):
        if not is_native_subscription(self.endpoint) and (not self.keys.p256dh or not self.keys.auth):
            raise ValueError('Browser push subscriptions require encryption keys.')
        return self

class UnsubscribeRequest(BaseModel):
    endpoint: Optional[str] = None

@router.get("/config")
def get_notification_config(current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]
    public_key = get_vapid_public_key()
    
    with get_db() as db:
        cursor = db.cursor()
        
        # Check preferences
        cursor.execute("SELECT enabled FROM notification_preferences WHERE user_id = ?", (user_id,))
        pref = cursor.fetchone()
        has_preferences = pref is not None
        enabled = bool(pref["enabled"]) if pref else False

        # Get active times
        cursor.execute("""
            SELECT time_of_day, label, is_prebuilt 
            FROM notification_times 
            WHERE user_id = ?
            ORDER BY time_of_day ASC
        """, (user_id,))
        times_rows = cursor.fetchall()
        active_times = [
            {
                "time_of_day": r["time_of_day"],
                "label": r["label"],
                "is_prebuilt": bool(r["is_prebuilt"])
            }
            for r in times_rows
        ]

        # Check subscription count
        cursor.execute("SELECT COUNT(*) as count FROM notification_subscriptions WHERE user_id = ? AND endpoint <> 'android-native' AND endpoint NOT LIKE 'android-native:%'", (user_id,))
        sub_count = cursor.fetchone()["count"]
        cursor.execute("SELECT COUNT(*) as count FROM notification_subscriptions WHERE user_id = ? AND (endpoint = 'android-native' OR endpoint LIKE 'android-native:%')", (user_id,))
        native_count = cursor.fetchone()['count']

    return {
        "vapid_public_key": public_key,
        "has_preferences": has_preferences,
        "enabled": enabled,
        "prebuilt_options": PREBUILT_TIMES,
        "active_times": active_times,
        "subscription_count": sub_count,
        "browser_subscription_count": sub_count,
        "native_registration_count": native_count,
        "scheduler_status": scheduler_status(),
    }

@router.post("/preferences")
def update_notification_preferences(
    req: NotificationPreferencesRequest,
    current_user: dict = Depends(get_current_user)
):
    user_id = current_user["id"]

    with get_db() as db:
        cursor = db.cursor()
        
        # Check if preferences row exists (standard SQL upsert pattern)
        cursor.execute("SELECT id FROM notification_preferences WHERE user_id = ?", (user_id,))
        existing = cursor.fetchone()
        
        if existing:
            cursor.execute("""
                UPDATE notification_preferences 
                SET enabled = ?, updated_at = CURRENT_TIMESTAMP 
                WHERE user_id = ?
            """, (1 if req.enabled else 0, user_id))
        else:
            cursor.execute("""
                INSERT INTO notification_preferences (user_id, enabled) 
                VALUES (?, ?)
            """, (user_id, 1 if req.enabled else 0))

        # Keep unchanged identities and delivery receipts when preferences are saved.
        times = {}
        for item in req.times:
            if item.time_of_day not in times or item.is_prebuilt:
                times[item.time_of_day] = item
        for item in times.values():
            cursor.execute('''
                INSERT INTO notification_times(user_id,time_of_day,label,is_prebuilt) VALUES(?,?,?,?)
                ON CONFLICT(user_id,time_of_day) DO UPDATE SET label=excluded.label,is_prebuilt=excluded.is_prebuilt
            ''', (user_id, item.time_of_day, item.label or '', int(item.is_prebuilt)))
        if times:
            placeholders = ','.join('?' for _ in times)
            cursor.execute(f'DELETE FROM notification_times WHERE user_id=? AND time_of_day NOT IN ({placeholders})',
                           (user_id, *times))
        else:
            cursor.execute('DELETE FROM notification_times WHERE user_id=?', (user_id,))

    return {"status": "success", "message": "Notification preferences updated successfully"}

@router.post("/subscribe")
def subscribe_push(
    req: PushSubscriptionRequest,
    current_user: dict = Depends(get_current_user)
):
    user_id = current_user["id"]
    endpoint = f'android-native:{user_id}' if is_native_subscription(req.endpoint) else req.endpoint

    with get_db() as db:
        cursor = db.cursor()
        cursor.execute("SELECT id FROM notification_subscriptions WHERE endpoint = ?", (endpoint,))
        existing = cursor.fetchone()
        
        if existing:
            cursor.execute("""
                UPDATE notification_subscriptions 
                SET user_id = ?, keys_p256dh = ?, keys_auth = ? 
                WHERE endpoint = ?
            """, (user_id, req.keys.p256dh, req.keys.auth, endpoint))
        else:
            cursor.execute("""
                INSERT INTO notification_subscriptions (user_id, endpoint, keys_p256dh, keys_auth)
                VALUES (?, ?, ?, ?)
            """, (user_id, endpoint, req.keys.p256dh, req.keys.auth))

    return {"status": "success", "message": "Push subscription registered"}

@router.post("/unsubscribe")
def unsubscribe_push(
    req: UnsubscribeRequest,
    current_user: dict = Depends(get_current_user)
):
    user_id = current_user["id"]

    with get_db() as db:
        cursor = db.cursor()
        if req.endpoint:
            endpoint = f'android-native:{user_id}' if is_native_subscription(req.endpoint) else req.endpoint
            cursor.execute("DELETE FROM notification_subscriptions WHERE user_id = ? AND endpoint IN (?,?)", (user_id, endpoint, req.endpoint))
        else:
            cursor.execute("DELETE FROM notification_subscriptions WHERE user_id = ?", (user_id,))

    return {"status": "success", "message": "Push subscription removed"}

@router.post("/test")
def send_test_notification(current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]

    with get_db() as db:
        cursor = db.cursor()
        cursor.execute("SELECT endpoint, keys_p256dh, keys_auth FROM notification_subscriptions WHERE user_id = ? AND endpoint <> 'android-native' AND endpoint NOT LIKE 'android-native:%'", (user_id,))
        subs = cursor.fetchall()

    if not subs:
        raise HTTPException(
            status_code=400,
            detail="No active browser subscription found. Please toggle 'Daily Attendance Reminders' ON first to register this device."
        )

    test_payload = {
        "title": "Attendance Tracker Test 🔔",
        "body": "Daily attendance reminder notifications are working perfectly on this device!",
        "url": "/?tab=today",
        "tag": "test-reminder"
    }

    sent_count = 0
    errors = []
    for s in subs:
        success, code, msg = send_push_notification(dict(s), test_payload)
        if success:
            sent_count += 1
        else:
            errors.append(msg)

    if sent_count == 0:
        err_msg = errors[0] if errors else "Push notification could not be delivered to the registered browser endpoint."
        raise HTTPException(
            status_code=400,
            detail=f"Could not deliver notification: {err_msg}. If you recently cleared browser cookies/permissions, please toggle Reminders OFF and ON to register a fresh device subscription."
        )

    return {
        "status": "success",
        "message": f"Test notification delivered successfully!"
    }

@router.api_route("/cron", methods=["GET", "POST"])
def run_cron_notifications(
    target_time: Optional[str] = Query(None, pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$'),
    dry_run: bool = Query(False),
    authorization: Optional[str] = Header(None),
):
    """
    Automated endpoint invoked by Vercel Cron or external scheduler to dispatch reminders.
    """
    secret = os.environ.get('CRON_SECRET', '')
    if not secret:
        raise HTTPException(status_code=503, detail='Automatic reminder scheduler is not configured.')
    if not authorization or not hmac.compare_digest(authorization.encode('utf-8'), f'Bearer {secret}'.encode('utf-8')):
        raise HTTPException(status_code=401, detail='Invalid reminder scheduler authorization.')
    result = dispatch_scheduled_reminders(target_time_str=target_time, dry_run=dry_run)
    if result.get('error'):
        raise HTTPException(status_code=503, detail=result['error'])
    return {
        "status": "partial_failure" if result.get('failed') or result.get('deferred') else "success",
        "execution": result
    }

class DeviceSyncRequest(BaseModel):
    platform: Optional[str] = "android"
    app_version: Optional[str] = None

@router.get("/latest-apk")
def get_latest_apk_info():
    """Returns the latest APK release info and broadcast status."""
    latest = get_latest_apk_broadcast()
    default_version = "1.4.7"
    # A previous notification broadcast must not hide a newer published APK.
    if latest and tuple(int(n) for n in re.findall(r'\d+', latest['version'])[:3]) < (1, 4, 7):
        latest = None
    default_url = f"https://github.com/Charan610/APY/releases/download/v{default_version}/APY.apk"
    return {
        "version": latest["version"] if latest else default_version,
        "apk_url": latest["apk_url"] if latest else default_url,
        "release_notes": latest["release_notes"] if latest else "Add date-specific extra classes, set periods and sessions, and mark attendance on web and Android.",
        "published_at": latest["created_at"] if latest else None
    }

@router.post("/sync-device")
def sync_user_device(
    req: DeviceSyncRequest,
    current_user: dict = Depends(get_current_user)
):
    """Records the user's active device platform and APK version in login_sessions."""
    user_id = current_user["id"]
    platform = (req.platform or "android").lower().strip()
    version = (req.app_version or "").lstrip("v").strip()
    
    with get_db() as db:
        cursor = db.cursor()
        cursor.execute("""
            UPDATE login_sessions
            SET app_version = ?, last_seen_at = CURRENT_TIMESTAMP
            WHERE user_id = ? AND platform = ?
        """, (version, user_id, platform))
    return {"status": "success", "recorded_version": version}

