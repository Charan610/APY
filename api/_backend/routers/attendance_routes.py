import math
import csv
import io
import time
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR
from datetime import date, datetime, timedelta
from typing import List, Optional, Dict, Literal
from fastapi import APIRouter, HTTPException, Depends, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from database import get_db
from auth import get_current_user

# In-memory timetable blocks cache per section (5 min TTL)
_SECTION_BLOCKS_CACHE: Dict[int, tuple] = {}

def get_section_block_ids(cursor, section_id: int) -> set:
    cached = _SECTION_BLOCKS_CACHE.get(section_id)
    if cached and (time.time() - cached[0]) < 300:
        return cached[1]
    cursor.execute("SELECT id FROM timetable_blocks WHERE section_id = ?", (section_id,))
    block_ids = {r["id"] for r in cursor.fetchall()}
    _SECTION_BLOCKS_CACHE[section_id] = (time.time(), block_ids)
    return block_ids


def invalidate_section_blocks_cache(section_id: Optional[int] = None):
    if section_id is None:
        _SECTION_BLOCKS_CACHE.clear()
    else:
        _SECTION_BLOCKS_CACHE.pop(section_id, None)

try:
    from zoneinfo import ZoneInfo
    IST = ZoneInfo("Asia/Kolkata")
except Exception:
    IST = None

def get_today_ist() -> date:
    if IST:
        return datetime.now(IST).date()
    return date.today()

router = APIRouter(prefix="/attendance", tags=["Attendance"])

class MarkAttendanceItem(BaseModel):
    block_id: int
    status: str = Field(..., pattern="^(present|absent|holiday|unmarked)$")
    notes: Optional[str] = None

class MarkAttendanceRequest(BaseModel):
    log_date: str = Field(..., pattern="^\\d{4}-\\d{2}-\\d{2}$") # YYYY-MM-DD
    entries: List[MarkAttendanceItem]


class ExtraClassDetails(BaseModel):
    subject: str = Field(..., min_length=1, max_length=100)
    periods: int = Field(..., ge=1, le=10, strict=True)
    session: Literal['unspecified', 'morning', 'afternoon'] = 'unspecified'
    status: Literal['unmarked', 'present', 'absent', 'holiday'] = 'unmarked'

    @field_validator('subject')
    @classmethod
    def clean_subject(cls, value):
        value = value.strip()
        if not value:
            raise ValueError('Enter a subject name.')
        return value


class AddExtraClassRequest(ExtraClassDetails):
    log_date: str = Field(..., pattern=r'^\d{4}-\d{2}-\d{2}$')


def parse_extra_class_date(value: str) -> date:
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value:
            raise ValueError()
        return parsed
    except ValueError:
        raise HTTPException(status_code=400, detail='Enter a valid date in YYYY-MM-DD format.')


def validate_extra_class_date(value: str, current_user: dict):
    parsed = parse_extra_class_date(value)
    baseline = current_user.get('baseline_date')
    if baseline and parsed <= parse_extra_class_date(baseline):
        raise HTTPException(status_code=400, detail='This date is included in your historical baseline. Add extra classes after the baseline cutoff.')
    return parsed


def canonical_extra_subject(cursor, subject: str, current_user: dict) -> str:
    # Keep existing spelling so a class joins the correct subject's totals.
    cursor.execute("""
        SELECT subject FROM timetable_blocks
        WHERE section_id = ? AND lower(trim(subject)) = lower(?)
        ORDER BY id LIMIT 1
    """, (current_user['section_id'], subject))
    existing = cursor.fetchone()
    if not existing:
        cursor.execute("""
            SELECT subject FROM extra_classes
            WHERE user_id = ? AND lower(subject) = lower(?) ORDER BY id LIMIT 1
        """, (current_user['id'], subject))
        existing = cursor.fetchone()
    return existing['subject'] if existing else subject


