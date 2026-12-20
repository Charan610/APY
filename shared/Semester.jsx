import { useEffect, useState, useRef, useMemo } from 'react';
import './semester.css';

const days = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
const iso = (date) => date.toISOString().slice(0, 10);
function offset(day, count) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + count);
  return iso(date);
}
function weekAt(term, day) {
  const start = Object.keys(term.revisions)
    .sort()
    .filter((key) => key <= day)
    .at(-1);
  return term.revisions[start] || [];
}
function slotsAt(term, day) {
  if (term.holidays.includes(day)) return [];
  const weekday = (new Date(day).getUTCDay() + 6) % 7;
  return (
    term.markedDays?.[day] ||
    weekAt(term, day).filter((slot) => slot.day === weekday)
  ).concat(term.extras?.[day] || []);
}

function Planner({ term, save }) {
  const first = Object.keys(term.revisions).sort()[0];
  const initial = first > term.today ? first : term.today;
  const [start, setStart] = useState(initial);
  const [base, setBase] = useState(() => JSON.stringify(term.revisions));
  const current = useMemo(
    () => JSON.stringify(term.revisions),
    [term.revisions],
  );
  const [dirty, setDirty] = useState(false);
  const conflict = dirty && current !== base;
  const [slots, setSlots] = useState(() => weekAt(term, initial));
  const [day, setDay] = useState((new Date(initial).getUTCDay() + 6) % 7);
  useEffect(() => {
    if (!dirty && current !== base) {
      setSlots(weekAt(term, start));
      setBase(current);
    }
  }, [current, base, dirty, start, term]);
  const week = days.map((_, weekday) =>
    slots.reduce(
      (count, slot) =>
        count +
        (slot.day === weekday && slot.code !== 'BREAK' ? slot.periods : 0),
      0,
    ),
  );
  const total = week.reduce((sum, count) => sum + count, 0);
  function edit(next) {
    setSlots(next);
    setDirty(true);
  }
  const [code, setCode] = useState(term.subjects[0].courseCode);
  const [periods, setPeriods] = useState(1);
  const choose = (value, restore = false) => {
    setStart(value);
    if (restore) {
      setSlots(weekAt(term, value));
      setBase(current);
      setDirty(false);
    } else setDirty(true);
  };
  return (
    <section className="term-card">
      <h2>Weekly timetable</h2>
      <p>
        {term.branch} · Section {term.section} · {total}{' '}
        {total === 1 ? 'period' : 'periods'} per week
      </p>
      {conflict && (
        <p role="alert">
          The timetable changed on another device. Review your draft, then load
          the updated week before saving.
          <button onClick={() => choose(start, true)}>Load updated week</button>
        </p>
      )}
      <label>
        Effective from
        <input
          type="date"
          value={start}
          onChange={(e) => choose(e.target.value)}
        />
      </label>
      <div className="term-line">
        {Object.keys(term.revisions)
          .sort()
          .map((key) => (
            <button
              key={key}
              aria-pressed={start === key}
              onClick={() => choose(key, true)}
            >
              {key}
            </button>
          ))}
      </div>
      {term.sectionInfo && (
        <button
          onClick={() =>
            edit(weekAt({ revisions: term.sectionRevisions }, start))
          }
          disabled={!weekAt({ revisions: term.sectionRevisions }, start).length}
        >
          Load section timetable into editor
        </button>
      )}
      <div className="term-week" aria-label="Scheduled periods by day">
        {days.map((name, i) => (
          <button key={name} aria-pressed={day === i} onClick={() => setDay(i)}>
            {name.slice(0, 3)}
            <span aria-hidden="true">{week[i] || '–'}</span>
          </button>
        ))}
      </div>
      <h3>{days[day]}</h3>
      {!slots.some((slot) => slot.day === day) && (
        <p>Add classes and breaks in order.</p>
      )}
      {slots.map(
        (slot, i) =>
          slot.day === day && (
            <div className="term-line" key={i}>
              <strong>
                {term.subjects.find((s) => s.courseCode === slot.code)
                  ?.shortName || 'Break'}{' '}
                · {slot.periods}p
              </strong>
              <button onClick={() => edit(slots.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ),
      )}
      <label>
        Course
        <select value={code} onChange={(e) => setCode(e.target.value)}>
          {term.subjects.map((s) => (
            <option key={s.courseCode} value={s.courseCode}>
              {s.shortName} · {s.courseCode}
            </option>
          ))}
          <option value="BREAK">Break</option>
        </select>
      </label>
      <div className="term-line">
        <label>
          Periods
          <select
            value={periods}
            onChange={(e) => setPeriods(Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
        <button onClick={() => edit([...slots, { day, code, periods }])}>
          + Add to {days[day]}
        </button>
      </div>
      <button
        className="term-primary"
        disabled={!start || !total || conflict || !dirty}
        onClick={async () => {
          if (await save({ action: 'schedule', when: start, slots }))
            setDirty(false);
        }}
      >
        Save weekly timetable
      </button>
    </section>
  );
}

function Outlook({ term }) {
  const [target, setTarget] = useState(75);
  const [end, setEnd] = useState(offset(term.today, 7));
  const [course, setCourse] = useState('');
  const { attended, total } = course
    ? term.summary.courses[course] || { attended: 0, total: 0 }
    : term.summary;
  let periods = 0;
  const limit = offset(term.today, 365);
  const valid = end > term.today && end <= limit;
  if (valid) {
    for (let day = offset(term.today, 1); day <= end; day = offset(day, 1)) {
      for (const slot of slotsAt(term, day))
        if (slot.code !== 'BREAK' && (!course || course === slot.code))
          periods += slot.periods;
    }
  }
  const required = Math.max(
    0,
    Math.ceil(((total + periods) * target) / 100) - attended,
  );
  return (
    <section className="term-card">
      <h2>Plan for {target}%</h2>
      <label>
        Forecast for
        <select value={course} onChange={(e) => setCourse(e.target.value)}>
          <option value="">All courses</option>
          {term.subjects.map((s) => (
            <option key={s.courseCode} value={s.courseCode}>
              {s.shortName}
            </option>
          ))}
        </select>
      </label>
      <label>
        Attendance target
        <select
          value={target}
          onChange={(e) => setTarget(Number(e.target.value))}
        >
          {[65, 70, 75, 80, 85, 90, 95, 100].map((value) => (
            <option key={value} value={value}>
              {value}%
            </option>
          ))}
        </select>
      </label>
      <label>
        From tomorrow through
        <input
          type="date"
          min={offset(term.today, 1)}
          max={limit}
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </label>
      {!valid ? (
        <p>Choose a date in the next year.</p>
      ) : !periods ? (
        <p>No scheduled periods in this range.</p>
      ) : (
        <>
          <h3>
            {periods} scheduled {periods === 1 ? 'period' : 'periods'}
          </h3>
          <p>
            {required > periods
              ? target + '% is out of reach by this date.'
              : 'Attend at least ' +
                required +
                ' · You can miss ' +
                (periods - required)}
          </p>
          <p>
            Attend all →{' '}
            {(((attended + periods) * 100) / (total + periods)).toFixed(2)}%
          </p>
          <small>
            Based on marked attendance and your saved week. Check holidays and
            the semester end date.
          </small>
        </>
      )}
    </section>
  );
}

function SectionWeek({ term }) {
  const info = term.sectionInfo;
  const effective = Object.keys(term.sectionRevisions).sort().at(-1);
  const week = term.sectionRevisions[effective];
  const [weekday, setWeekday] = useState(
    new Date(term.today).getUTCDay() % 7 === 0
      ? 0
      : new Date(term.today).getUTCDay() - 1,
  );
  const blocks = [...week, ...info.activities].filter(
    (slot) => slot.day === weekday,
  );
  if (blocks.some((slot) => slot.start >= '13:30'))
    blocks.push({ start: '12:00', end: '13:30', label: 'Break' });
  blocks.sort((a, b) => a.start.localeCompare(b.start));
  return (
    <section className="term-card">
      <h2>
        {term.branch} {term.section} · {info.room}
      </h2>
      <p>
        Section timetable from {effective} ·{' '}
        {week.reduce((n, slot) => n + slot.periods, 0)} periods per week
      </p>
      <div className="term-week section-days">
        {days.slice(0, 6).map((name, i) => (
          <button
            key={name}
            aria-pressed={weekday === i}
            onClick={() => setWeekday(i)}
          >
            {name.slice(0, 3)}
          </button>
        ))}
      </div>
      <h3>{days[weekday]}</h3>
      {blocks.map((block) => {
        const course = term.subjects.find(
          (subject) => subject.courseCode === block.code,
        );
        return (
          <article className="section-block" key={block.start}>
            <time>
              {block.start}–{block.end}
            </time>
            <div>
              <strong>{course?.shortName || block.label}</strong>
              {course && (
                <small>
                  {course.kind === 'timetable_only' ? course.name : block.code}{' '}
                  · {block.periods}p
                </small>
              )}
              {block.room && <small>Room {block.room}</small>}
            </div>
          </article>
        );
      })}
      <small>
        PD counts as one period. H&amp;M, Sports and Counselling are shown
        separately from attendance.
      </small>
    </section>
  );
}

function Ledger({ term, tab, save }) {
  const [selectedDate, setDay] = useState(null);
  const day = selectedDate || term.today;
  const [extra, setExtra] = useState(term.subjects[0]?.courseCode);
  const [length, setLength] = useState(1);
  const holiday = term.holidays.includes(day);
  const classes = slotsAt(term, day);
  const lessons = classes.filter((slot) => slot.code !== 'BREAK');
  const marked = Object.keys(term.marks[day] || {}).length;
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(7);
  const history = useMemo(
    () =>
      Object.keys(term.marks)
        .filter((date) => Object.keys(term.marks[date]).length)
        .sort()
        .reverse(),
    [term.marks],
  );
  useEffect(() => {
    if (tab === 'timetable' || !Object.keys(term.revisions).length)
      setPlannerOpen(true);
  }, [tab, term.revisions]);
  const summary = term.summary;
  const ready = Object.keys(term.revisions).length > 0;
  if (!term.subjects.length)
    return (
      <p>
        Curriculum unavailable for {term.branch}. Check your branch in Settings.
      </p>
    );
  return (
    <>
      <section className="term-hero">
        <small>
          {term.branch} / {term.section} &nbsp; · &nbsp; R23 &nbsp; / &nbsp;
          2026–27
        </small>
        <h2>{summary.total ? summary.percentage + '%' : 'Fresh start'}</h2>
        <p>
          {summary.attended} of {summary.total} periods attended
        </p>
        {summary.total > 0 && (
          <strong>
            {summary.is_below_threshold
              ? 'Attend the next ' +
                summary.must_attend_next +
                ' periods to reach 75%'
              : summary.safe_to_miss + ' periods safe to miss at 75%'}
          </strong>
        )}
      </section>
      {!ready && (
        <p>
          Set up your timetable to start marking attendance and unlock
          forecasts.
        </p>
      )}
      {term.sectionInfo && tab === 'timetable' && <SectionWeek term={term} />}
      {(plannerOpen || !ready || tab === 'timetable') && (
        <div hidden={ready && tab !== 'timetable'}>
          {term.sectionInfo ? (
            <details className="section-editor">
              <summary>Customize my timetable</summary>
              <Planner term={term} save={save} />
            </details>
          ) : (
            <Planner term={term} save={save} />
          )}
        </div>
      )}
      {ready && tab === 'forecast' && <Outlook term={term} />}
      {ready && (tab === 'today' || tab === 'timetable') && (
        <section className="term-card">
          <h2>Class register</h2>
          {term.sectionInfo && (
            <p>
              {term.branch} {term.section} · Room {term.sectionInfo.room}
            </p>
          )}
          {day < Object.keys(term.revisions).sort()[0] && (
            <button
              onClick={() => setDay(Object.keys(term.revisions).sort()[0])}
            >
              View first day · {Object.keys(term.revisions).sort()[0]}
            </button>
          )}
          <div className="term-line term-date">
            <button
              aria-label="Previous day"
              onClick={() => setDay(offset(day, -1))}
            >
              ‹
            </button>
            <strong>{days[(new Date(day).getUTCDay() + 6) % 7]}</strong>
            <button disabled={day === term.today} onClick={() => setDay(null)}>
              Today
            </button>
            <button
              aria-label="Next day"
              onClick={() => setDay(offset(day, 1))}
            >
              ›
            </button>
          </div>
          {day <= term.today && lessons.length > 0 && (
            <div className="term-progress">
              <span>
                {marked} of {lessons.length} classes marked
              </span>
              <progress
                aria-label="Classes marked"
                value={marked}
                max={lessons.length}
              />
            </div>
          )}
          <div className="term-line">
            <input
              aria-label="Register date"
              type="date"
              value={day}
              onChange={(e) => e.target.value && setDay(e.target.value)}
            />
            <button
              onClick={() =>
                save({ action: 'holiday', when: day, holiday: !holiday })
              }
            >
              {holiday ? 'Undo holiday' : 'Mark holiday'}
            </button>
          </div>
          {holiday ? (
            <p>Holiday · Attendance paused</p>
          ) : (
            !classes.length && <p>No classes scheduled.</p>
          )}
          {classes.map((slot, i) => (
            <article key={i}>
              <strong>
                {term.subjects.find((s) => s.courseCode === slot.code)
                  ?.shortName || 'Break'}{' '}
                · {slot.periods}p
              </strong>
              {slot.start && (
                <small className="slot-time">
                  {slot.start}–{slot.end}
                  {slot.room && ' · Room ' + slot.room}
                </small>
              )}
              {slot.code !== 'BREAK' && day <= term.today && (
                <div className="term-line">
                  {['present', 'absent', 'cancelled', 'clear'].map((status) => (
                    <button
                      key={status}
                      disabled={
                        status === 'clear'
                          ? !term.marks[day]?.[i]
                          : term.marks[day]?.[i]?.status === status
                      }
                      data-mark={status}
                      aria-pressed={term.marks[day]?.[i]?.status === status}
                      onClick={() =>
                        save({ action: 'mark', when: day, index: i, status })
                      }
                    >
                      {status}
                    </button>
                  ))}
                </div>
              )}
            </article>
          ))}
          {!holiday && weekAt(term, day).length > 0 && (
            <details>
              <summary>Extra classes</summary>
              <label>
                Additional course
                <select
                  value={extra}
                  onChange={(e) => setExtra(e.target.value)}
                >
                  {term.subjects.map((s) => (
                    <option key={s.courseCode} value={s.courseCode}>
                      {s.shortName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Periods
                <select
                  value={length}
                  onChange={(e) => setLength(Number(e.target.value))}
                >
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i}>{i + 1}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() =>
                  save({
                    action: 'extra',
                    when: day,
                    slots: [{ day: 0, code: extra, periods: length }],
                  })
                }
              >
                Add extra class
              </button>
              {!!term.extras?.[day]?.length && (
                <button
                  onClick={() => save({ action: 'remove_extra', when: day })}
                >
                  Remove last extra
                </button>
              )}
            </details>
          )}
        </section>
      )}
      {tab === 'dashboard' && (
        <section className="term-card">
          <h2>Attendance history</h2>
          {history.slice(0, historyLimit).map((date) => (
            <article key={date}>
              <strong>
                {date}
                {term.holidays.includes(date) ? ' · Holiday' : ''}
              </strong>
              {Object.values(term.marks[date]).map((entry, i) => (
                <p key={i}>
                  {term.subjects.find((s) => s.courseCode === entry.code)
                    ?.shortName || entry.code}{' '}
                  · {entry.periods}p · {entry.status}
                </p>
              ))}
            </article>
          ))}
          {!history.length && <p>No classes marked yet.</p>}
          {history.length > historyLimit && (
            <button onClick={() => setHistoryLimit(historyLimit + 14)}>
              Show older days
            </button>
          )}
        </section>
      )}
      {(tab === 'dashboard' || tab === 'timetable' || !ready) && (
        <section className="term-card">
          <h2>
            Courses · {term.subjects.reduce((n, s) => n + s.credits, 0)} credits
          </h2>
          {term.subjects.map((s) => {
            const row = summary.courses[s.courseCode];
            return (
              <article key={s.courseCode}>
                <strong>{s.name}</strong>
                <p>
                  {s.kind === 'timetable_only'
                    ? 'Timetable activity'
                    : s.courseCode}{' '}
                  ·{' '}
                  {s.credits
                    ? s.credits + ' cr'
                    : s.kind === 'timetable_only'
                      ? 'Non-credit'
                      : 'Mandatory · non-credit'}
                </p>
                {row && (
                  <b>
                    {row.attended}/{row.total} ·{' '}
                    {((100 * row.attended) / row.total).toFixed(2)}%
                  </b>
                )}
              </article>
            );
          })}
        </section>
      )}
    </>
  );
}

export default function Semester({ account, api, tab, children, onTerm }) {
  const [term, setTerm] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const loading = useRef(false);
  const lastRead = useRef(0);
  async function load(change) {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      let data = await api.semester(
        change && { ...change, version: term.version },
      );
      if (!data.term) throw new Error('Semester service unavailable');
      let startTerm;
      try {
        startTerm = sessionStorage.getItem('apy_start_term');
      } catch {}
      if (account && startTerm === account) {
        if (!data.version)
          data = await api.semester({ action: 'activate', version: 0 });
        try {
          sessionStorage.removeItem('apy_start_term');
        } catch {}
      }
      lastRead.current = Date.now();
      setTerm(data);
      if (change?.action === 'schedule') setSaved(true);
      onTerm(data.active ? data.summary : null);
      return true;
    } catch (err) {
      setError(err.message);
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    load();
    const refresh = () => {
      if (!document.hidden && Date.now() - lastRead.current > 15000) load();
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  return (
    <>
      {saved && <p role="status">Timetable saved.</p>}
      {error && (
        <div role="alert" className="term-card">
          {error} <button onClick={() => load()}>Refresh</button>
        </div>
      )}
      {term && (
        <fieldset className="term-shell" disabled={busy}>
          <div className="term-line term-switch">
            <strong>II B.Tech</strong>
            <button
              aria-pressed={!term.active}
              onClick={() => !term.active || load({ action: 'legacy' })}
            >
              2-1
            </button>
            <button
              aria-pressed={term.active}
              onClick={() => term.active || load({ action: 'activate' })}
            >
              2-2
            </button>
            <button onClick={() => load()}>{busy ? 'Syncing…' : 'Sync'}</button>
          </div>
          {term.active && <Ledger term={term} tab={tab} save={load} />}
        </fieldset>
      )}
      {term && !term.active && children}
      {!term && !error && <p>Loading semester…</p>}
      {!term && error && (
        <details>
          <summary>Open 2-1 records</summary>
          {children}
        </details>
      )}
    </>
  );
}
