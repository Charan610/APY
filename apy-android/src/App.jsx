import { useBrowserReminders } from '../../shared/useBrowserReminders';
import Semester from '../../shared/Semester';
import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { api, getClientPlatform, getStoredUser, getAuthToken, setAuthToken, setStoredUser, checkIsAdmin, hydrateNativeSession } from './api';
import Header from './components/Header';
import AuthModal from './components/AuthModal';
import OfflineBanner from './components/OfflineBanner';
import LiquidNavbar from './components/LiquidNavbar';
import AppLaunchExperience from './components/AppLaunchExperience';
import { registerServiceWorker, isNative, clearNativeReminders } from './notifications';
import { startNativeReminderLifecycle } from './nativeReminderLifecycle';
import { checkForAppUpdate, getCachedAppUpdate, installAppUpdate, CURRENT_APP_VERSION } from './updateChecker';

const DashboardTab = lazy(() => import('./components/DashboardTab'));
const TimetableTab = lazy(() => import('./components/TimetableTab'));
const ForecastTab = lazy(() => import('./components/ForecastTab'));
const TodayTab = lazy(() => import('./components/TodayTab'));
const SettingsModal = lazy(() => import('./components/SettingsModal'));
const NotificationPromptModal = lazy(() => import('./components/NotificationPromptModal'));
const AdminModal = lazy(() => import('./components/AdminModal'));

