from fastapi import APIRouter, HTTPException, Depends, status
from pydantic import BaseModel, Field
from typing import List, Optional
from database import get_db
from auth import get_current_user
from routers.semester import BRANCHES
from routers.attendance_routes import invalidate_section_blocks_cache

router = APIRouter(prefix="/sections", tags=["Sections"])

class TimetableBlockItem(BaseModel):
    weekday: int = Field(..., ge=1, le=6, description="1=Mon..6=Sat")
    order_index: int = Field(..., ge=1)
    subject: str = Field(..., min_length=1, max_length=100)
    periods: int = Field(..., ge=1, le=10)

class CreateSectionRequest(BaseModel):
    branch: str = Field(..., min_length=1, max_length=50)
    section_label: str = Field(..., min_length=1, max_length=20)
    effective_from: Optional[str] = "2026-07-20"
    blocks: List[TimetableBlockItem]

class UpdateTimetableRequest(BaseModel):
    blocks: List[TimetableBlockItem]

@router.get("")
def list_sections():
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT s.id, s.branch, s.section_label, s.effective_from, 
                   COUNT(b.id) as block_count,
                   SUM(b.periods) as weekly_periods
            FROM sections s
            LEFT JOIN timetable_blocks b ON s.id = b.section_id
            GROUP BY s.id
            ORDER BY s.branch, s.section_label
            """
        )
        rows = cursor.fetchall()
        catalog = {
            branch: {label: {
                'room': data.get('sectionInfo', {}).get(label, {}).get('room'),
                'effective': min(revisions),
                'periods': sum(slot['periods'] for slot in revisions[max(revisions)] if slot['code'] != 'BREAK')
            } for label, revisions in data['sectionTimetables'].items() if revisions}
            for branch, data in BRANCHES.items()
            if data['curriculumStatus'] == 'verified_official_course_table' and data['sectionTimetables']
        }
        sections = [dict(row) for row in rows]
        known = {(row['branch'], row['section_label']) for row in sections}
        missing = [(branch, label, info['effective'])
                   for branch, labels in catalog.items() for label, info in labels.items()
                   if (branch, label) not in known]
        if missing:
            # Create only section identities. The 2-1 timetable stays in timetable_blocks.
            values = ','.join('(?,?,?)' for _ in missing)
            cursor.execute(
                f'INSERT INTO sections(branch,section_label,effective_from) VALUES {values} '
                'ON CONFLICT(branch,section_label) DO NOTHING',
                tuple(value for item in missing for value in item))
            cursor.execute('SELECT id, branch, section_label, effective_from FROM sections')
            for row in cursor.fetchall():
                if (row['branch'], row['section_label']) not in known:
                    sections.append(dict(row, block_count=0, weekly_periods=0))
            sections.sort(key=lambda row: (row['branch'], row['section_label']))
        return {"sections": sections, "semesterSections": catalog}

@router.get("/{section_id}/timetable")
def get_section_timetable(section_id: int):
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id, branch, section_label, effective_from FROM sections WHERE id = ?", (section_id,))
        section = cursor.fetchone()
        if not section:
            raise HTTPException(status_code=404, detail="Section not found")
            
        cursor.execute(
            """
            SELECT id, weekday, order_index, subject, periods
            FROM timetable_blocks
            WHERE section_id = ?
            ORDER BY weekday, order_index
            """,
            (section_id,)
        )
        blocks = cursor.fetchall()
        
        # Organize by weekday (1..6)
        timetable_by_day = {i: [] for i in range(1, 7)}
        for blk in blocks:
            w = blk["weekday"]
            if w in timetable_by_day:
                timetable_by_day[w].append(dict(blk))
                
        return {
            "section": dict(section),
            "blocks": [dict(b) for b in blocks],
            "timetable_by_day": timetable_by_day
        }

@router.post("/create")
def create_section(req: CreateSectionRequest, current_user: dict = Depends(get_current_user)):
    branch = req.branch.strip().upper()
    sec_label = req.section_label.strip().upper()
    
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM sections WHERE branch = ? AND section_label = ?", (branch, sec_label))
        existing = cursor.fetchone()
        if existing:
            raise HTTPException(
                status_code=400,
                detail=f"Section {branch} - {sec_label} already exists."
            )
            
        cursor.execute(
            "INSERT INTO sections (branch, section_label, effective_from) VALUES (?, ?, ?)",
            (branch, sec_label, req.effective_from or "2026-07-20")
        )
        section_id = cursor.lastrowid
        
        for blk in req.blocks:
            cursor.execute(
                """
                INSERT INTO timetable_blocks (section_id, weekday, order_index, subject, periods)
                VALUES (?, ?, ?, ?, ?)
                """,
                (section_id, blk.weekday, blk.order_index, blk.subject.strip(), blk.periods)
            )
            
        return {
            "status": "success",
            "section_id": section_id,
            "message": f"Section {branch} - {sec_label} created with {len(req.blocks)} blocks."
        }

@router.put("/{section_id}/timetable")
def update_section_timetable(section_id: int, req: UpdateTimetableRequest, current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_admin") and current_user.get("section_id") != section_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only update your own section's timetable."
        )

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM sections WHERE id = ?", (section_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Section not found")

        # Preserve existing block IDs for matching (weekday, order_index) slots so
        # historical daily_logs are not cascade-deleted on timetable edits.
        cursor.execute(
            "SELECT id, weekday, order_index FROM timetable_blocks WHERE section_id = ?",
            (section_id,)
        )
        existing_by_slot = {
            (row["weekday"], row["order_index"]): row["id"]
            for row in cursor.fetchall()
        }
        seen_slots = set()

        for blk in req.blocks:
            slot_key = (blk.weekday, blk.order_index)
            seen_slots.add(slot_key)
            clean_subject = blk.subject.strip()
            existing_id = existing_by_slot.get(slot_key)
            if existing_id is not None:
                cursor.execute(
                    """
                    UPDATE timetable_blocks
                    SET subject = ?, periods = ?
                    WHERE id = ? AND section_id = ?
                    """,
                    (clean_subject, blk.periods, existing_id, section_id)
                )
            else:
                cursor.execute(
                    """
                    INSERT INTO timetable_blocks (section_id, weekday, order_index, subject, periods)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (section_id, blk.weekday, blk.order_index, clean_subject, blk.periods)
                )

        removed_ids = [
            block_id for slot_key, block_id in existing_by_slot.items()
            if slot_key not in seen_slots
        ]
        for block_id in removed_ids:
            cursor.execute("DELETE FROM timetable_blocks WHERE id = ? AND section_id = ?", (block_id, section_id))

        invalidate_section_blocks_cache(section_id)
        return {"status": "success", "message": f"Timetable updated with {len(req.blocks)} blocks."}
