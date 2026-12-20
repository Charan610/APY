import React, { useState, useEffect } from 'react';
import { api, getApiBase, setApiBase, checkIsAdmin } from '../api';
import {
  requestNotificationPermissionAndSubscribe,
  ensureActivePushSubscription,
  isPushSupported,
  getNotificationPermission,
  isNative,
  scheduleNativeReminders,
  sendNativeTestNotification,
  captureNativeReminderSession,
  assertNativeReminderSession,
  getNativeNotificationDiagnostics,
  openNativeExactAlarmSettings
} from '../notifications';
import {
  Database,
  CheckCircle2,
  AlertCircle,
  X,
  Info,
  ExternalLink,
  School,
  Bell,
  Clock,
  Plus,
  Trash2,
  Send,
  AlertTriangle,
  KeyRound,
  Lock,
  ShieldCheck,
  Server,
  Share2,
  Download,
  Activity,
  Check,
  Copy,
  RefreshCw,
  Sparkles,
  ArrowUpCircle,
  FileText
} from 'lucide-react';
import {
  CURRENT_APP_VERSION,
  CURRENT_APP_BUILD_DATE,
  checkForAppUpdate,
  installAppUpdate
} from '../updateChecker';
import BrandLogo from './BrandLogo';
import ThemeSettings from './ThemeSettings';

const GithubIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
  </svg>
);

const InstagramIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
    <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
  </svg>
);

const DEFAULT_SECTIONS = [
  { id: 1, branch: 'CSE', section_label: 'A', weekly_periods: 34 },
  { id: 2, branch: 'CSE', section_label: 'B', weekly_periods: 34 },
  { id: 3, branch: 'CSE', section_label: 'C', weekly_periods: 34 },
  { id: 4, branch: 'CSE', section_label: 'D', weekly_periods: 34 },
  { id: 5, branch: 'CSE', section_label: 'E', weekly_periods: 34 }
];

