import React, { useState, useEffect } from 'react';
import { api, setAuthToken, setStoredUser } from '../api';
import TimetableBuilder from './TimetableBuilder';
import { User, Lock, BookOpen, AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import BrandLogo from './BrandLogo';

export default function AuthModal({ onAuthSuccess }) {
  const DEFAULT_SECTIONS = [
    { id: 1, branch: 'CSE', section_label: 'A', weekly_periods: 34 },
    { id: 2, branch: 'CSE', section_label: 'B', weekly_periods: 34 },
    { id: 3, branch: 'CSE', section_label: 'C', weekly_periods: 34 },
    { id: 4, branch: 'CSE', section_label: 'D', weekly_periods: 34 },
    { id: 5, branch: 'CSE', section_label: 'E', weekly_periods: 34 }
  ];

  const [catalog, setCatalog] = useState({});
  const [second, setSecond] = useState(true);
  const [mode, setMode] = useState('login');
  const [sections, setSections] = useState(DEFAULT_SECTIONS);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Form State
  const [regNo, setRegNo] = useState('');
  const [pin, setPin] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('1');

  // Custom section onboarding
  const [isCustomSection, setIsCustomSection] = useState(false);
  const [customBranch, setCustomBranch] = useState('CSE');
  const [customSectionLabel, setCustomSectionLabel] = useState('');
  const [customBlocks, setCustomBlocks] = useState([]);

  // Baseline
  const [baselineAttended, setBaselineAttended] = useState('');
  const [baselineTotal, setBaselineTotal] = useState('');
  const [baselineDate, setBaselineDate] = useState('2026-08-24');

  // DPDP Act 2023 Explicit Consent
  const [dpdpConsent, setDpdpConsent] = useState(false);

  useEffect(() => {
    loadSections();
  }, []);

  const loadSections = async () => {
    try {
      const data = await api.getSections();
      setCatalog(data.semesterSections || {});
      if (data.sections && data.sections.length > 0) {
        setSections(data.sections);
      }
    } catch (err) {
      console.error('API sections notice:', err);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    if (!regNo.trim() || !pin.trim()) {
      setError('Please enter register number and PIN.');
      return;
    }

    setLoading(true);
    try {
      const data = await api.login({
        register_number: regNo.trim(),
        pin: pin.trim()
      });
      setAuthToken(data.token);
      setStoredUser(data.user);
      onAuthSuccess(data.user);
    } catch (err) {
      setError(err.message || 'Login failed. Please check register number / PIN.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError('');

    if (!regNo.trim()) {
      setError('Please enter your register number.');
      return;
    }
    if (!pin.trim() || pin.length < 4 || pin.length > 6 || !/^\d+$/.test(pin)) {
      setError('PIN must be 4 to 6 digits.');
      return;
    }

    if (isCustomSection) {
      if (!customBranch.trim() || !customSectionLabel.trim()) {
        setError('Please enter branch and section label.');
        return;
      }
      if (!second && customBlocks.length === 0) {
        setError('Please configure timetable blocks for your custom section.');
        return;
      }
    } else if (!selectedSectionId) {
      setError('Please pick a section.');
      return;
    }

    const bAtt = parseInt(baselineAttended) || 0;
    const bTot = parseInt(baselineTotal) || 0;
    if (!second && bTot < bAtt) {
      setError('Baseline total cannot be less than attended.');
      return;
    }

    if (!dpdpConsent) {
      setError('You must agree to the DPDP Act 2023 consent notice to create an account.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        register_number: regNo.trim(),
        pin: pin.trim(),
        dpdp_consent: true,
        baseline_attended: bAtt,
        baseline_total: bTot,
        baseline_date: bTot > 0 ? baselineDate : null
      };

      if (isCustomSection) {
        payload.custom_branch = customBranch.trim().toUpperCase();
        payload.custom_section_label = customSectionLabel.trim().toUpperCase();
        if (!second) payload.custom_blocks = customBlocks;
        else if (catalog[payload.custom_branch]?.[payload.custom_section_label]) {
          payload.custom_effective_from = catalog[payload.custom_branch][payload.custom_section_label].effective;
        }
      } else {
        payload.section_id = parseInt(selectedSectionId);
      }

      if (second) Object.assign(payload, {baseline_attended:0, baseline_total:0, baseline_date:null});
      const data = await api.register(payload);
      if (second) {
        try { sessionStorage.setItem('apy_start_term', data.user.register_number); } catch {}
      }
      setAuthToken(data.token);
      setStoredUser(data.user);
      onAuthSuccess(data.user);
    } catch (err) {
      setError(err.message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-dialog" style={{ maxWidth: isCustomSection && mode === 'register' ? '640px' : '440px' }}>
        {/* Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <div style={{ margin: '0 auto 0.75rem', display: 'flex', justifyContent: 'center' }}>
            <BrandLogo size={56} />
          </div>
          <h2 className="heading-ledger font-serif" style={{ fontSize: '1.45rem' }}>
            <span style={{ color: '#c5a059' }}>ATT</span> <span style={{ color: 'var(--brand-forest)' }}>PER Y</span>
          </h2>
          <p style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', fontFamily: 'var(--font-mono)', marginTop: '0.15rem' }}>
            Academic Ledger & Bunk Forecaster
          </p>
        </div>

        {/* Mode Switcher */}
        <div style={{ display: 'flex', background: 'var(--surface-alt)', padding: '3px', borderRadius: 'var(--radius-md)', marginBottom: '1.25rem', border: '1px solid var(--rule)' }}>
          <button
            type="button"
            className={`btn ${mode === 'login' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1, border: 'none', padding: '0.45rem' }}
            onClick={() => { setMode('login'); setError(''); }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`btn ${mode === 'register' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1, border: 'none', padding: '0.45rem' }}
            onClick={() => { setMode('register'); setError(''); }}
          >
            New Student
          </button>
        </div>

        {error && (
          <div className="alert-callout error">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLogin}>
            <div className="form-field">
              <label className="form-label">College Register Number</label>
              <input
                type="text"
                className="form-control mono"
                placeholder="e.g. 23B91A05C0"
                value={regNo}
                onChange={(e) => setRegNo(e.target.value.toUpperCase())}
                autoFocus
                required
              />
              <div style={{ fontSize: '0.725rem', color: 'var(--ink-soft)', marginTop: '0.25rem' }}>
                Tester seed: <strong>23B91A05C0</strong> (PIN: 1234)
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">Security PIN (4–6 Digits)</label>
              <input
                type="password"
                className="form-control mono"
                placeholder="••••"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '0.5rem' }} disabled={loading}>
              {loading ? 'Authenticating...' : 'Access ATT PER Y'}
            </button>

            {/* Administrator Portal Notice & Quick Fill */}
            <div style={{
              marginTop: '1rem',
              padding: '0.65rem 0.85rem',
              background: 'var(--accent-gold-bg, rgba(217, 119, 6, 0.08))',
              border: '1px solid var(--accent-gold, #d97706)',
              borderRadius: 'var(--radius-md)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <ShieldCheck size={18} color="var(--accent-gold, #d97706)" />
                <div style={{ fontSize: '0.75rem', color: 'var(--ink)' }}>
                  <div style={{ fontWeight: 700 }}>Administrator Portal</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--ink-soft)' }}>Student PIN resets & live app adoption</div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{
                  fontSize: '0.72rem',
                  padding: '0.25rem 0.55rem',
                  borderColor: 'var(--accent-gold, #d97706)',
                  color: 'var(--accent-gold, #d97706)',
                  fontWeight: 600,
                  whiteSpace: 'nowrap'
                }}
                onClick={() => {
                  setRegNo('23B91A05C0');
                  setPin('1234');
                  setError('');
                }}
              >
                Fill Admin PIN
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleRegister}>
            <div className="form-field">
              <label className="form-label">College Register Number</label>
              <input
                type="text"
                className="form-control mono"
                placeholder="e.g. 23B91A0501"
                value={regNo}
                onChange={(e) => setRegNo(e.target.value.toUpperCase())}
                required
              />
            </div>

            <div className="form-field">
              <label className="form-label">Set 4–6 Digit PIN</label>
              <input
                type="password"
                className="form-control mono"
                placeholder="4 to 6 digits"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
              />
            </div>

            <label className="form-label">Semester
              <select className="form-control" value={second ? '2-2' : '2-1'} onChange={e => setSecond(e.target.value === '2-2')}>
                <option>2-2</option><option>2-1</option>
              </select>
            </label>
            <div className="form-field">
              <label className="form-label">Branch</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.35rem', marginBottom: '0.65rem' }}>
                {['CSE','CSD','AIML','AIDS','IT','ECE','EEE','ME','CE','CSIT','CSBS','CIC'].map((b) => (
                  <button
                    key={b}
                    type="button"
                    className={`btn ${customBranch === b ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                    style={{ padding: '0.4rem 0.2rem', fontSize: '0.75rem' }}
                    onClick={() => {
                      setCustomBranch(b);
                      setCustomSectionLabel('');
                      setCustomBlocks([]);
                      if (b === 'CSE') {
                        setIsCustomSection(false);
                      } else {
                        setIsCustomSection(true);
                      }
                    }}
                  >
                    {b}
                  </button>
                ))}
              </div>

              {customBranch === 'CSE' && !isCustomSection ? (
                <div>
                  <label className="form-label">CSE Section</label>
                  <select
                    className="form-control mono"
                    value={selectedSectionId}
                    onChange={(e) => setSelectedSectionId(e.target.value)}
                  >
                    {sections.filter(s => s.branch === 'CSE').map((s) => (
                      <option key={s.id} value={s.id}>
                        CSE — Section {s.section_label} {second ? catalog.CSE?.[s.section_label]?.room : '(' + s.weekly_periods + ' periods/wk)'}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.3rem' }}>
                    <button
                      type="button"
                      style={{ background: 'none', border: 'none', color: 'var(--ink)', fontSize: '0.725rem', cursor: 'pointer', textDecoration: 'underline' }}
                      onClick={() => setIsCustomSection(true)}
                    >
                      + Custom CSE Section
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ background: 'var(--surface-alt)', border: '1px solid var(--rule)', padding: '0.85rem', borderRadius: 'var(--radius-md)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    <div>
                      <label className="form-label">Branch Name</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. AIDS, ECE"
                        value={customBranch}
                        onChange={(e) => setCustomBranch(e.target.value.toUpperCase())}
                      />
                    </div>
                    <div>
                      <label className="form-label">Section Name / Letter</label>
                      {second && catalog[customBranch] && <div className="term-line">
                        {Object.entries(catalog[customBranch]).map(([label, info]) => (
                          <button type="button" key={label} className={customSectionLabel === label ? 'btn btn-primary' : 'btn btn-secondary'}
                            onClick={() => setCustomSectionLabel(label)}>{label} · {info.room}</button>
                        ))}
                      </div>}
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. A, B, 1"
                        value={customSectionLabel}
                        onChange={(e) => setCustomSectionLabel(e.target.value.toUpperCase())}
                        required
                      />
                    </div>
                  </div>

                  {second && customSectionLabel && <p>
                    {catalog[customBranch]?.[customSectionLabel.trim()]
                      ? 'Section timetable will load automatically.'
                      : 'Set up your own week after registration.'}
                  </p>}
                  {!second && <><div style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', marginBottom: '0.65rem' }}>
                    Define timetable now (or edit anytime later in the <strong>Timetable</strong> tab):
                  </div>

                  <TimetableBuilder
                    onSave={(blocks) => setCustomBlocks(blocks)}
                    showHeader={false}
                  /></>}
                  {!second && customBlocks.length > 0 && (
                    <div style={{ marginTop: '0.5rem', color: 'var(--good)', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <CheckCircle2 size={13} /> {customBlocks.length} periods configured for {customBranch}-{customSectionLabel || 'Section'}
                    </div>
                  )}
                </div>
              )}
            </div>

            {!second && <>{/* Optional Baseline */}
            <div style={{ borderTop: '1px dashed var(--rule)', paddingTop: '0.75rem', marginTop: '0.75rem' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--ink-soft)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
                Prior Baseline (Optional)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <div>
                  <label className="form-label">Attended</label>
                  <input
                    type="number"
                    min="0"
                    className="form-control mono"
                    placeholder="193"
                    value={baselineAttended}
                    onChange={(e) => setBaselineAttended(e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label">Total</label>
                  <input
                    type="number"
                    min="0"
                    className="form-control mono"
                    placeholder="262"
                    value={baselineTotal}
                    onChange={(e) => setBaselineTotal(e.target.value)}
                  />
                </div>
              </div>
            </div>

            </>}
            {/* DPDP Act 2023 Privacy Notice & Consent */}
            <div style={{
              background: 'var(--surface-alt)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem',
              marginTop: '1rem',
              marginBottom: '0.5rem',
              fontSize: '0.78rem',
              lineHeight: '1.45'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.4rem' }}>
                <ShieldCheck size={16} style={{ color: 'var(--accent-gold, #d97706)' }} />
                <span>DPDP Act 2023 Privacy Notice & Consent</span>
              </div>
              <div style={{ color: 'var(--ink-soft)', marginBottom: '0.65rem' }}>
                <strong>Data Collected:</strong> Register number, section, baseline and daily attendance logs.<br />
                <strong>Purpose:</strong> Academic tracking, calculating 75% threshold, and FAT forecasting.<br />
                <strong>Your Rights:</strong> You can view, export, or permanently delete your account & all data anytime in Settings.<br />
                <strong>Grievance Contact:</strong> grievance@attendance.app
              </div>
              <label style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.55rem',
                cursor: 'pointer',
                fontWeight: 600,
                color: 'var(--ink)'
              }}>
                <input
                  type="checkbox"
                  checked={dpdpConsent}
                  onChange={(e) => setDpdpConsent(e.target.checked)}
                  style={{ marginTop: '3px', accentColor: 'var(--accent-gold, #d97706)', cursor: 'pointer' }}
                />
                <span>
                  I agree to the collection and processing of my academic attendance data under the Digital Personal Data Protection Act 2023.
                </span>
              </label>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: '0.75rem', fontWeight: 700 }}
              disabled={loading || !dpdpConsent}
            >
              {loading ? 'Creating Account...' : 'Agree & Complete Registration'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
