"""Isolated II-II ledger. Each mutation is one atomic statement even over Turso HTTP."""
import json
import sqlite3
import re
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import get_current_user
from database import get_db
from routers.attendance_routes import calculate_bunk_stats, get_today_ist

ROOT = Path(__file__).resolve().parents[1] / 'terms'
SCHEMA = (ROOT / 'migrate.sql').read_text()
DATA = json.loads((ROOT / 'curriculum.json').read_text())
TERM = DATA['termId']
BRANCHES = DATA['branches']
ALIASES = {alias: key for key, branch in BRANCHES.items()
           for alias in [key, *branch['aliases']]}
router = APIRouter(prefix='/semester')


class Slot(BaseModel):
    day: int = Field(ge=0, le=6)
    code: str = Field(max_length=80)
    periods: int = Field(ge=1, le=12)
    start: str | None = Field(default=None, pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$')
    end: str | None = Field(default=None, pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$')
    room: str | None = Field(default=None, max_length=32)


class Change(BaseModel):
    action: Literal['activate', 'legacy', 'schedule', 'holiday', 'mark', 'extra', 'remove_extra']
    version: int
    when: date | None = None
    slots: list[Slot] = Field(default_factory=list, max_length=84)
    index: int = Field(default=0, ge=0)
    status: Literal['present', 'absent', 'cancelled', 'clear'] = 'clear'
    holiday: bool = True


def normalize(slots, subjects):
    codes = {s['courseCode'] for s in subjects} | {'BREAK'}
    result = []
    for slot in slots:
        code = slot.code.strip().upper()
        if code not in codes:
            matches = [s['courseCode'] for s in subjects if s['shortName'].upper() == code]
            if len(matches) != 1:
                raise HTTPException(422, 'Unknown or ambiguous course. Select its official code.')
            code = matches[0]
        result.append({**slot.model_dump(exclude_none=True), 'code': code})
    return result


def day_slots(revisions, when):
    effective = max((key for key in revisions if key <= when.isoformat()), default=None)
    if not effective:
        return []
    return [s for s in revisions[effective] if s['day'] == when.weekday()]


def stats(marks, holidays):
    counts = {}
    attended = total = 0
    for key, entries in marks.items():
        if key in holidays:
            continue
        for entry in entries.values():
            if entry['status'] == 'cancelled':
                continue
            periods = entry['periods']
            present = periods if entry['status'] == 'present' else 0
            attended += present
            total += periods
            row = counts.setdefault(entry['code'], dict(attended=0, total=0))
            row['attended'] += present
            row['total'] += periods
    return dict(attended=attended, total=total, courses=counts,
                **calculate_bunk_stats(attended, total))


def update(change, state, revisions, subjects, today):
    when = change.when
    if not when:
        raise HTTPException(422, 'Choose a date.')
    key = when.isoformat()
    snapshots = state.setdefault('marked_days', {})
    scheduled = snapshots.get(key, day_slots(revisions, when))
    if change.action in ('extra', 'remove_extra'):
        if key in state['holidays'] or not any(start <= key for start in revisions):
            raise HTTPException(422, 'Select a class day within the timetable.')
        extras = state.setdefault('extras', {}).setdefault(key, [])
        if change.action == 'extra':
            slots = normalize(change.slots, subjects)
            if len(slots) != 1 or slots[0]['code'] == 'BREAK' or len(extras) >= 12:
                raise HTTPException(422, 'Choose one additional class.')
            extras.append({**slots[0], 'day': when.weekday()})
        else:
            if not extras or str(len(scheduled) + len(extras) - 1) in state['marks'].get(key, {}):
                raise HTTPException(409, 'Clear the last extra class mark before removing it.')
            extras.pop()
    elif change.action == 'schedule':
        slots = normalize(change.slots, subjects)
        if not any(s['code'] != 'BREAK' for s in slots):
            raise HTTPException(422, 'Add at least one class.')
        revised = {**revisions, key: slots}
        for day, entries in state['marks'].items():
            if entries and day_slots(revisions, date.fromisoformat(day)) != day_slots(revised, date.fromisoformat(day)):
                raise HTTPException(409, 'This revision changes marked days. Choose a later effective date.')
        state['manual'][key] = slots
    elif change.action == 'holiday':
        holidays = set(state['holidays'])
        if change.holiday:
            holidays.add(key)
        else:
            holidays.discard(key)
        state['holidays'] = sorted(holidays)
    else:
        slots = scheduled + state.get('extras', {}).get(key, [])
        if when > today or key in state['holidays'] or change.index >= len(slots):
            raise HTTPException(422, 'Select a scheduled class on or before today.')
        slot = slots[change.index]
        if slot['code'] == 'BREAK':
            raise HTTPException(422, 'Breaks cannot be marked.')
        entries = state['marks'].setdefault(key, {})
        index = str(change.index)
        if change.status == 'clear':
            entries.pop(index, None)
            if not entries:
                snapshots.pop(key, None)
        else:
            snapshots[key] = scheduled
            entries[index] = {**slot, 'status': change.status}


@router.get('')
def read_term(user=Depends(get_current_user)):
    return ledger(user)


@router.post('')
def change_term(change: Change, user=Depends(get_current_user)):
    return ledger(user, change)


def ledger(user, change=None):
    today = get_today_ist()
    branch = ALIASES.get(user['branch'].strip().upper())
    curriculum = BRANCHES.get(branch, {})
    verified = curriculum.get('curriculumStatus') == 'verified_official_course_table'
    label = re.sub(r'^SEC(?:TION)?[ .:-]*', '', user['section_label'].strip().upper())
    info = curriculum.get('sectionInfo', {}).get(label)
    subjects = list(curriculum['subjects']) if verified else []
    if verified and info:
        subjects.extend(curriculum.get('timetableSubjects', []))
    official = {day: normalize([Slot(**s) for s in slots], subjects)
                for day, slots in curriculum.get('sectionTimetables', {}).get(label, {}).items()}
    identity = (user['id'], TERM)
    with get_db() as conn:
        query = 'SELECT * FROM semester_records WHERE user_id=? AND term=?'
        try:
            row = conn.execute(query, identity).fetchone()
        except (sqlite3.OperationalError, RuntimeError) as error:
            if 'no such table: semester_records' not in str(error):
                raise
            conn.execute(SCHEMA)
            row = conn.execute(query, identity).fetchone()
        version = row['version'] if row else 0
        active = bool(row and row['active'])
        state = json.loads(row['records']) if row else dict(manual={}, marks={}, holidays=[])
        if row and row['section_id'] != user['section_id']:
            # Retain history on section transfers, never reuse the previous personal timetable.
            previous_id = str(row['section_id'])
            state.setdefault('sections', {})[previous_id] = state['manual']
            state.setdefault('section_extras', {})[previous_id] = state.get('extras', {})
            state['manual'] = state['sections'].get(str(user['section_id']), {})
            # A marked day's extra slots are part of its permanent register.
            previous = state.get('extras', {})
            state['extras'] = dict(state.get('section_extras', {}).get(str(user['section_id']), {}))
            for day in state.get('marked_days', {}):
                state['extras'][day] = previous.get(day, [])
        revisions = {**official, **state['manual']}
        if change:
            if change.version != version:
                raise HTTPException(409, 'Updated on another device. Refresh before editing.')
            if change.action in ('activate', 'legacy'):
                active = change.action == 'activate'
            elif active and subjects:
                update(change, state, revisions, subjects, today)
            else:
                raise HTTPException(409, 'Select a verified II-II branch first.')
            # Only archive inactive sections. Current schedules already live at the top level.
            archives = state.setdefault('sections', {})
            extras = state.setdefault('section_extras', {})
            archives.pop(str(user['section_id']), None)
            extras.pop(str(user['section_id']), None)
            payload = (int(active), user['section_id'], json.dumps(state, separators=(',', ':')))
            if row:
                saved = conn.execute('''UPDATE semester_records SET active=?,section_id=?,records=?,
                    version=version+1 WHERE user_id=? AND term=? AND version=? RETURNING version''',
                    (*payload, *identity, version)).fetchone()
            else:
                saved = conn.execute('''INSERT INTO semester_records(user_id,term,active,section_id,records)
                    VALUES(?,?,?,?,?) ON CONFLICT(user_id,term) DO NOTHING RETURNING version''',
                    (*identity, *payload)).fetchone()
            if not saved:
                raise HTTPException(409, 'Concurrent change. Refresh before editing.')
            version = saved['version']
            revisions = {**official, **state['manual']}
    return dict(sectionInfo=info, sectionRevisions=official, markedDays=state.get('marked_days', {}), extras=state.get('extras', {}), term=TERM, branch=branch or user['branch'], section=label, active=active,
                version=version, subjects=subjects, revisions=revisions, today=today,
                holidays=state['holidays'], marks=state['marks'],
                summary=stats(state['marks'], state['holidays']))