@router.get('/extra-classes')
def list_extra_classes(
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    current_user: dict = Depends(get_current_user)
):
    today = get_today_ist()
    start_date = start_date or (today - timedelta(days=30)).isoformat()
    end_date = end_date or (today + timedelta(days=14)).isoformat()
    if parse_extra_class_date(start_date) > parse_extra_class_date(end_date):
        raise HTTPException(status_code=400, detail='Start date must be on or before end date.')
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute('SELECT * FROM extra_classes WHERE user_id = ? AND log_date BETWEEN ? AND ? ORDER BY log_date, id',
                       (current_user['id'], start_date, end_date))
        records = [dict(row) for row in cursor.fetchall()]
    grouped = {}
    for record in records:
        grouped.setdefault(record['log_date'], []).append(record)
    return {'extra_classes': records, 'extra_classes_by_date': grouped}


@router.post('/extra-classes')
def add_extra_class(req: AddExtraClassRequest, current_user: dict = Depends(get_current_user)):
    validate_extra_class_date(req.log_date, current_user)
    with get_db() as conn:
        cursor = conn.cursor()
        subject = canonical_extra_subject(cursor, req.subject, current_user)
        cursor.execute('''
            INSERT INTO extra_classes (user_id, log_date, subject, periods, session, status)
            VALUES (?, ?, ?, ?, ?, ?) RETURNING *
        ''', (current_user['id'], req.log_date, subject, req.periods, req.session, req.status))
        record = dict(cursor.fetchone())
        return {'extra_class': record, 'summary': compute_summary_for_user(conn, current_user)}


def get_owned_extra_class(cursor, extra_id: int, current_user: dict) -> dict:
    cursor.execute('SELECT * FROM extra_classes WHERE id = ? AND user_id = ?', (extra_id, current_user['id']))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Extra class not found.')
    record = dict(row)
    validate_extra_class_date(record['log_date'], current_user)
    return record


