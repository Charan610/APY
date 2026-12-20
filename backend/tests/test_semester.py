import json
import os
import re
from datetime import date

os.environ.setdefault('VERCEL', '1')
import pytest
from fastapi.testclient import TestClient
import database
from main import app
from routers import semester


@pytest.mark.parametrize('key', semester.BRANCHES)
def test_courses(key):
    branch = semester.BRANCHES[key]
    courses = branch['subjects']
    assert branch['curriculumStatus'] == 'verified_official_course_table'
    assert sum(s['credits'] for s in courses) == 21
    assert sum(s['weeklyInstructionalHours'] for s in courses) == branch['weeklyInstructionalHours']
    assert len({s['courseCode'] for s in courses}) == len(courses)
    for course in courses:
        assert re.fullmatch(r'B23[A-Z]{2}22\d{2}', course['courseCode'])
        assert course['mandatoryNonCredit'] == (course['credits'] == 0)
    for alias in branch['aliases']:
        assert semester.ALIASES[alias] == key


def test_transition(tmp_path, monkeypatch):
    monkeypatch.setattr(database, 'DB_PATH', str(tmp_path / 'fixture.db'))
    monkeypatch.setattr(database, 'is_turso_configured', lambda: False)
    monkeypatch.setattr(database, '_local_schema_initialized', True)
    monkeypatch.setattr(database, '_extra_classes_schema_initialized', False)
    monkeypatch.setattr(database, '_notification_delivery_schema_initialized', False, raising=False)
    monkeypatch.setattr(semester, 'get_today_ist', lambda: date(2027, 1, 4))
    database.init_db()
    client = TestClient(app)
    registered = client.post('/api/auth/register', json=dict(
        register_number='TEST2026SRKR', pin='5839', custom_branch='CSG',
        custom_section_label='A', baseline_attended=6, baseline_total=8,
        baseline_date='2026-09-01', dpdp_consent=True))
    assert registered.is_success, registered.text
    client.headers['Authorization'] = 'Bearer ' + registered.json()['token']
    with database.get_db() as db:
        db.execute("INSERT INTO timetable_blocks VALUES(1,1,1,1,'Old',2)")
        db.execute("INSERT INTO daily_logs(user_id,log_date,block_id,status) VALUES(1,'2026-09-07',1,'present')")
    url = '/api/semester'
    old = client.get('/api/attendance/summary').json()
    assert old['overall']['total'] == 10
    assert client.get(url).json()['branch'] == 'CSD'

    def change(action, version, expected=200, **fields):
        response = client.post(url, json=dict(action=action, version=version, **fields))
        assert response.status_code == expected, response.text
        return response.json()

    fresh = change('activate', 0)
    assert fresh['revisions'] == {} and fresh['summary']['total'] == 0
    day = '2027-01-04'
    change('mark', 1, 422, when=day)
    change('schedule', 1, 422, when=day, slots=[dict(day=0, code='OLD', periods=2)])
    slots = [dict(day=0, code=code, periods=n) for code,n in
             [('B23CD2202',3), ('BREAK',1), ('B23MC2201',1)]]
    change('schedule', 1, slots=slots, when=day)
    change('mark', 2, when=day, status='present')
    change('mark', 2, 409, when=day, status='absent')
    change('mark', 3, 422, index=1, when=day)
    result = change('mark', 3, index=2, when=day, status='absent')
    assert result['summary']['percentage'] == 75
    change('schedule', 4, 409, slots=slots[:1], when=day)
    assert change('holiday', 4, when=day)['summary']['total'] == 0
    change('holiday', 5, when=day, holiday=False)
    change('legacy', 6)
    assert client.get('/api/attendance/summary').json() == old
    assert change('activate', 7)['summary']['total'] == 4
    assert change('activate', 8)['summary']['attended'] == 3
    change('extra', 9, when=day, slots=slots[:1])
    assert change('mark', 10, when=day, index=3, status='present')['summary']['total'] == 7
    change('remove_extra', 11, 409, when=day)
    change('mark', 11, when=day, index=3, status='clear')
    change('remove_extra', 12, when=day)
    revised = change('schedule', 13, when='2027-01-11', slots=slots[:1])
    assert revised['summary']['total'] == 4
    assert len(revised['revisions']) == 2
    # Existing builds duplicated the current schedule in the section archive.
    with database.get_db() as db:
        stored = json.loads(db.execute('SELECT records FROM semester_records').fetchone()[0])
        assert '1' not in stored['sections']
        stored['sections']['1'] = stored['manual']
        db.execute('UPDATE semester_records SET records=?', (json.dumps(stored),))
        db.execute("INSERT INTO sections VALUES(2,'CSG','B','2027-01-01',CURRENT_TIMESTAMP)")
    student = dict(id=1, section_id=2, branch='CSG', section_label='B')
    transferred = semester.ledger(student, semester.Change(action='activate', version=14))
    assert not transferred['revisions']
    assert transferred['summary'] == revised['summary']
    restored = semester.ledger({**student, 'section_id': 1, 'section_label':'A'},
                               semester.Change(action='activate', version=15))
    assert restored['revisions'] == revised['revisions']
    assert restored['marks'] == revised['marks']


