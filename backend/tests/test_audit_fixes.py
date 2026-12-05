"""Regression tests for math precision, forecast non-double-counting, section edit safety, and admin stats SQL."""
import os
from datetime import timedelta

os.environ.setdefault("VERCEL", "1")

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import database
from auth import get_current_admin_user, get_current_user
from routers.admin_routes import router as admin_router
from routers.attendance_routes import calculate_bunk_stats, get_today_ist, router as attendance_router
from routers.section_routes import router as section_router


@pytest.fixture
def isolated_api(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "attendance.db"))
    monkeypatch.setattr(database, "TURSO_DATABASE_URL", "")
    monkeypatch.setattr(database, "TURSO_AUTH_TOKEN", "")
    monkeypatch.setattr(database, "_local_schema_initialized", True)
    monkeypatch.setattr(database, "_extra_classes_schema_initialized", False)
    monkeypatch.setattr(database, "_notification_delivery_schema_initialized", False)
    database.init_db()

    today = get_today_ist()
    # Find a non-Sunday date within today..today+1 for FAT tests
    target = today if today.weekday() != 6 else today + timedelta(days=1)
    db_weekday = (target.weekday() + 1) % 7

    with database.get_db() as conn:
        conn.execute("INSERT INTO sections (id, branch, section_label, effective_from) VALUES (1, 'CSE', 'A', '2026-01-01')")
        conn.execute("INSERT INTO sections (id, branch, section_label, effective_from) VALUES (2, 'CSE', 'B', '2026-01-01')")
        conn.execute(
            "INSERT INTO users (id, register_number, pin_hash, section_id, baseline_attended, baseline_total, baseline_date) "
            "VALUES (1, 'TEST1', 'unused', 1, 75, 100, '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO timetable_blocks (id, section_id, weekday, order_index, subject, periods) "
            "VALUES (10, 1, ?, 1, 'DBMS', 2)",
            (db_weekday,),
        )
        conn.execute(
            "INSERT INTO timetable_blocks (id, section_id, weekday, order_index, subject, periods) "
            "VALUES (11, 1, ?, 2, 'OOPJ', 2)",
            (db_weekday,),
        )
        conn.execute("INSERT INTO login_sessions (user_id, platform, token_hash) VALUES (1, 'web', 'h1')")
        conn.execute("INSERT INTO login_sessions (user_id, platform, token_hash) VALUES (1, 'android', 'h2')")

    user_state = {
        "id": 1,
        "register_number": "TEST1",
        "section_id": 1,
        "baseline_attended": 75,
        "baseline_total": 100,
        "baseline_date": "2026-01-01",
        "is_admin": False,
    }
    app = FastAPI()
    app.include_router(attendance_router, prefix="/api")
    app.include_router(section_router, prefix="/api")
    app.include_router(admin_router, prefix="/api")
    app.dependency_overrides[get_current_user] = lambda: user_state
    app.dependency_overrides[get_current_admin_user] = lambda: {**user_state, "is_admin": True}

    with TestClient(app) as client:
        yield client, user_state, target.isoformat(), db_weekday


def test_bunk_stats_exact_integer_threshold():
    # 15000 / 20001 = 74.99625% -> rounds to 75.00, yet strictly < 75%
    stats = calculate_bunk_stats(15000, 20001)
    assert stats["is_below_threshold"] is True
    assert stats["must_attend_next"] == 3
    assert stats["safe_to_miss"] == 0


def test_target_calculator_100_unreachable_and_exact_integers(isolated_api):
    client, user_state, _, _ = isolated_api
    # 75/100 -> 100% unreachable
    res_100 = client.get("/api/attendance/target-calculator?target_percentage=100")
    assert res_100.status_code == 200
    assert res_100.json()["status"] == "unreachable"

    # 11/14 -> 85% needs exactly 6 periods (17/20), not float-inflated 7
    with database.get_db() as conn:
        conn.execute("UPDATE users SET baseline_attended = 11, baseline_total = 14 WHERE id = 1")
    user_state["baseline_attended"] = 11
    user_state["baseline_total"] = 14
    res_85 = client.get("/api/attendance/target-calculator?target_percentage=85")
    assert res_85.status_code == 200
    assert res_85.json()["periods_needed"] == 6


def test_forecast_does_not_double_count_marked_regular_logs(isolated_api):
    client, _, target_str, _ = isolated_api
    # Mark block 10 (DBMS, 2 periods) present on target_str -> overall becomes 77/102
    mark = client.post(
        "/api/attendance/mark",
        json={"log_date": target_str, "entries": [{"block_id": 10, "status": "present"}]},
    )
    assert mark.status_code == 200
    assert mark.json()["summary"]["overall"]["attended"] == 77
    assert mark.json()["summary"]["overall"]["total"] == 102

    fc = client.get(f"/api/attendance/forecast?target_date={target_str}")
    assert fc.status_code == 200
    data = fc.json()
    dbms_block = next(b for b in data["blocks"] if b["block_id"] == 10)
    # Replacing DBMS (2p) from present back to present stays 77/102 (75.49%), absent becomes 75/102 (73.53%)
    assert dbms_block["overall_if_present"] == 75.49
    assert dbms_block["overall_if_absent"] == 73.53
    # Day summary across DBMS(2p) + OOPJ(2p) from 75/100 baseline: best=79/104 (75.96%), worst=75/104 (72.12%)
    assert data["day_summary"]["best_overall_pct"] == 75.96
    assert data["day_summary"]["worst_overall_pct"] == 72.12


def test_section_timetable_edit_authorization_and_log_preservation(isolated_api):
    client, _, target_str, db_weekday = isolated_api
    # Non-member non-admin cannot edit section 2
    forbidden = client.put("/api/sections/2/timetable", json={"blocks": []})
    assert forbidden.status_code == 403

    # Mark block 10 on section 1
    mark = client.post(
        "/api/attendance/mark",
        json={"log_date": target_str, "entries": [{"block_id": 10, "status": "present"}]},
    )
    assert mark.status_code == 200

    # Edit section 1 timetable in-place (keeping slot (db_weekday, 1) and adding (db_weekday, 3))
    upd = client.put(
        "/api/sections/1/timetable",
        json={
            "blocks": [
                {"weekday": db_weekday, "order_index": 1, "subject": "DBMS", "periods": 2},
                {"weekday": db_weekday, "order_index": 2, "subject": "OOPJ", "periods": 2},
                {"weekday": db_weekday, "order_index": 3, "subject": "DLCO", "periods": 2},
            ]
        },
    )
    assert upd.status_code == 200

    # Existing daily_log for block 10 must survive!
    logs = client.get(f"/api/attendance/logs?start_date={target_str}&end_date={target_str}").json()
    assert len(logs["logs"]) == 1
    assert logs["logs"][0]["block_id"] == 10


def test_admin_platform_stats_dual_users_query(isolated_api):
    client, _, _, _ = isolated_api
    res = client.get("/api/admin/platform-stats")
    assert res.status_code == 200
    body = res.json()
    assert body["unique_users"]["dual_count"] == 1
    assert body["dual_students"][0]["register_number"] == "TEST1"