@router.put('/extra-classes/{extra_id}')
def update_extra_class(extra_id: int, req: ExtraClassDetails, current_user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cursor = conn.cursor()
        get_owned_extra_class(cursor, extra_id, current_user)
        subject = canonical_extra_subject(cursor, req.subject, current_user)
        cursor.execute('''
            UPDATE extra_classes SET subject = ?, periods = ?, session = ?, status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND user_id = ? RETURNING *
        ''', (subject, req.periods, req.session, req.status, extra_id, current_user['id']))
        record = dict(cursor.fetchone())
        return {'extra_class': record, 'summary': compute_summary_for_user(conn, current_user)}


@router.delete('/extra-classes/{extra_id}')
def delete_extra_class(extra_id: int, current_user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cursor = conn.cursor()
        get_owned_extra_class(cursor, extra_id, current_user)
        cursor.execute('DELETE FROM extra_classes WHERE id = ? AND user_id = ?', (extra_id, current_user['id']))
        return {'status': 'success', 'summary': compute_summary_for_user(conn, current_user)}

def validate_edit_window(log_date_str: str, baseline_date_str: Optional[str] = None):
    """
    Enforces server-side edit window:
    1. today - 7 days <= log_date <= today + 7 days (next Saturday/week)
    2. If baseline_date is set, log_date MUST be strictly > baseline_date
       (Dates on or before baseline_date are covered in historical baseline totals and locked).
    """
    try:
        log_date = datetime.strptime(log_date_str, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Expected YYYY-MM-DD.")
        
    today = get_today_ist()
    min_date = today - timedelta(days=7)
    max_date = today + timedelta(days=7)
    
    if log_date < min_date or log_date > max_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Edit window violation: log_date {log_date_str} must be between {min_date.isoformat()} and {max_date.isoformat()}."
        )
        
    if baseline_date_str:
        try:
            b_date = datetime.strptime(baseline_date_str, "%Y-%m-%d").date()
            if log_date <= b_date:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Locked date: {log_date_str} is on or before baseline cutoff date ({baseline_date_str}) and is already included in baseline figures."
                )
        except ValueError:
            pass
            
    return log_date

def calculate_bunk_stats(attended: int, total: int) -> dict:
    if total == 0:
        return {
            "percentage": 0.0,
            "is_below_threshold": False,
            "safe_to_miss": 0,
            "must_attend_next": 0
        }

    pct = round((attended / total) * 100, 2)
    is_below = (attended * 4) < (total * 3)

    if not is_below:
        # Exact integer arithmetic for >= 75%: floor((4a - 3t) / 3)
        safe = (attended * 4 - total * 3) // 3
        return {
            "percentage": pct,
            "is_below_threshold": False,
            "safe_to_miss": max(0, safe),
            "must_attend_next": 0
        }
    else:
        # Exact integer arithmetic to reach 75%: 3t - 4a
        needed = (total * 3) - (attended * 4)
        return {
            "percentage": pct,
            "is_below_threshold": True,
            "safe_to_miss": 0,
            "must_attend_next": max(0, needed)
        }

@router.get("/logs")
def get_daily_logs(
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    current_user: dict = Depends(get_current_user)
):
    user_id = current_user["id"]
    today = get_today_ist()
    
    if not start_date:
        start_date = (today - timedelta(days=30)).isoformat()
    if not end_date:
        end_date = (today + timedelta(days=7)).isoformat()
        
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT l.id, l.log_date, l.block_id, l.status, COALESCE(l.notes, '') as notes, l.updated_at,
                   b.subject, b.periods, b.order_index, b.weekday
            FROM daily_logs l
            JOIN timetable_blocks b ON l.block_id = b.id
            WHERE l.user_id = ? AND l.log_date BETWEEN ? AND ?
            ORDER BY l.log_date, b.order_index
            """,
            (user_id, start_date, end_date)
        )
        rows = cursor.fetchall()
        
        # Group logs by date
        logs_by_date = {}
        for r in rows:
            d = r["log_date"]
            if d not in logs_by_date:
                logs_by_date[d] = []
            logs_by_date[d].append(dict(r))
            
        return {
            "start_date": start_date,
            "end_date": end_date,
            "logs": [dict(r) for r in rows],
            "logs_by_date": logs_by_date
        }

def compute_summary_for_user(conn, current_user: dict) -> dict:
    user_id = current_user["id"]
    section_id = current_user.get("section_id") or 1
    baseline_attended = current_user.get("baseline_attended") or 0
    baseline_total = current_user.get("baseline_total") or 0
    baseline_date = current_user.get("baseline_date")
    
    cursor = conn.cursor()
    # High-performance DB-engine aggregation (GROUP BY subject)
    cursor.execute(
        """
        WITH attendance_entries AS (
            SELECT b.subject,
                   CASE WHEN l.status = 'present' THEN b.periods ELSE 0 END AS attended,
                   CASE WHEN l.status IN ('present', 'absent') THEN b.periods ELSE 0 END AS total,
                   CASE WHEN l.status = 'holiday' THEN b.periods ELSE 0 END AS holiday_periods
            FROM timetable_blocks b
            LEFT JOIN daily_logs l ON b.id = l.block_id
                  AND l.user_id = ? AND (l.log_date > ? OR ? IS NULL)
            WHERE b.section_id = ?
            UNION ALL
            SELECT subject,
                   CASE WHEN status = 'present' THEN periods ELSE 0 END,
                   CASE WHEN status IN ('present', 'absent') THEN periods ELSE 0 END,
                   CASE WHEN status = 'holiday' THEN periods ELSE 0 END
            FROM extra_classes
            WHERE user_id = ? AND (log_date > ? OR ? IS NULL)
        )
        SELECT subject, SUM(attended) AS attended, SUM(total) AS total,
               SUM(holiday_periods) AS holiday_periods
        FROM attendance_entries GROUP BY subject ORDER BY subject
        """,
        (user_id, baseline_date, baseline_date, section_id, user_id, baseline_date, baseline_date)
    )
    rows = cursor.fetchall()
    
    subject_results = {}
    logged_attended = 0
    logged_total = 0
    
    for r in rows:
        subj = r["subject"]
        att = r["attended"]
        tot = r["total"]
        hol = r["holiday_periods"]
        
        logged_attended += att
        logged_total += tot
        bunk_info = calculate_bunk_stats(att, tot)
        subject_results[subj] = {
            "subject": subj,
            "attended": att,
            "total": tot,
            "holiday_periods": hol,
            **bunk_info
        }
        
    overall_attended = baseline_attended + logged_attended
    overall_total = baseline_total + logged_total
    overall_bunk_info = calculate_bunk_stats(overall_attended, overall_total)
    
    return {
        "overall": {
            "attended": overall_attended,
            "total": overall_total,
            "baseline_attended": baseline_attended,
            "baseline_total": baseline_total,
            "baseline_date": baseline_date,
            "logged_attended": logged_attended,
            "logged_total": logged_total,
            **overall_bunk_info
        },
        "subjects": subject_results
    }

@router.post("/mark")
def mark_attendance(req: MarkAttendanceRequest, current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]
    section_id = current_user["section_id"]
    
    # 1. Enforce strict 7-day rule & baseline cutoff date server-side
    log_date = validate_edit_window(req.log_date, current_user.get("baseline_date"))
    is_past_date = log_date < get_today_ist()
    
    with get_db() as conn:
        cursor = conn.cursor()

        if is_past_date:
            # Past attendance: whole-day save with UPSERT. Users can edit
            # previously saved past-day attendance within the 7-day window.
            weekday = (log_date.weekday() + 1) % 7  # Sunday=0, Saturday=6
            if weekday == 0:
                raise HTTPException(status_code=400, detail="Sunday is a fixed holiday and cannot receive attendance entries.")

            cursor.execute(
                "SELECT id FROM timetable_blocks WHERE section_id = ? AND weekday = ? ORDER BY order_index",
                (section_id, weekday)
            )
            scheduled_block_ids = [row["id"] for row in cursor.fetchall()]
            if not scheduled_block_ids:
                raise HTTPException(status_code=400, detail="No class schedule exists for this date.")

            requested_ids = [entry.block_id for entry in req.entries]
            if len(requested_ids) != len(set(requested_ids)):
                raise HTTPException(status_code=400, detail="Duplicate attendance entries are not allowed.")
            if set(requested_ids) != set(scheduled_block_ids):
                raise HTTPException(status_code=409, detail="The class schedule for this date changed. Refresh and select a valid schedule.")
            if any(entry.status not in ("present", "absent", "holiday") for entry in req.entries):
                raise HTTPException(status_code=400, detail="Past dates require Present, Absent, or Holiday for every scheduled period.")

            # UPSERT: insert new or update existing attendance records
            upsert_sql = """
                INSERT INTO daily_logs (user_id, log_date, block_id, status, notes, updated_at)
                VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(user_id, log_date, block_id) 
                DO UPDATE SET status = excluded.status, 
                              notes = COALESCE(excluded.notes, daily_logs.notes),
                              updated_at = CURRENT_TIMESTAMP
            """
            for entry in req.entries:
                cursor.execute(upsert_sql, (user_id, req.log_date, entry.block_id, entry.status, entry.notes))

            return {
                "status": "success",
                "message": f"Past attendance saved for {req.log_date}.",
                "summary": compute_summary_for_user(conn, current_user)
            }
        
        # 1. Verify all block IDs with fast in-memory cache
        valid_block_ids = get_section_block_ids(cursor, section_id)
        
        unmarked_entries = []
        active_entries = []
        
        for entry in req.entries:
            if entry.block_id not in valid_block_ids:
                raise HTTPException(
                    status_code=400,
                    detail=f"Block ID {entry.block_id} does not belong to user's section."
                )
            if entry.status == "unmarked":
                unmarked_entries.append((user_id, req.log_date, entry.block_id))
            else:
                active_entries.append((user_id, req.log_date, entry.block_id, entry.status, entry.notes))
                
        # 2. Batch delete unmarked entries
        if unmarked_entries:
            if hasattr(cursor, "executemany"):
                cursor.executemany(
                    "DELETE FROM daily_logs WHERE user_id = ? AND log_date = ? AND block_id = ?",
                    unmarked_entries
                )
            else:
                for u in unmarked_entries:
                    cursor.execute(
                        "DELETE FROM daily_logs WHERE user_id = ? AND log_date = ? AND block_id = ?",
                        u
                    )
                    
        # 3. Batch upsert active entries
        if active_entries:
            upsert_sql = """
                INSERT INTO daily_logs (user_id, log_date, block_id, status, notes, updated_at)
                VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(user_id, log_date, block_id) 
                DO UPDATE SET status = excluded.status, 
                              notes = COALESCE(excluded.notes, daily_logs.notes),
                              updated_at = CURRENT_TIMESTAMP
            """
            if hasattr(cursor, "executemany"):
                cursor.executemany(upsert_sql, active_entries)
            else:
                for a in active_entries:
                    cursor.execute(upsert_sql, a)
            
        # Return updated summary directly in response (eliminating 2nd HTTP roundtrip)
        fresh_summary = compute_summary_for_user(conn, current_user)
        return {
            "status": "success", 
            "message": f"Updated attendance entries for {req.log_date}.",
            "summary": fresh_summary
        }

@router.get("/summary")
def get_attendance_summary(current_user: dict = Depends(get_current_user)):
    with get_db() as conn:
        return compute_summary_for_user(conn, current_user)

@router.get("/forecast")
def forecast_attendance(
    target_date: str = Query(..., pattern="^\\d{4}-\\d{2}-\\d{2}$"),
    current_user: dict = Depends(get_current_user)
):
    """
    FAT (Forecast Attendance Tool):
    For any date within next 7 days, compute outcomes per block:
    'If absent -> % becomes X. If present -> % becomes Y.'
    """
    try:
        t_date = datetime.strptime(target_date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format")
        
    today = get_today_ist()
    # Ensure date is within forward 7 days
    if t_date < today or t_date > (today + timedelta(days=7)):
        raise HTTPException(
            status_code=400,
            detail=f"Forecast target_date {target_date} must be between today ({today.isoformat()}) and { (today + timedelta(days=7)).isoformat() }."
        )
        
    weekday = (t_date.weekday() + 1) % 7 # Python weekday: Mon=0..Sun=6 -> DB weekday: Sun=0..Sat=6
    
    summary = get_attendance_summary(current_user)
    current_overall_att = summary["overall"]["attended"]
    current_overall_tot = summary["overall"]["total"]
    
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, weekday, order_index, subject, periods
            FROM timetable_blocks
            WHERE section_id = ? AND weekday = ?
            ORDER BY order_index
            """,
            (current_user["section_id"], weekday)
        )
        blocks = [dict(row) for row in cursor.fetchall()]
        cursor.execute(
            """
            SELECT block_id, status FROM daily_logs
            WHERE user_id = ? AND log_date = ? AND (log_date > ? OR ? IS NULL)
            """,
            (current_user["id"], target_date, current_user.get("baseline_date"), current_user.get("baseline_date"))
        )
        logged_status_by_block = {row["block_id"]: row["status"] for row in cursor.fetchall()}
        for b in blocks:
            if b["id"] in logged_status_by_block:
                b["status"] = logged_status_by_block[b["id"]]

        cursor.execute('''
            SELECT id, subject, periods, status, session FROM extra_classes
            WHERE user_id = ? AND log_date = ? AND (log_date > ? OR ? IS NULL)
            ORDER BY id
        ''', (current_user['id'], target_date, current_user.get('baseline_date'), current_user.get('baseline_date')))
        extra_blocks = [dict(row) for row in cursor.fetchall()]
        for index, extra in enumerate(extra_blocks, start=len(blocks) + 1):
            blocks.append({**extra, 'is_extra': True, 'order_index': index})
        
        forecast_blocks = []
        for b in blocks:
            subj = b["subject"]
            periods = b["periods"]
            
            subj_stat = summary["subjects"].get(subj, {"attended": 0, "total": 0})
            subj_att = subj_stat["attended"]
            subj_tot = subj_stat["total"]

            # A marked extra is already in the summary. Simulate replacing its
            # attendance rather than adding the same periods a second time.
            counted = periods if b.get('status') in ('present', 'absent') else 0
            attended = periods if b.get('status') == 'present' else 0
            subj_att -= attended
            subj_tot -= counted
            overall_att = current_overall_att - attended
            overall_tot = current_overall_tot - counted
            
            # Subject simulations
            subj_if_present = round(((subj_att + periods) / (subj_tot + periods)) * 100, 2) if (subj_tot + periods) > 0 else 0.0
            subj_if_absent = round((subj_att / (subj_tot + periods)) * 100, 2) if (subj_tot + periods) > 0 else 0.0
            
            # Overall simulations
            overall_if_present = round(((overall_att + periods) / (overall_tot + periods)) * 100, 2) if (overall_tot + periods) > 0 else 0.0
            overall_if_absent = round((overall_att / (overall_tot + periods)) * 100, 2) if (overall_tot + periods) > 0 else 0.0
            
            forecast_blocks.append({
                "block_id": f"extra-{b['id']}" if b.get('is_extra') else b['id'],
                "is_extra": b.get('is_extra', False),
                "subject": subj,
                "periods": periods,
                "order_index": b["order_index"],
                "current_subject_pct": subj_stat.get("percentage", 0.0),
                "subject_if_present": subj_if_present,
                "subject_if_absent": subj_if_absent,
                "current_overall_pct": summary["overall"]["percentage"],
                "overall_if_present": overall_if_present,
                "overall_if_absent": overall_if_absent
            })
            
        day_names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        total_day_periods = sum(b["periods"] for b in blocks)
        day_logged_att = sum(b["periods"] for b in blocks if b.get("status") == "present")
        day_logged_tot = sum(b["periods"] for b in blocks if b.get("status") in ("present", "absent"))
        day_base_att = current_overall_att - day_logged_att
        day_base_tot = current_overall_tot - day_logged_tot
        day_denom = day_base_tot + total_day_periods
        best_overall_pct = round(((day_base_att + total_day_periods) / day_denom) * 100, 2) if day_denom > 0 else 0.0
        worst_overall_pct = round((day_base_att / day_denom) * 100, 2) if day_denom > 0 else 0.0

        return {
            "target_date": target_date,
            "weekday": weekday,
            "day_name": day_names[weekday],
            "is_holiday": weekday == 0 and not extra_blocks,
            "blocks": forecast_blocks,
            "day_summary": {
                "current_overall_pct": summary["overall"]["percentage"],
                "best_overall_pct": best_overall_pct,
                "worst_overall_pct": worst_overall_pct,
                "total_day_periods": total_day_periods
            }
        }