export default function App() {
  const [termSummary, setTermSummary] = useState(undefined);
  const [user, setUser] = useState(() => getStoredUser());
  const [hasUpdate, setHasUpdate] = useState(() => Boolean(getCachedAppUpdate()?.hasUpdate));
  const [updateInfo, setUpdateInfo] = useState(() => getCachedAppUpdate());
  const [summary, setSummary] = useState(() => {
    if (!getAuthToken()) return null;
    try {
      const cached = localStorage.getItem('apy_summary_cache');
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab');
      if (['today', 'dashboard', 'timetable', 'forecast'].includes(tabParam)) {
        return tabParam;
      }
    } catch {}
    return 'today';
  });

  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState('profile');
  const [showNotifPrompt, setShowNotifPrompt] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const headerLogoRef = useRef(null);
  const headerTitleRef = useRef(null);
  const attendanceTargetRef = useRef(null);
  const [hasPlayedIntro, setHasPlayedIntro] = useState(() => {
    try {
      return sessionStorage.getItem('apy_intro_played') === 'true';
    } catch {
      return false;
    }
  });
  const [isHeaderBrandVisible, setIsHeaderBrandVisible] = useState(() => {
    try {
      return sessionStorage.getItem('apy_intro_played') === 'true';
    } catch {
      return false;
    }
  });
  const [isWidgetVisible, setIsWidgetVisible] = useState(() => {
    try {
      return sessionStorage.getItem('apy_intro_played') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => startNativeReminderLifecycle(), [user?.id, user?.register_number]);

  // Respect OS reduced-motion accessibility preference
  useEffect(() => {
    const isReduced = typeof window !== 'undefined' && 
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (isReduced) {
      setHasPlayedIntro(true);
      setIsHeaderBrandVisible(true);
      setIsWidgetVisible(true);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.__replayIntro = () => {
        setActiveTab('today');
        document.querySelector('.app-main-content')?.scrollTo({ top: 0, behavior: 'instant' });
        try { sessionStorage.removeItem('apy_intro_played'); } catch {}
        setIsHeaderBrandVisible(false);
        setIsWidgetVisible(false);
        setHasPlayedIntro(false);
      };
    }
  }, []);

  useEffect(() => {
    // 1. Initialize background service worker
    registerServiceWorker();

    // 2. Initialize user session & check notification prompt eligibility
    initSession();

    // 3. Direct URL / Query deep-linking to Admin Modal (?tab=admin or ?admin=true or #admin)
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('tab') === 'admin' || params.get('admin') === 'true' || params.get('admin') === '1' || window.location.hash === '#admin') {
        setShowAdminModal(true);
      }
    } catch {}

    // 4. Silent, non-blocking update check
    checkForAppUpdate().then((res) => {
      if (res) {
        setHasUpdate(Boolean(res.hasUpdate));
        setUpdateInfo(res);
      }
    }).catch(() => {});


    // Listen for auth expiration events
    const handleAuthExpired = () => {
      clearNativeReminders().catch(error => console.warn('Reminder cleanup:', error.message));
      setSummary(null);
      setTermSummary(undefined);
      setShowNotifPrompt(false);
      setUser(null);
      setAuthToken(null);
      setStoredUser(null);
    };
    window.addEventListener('apy_auth_expired', handleAuthExpired);
    return () => window.removeEventListener('apy_auth_expired', handleAuthExpired);
  }, []);

  useEffect(() => {
    if (user?.id && getAuthToken()) api.syncUserDevice(getClientPlatform(), CURRENT_APP_VERSION).catch(() => {});
  }, [user?.id]);

  useBrowserReminders(api, user?.register_number, Boolean(user) && !isNative());

  const checkNotificationPromptEligibility = async () => {
    try {
      const dismissed = localStorage.getItem('apy_notif_prompt_dismissed');
      if (dismissed) return;

      const config = await api.getNotificationConfig();
      if (!config.has_preferences) {
        // First-time user without reminder configuration -> show prompt
        setShowNotifPrompt(true);
      }
    } catch (e) {
      // Quietly ignore if offline or network failure
    }
  };

  const initSession = async () => {

    let token = getAuthToken();
    if (!token) {
      const restored = await hydrateNativeSession();
      token = restored?.token || null;
      if (restored?.user) {
        setUser(restored.user);
      }
    }
    if (!token) return;

    try {
      const userData = await api.getMe();
      if (token !== getAuthToken()) return;
      if (userData && userData.user) {
        const u = {
          ...userData.user,
          is_admin: checkIsAdmin(userData.user)
        };
        setUser(u);
        setStoredUser(u);
        checkNotificationPromptEligibility();
      }
    } catch (err) {
      // Ignore transient errors; user continues using cached credentials
    }
  };

  const handleAttendanceUpdated = (freshSummary) => {
    if (freshSummary) {
      setSummary(freshSummary);
      try {
        localStorage.setItem('apy_summary_cache', JSON.stringify(freshSummary));
      } catch {}
    } else {
      loadSummary();
    }
  };

  const loadSummary = async () => {
    try {
      const data = await api.getSummary();
      setSummary(data);
      try {
        localStorage.setItem('apy_summary_cache', JSON.stringify(data));
      } catch {}
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (termSummary === null && user) loadSummary();
  }, [termSummary === null, user?.id, user?.section_id]);

  const handleAuthSuccess = (authenticatedUser) => {
    setSummary(null);
    setTermSummary(undefined);
    const u = {
      ...authenticatedUser,
      is_admin: checkIsAdmin(authenticatedUser)
    };
    setUser(u);
    setStoredUser(u);
    checkNotificationPromptEligibility();
    if (checkIsAdmin(u)) {
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('admin') === 'true' || params.get('tab') === 'admin' || window.location.hash === '#admin') {
          setShowAdminModal(true);
        }
      } catch {}
    }
  };

  const handleLogout = () => {
    clearNativeReminders().catch(error => console.warn('Reminder cleanup:', error.message));
    try {
      api.logout();
    } catch {}
    setAuthToken(null);
    setStoredUser(null);
    setUser(null);
    setSummary(null);
    setTermSummary(undefined);
    setActiveTab('today');
    setShowNotifPrompt(false);
    setHasPlayedIntro(false);
    setIsHeaderBrandVisible(false);
    setIsWidgetVisible(false);
    try {
      sessionStorage.removeItem('apy_intro_played');
    } catch {}
  };

  return (
    <div className="app-viewport">
      <OfflineBanner />
      {!user ? (
        <AuthModal onAuthSuccess={handleAuthSuccess} />
      ) : (
        <>
          <div className="dashboard-content-layer">
            <Header
              user={user}
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              onOpenSettings={() => {
                setSettingsTab('profile');
                setShowSettings(true);
              }}
              onOpenReminders={() => {
                setSettingsTab('reminders');
                setShowSettings(true);
              }}
              onOpenAdmin={() => setShowAdminModal(true)}
              onLogout={handleLogout}
              hasUpdate={hasUpdate}
              brandLogoRef={headerLogoRef}
              brandTitleRef={headerTitleRef}
              isBrandVisible={isHeaderBrandVisible}
            />

            {/* Real-time Update Notification Banner for Previous Versions */}
            {hasUpdate && updateInfo && (
              <aside 
                aria-label="App update available"
                className="update-notification-banner"
                style={{
                  background: 'linear-gradient(135deg, #1e293b, #0f172a)',
                  borderBottom: '1px solid rgba(245, 158, 11, 0.4)',
                  padding: '10px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                  position: 'relative',
                  zIndex: 35
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <span style={{ fontSize: '20px' }}>🚀</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: '#f8fafc', fontSize: '12.5px', fontWeight: 700, lineHeight: 1.2 }}>
                      New APY Update (v{updateInfo.latestVersion || '1.4.6'})
                    </div>
                    <div style={{ color: '#94a3b8', fontSize: '11px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      Tap to update and install latest enhancements
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (updateInfo.apkUrl) {
                      installAppUpdate(updateInfo.apkUrl);
                    } else {
                      setSettingsTab('about');
                      setShowSettings(true);
                    }
                  }}
                  style={{
                    background: 'linear-gradient(135deg, #d97706, #b45309)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '20px',
                    padding: '7px 14px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    boxShadow: '0 2px 8px rgba(217, 119, 6, 0.35)',
                    flexShrink: 0
                  }}
                >
                  Update Now
                </button>
              </aside>
            )}

            <main className="app-main-content">
              <Semester key={user.register_number + ':' + user.section_id} account={user.register_number} api={api} tab={activeTab} onTerm={setTermSummary}>
                <Suspense fallback={<p role="status">Loading 2-1…</p>}>
                {activeTab === 'today' && (
                  <TodayTab
                    user={user}
                    summary={summary}
                    onAttendanceUpdated={handleAttendanceUpdated}
                    attendanceTargetRef={attendanceTargetRef}
                    isWidgetVisible={isWidgetVisible}
                  />
                )}

                {activeTab === 'dashboard' && (
                  <DashboardTab
                    summary={summary}
                    user={user}
                  />
                )}

                {activeTab === 'timetable' && (
                  <TimetableTab
                    user={user}
                    onTimetableUpdated={loadSummary}
                  />
                )}

                {activeTab === 'forecast' && (
                  <ForecastTab
                    user={user}
                  />
                )}
                </Suspense>
              </Semester>
            </main>

            {/* Floating Liquid-Glass Bottom Navigation Bar */}
            <LiquidNavbar
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              isAdmin={checkIsAdmin(user)}
              onOpenAdmin={() => setShowAdminModal(true)}
            />
          </div>

          {/* Continuous App Launch Flight & Settlement Experience */}
          {!hasPlayedIntro && (
            <AppLaunchExperience
              user={user}
              summary={termSummary === null ? summary : {overall: termSummary || {percentage:0}}}
              brandLogoRef={headerLogoRef}
              brandTitleRef={headerTitleRef}
              attendanceTargetRef={attendanceTargetRef}
              onBrandLanded={() => {
                setIsHeaderBrandVisible(true);
              }}
              onWidgetRevealed={() => {
                setIsWidgetVisible(true);
              }}
              onFinish={() => {
                setHasPlayedIntro(true);
                setIsHeaderBrandVisible(true);
                setIsWidgetVisible(true);
                try {
                  sessionStorage.setItem('apy_intro_played', 'true');
                } catch {}
              }}
            />
          )}

          {/* Lazy-Loaded Dialogs and Modals */}
          <Suspense fallback={null}>
            {showNotifPrompt && (
              <NotificationPromptModal
                isOpen={showNotifPrompt}
                onClose={() => setShowNotifPrompt(false)}
                onConfigUpdated={() => {
                  setShowNotifPrompt(false);
                }}
              />
            )}

            {showSettings && (
              <SettingsModal
                isOpen={showSettings}
                initialTab={settingsTab}
                onClose={() => setShowSettings(false)}
                user={user}
                onOpenAdmin={() => setShowAdminModal(true)}
                onUserUpdated={(updatedUser) => {
                  if (updatedUser) {
                    setUser(updatedUser);
                    setStoredUser(updatedUser);
                  }
                  initSession();
                }}
              />
            )}

            {checkIsAdmin(user) && showAdminModal && (
              <AdminModal
                isOpen={showAdminModal}
                onClose={() => setShowAdminModal(false)}
                currentUser={user}
              />
            )}
          </Suspense>
        </>
      )}
    </div>
  );
}