export default function SettingsModal({ isOpen, onClose, user, onUserUpdated, onOpenAdmin, initialTab = 'profile' }) {
  const isAdmin = checkIsAdmin(user);
  const [activeTab, setActiveTab] = useState(initialTab || 'profile');

  // Profile & Baseline state
  const [catalog, setCatalog] = useState({});
  const [sections, setSections] = useState(DEFAULT_SECTIONS);
  const [selectedSectionId, setSelectedSectionId] = useState(user?.section_id || 3);
  const [attended, setAttended] = useState(user?.baseline_attended || 0);
  const [total, setTotal] = useState(user?.baseline_total || 0);
  const [bDate, setBDate] = useState(user?.baseline_date || '2026-08-24');
  
  const [loading, setLoading] = useState(false);
  const [backupLoading, setBackupLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [showReauthPrompt, setShowReauthPrompt] = useState(false);
  const [reauthPin, setReauthPin] = useState('');
  const [reauthLoading, setReauthLoading] = useState(false);

  // Reminders state
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(false);
  const [nativeStatus, setNativeStatus] = useState(null);
  const [schedulerStatus, setSchedulerStatus] = useState(null);
  const [browserSubscriptionCount, setBrowserSubscriptionCount] = useState(null);
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [selectedPrebuilts, setSelectedPrebuilts] = useState({
    '09:00': true,
    '12:00': true,
    '16:30': true
  });
  const [customTimes, setCustomTimes] = useState([]);
  const [newCustomTime, setNewCustomTime] = useState('');
  const [testNotifLoading, setTestNotifLoading] = useState(false);
  const [permissionState, setPermissionState] = useState('default');

  // Change PIN state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [pinLoading, setPinLoading] = useState(false);

  // Server Endpoint state
  const [serverUrl, setServerUrl] = useState(getApiBase());
  const [serverTesting, setServerTesting] = useState(false);
  const [serverTestStatus, setServerTestStatus] = useState(null); // 'ok' | 'fail'
  const [serverTestMessage, setServerTestMessage] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  // DPDP & Privacy State
  const [downloadingData, setDownloadingData] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  // In-App Update Checker State
  const [updateInfo, setUpdateInfo] = useState(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateStatusMsg, setUpdateStatusMsg] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [downloadError, setDownloadError] = useState('');
  const [installStatus, setInstallStatus] = useState('');

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Load configuration on open
  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab || 'profile');
      setMsg('');
      setError('');
      setCurrentPin('');
      setNewPin('');
      setConfirmNewPin('');
      setShowDeleteConfirm(false);
      setDeleteConfirmText('');
      setServerUrl(getApiBase());
      setServerTestStatus(null);
      setServerTestMessage('');
      loadSections();
      loadNotificationConfig();
      checkPerms();
      if (user) {
        setSelectedSectionId(user.section_id || 3);
        setAttended(user.baseline_attended || 0);
        setTotal(user.baseline_total || 0);
        setBDate(user.baseline_date || '2026-08-24');
      }
    }
  }, [isOpen, user, initialTab]);

  const checkPerms = async () => {
    const p = await getNotificationPermission();
    setPermissionState(p);
    if (isNative()) {
      try { setNativeStatus(await getNativeNotificationDiagnostics()); }
      catch (error) { setNativeStatus({ error: true, message: error.message }); }
    }
  };

  useEffect(() => {
    if (!isOpen || !isNative()) return;
    const refresh = () => { checkPerms(); };
    window.addEventListener('apy_native_reminder_status', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('apy_native_reminder_status', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [isOpen]);

  const loadSections = async () => {
    try {
      const data = await api.getSections();
      setCatalog(data?.semesterSections || {});
      if (data?.sections?.length) {
        setSections(data.sections);
      }
    } catch (e) {
      console.warn('Using default sections fallback');
    }
  };

  const loadNotificationConfig = async () => {
    try {
      const config = await api.getNotificationConfig();
      setVapidPublicKey(config.vapid_public_key || '');
      setNotifEnabled(Boolean(config.enabled));
      setSchedulerStatus(config.scheduler_status || null);
      setBrowserSubscriptionCount(config.browser_subscription_count ?? null);

      const activeTimes = config.active_times || [];
      const prebuilts = { '09:00': false, '12:00': false, '16:30': false };
      const customs = [];

      for (const t of activeTimes) {
        if (t.is_prebuilt && prebuilts.hasOwnProperty(t.time_of_day)) {
          prebuilts[t.time_of_day] = true;
        } else if (!t.is_prebuilt) {
          customs.push(t.time_of_day);
        }
      }

      if (!config.has_preferences) {
        prebuilts['09:00'] = true;
        prebuilts['12:00'] = true;
        prebuilts['16:30'] = true;
      }

      setSelectedPrebuilts(prebuilts);
      setCustomTimes(customs.sort());
    } catch (e) {
      console.warn('Could not load notification config:', e);
    }
  };

  // --- Profile Handlers ---
  const handleSaveProfile = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setMsg('');
    setShowReauthPrompt(false);
    setLoading(true);

    try {
      const att = parseInt(attended, 10) || 0;
      const tot = parseInt(total, 10) || 0;

      if (tot < att) {
        setError('Baseline total periods cannot be less than attended.');
        setLoading(false);
        return;
      }

      await api.updateBaseline({
        baseline_attended: att,
        baseline_total: tot,
        baseline_date: tot > 0 ? (bDate || null) : null,
        section_id: selectedSectionId !== user?.section_id ? selectedSectionId : undefined,
      });

      if (selectedSectionId !== user?.section_id) {
        await api.updateSection(selectedSectionId);
      }

      setMsg('Profile, Section & Baseline updated successfully!');
      
      const freshUser = await api.getMe();
      if (freshUser?.user && onUserUpdated) {
        onUserUpdated(freshUser.user);
      }
    } catch (err) {
      const errMsg = err.message || '';
      if (errMsg.toLowerCase().includes('credentials') || errMsg.toLowerCase().includes('expired') || errMsg.toLowerCase().includes('sign in') || errMsg.toLowerCase().includes('auth') || err.status === 401) {
        setShowReauthPrompt(true);
        setError('Your login session has expired. Please enter your 4-digit PIN below to save your baseline.');
      } else {
        setError(errMsg || 'Failed to update settings');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleReauthAndSave = async (e) => {
    if (e) e.preventDefault();
    if (!reauthPin || reauthPin.length < 4) {
      setError('Please enter your 4-digit PIN.');
      return;
    }
    setReauthLoading(true);
    setError('');
    try {
      const loginRes = await api.login({
        register_number: user?.register_number,
        pin: reauthPin
      });
      if (loginRes?.token) {
        setAuthToken(loginRes.token);
        if (loginRes.user) {
          setStoredUser(loginRes.user);
          if (onUserUpdated) onUserUpdated(loginRes.user);
        }
        setShowReauthPrompt(false);
        setReauthPin('');
        
        // Now safely re-run save profile
        const att = parseInt(attended, 10) || 0;
        const tot = parseInt(total, 10) || 0;
        await api.updateBaseline({
          baseline_attended: att,
          baseline_total: tot,
          baseline_date: tot > 0 ? (bDate || null) : null,
          section_id: selectedSectionId !== user?.section_id ? selectedSectionId : undefined,
        });

        if (selectedSectionId !== user?.section_id) {
          await api.updateSection(selectedSectionId);
        }

        setMsg('Identity verified! Profile, Section & Baseline updated successfully!');
        const freshUser = await api.getMe();
        if (freshUser?.user && onUserUpdated) {
          onUserUpdated(freshUser.user);
        }
      } else {
        throw new Error('Authentication failed. Please verify your PIN.');
      }
    } catch (reErr) {
      setError(reErr.message || 'Incorrect PIN. Please try again.');
    } finally {
      setReauthLoading(false);
    }
  };

  // --- Reminders Handlers ---
  const saveCurrentReminderPreferences = async (enabledStatus, reminderSession = captureNativeReminderSession()) => {
    const timesToSave = [];
    if (selectedPrebuilts['09:00']) {
      timesToSave.push({ time_of_day: '09:00', label: 'Morning Check', is_prebuilt: true });
    }
    if (selectedPrebuilts['12:00']) {
      timesToSave.push({ time_of_day: '12:00', label: 'Midday Check', is_prebuilt: true });
    }
    if (selectedPrebuilts['16:30']) {
      timesToSave.push({ time_of_day: '16:30', label: 'End of Day Register', is_prebuilt: true });
    }
    for (const ct of customTimes) {
      timesToSave.push({ time_of_day: ct, label: 'Custom Reminder', is_prebuilt: false });
    }

    assertNativeReminderSession(reminderSession);
    await api.saveNotificationConfig({
      enabled: enabledStatus,
      times: timesToSave
    });

    if (isNative()) {
      try {
        await scheduleNativeReminders(enabledStatus ? timesToSave : [], reminderSession);
      } catch (error) { throw new Error(`Preferences saved on server; device schedule failed: ${error.message}`); }
    }

    await checkPerms();
    return timesToSave;
  };

  const handleToggleMasterNotifications = async (newChecked) => {
    setError('');
    setMsg('');
    setNotifLoading(true);
    const reminderSession = captureNativeReminderSession();

    try {
      if (newChecked) {
        const subscription = await requestNotificationPermissionAndSubscribe(vapidPublicKey);
        if (!isNative()) await api.savePushSubscription(subscription);
        await checkPerms();
        setNotifEnabled(true);
        await saveCurrentReminderPreferences(true, reminderSession);
        setMsg(isNative() ? 'Daily reminders scheduled locally. Check device diagnostics below.' : 'Preferences saved. Background delivery depends on scheduler status below.');
      } else {
        setNotifEnabled(false);
        await saveCurrentReminderPreferences(false, reminderSession);
        setMsg('Reminders paused.');
      }
    } catch (err) {
      await loadNotificationConfig();
      setError(err.message || 'Could not update notification settings');
      await checkPerms();
    } finally {
      setNotifLoading(false);
    }
  };

  const handleAddCustomTime = (e) => {
    e.preventDefault();
    if (!newCustomTime) return;
    if (customTimes.includes(newCustomTime)) {
      setError('This reminder time is already added.');
      return;
    }
    setCustomTimes(prev => [...prev, newCustomTime].sort());
    setNewCustomTime('');
    setError('');
  };

  const handleRemoveCustomTime = (timeToRemove) => {
    setCustomTimes(prev => prev.filter(t => t !== timeToRemove));
  };

  const handleSaveReminderPreferences = async () => {
    setError('');
    setMsg('');
    setNotifLoading(true);
    try {
      await saveCurrentReminderPreferences(notifEnabled);
      setMsg(isNative() ? 'Device schedule saved. Check permission and channel diagnostics below.' : 'Preferences saved. Free background checks run about every 5 minutes and may be late.');
    } catch (err) {
      setError('Could not update reminder schedule: ' + (err.message || ''));
    } finally {
      setNotifLoading(false);
    }
  };

  const handleSendTestNotification = async () => {
    setError('');
    setMsg('');
    setTestNotifLoading(true);
    try {
      if (isNative()) {
        const res = await sendNativeTestNotification();
        setMsg(res.message || '🔔 Notification triggered on your phone!');
      } else {
        await ensureActivePushSubscription(vapidPublicKey);
        await checkPerms();
        const res = await api.sendTestNotification();
        setMsg(res.message || 'Test notification sent to your browser!');
      }
    } catch (err) {
      setError(err.message || 'Failed to send test notification');
      await checkPerms();
    } finally {
      setTestNotifLoading(false);
    }
  };

  // --- Security & PIN Handlers ---
  const handleChangePin = async (e) => {
    e.preventDefault();
    setError('');
    setMsg('');

    if (!currentPin) {
      setError('Please enter your current PIN.');
      return;
    }
    if (!newPin || newPin.length < 4 || newPin.length > 6 || !/^\d+$/.test(newPin)) {
      setError('New PIN must be 4 to 6 numeric digits.');
      return;
    }
    if (newPin !== confirmNewPin) {
      setError('New PIN and Confirmation PIN do not match.');
      return;
    }

    setPinLoading(true);
    try {
      await api.changePin({
        current_pin: currentPin,
        new_pin: newPin
      });
      setCurrentPin('');
      setNewPin('');
      setConfirmNewPin('');
      setMsg('PIN changed successfully! Use your new PIN on your next login.');
    } catch (err) {
      setError(err.message || 'Failed to change PIN');
    } finally {
      setPinLoading(false);
    }
  };

  // --- Server Endpoint Handlers ---
  const handleTestServer = async () => {
    setServerTesting(true);
    setServerTestStatus(null);
    setServerTestMessage('');
    const startTime = Date.now();
    try {
      let testTarget = serverUrl.trim();
      if (testTarget.endsWith('/')) testTarget = testTarget.slice(0, -1);
      if (!testTarget.endsWith('/api') && !testTarget.includes('/api/')) testTarget = `${testTarget}/api`;

      const res = await fetch(`${testTarget}/sections`, { method: 'GET' });
      const latency = Date.now() - startTime;
      if (res.ok) {
        setServerTestStatus('ok');
        setServerTestMessage(`Connected successfully (${latency}ms) · Server Live`);
      } else {
        setServerTestStatus('fail');
        setServerTestMessage(`Server returned HTTP ${res.status}`);
      }
    } catch (e) {
      setServerTestStatus('fail');
      setServerTestMessage(`Connection failed: ${e.message}`);
    } finally {
      setServerTesting(false);
    }
  };

  const handleSaveServerUrl = () => {
    if (!serverUrl) return;
    setApiBase(serverUrl);
    setMsg(`Server URL updated to: ${getApiBase()}`);
  };

  // --- Backup Handler ---
  const handleTriggerBackup = async () => {
    setError('');
    setMsg('');
    setBackupLoading(true);
    try {
      const res = await api.triggerBackup();
      setMsg(`Database snapshot saved: ${res.backup_file}`);
    } catch (err) {
      setError(err.message || 'Backup failed');
    } finally {
      setBackupLoading(false);
    }
  };

  const handleShareApp = () => {
    const text = encodeURIComponent(
      `🎓 *APY (Attendance Ledger & Bunk Forecaster)*\nTrack college attendance, 75% bunk limit, and FAT predictions!\n\n📥 *Download APY APK:*\nhttps://github.com/Charan610/APY/raw/main/apy-android/APY.apk\n\n🌐 *Live Web:* https://apy-i1s1.vercel.app`
    );
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
  };

  const handleCopyApkLink = () => {
    navigator.clipboard.writeText('https://github.com/Charan610/APY/raw/main/apy-android/APY.apk');
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleDownloadMyData = async () => {
    setDownloadingData(true);
    setError('');
    try {
      const data = await api.getMyData();
      const jsonStr = JSON.stringify(data, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `attendance_data_${user?.register_number || 'student'}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setMsg('Personal data export downloaded per DPDP Act 2023 Right to Access.');
    } catch (err) {
      setError(err.message || 'Failed to download data export.');
    } finally {
      setDownloadingData(false);
    }
  };

  const handleCheckUpdate = async (force = true) => {
    setCheckingUpdate(true);
    setUpdateStatusMsg('');
    setDownloadError('');
    try {
      const res = await checkForAppUpdate(force);
      setUpdateInfo(res);
      if (res?.hasUpdate) {
        setUpdateStatusMsg(`New version v${res.latestVersion} is available!`);
      } else {
        setUpdateStatusMsg(`You are up to date with the latest release.`);
      }
    } catch (e) {
      setUpdateStatusMsg('Could not check for updates. Please check your internet connection.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.apkUrl) return;
    setDownloading(true);
    setDownloadPercent(0);
    setDownloadError('');
    setInstallStatus('Initiating update package download...');

    try {
      const res = await installAppUpdate(updateInfo.apkUrl, (progress) => {
        if (progress && progress.percent !== undefined) {
          const p = progress.percent >= 0 ? progress.percent : 50;
          setDownloadPercent(p);
          setInstallStatus(`Downloading update... ${p}%`);
        }
      });
      if (res?.status === 'prompted') {
        setInstallStatus('Download complete. Confirm Install in Android to finish updating APY.');
      } else if (res?.status === 'permission_required') {
        setInstallStatus('Allow APY to install apps in Android settings, return here, then tap Update Now again.');
      } else if (res?.status === 'web_opened') {
        setInstallStatus('APK download opened in your browser. Open the downloaded file to install the update.');
      }
    } catch (err) {
      setDownloadError(err.message || 'Download failed. Please try again.');
      setInstallStatus('');
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    if (isOpen && activeTab === 'about' && !updateInfo && !checkingUpdate) {
      handleCheckUpdate(false);
    }
  }, [isOpen, activeTab]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="modal-dialog settings-dialog"
        style={{
          position: 'relative',
          zIndex: 1,
          maxWidth: '760px',
          width: '100%',
          maxHeight: 'calc(100dvh - 24px)',
          overflowY: 'auto',
          boxSizing: 'border-box'
        }}
      >
        {/* Header */}
        <div className="settings-header" style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '0.85rem',
          borderBottom: '1px solid var(--rule)',
          paddingBottom: '0.65rem'
        }}>
          <div>
            <h3 className="heading-ledger" style={{ fontSize: '1.2rem', margin: 0 }}>
              Settings & Preferences
            </h3>
            <div style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', marginTop: '0.15rem' }}>
              {user?.register_number} · Section <strong>{user?.section_label || 'C'} ({user?.branch || 'CSE'})</strong>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem',
              padding: '0.35rem 0.65rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
            title="Close Settings (Esc)"
          >
            <X size={16} /> Close
          </button>
        </div>

        {/* Admin Quick Banner */}
        {isAdmin && (
          <div className="settings-admin-banner" style={{
            background: 'var(--accent-gold-bg, rgba(217, 119, 6, 0.12))',
            border: '1px solid var(--accent-gold, #d97706)',
            borderRadius: 'var(--radius-md)',
            padding: '0.6rem 0.85rem',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ShieldCheck size={18} color="var(--accent-gold, #d97706)" />
              <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--ink)' }}>
                Administrator Mode
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onClose();
                if (onOpenAdmin) onOpenAdmin();
              }}
              style={{
                fontSize: '0.72rem',
                padding: '0.3rem 0.6rem',
                background: 'var(--accent-gold, #d97706)',
                borderColor: 'var(--accent-gold, #d97706)',
                fontWeight: 700
              }}
            >
              PIN Reset Panel
            </button>
          </div>
        )}

        {/* Organized Tabs Selector */}
        <div className="settings-tabs">
          <button type="button" className={`btn settings-tab-button ${activeTab === 'theme' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={activeTab === 'theme'} onClick={() => { setActiveTab('theme'); setMsg(''); setError(''); }}><Sparkles size={13} /> Theme</button>
          <button
            type="button"
            className={`btn settings-tab-button ${activeTab === 'profile' ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={activeTab === 'profile'}
            onClick={() => { setActiveTab('profile'); setMsg(''); setError(''); }}
          >
            <School size={13} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
            Profile
          </button>
          <button
            type="button"
            className={`btn settings-tab-button ${activeTab === 'reminders' ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={activeTab === 'reminders'}
            onClick={() => { setActiveTab('reminders'); setMsg(''); setError(''); }}
          >
            <Bell size={13} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
            Reminders
          </button>
          <button
            type="button"
            className={`btn settings-tab-button ${activeTab === 'security' ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={activeTab === 'security'}
            onClick={() => { setActiveTab('security'); setMsg(''); setError(''); }}
          >
            <KeyRound size={13} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
            PIN & Security
          </button>
          <button
            type="button"
            className={`btn settings-tab-button ${activeTab === 'privacy' ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={activeTab === 'privacy'}
            onClick={() => { setActiveTab('privacy'); setMsg(''); setError(''); }}
          >
            <ShieldCheck size={13} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
            Privacy (DPDP)
          </button>
          <button
            type="button"
            className={`btn settings-tab-button ${activeTab === 'server' ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={activeTab === 'server'}
            onClick={() => { setActiveTab('server'); setMsg(''); setError(''); }}
          >
            <Server size={13} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
            Server
          </button>
          <button
            type="button"
            className={`btn settings-tab-button ${activeTab === 'about' ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={activeTab === 'about'}
            onClick={() => { setActiveTab('about'); setMsg(''); setError(''); }}
          >
            <Info size={13} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
            About
            {updateInfo?.hasUpdate && (
              <span style={{
                position: 'absolute',
                top: '3px',
                right: '4px',
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: '#ea580c'
              }} />
            )}
          </button>
        </div>

        {/* Feedback Alerts */}
        {msg && (
          <div className="alert-callout success" style={{ marginBottom: '1rem' }}>
            <CheckCircle2 size={16} />
            <span>{msg}</span>
          </div>
        )}

        {error && (
          <div className="alert-callout error" style={{ marginBottom: '1rem' }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* Quick PIN Verification Prompt if session expires */}
        {showReauthPrompt && (
          <div style={{
            background: 'var(--surface-alt)',
            border: '1.5px solid var(--accent-gold, #d97706)',
            borderRadius: 'var(--radius-md)',
            padding: '0.85rem',
            marginBottom: '1rem'
          }}>
            <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.35rem' }}>
              🔑 Enter PIN to Save Baseline
            </div>
            <p style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', marginBottom: '0.65rem' }}>
              Enter the 4-digit PIN for <strong>{user?.register_number}</strong> to re-authenticate and immediately apply your baseline changes without losing your input:
            </p>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="password"
                maxLength={6}
                placeholder="4-digit PIN"
                className="form-control mono"
                style={{ flex: 1, letterSpacing: '0.2rem', textAlign: 'center', fontSize: '1rem' }}
                value={reauthPin}
                onChange={(e) => setReauthPin(e.target.value.replace(/\D/g, ''))}
                autoFocus
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleReauthAndSave}
                disabled={reauthLoading || reauthPin.length < 4}
                style={{ fontWeight: 700 }}
              >
                {reauthLoading ? 'Verifying...' : 'Verify & Save'}
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: Profile & Section */}
        {activeTab === 'theme' && <ThemeSettings />}

        {activeTab === 'profile' && (
          <div>
            <form onSubmit={handleSaveProfile}>
              {/* Class Section */}
              <div className="settings-section-card" style={{
                marginBottom: '1.25rem',
                background: 'var(--surface-alt)',
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1.5px solid var(--accent-gold)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.35rem' }}>
                  <School size={18} color="var(--ink)" />
                  <label className="form-label" style={{ marginBottom: 0, fontWeight: 800, fontSize: '0.85rem', color: 'var(--ink)' }}>
                    Class Section
                  </label>
                </div>
                <p style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', marginBottom: '0.75rem' }}>
                  Switching sections automatically aligns your timetable blocks and period weighting.
                </p>
                <select
                  className="form-control"
                  value={selectedSectionId}
                  onChange={(e) => setSelectedSectionId(parseInt(e.target.value))}
                  style={{ fontWeight: 600, fontSize: '0.9rem' }}
                >
                  {sections.map(sec => (
                    <option key={sec.id} value={sec.id}>
                      {sec.branch} - Section {sec.section_label} · 2-1 {sec.weekly_periods || 0}p/wk · 2-2 {catalog[sec.branch]?.[sec.section_label] ? catalog[sec.branch][sec.section_label].periods + 'p/wk' : 'manual'}
                    </option>
                  ))}
                </select>
              </div>

              {/* Baseline Attendance */}
              <div className="settings-section-card" style={{
                marginBottom: '1.25rem',
                background: 'var(--surface-alt)',
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--rule)'
              }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 800, color: 'var(--ink)', marginBottom: '0.35rem' }}>
                  2-1 Baseline Attendance Ratio
                </div>
                <p style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', marginBottom: '0.75rem' }}>
                  Historical periods attended before daily logging commenced.
                </p>
                
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '0.75rem' }}>
                  <div className="form-field">
                    <label className="form-label">Attended Periods</label>
                    <input
                      type="number"
                      min="0"
                      className="form-control mono"
                      value={attended}
                      onChange={(e) => setAttended(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-field">
                    <label className="form-label">Total Conducted</label>
                    <input
                      type="number"
                      min="0"
                      className="form-control mono"
                      value={total}
                      onChange={(e) => setTotal(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="form-field" style={{ marginBottom: 0 }}>
                  <label className="form-label">Baseline Cutoff Date</label>
                  <input
                    type="date"
                    className="form-control mono"
                    value={bDate || ''}
                    onChange={(e) => setBDate(e.target.value)}
                  />
                  <div style={{ fontSize: '0.7rem', color: 'var(--ink-soft)', marginTop: '0.25rem' }}>
                    All periods on or before this date are locked into baseline figures.
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: '100%', padding: '0.6rem', fontWeight: 700 }}
                disabled={loading}
              >
                {loading ? 'Saving Changes...' : 'Save Profile Changes'}
              </button>
            </form>

            {/* Database Snapshot Backup */}
            <div className="settings-backup-row" style={{
              borderTop: '1px solid var(--rule)',
              marginTop: '1.25rem',
              paddingTop: '0.85rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <div style={{ fontSize: '0.825rem', fontWeight: 700, color: 'var(--ink)' }}>Database Snapshot</div>
                <div style={{ fontSize: '0.725rem', color: 'var(--ink-soft)' }}>SQLite WAL online backup</div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleTriggerBackup}
                disabled={backupLoading}
              >
                <Database size={13} /> {backupLoading ? 'Backing up...' : 'Save Snapshot'}
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: Reminders */}
        {activeTab === 'reminders' && (
          <div>
            {/* Master Switch Card */}
            <div style={{
              background: 'var(--surface-alt)',
              borderRadius: 'var(--radius-md)',
              padding: '0.9rem',
              border: '1px solid var(--rule)',
              marginBottom: '1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Bell size={16} color={notifEnabled ? 'var(--good, #16a34a)' : 'var(--ink-soft)'} />
                  <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--ink)' }}>
                    Daily Attendance Alerts
                  </span>
                </div>
                <div style={{ fontSize: '0.725rem', color: 'var(--ink-soft)', marginTop: '0.15rem' }}>
                  {notifEnabled ? 'Reminders enabled in saved preferences · Delivery status below' : 'Reminders disabled in saved preferences'}
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={notifEnabled}
                  onChange={(e) => handleToggleMasterNotifications(e.target.checked)}
                  disabled={notifLoading}
                  style={{ width: '22px', height: '22px', cursor: 'pointer' }}
                />
              </label>
            </div>

            <div role="status" style={{ fontSize: '0.78rem', lineHeight: 1.6, marginBottom: '1rem', color: 'var(--ink-soft)', overflowWrap: 'anywhere' }}>
              {isNative() ? <>
                <div>{nativeStatus?.message || 'Checking device schedule…'}</div>
                <div>Notification permission: {nativeStatus?.display || permissionState}. Exact alarms: {nativeStatus?.exact || 'unknown'}.</div>
                <div>{nativeStatus?.pending ?? 'Unknown'} saved reminder records. Android may delay alarms; a test does not verify daily delivery while asleep.</div>
                {nativeStatus?.channelBlocked && <div style={{ color: 'var(--bad)' }}>The reminder channel is blocked in Android settings.</div>}
                {nativeStatus?.channelSound === null && <div>The reminder channel sound is off in Android settings.</div>}
                <div>APY chime uses the reminder channel. Sound and vibration remain subject to Android channel settings, volume and Do Not Disturb.</div>
                {nativeStatus?.exact === 'denied' && <button type="button" className="btn btn-secondary" disabled={notifLoading}
                  onClick={async () => {
                    setNotifLoading(true); setError('');
                    try { setNativeStatus(await openNativeExactAlarmSettings()); }
                    catch (error) { setError(error.message); }
                    finally { await checkPerms(); setNotifLoading(false); }
                  }}>Open exact alarm settings</button>}
              </> : <>
                <div>{!schedulerStatus?.configured ? 'Background scheduler is not configured or has not been confirmed.'
                  : schedulerStatus.late ? 'Background scheduler is delayed. Reminders may arrive late.'
                  : schedulerStatus.last_success_at ? 'Background scheduler has reported a successful check.'
                  : 'Background scheduler is configured; awaiting a successful check.'}</div>
                <div>Free GitHub Actions checks run about every {schedulerStatus?.interval_minutes || 5} minutes and can be delayed. Delivery is best effort.</div>
                {schedulerStatus?.last_error && <div>A scheduler error was reported. Delivery may be delayed until a successful check.</div>}
                {schedulerStatus?.last_run_at && <div>Last check: {schedulerStatus.last_run_at}</div>}
                {schedulerStatus?.last_success_at && <div>Last successful check: {schedulerStatus.last_success_at}</div>}
                {browserSubscriptionCount === 0 && <div>No browser subscriptions are registered for this account. Enable reminders or use Send Test to register this browser.</div>}
                <div>Background browser sounds are controlled by your browser and system. Custom notification chimes are available in the Android app.</div>
              </>}
            </div>

            {/* Permission Alert */}
            {permissionState === 'denied' && (
              <div className="alert-callout error" style={{ marginBottom: '1rem', fontSize: '0.75rem' }}>
                <AlertTriangle size={15} />
                <span>Notifications are blocked in system settings. Please allow notifications for APY.</span>
              </div>
            )}

            {/* Prebuilt Time Options */}
            <div style={{ marginBottom: '1rem', opacity: notifEnabled ? 1 : 0.6 }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.4rem' }}>
                Prebuilt Reminder Times {isNative() ? '(device local time)' : '(IST)'}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.55rem 0.75rem',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--rule)',
                  background: selectedPrebuilts['09:00'] ? 'var(--gold-soft, rgba(217, 119, 6, 0.08))' : 'var(--surface)',
                  cursor: notifEnabled ? 'pointer' : 'default'
                }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '0.85rem' }} className="mono">09:00 AM</span>
                    <span style={{ fontSize: '0.7rem', color: 'var(--ink-soft)', marginLeft: '0.5rem' }}>Morning Check</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={selectedPrebuilts['09:00']}
                    disabled={!notifEnabled}
                    onChange={(e) => setSelectedPrebuilts(prev => ({ ...prev, '09:00': e.target.checked }))}
                  />
                </label>

                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.55rem 0.75rem',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--rule)',
                  background: selectedPrebuilts['12:00'] ? 'var(--gold-soft, rgba(217, 119, 6, 0.08))' : 'var(--surface)',
                  cursor: notifEnabled ? 'pointer' : 'default'
                }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '0.85rem' }} className="mono">12:00 PM</span>
                    <span style={{ fontSize: '0.7rem', color: 'var(--ink-soft)', marginLeft: '0.5rem' }}>Midday Check</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={selectedPrebuilts['12:00']}
                    disabled={!notifEnabled}
                    onChange={(e) => setSelectedPrebuilts(prev => ({ ...prev, '12:00': e.target.checked }))}
                  />
                </label>

                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.55rem 0.75rem',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--rule)',
                  background: selectedPrebuilts['16:30'] ? 'var(--gold-soft, rgba(217, 119, 6, 0.08))' : 'var(--surface)',
                  cursor: notifEnabled ? 'pointer' : 'default'
                }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '0.85rem' }} className="mono">04:30 PM</span>
                    <span style={{ fontSize: '0.7rem', color: 'var(--ink-soft)', marginLeft: '0.5rem' }}>End of Day Register</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={selectedPrebuilts['16:30']}
                    disabled={!notifEnabled}
                    onChange={(e) => setSelectedPrebuilts(prev => ({ ...prev, '16:30': e.target.checked }))}
                  />
                </label>
              </div>
            </div>

            {/* Custom Times */}
            <div style={{ marginBottom: '1.25rem', opacity: notifEnabled ? 1 : 0.6 }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.4rem' }}>
                Custom Notification Times
              </div>

              {customTimes.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginBottom: '0.6rem' }}>
                  {customTimes.map(t => (
                    <div
                      key={t}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0.45rem 0.75rem',
                        background: 'var(--surface)',
                        border: '1px solid var(--rule)',
                        borderRadius: 'var(--radius-sm)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <Clock size={14} color="var(--ink-soft)" />
                        <span className="mono" style={{ fontWeight: 600, fontSize: '0.85rem' }}>{t}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomTime(t)}
                        disabled={!notifEnabled}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--bad, #dc2626)',
                          cursor: 'pointer',
                          padding: '2px'
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddCustomTime} style={{ display: 'flex', gap: '0.4rem' }}>
                <input
                  type="time"
                  className="form-control mono"
                  value={newCustomTime}
                  onChange={(e) => setNewCustomTime(e.target.value)}
                  disabled={!notifEnabled}
                  style={{ flex: 1, fontSize: '0.85rem', padding: '0.4rem 0.6rem' }}
                />
                <button
                  type="submit"
                  className="btn btn-secondary btn-sm"
                  disabled={!notifEnabled || !newCustomTime}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
                >
                  <Plus size={14} /> Add Time
                </button>
              </form>
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSaveReminderPreferences}
                disabled={notifLoading}
                style={{ width: '100%', padding: '0.6rem', fontWeight: 700 }}
              >
                {notifLoading ? 'Saving Reminders...' : 'Save Reminder Schedule'}
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleSendTestNotification}
                disabled={testNotifLoading}
                style={{
                  width: '100%',
                  padding: '0.5rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.4rem',
                  fontSize: '0.8rem',
                  fontWeight: 600
                }}
              >
                <Send size={13} />
                <span>{testNotifLoading ? 'Triggering...' : 'Send Test Notification to Phone'}</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: Security & PIN */}
        {activeTab === 'security' && (
          <div>
            <form onSubmit={handleChangePin}>
              <div style={{
                background: 'var(--surface-alt)',
                border: '1px solid var(--rule)',
                borderRadius: 'var(--radius-md)',
                padding: '0.85rem',
                marginBottom: '1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <Lock size={18} color="var(--accent-gold, #d97706)" />
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
                  Your PIN is stored as a one-way secure hash. Choose a 4-6 digit numerical PIN you can remember easily.
                </div>
              </div>

              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem', color: 'var(--ink)' }}>
                  Current PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter current 4-6 digit PIN"
                  style={{
                    width: '100%',
                    padding: '0.55rem 0.75rem',
                    fontFamily: 'monospace',
                    letterSpacing: '3px',
                    fontSize: '1rem',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--rule)'
                  }}
                  required
                />
              </div>

              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem', color: 'var(--ink)' }}>
                  New PIN (4-6 Digits)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter new 4-6 digit PIN"
                  style={{
                    width: '100%',
                    padding: '0.55rem 0.75rem',
                    fontFamily: 'monospace',
                    letterSpacing: '3px',
                    fontSize: '1rem',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--rule)'
                  }}
                  required
                />
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem', color: 'var(--ink)' }}>
                  Confirm New PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={confirmNewPin}
                  onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="Re-enter new 4-6 digit PIN"
                  style={{
                    width: '100%',
                    padding: '0.55rem 0.75rem',
                    fontFamily: 'monospace',
                    letterSpacing: '3px',
                    fontSize: '1rem',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--rule)'
                  }}
                  required
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={pinLoading || !currentPin || !newPin || !confirmNewPin}
                style={{
                  width: '100%',
                  padding: '0.65rem',
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.4rem'
                }}
              >
                <KeyRound size={16} />
                <span>{pinLoading ? 'Updating PIN...' : 'Update PIN'}</span>
              </button>
            </form>
          </div>
        )}

        {/* TAB 4: DPDP Act 2023 Privacy & Rights */}
        {activeTab === 'privacy' && (
          <div>
            {/* DPDP Compliance Card */}
            <div style={{
              background: 'var(--surface-alt)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem',
              marginBottom: '1.25rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <ShieldCheck size={18} color="var(--accent-gold, #d97706)" />
                <strong style={{ fontSize: '0.9rem', color: 'var(--ink)' }}>Digital Personal Data Protection (DPDP) Act 2023</strong>
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', lineHeight: '1.5' }}>
                Under India's DPDP Act 2023, you are the <strong>Data Principal</strong>. Your academic attendance data is collected and processed under strict data minimization rules solely for calculating attendance requirements and FAT exam forecasts.
              </div>
            </div>

            {/* Right to Access & Data Portability */}
            <div style={{
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem',
              marginBottom: '1.25rem',
              background: 'var(--surface)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, fontSize: '0.88rem', color: 'var(--ink)', marginBottom: '0.35rem' }}>
                <Download size={16} />
                <span>Right to Access & Portability (Section 11)</span>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', margin: '0 0 0.75rem 0' }}>
                You can download a complete, readable JSON export of all personal data held about you, including your profile, baseline records, daily attendance logs, and active sessions.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleDownloadMyData}
                disabled={downloadingData}
                style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', padding: '0.5rem 0.85rem', fontWeight: 600 }}
              >
                <Download size={14} />
                <span>{downloadingData ? 'Exporting...' : 'Export & Download My Data (JSON)'}</span>
              </button>
            </div>

            {/* Retention & Grievance Contact */}
            <div style={{
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem',
              marginBottom: '1.25rem',
              background: 'var(--surface)'
            }}>
              <div style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--ink)', marginBottom: '0.35rem' }}>
                Data Retention & Grievance Redressal
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', lineHeight: '1.5' }}>
                <strong>Retention Policy:</strong> Inactive accounts (no activity for 2 or more academic years) are automatically purged.<br />
                <strong>Data Protection Grievance Officer:</strong> grievance@attendance.app
              </div>
            </div>

            {/* Right to Erasure (Delete Account) */}
            <div style={{
              border: '1px solid rgba(220, 38, 38, 0.3)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem',
              background: 'rgba(220, 38, 38, 0.04)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, fontSize: '0.88rem', color: '#dc2626', marginBottom: '0.35rem' }}>
                <Trash2 size={16} />
                <span>Right to Erasure (Section 12)</span>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', margin: '0 0 0.75rem 0' }}>
                Permanently delete your account, credentials, section info, notification subscriptions, and all daily attendance logs from the server.
              </p>

              {!showDeleteConfirm ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowDeleteConfirm(true)}
                  style={{
                    color: '#dc2626',
                    borderColor: '#dc2626',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontSize: '0.8rem',
                    padding: '0.45rem 0.8rem',
                    fontWeight: 600
                  }}
                >
                  <Trash2 size={14} />
                  <span>Delete My Account & Data</span>
                </button>
              ) : (
                <div style={{
                  background: 'var(--surface)',
                  border: '1px solid #dc2626',
                  borderRadius: 'var(--radius-sm)',
                  padding: '0.75rem'
                }}>
                  <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#dc2626', marginBottom: '0.4rem' }}>
                    Are you absolutely sure? This action cannot be undone.
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', marginBottom: '0.6rem' }}>
                    To confirm permanent erasure of all records, type <strong>DELETE</strong> below:
                  </div>
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="Type DELETE to confirm"
                    style={{
                      width: '100%',
                      padding: '0.45rem 0.65rem',
                      fontFamily: 'monospace',
                      fontSize: '0.85rem',
                      marginBottom: '0.6rem',
                      border: '1px solid var(--rule)'
                    }}
                  />
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={handleDeleteAccount}
                      disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                      style={{
                        background: '#dc2626',
                        color: '#fff',
                        border: 'none',
                        padding: '0.45rem 0.8rem',
                        fontSize: '0.8rem',
                        fontWeight: 700
                      }}
                    >
                      {deletingAccount ? 'Erasing Data...' : 'Confirm Permanent Erasure'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}
                      style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: Server Endpoint */}
        {activeTab === 'server' && (
          <div>
            <div style={{
              background: 'var(--surface-alt)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem',
              marginBottom: '1.25rem'
            }}>
              <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.3rem' }}>
                Live Backend API Server
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', lineHeight: 1.4 }}>
                This is the live endpoint the mobile app communicates with to sync your attendance and baseline data.
              </div>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem', color: 'var(--ink)' }}>
                API Base URL
              </label>
              <input
                type="text"
                className="form-control mono"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://apy-i1s1.vercel.app/api"
                style={{ fontSize: '0.82rem', padding: '0.5rem 0.65rem' }}
                required
              />
            </div>

            {serverTestStatus && (
              <div
                className={`alert-callout ${serverTestStatus === 'ok' ? 'success' : 'error'}`}
                style={{ marginBottom: '1rem', fontSize: '0.78rem' }}
              >
                {serverTestStatus === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                <span>{serverTestMessage}</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleTestServer}
                disabled={serverTesting || !serverUrl}
                style={{ flex: 1, padding: '0.55rem', fontWeight: 600, fontSize: '0.8rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
              >
                <Activity size={14} />
                <span>{serverTesting ? 'Testing...' : 'Test Connection'}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSaveServerUrl}
                disabled={!serverUrl}
                style={{ flex: 1, padding: '0.55rem', fontWeight: 700, fontSize: '0.8rem' }}
              >
                Save Endpoint
              </button>
            </div>
          </div>
        )}

        {/* TAB 5: About APY */}
        {activeTab === 'about' && (
          <div>
            <div style={{
              background: 'var(--surface-alt)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '1.25rem 1rem',
              marginBottom: '0.85rem',
              textAlign: 'center'
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 0.65rem'
              }}>
                <BrandLogo size={56} />
              </div>
              <h4 className="heading-ledger font-serif" style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--ink)', margin: 0 }}>
                <span className="brand-title-gold">ATT</span>{' '}
                <span className="brand-title-green">PER Y</span>
              </h4>
              <div style={{ fontSize: '0.75rem', color: 'var(--ink-soft)', fontFamily: 'var(--font-mono)', marginTop: '0.2rem' }}>
                Installed Version <span style={{ color: 'var(--accent-gold, #d97706)', fontWeight: 700 }}>v{CURRENT_APP_VERSION}</span> · {CURRENT_APP_BUILD_DATE}
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', marginTop: '0.5rem', lineHeight: 1.45 }}>
                Multi-user collegiate attendance ledger, 75% bunk limit forecaster, baseline onboarding, and native daily attendance reminder alarms.
              </p>
            </div>

            {/* What's New in v1.4.5 Changelog Card */}
            <div style={{
              background: 'var(--surface-alt)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-md)',
              padding: '0.85rem 1rem',
              marginBottom: '0.85rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.5rem' }}>
                <Sparkles size={16} color="var(--accent-gold, #d97706)" />
                <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--ink)' }}>
                  What's New in v{CURRENT_APP_VERSION}
                </span>
                <span style={{ fontSize: '0.68rem', color: 'var(--good)', background: 'rgba(16, 185, 129, 0.12)', padding: '0.1rem 0.45rem', borderRadius: '999px', fontWeight: 700 }}>
                  Latest Update
                </span>
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--ink-soft)', lineHeight: 1.6 }}>
                <li><strong>📱 Global Mobile Layout & Fixed Bottom Navigation</strong>: Stationary bottom navigation bar on all screens, smooth independent content scrolling, zero horizontal overflow, and safe-area inset scaling.</li>
                <li><strong>✨ Calm, Sequential 4-Stage Opening Animation</strong>: Single focal point at every step, zero overlapping elements or ghost copies, and seamless 400ms cross-fade into the live dashboard.</li>
                <li><strong>🎯 Mathematical Attendance Centering & Progress Ring</strong>: 180px square coordinate system with perfectly centered tabular-nums digits and synchronized 1.1s count-up.</li>
                <li><strong>🏷️ Separated Attendance Metrics</strong>: Clean "Attendance" heading above the ring and "X Present / Y Absent" status below with dedicated spacing.</li>
                <li><strong>🛡️ Authentic Brand Crest in About & Header</strong>: Real official ATT PER Y crest logo integrated across the About section, app header, and intro splash.</li>
                <li><strong>⚡ Ultra-Fast 0-Sec Instant Startup</strong>: Eliminated cold-boot delays and network blocking gates for instant home screen load.</li>
                <li><strong>🛡️ Resilient SWR & Offline Caching</strong>: Instant cached data rendering with background synchronization and quick request timeouts.</li>
                <li><strong>🎯 Target Goal Calculator</strong>: Calculate consecutive periods & completion dates to hit 75%, 80%, or 85%.</li>
                <li><strong>🗓️ Safe Past Attendance Entry</strong>: View the previous week, add attendance only to eligible empty class dates, and keep saved history locked.</li>
                <li><strong>⬆️ In-App Android Updates</strong>: Download updates in APY and open Android's installer directly from About.</li>
              </ul>
            </div>

            {/* In-App Update Checker Card */}
            <div style={{
              background: updateInfo?.hasUpdate ? 'rgba(234, 88, 12, 0.06)' : 'var(--surface)',
              border: `1px solid ${updateInfo?.hasUpdate ? 'rgba(234, 88, 12, 0.35)' : 'var(--rule)'}`,
              borderRadius: 'var(--radius-md)',
              padding: '0.9rem',
              marginBottom: '0.85rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <ArrowUpCircle size={17} color={updateInfo?.hasUpdate ? '#ea580c' : 'var(--accent-gold, #d97706)'} />
                  <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--ink)' }}>
                    In-App Update Checker
                  </span>
                </div>
                {updateInfo?.hasUpdate && (
                  <span style={{
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    color: '#c2410c',
                    background: 'rgba(234, 88, 12, 0.15)',
                    padding: '0.15rem 0.45rem',
                    borderRadius: '999px',
                    letterSpacing: '0.5px'
                  }}>
                    UPDATE AVAILABLE
                  </span>
                )}
              </div>

              {/* Status or Result Message */}
              {checkingUpdate ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 0', fontSize: '0.78rem', color: 'var(--ink-soft)' }}>
                  <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} />
                  <span>Checking GitHub for newer releases...</span>
                </div>
              ) : updateInfo?.hasUpdate ? (
                <div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink)', marginBottom: '0.4rem', fontWeight: 600 }}>
                    A newer release <strong style={{ color: '#ea580c' }}>v{updateInfo.latestVersion}</strong> is available to install.
                  </div>
                  {updateInfo.releaseNotes && (
                    <div style={{
                      background: 'var(--surface-alt)',
                      border: '1px solid var(--rule)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.55rem 0.7rem',
                      fontSize: '0.72rem',
                      color: 'var(--ink-soft)',
                      maxHeight: '90px',
                      overflowY: 'auto',
                      whiteSpace: 'pre-wrap',
                      fontFamily: 'var(--font-mono)',
                      marginBottom: '0.65rem'
                    }}>
                      <div style={{ fontWeight: 700, color: 'var(--ink)', marginBottom: '0.2rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <FileText size={12} /> Release Notes ({updateInfo.tag}):
                      </div>
                      {updateInfo.releaseNotes}
                    </div>
                  )}

                  {/* Download Progress Bar */}
                  {downloading && (
                    <div style={{ marginBottom: '0.65rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--ink-soft)', marginBottom: '0.25rem' }}>
                        <span>{installStatus || 'Downloading APK package...'}</span>
                        <span style={{ fontWeight: 700 }}>{downloadPercent > 0 ? `${downloadPercent}%` : ''}</span>
                      </div>
                      <div style={{
                        width: '100%',
                        height: '7px',
                        background: 'var(--surface-alt)',
                        borderRadius: '999px',
                        overflow: 'hidden',
                        border: '1px solid var(--rule)'
                      }}>
                        <div style={{
                          width: `${Math.max(downloadPercent, 5)}%`,
                          height: '100%',
                          background: 'linear-gradient(90deg, #d97706, #ea580c)',
                          transition: 'width 0.2s ease',
                          borderRadius: '999px'
                        }} />
                      </div>
                    </div>
                  )}

                  {installStatus && !downloading && (
                    <div role="status" style={{
                      marginBottom: '0.6rem',
                      padding: '0.55rem 0.7rem',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--surface-alt)',
                      border: '1px solid var(--rule)',
                      color: 'var(--ink-soft)',
                      fontSize: '0.74rem',
                      lineHeight: 1.45
                    }}>
                      {installStatus}
                    </div>
                  )}

                  {downloadError && (
                    <div style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      color: '#dc2626',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.45rem 0.6rem',
                      fontSize: '0.72rem',
                      marginBottom: '0.5rem'
                    }}>
                      {downloadError}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.2rem' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleInstallUpdate}
                      disabled={downloading}
                      style={{
                        flex: 1,
                        padding: '0.6rem',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        background: 'linear-gradient(135deg, #d97706, #ea580c)',
                        borderColor: '#ea580c',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.4rem',
                        cursor: downloading ? 'not-allowed' : 'pointer'
                      }}
                    >
                      <Download size={15} />
                      {downloading ? 'Downloading APK...' : `Update Now to v${updateInfo.latestVersion}`}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleCheckUpdate(true)}
                      disabled={downloading || checkingUpdate}
                      style={{ padding: '0.6rem', fontSize: '0.75rem', fontWeight: 600 }}
                      title="Re-check releases"
                    >
                      <RefreshCw size={13} />
                    </button>
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--ink-soft)', marginTop: '0.35rem', textAlign: 'center' }}>
                    Android will show an install confirmation prompt. Tap "Install" or "Update" to complete.
                  </div>
                </div>
              ) : (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.25rem 0 0.45rem', fontSize: '0.76rem', color: '#16a34a', fontWeight: 600 }}>
                    <CheckCircle2 size={15} color="#16a34a" />
                    <span>You're on the latest version (v{CURRENT_APP_VERSION}).</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleCheckUpdate(true)}
                    disabled={checkingUpdate}
                    style={{
                      width: '100%',
                      padding: '0.45rem 0.65rem',
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.35rem',
                      cursor: 'pointer'
                    }}
                  >
                    <RefreshCw size={13} className={checkingUpdate ? 'spin' : ''} />
                    <span>Check for updates</span>
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', marginBottom: '1rem' }}>
              {/* Share on WhatsApp */}
              <button
                type="button"
                onClick={handleShareApp}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'rgba(34, 197, 94, 0.12)',
                  border: '1px solid rgba(34, 197, 94, 0.35)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.7rem 0.85rem',
                  color: '#15803d',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '0.82rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Share2 size={16} />
                  <span>Share APY App on WhatsApp</span>
                </div>
                <ExternalLink size={14} />
              </button>

              {/* Copy APK Download Link */}
              <button
                type="button"
                onClick={handleCopyApkLink}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--surface)',
                  border: '1px solid var(--rule)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.7rem 0.85rem',
                  cursor: 'pointer',
                  color: 'var(--ink)',
                  fontSize: '0.82rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Download size={16} color="var(--accent-gold, #d97706)" />
                  <span style={{ fontWeight: 600 }}>Download APK Link</span>
                </div>
                {copiedLink ? (
                  <span style={{ fontSize: '0.72rem', color: 'var(--good, #16a34a)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '2px' }}>
                    <Check size={13} /> Copied!
                  </span>
                ) : (
                  <Copy size={14} color="var(--ink-soft)" />
                )}
              </button>

              {/* GitHub Link */}
              <a
                href="https://github.com/Charan610/APY"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--surface)',
                  border: '1px solid var(--rule)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.7rem 0.85rem',
                  textDecoration: 'none',
                  color: 'var(--ink)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <GithubIcon />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>GitHub Repository</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--ink-soft)', fontFamily: 'var(--font-mono)' }}>Charan610/APY</div>
                  </div>
                </div>
                <ExternalLink size={14} color="var(--ink-soft)" />
              </a>

              {/* Instagram Developer */}
              <a
                href="https://www.instagram.com/charan__3_/"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--surface)',
                  border: '1px solid var(--rule)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.7rem 0.85rem',
                  textDecoration: 'none',
                  color: 'var(--ink)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <InstagramIcon />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>Developer Instagram</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--ink-soft)', fontFamily: 'var(--font-mono)' }}>@charan__3_</div>
                  </div>
                </div>
                <ExternalLink size={14} color="var(--ink-soft)" />
              </a>
            </div>
          </div>
        )}

        {/* Footer Done / Close Button */}
        <div style={{ marginTop: '1.15rem', borderTop: '1px solid var(--rule)', paddingTop: '0.65rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            style={{ width: '100%', padding: '0.5rem', fontWeight: 700, cursor: 'pointer' }}
          >
            Done / Close Modal
          </button>
        </div>
      </div>
    </div>
  );
}