@router.get("/target-calculator")
def calculate_attendance_target(
    target_percentage: float = Query(75.0, ge=1.0, le=100.0),
    current_user: dict = Depends(get_current_user)
):
    """
    Simulates consecutive attendance required to reach an arbitrary target % (e.g. 75, 80, 85).
    Cross-references user's section timetable to estimate the exact calendar date of goal completion.
    """
    with get_db() as conn:
        summary = compute_summary_for_user(conn, current_user)
        att = summary["overall"]["attended"]
        tot = summary["overall"]["total"]
        current_pct = summary["overall"]["percentage"]
        target_dec = Decimal(str(target_percentage))

        if tot == 0:
            return {
                "target_percentage": target_percentage,
                "current_percentage": 0.0,
                "status": "above_target",
                "periods_needed": 0,
                "safe_to_miss": 0,
                "projected_date": None,
                "message": "No attendance logged yet."
            }

        is_above_or_equal = (Decimal(att) * Decimal(100)) >= (target_dec * Decimal(tot))

        if is_above_or_equal:
            safe_bunks = int(
                ((Decimal(att) * Decimal(100) - target_dec * Decimal(tot)) / target_dec)
                .to_integral_value(rounding=ROUND_FLOOR)
            )
            return {
                "target_percentage": target_percentage,
                "current_percentage": current_pct,
                "status": "above_target",
                "periods_needed": 0,
                "safe_to_miss": max(0, safe_bunks),
                "projected_date": None,
                "message": f"Currently at {current_pct}%, safely above {target_percentage}%. You can safely miss {max(0, safe_bunks)} periods."
            }
        elif target_dec >= Decimal(100):
            return {
                "target_percentage": target_percentage,
                "current_percentage": current_pct,
                "status": "unreachable",
                "periods_needed": None,
                "safe_to_miss": 0,
                "projected_date": None,
                "message": "100% attendance cannot be reached once any period has been missed."
            }
        else:
            needed = int(
                ((target_dec * Decimal(tot) - Decimal(att) * Decimal(100)) / (Decimal(100) - target_dec))
                .to_integral_value(rounding=ROUND_CEILING)
            )
            needed = max(1, needed)

            # Look up weekly timetable distribution
            cursor = conn.cursor()
            section_id = current_user.get("section_id") or 1
            cursor.execute(
                "SELECT weekday, SUM(periods) as day_periods FROM timetable_blocks WHERE section_id = ? GROUP BY weekday",
                (section_id,)
            )
            tt_rows = cursor.fetchall()
            weekday_periods = {r["weekday"]: r["day_periods"] for r in tt_rows}

            accumulated = 0
            check_date = get_today_ist()
            projected_date = None
            cursor.execute('''
                SELECT log_date, SUM(periods) AS day_periods FROM extra_classes
                WHERE user_id = ? AND status = 'unmarked' AND log_date > ? AND log_date <= ?
                  AND (log_date > ? OR ? IS NULL)
                GROUP BY log_date
            ''', (current_user['id'], check_date.isoformat(), (check_date + timedelta(days=90)).isoformat(),
                  current_user.get('baseline_date'), current_user.get('baseline_date')))
            extra_periods = {row['log_date']: row['day_periods'] for row in cursor.fetchall()}

            for _ in range(90):
                check_date += timedelta(days=1)
                db_weekday = (check_date.weekday() + 1) % 7
                day_periods = weekday_periods.get(db_weekday, 0) if db_weekday else 0
                day_periods += extra_periods.get(check_date.isoformat(), 0)
                if day_periods > 0:
                    accumulated += day_periods
                    if accumulated >= needed:
                        projected_date = check_date.isoformat()
                        break

            return {
                "target_percentage": target_percentage,
                "current_percentage": current_pct,
                "status": "below_target",
                "periods_needed": needed,
                "safe_to_miss": 0,
                "projected_date": projected_date,
                "message": f"Attend next {needed} consecutive periods to reach {target_percentage}%."
            }