def test_official_alias_and_threshold():
    subjects = semester.BRANCHES['CSE']['subjects']
    slots = semester.normalize([semester.Slot(day=0, code='os lab', periods=3)], subjects)
    assert slots[0]['code'] == 'B23CS2204'
    assert semester.calculate_bunk_stats(9, 10)['safe_to_miss'] == 2
    assert semester.calculate_bunk_stats(7, 10)['must_attend_next'] == 2


@pytest.mark.parametrize('branch,section,totals', [
    ('CSE','A',[8,8,6,6,6,4]), ('CSE','B',[8,8,6,6,6,4]),
    ('CSE','C',[8,6,6,8,6,4]), ('CSE','D',[6,8,6,8,6,4]),
    ('CSE','E',[6,8,6,8,6,4]), ('AIML','A',[7,8,6,8,6,4]),
    ('AIML','B',[8,8,6,7,6,4]), ('AIML','C',[8,8,6,7,6,4]),
    ('AIML','D',[8,7,6,8,6,4]), ('CIC','A',[8,6,6,8,6,4]),
])
def test_december_section_schedule(branch, section, totals):
    data = semester.BRANCHES[branch]
    revisions = data['sectionTimetables'][section]
    assert not semester.day_slots(revisions, date(2026,12,20))
    codes = {s['courseCode'] for s in data['subjects']}
    week = revisions['2026-12-21']
    assert {s['code'] for s in week} == codes | {'PD'}
    activities = data['sectionInfo'][section]['activities']
    sports = [slot['day'] for slot in activities if slot['label'] == 'Sports']
    assert sports == [0,1,2]
    assert [slot['day'] for slot in activities if slot['label'] == 'Counselling'] == [3,4]
    for i, total in enumerate(totals):
        slots = semester.day_slots(revisions, date(2026,12,21+i))
        assert sum(s['periods'] for s in slots) == total
        assert all(a['end'] <= b['start'] for a,b in zip(slots,slots[1:]))
        for slot in slots:
            start, end = [sum(x*y for x,y in zip(map(int,slot[k].split(':')), (60,1))) for k in ('start','end')]
            assert end-start == slot['periods']*45
            assert end <= 720 or start >= 810


def test_section_catalog_and_ledger(tmp_path,monkeypatch):
    monkeypatch.setattr(database,'DB_PATH',str(tmp_path/'schedule.db'))
    monkeypatch.setattr(database,'is_turso_configured',lambda:False)
    monkeypatch.setattr(database,'_local_schema_initialized',True)
    database.init_db()
    client=TestClient(app)
    catalog=client.get('/api/sections').json()
    assert len(catalog['sections']) == 10
    assert catalog['semesterSections']['AIML']['C']['room']=='W-104'
    assert len(client.get('/api/sections').json()['sections']) == 10
    row=next(s for s in catalog['sections'] if s['branch']=='AIML' and s['section_label']=='C')
    assert not client.get(f"/api/sections/{row['id']}/timetable").json()['blocks']
    register=client.post('/api/auth/register',json=dict(register_number='TESTAIMLC',pin='5891',section_id=row['id'],dpdp_consent=True))
    client.headers['Authorization']='Bearer '+register.json()['token']
    term=client.post('/api/semester',json=dict(action='activate',version=0)).json()
    assert term['sectionInfo']['room']=='W-104'
    assert semester.day_slots(term['revisions'],date(2026,12,22))[-1]['room']=='C-402'
    assert term['summary']['total']==0