@router.get("/export-csv")
def export_attendance_csv(current_user: dict = Depends(get_current_user)):
    """
    Exports full chronological attendance ledger to CSV format.
    """
    user_id = current_user["id"]
    reg_num = current_user.get("register_number", "student")
    
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT l.log_date, b.weekday, b.subject, b.periods, l.status,
                   COALESCE(l.notes, '') as notes, b.order_index AS sort_order, 0 AS is_extra
            FROM daily_logs l
            JOIN timetable_blocks b ON l.block_id = b.id
            WHERE l.user_id = ?
            UNION ALL
            SELECT log_date, CAST(strftime('%w', log_date) AS INTEGER), subject, periods, status,
                   CASE WHEN session = 'unspecified' THEN 'Extra class'
                        ELSE 'Extra class - ' || session END, id, 1
            FROM extra_classes WHERE user_id = ?
            ORDER BY log_date DESC, is_extra ASC, sort_order ASC
            """,
            (user_id, user_id)
        )
        rows = cursor.fetchall()

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(["Date", "Weekday", "Subject", "Periods", "Status", "Remarks / Notes"])

        day_names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        for r in rows:
            w_idx = r["weekday"]
            w_name = day_names[w_idx] if 0 <= w_idx < 7 else ""
            writer.writerow([
                r["log_date"],
                w_name,
                r["subject"],
                r["periods"],
                r["status"].capitalize(),
                r["notes"]
            ])

        csv_content = output.getvalue()
        filename = f"apy_attendance_{reg_num}.csv"
        return Response(
            content=csv_content,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'}
        )
