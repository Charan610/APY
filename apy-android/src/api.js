import { nativeStorage } from './nativeStorage';
import { Capacitor } from '@capacitor/core';
import { apiCache } from './utils/apiCache';
import { localDate } from './utils/localDate';

let cachedApiUrl = localStorage.getItem('attendance_api_url') || import.meta.env.VITE_API_URL || 'https://apy-i1s1.vercel.app/api';

export function getClientPlatform() {
  try {
    const p = Capacitor.getPlatform();
    return ['android', 'ios'].includes(p) ? p : 'android';
  } catch (e) {
    return 'android';
  }
}

export function getApiBase() {
  const local = localStorage.getItem('attendance_api_url');
  if (local && !local.includes('localhost') && !local.includes('127.0.0.1')) {
    return local;
  }
  return import.meta.env.VITE_API_URL || 'https://apy-i1s1.vercel.app/api';
}

export function setApiBase(url) {
  if (url) {
    let cleanUrl = url.trim();
    if (cleanUrl.endsWith('/')) {
      cleanUrl = cleanUrl.slice(0, -1);
    }
    if (!cleanUrl.endsWith('/api') && !cleanUrl.includes('/api/')) {
      cleanUrl = `${cleanUrl}/api`;
    }
    cachedApiUrl = cleanUrl;
    nativeStorage.setApiUrl(cleanUrl);
    localStorage.setItem('attendance_api_url', cleanUrl);
  }
}

let inMemoryToken = null;
try {
  const t = localStorage.getItem('attendance_jwt_token');
  if (t && t !== 'undefined' && t !== 'null') inMemoryToken = t.trim();
} catch {}

export function getAuthToken() {
  if (inMemoryToken && inMemoryToken !== 'undefined' && inMemoryToken !== 'null') {
    return inMemoryToken;
  }
  try {
    const token = localStorage.getItem('attendance_jwt_token');
    if (token && token !== 'undefined' && token !== 'null' && token.trim() !== '') {
      inMemoryToken = token.trim();
      return inMemoryToken;
    }
  } catch {}
  return null;
}

export function setAuthToken(token) {
  if (token !== inMemoryToken) {
    apiCache.invalidate();
    try {
      localStorage.removeItem('apy_summary_cache');
      localStorage.removeItem('apy_logs_cache');
    } catch {}
  }
  if (token && token !== 'undefined' && token !== 'null' && String(token).trim() !== '') {
    const clean = String(token).trim();
    inMemoryToken = clean;
    try { localStorage.setItem('attendance_jwt_token', clean); } catch {}
    nativeStorage.setToken(clean);
  } else {
    inMemoryToken = null;
    try { localStorage.removeItem('attendance_jwt_token'); } catch {}
    nativeStorage.setToken(null);
  }
}

export async function hydrateNativeSession() {
  try {
    const [storedToken, storedUser, storedApiUrl] = await Promise.all([
      getAuthToken() ? Promise.resolve(getAuthToken()) : nativeStorage.getToken(),
      getStoredUser() ? Promise.resolve(getStoredUser()) : nativeStorage.getUser(),
      nativeStorage.getApiUrl()
    ]);
    if (storedApiUrl && !storedApiUrl.includes('localhost') && !storedApiUrl.includes('127.0.0.1')) {
      try { localStorage.setItem('attendance_api_url', storedApiUrl); } catch {}
    }
    if (storedToken) {
      setAuthToken(storedToken);
    }
    if (storedUser) {
      setStoredUser(storedUser);
    }
    return { token: getAuthToken(), user: getStoredUser() };
  } catch {
    return { token: getAuthToken(), user: getStoredUser() };
  }
}

export const ADMIN_REGISTER_NUMBERS = ['25B91A05D8', '23B91A05C0', '23B91A0588', '23B91A0577'];

export function checkIsAdmin(user) {
  if (!user) return false;
  if (user.is_admin === true || user.is_admin === 1 || user.is_admin === 'true') return true;
  const reg = (user.register_number || '').trim().toUpperCase();
  return ADMIN_REGISTER_NUMBERS.includes(reg);
}

let inMemoryUser = null;
try {
  const u = localStorage.getItem('attendance_user');
  if (u) inMemoryUser = JSON.parse(u);
} catch {}

export function getStoredUser() {
  if (inMemoryUser) return inMemoryUser;
  try {
    const user = localStorage.getItem('attendance_user');
    if (!user) return null;
    const u = JSON.parse(user);
    if (u && typeof u === 'object') {
      u.is_admin = checkIsAdmin(u);
      inMemoryUser = u;
    }
    return inMemoryUser;
  } catch {
    return null;
  }
}

export function setStoredUser(user) {
  if (user) {
    const enriched = {
      ...user,
      is_admin: checkIsAdmin(user)
    };
    inMemoryUser = enriched;
    try { localStorage.setItem('attendance_user', JSON.stringify(enriched)); } catch {}
    nativeStorage.setUser(enriched);
  } else {
    inMemoryUser = null;
    try { localStorage.removeItem('attendance_user'); } catch {}
    nativeStorage.setUser(null);
  }
}

async function request(endpoint, options = {}, retried = false) {
  const token = getAuthToken();
  const baseUrl = getApiBase();
  const platform = getClientPlatform();
  const headers = {
    'Content-Type': 'application/json',
    'X-Client-Platform': platform,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || 6000; // 6s strict timeout prevents 300s socket hang
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      headers,
      signal: options.signal || controller.signal
    });
    clearTimeout(timeoutId);

    const data = await response.json().catch(() => ({}));
    if (token !== getAuthToken() && endpoint !== '/auth/logout') {
      throw new Error('Session changed. Please try again.');
    }
    if (!response.ok) {
      const detail = Array.isArray(data.detail)
        ? data.detail.map(issue => issue.msg).join(' · ')
        : data.detail;
      const err = new Error(detail || data.message || `Request failed with status ${response.status}`);
      err.status = response.status;
      err.detail = data.detail;
      if (response.status === 401 && token && token === getAuthToken() && !['/auth/login', '/auth/logout'].includes(endpoint) && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('apy_auth_expired', { detail: { message: data.detail } }));
      }
      throw err;
    }
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs / 1000}s. Please check your network.`);
    }
    // Retry once for transient network drops on mobile ONLY for GET requests, not mutations
    if (!retried && (options.method === 'GET' || !options.method) && (err.name === 'TypeError' || err.message?.toLowerCase().includes('fetch'))) {
      await new Promise(r => setTimeout(r, 400));
      if (token !== getAuthToken()) throw new Error('Session changed.');
      return request(endpoint, options, true);
    }
    if (err.name === 'TypeError' && err.message?.toLowerCase().includes('fetch')) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error(`Device is currently offline. Please check your mobile data or Wi-Fi connection.`);
      }
      throw new Error(`Cannot connect to server at ${baseUrl}. Please check your internet connection or try again.`);
    }
    throw err;
  }
}

let reminderGeneration = 0;
async function savePreferences(payload) {
  const result = await request('/notifications/preferences', {
    method: 'POST', body: JSON.stringify(payload)
  });
  reminderGeneration++;
  apiCache.invalidate('reminders');
  return result;
}

export const api = {
  semester: change => request('/semester', change
    ? {method:'POST', body: JSON.stringify(change), timeoutMs: 15000}
    : {timeoutMs: 15000}),
  // Auth
  register: (payload) => request('/auth/register', { method: 'POST', body: JSON.stringify({ platform: getClientPlatform(), ...payload }) }),
  login: (payload) => request('/auth/login', { method: 'POST', body: JSON.stringify({ platform: getClientPlatform(), ...payload }) }),
  logout: async () => {
    const previous = getAuthToken();
    try {
      await request('/auth/logout', { method: 'POST' });
    } catch (e) {
      console.warn('Logout server note:', e);
    }
    if (getAuthToken() !== previous) return;
    setAuthToken(null);
    setStoredUser(null);
    apiCache.invalidate();
  },
  getMe: () => request('/auth/me'),
  getMyData: () => request('/auth/my-data'),
  deleteMyAccount: () => request('/auth/account', { method: 'DELETE' }),
  updateBaseline: (payload) => {
    apiCache.invalidate();
    return request('/auth/baseline', { method: 'PUT', body: JSON.stringify(payload) });
  },
  updateSection: (sectionId) => {
    apiCache.invalidate();
    return request('/auth/section', { method: 'PUT', body: JSON.stringify({ section_id: sectionId }) });
  },
  changePin: (payload) => request('/auth/change-pin', { method: 'PUT', body: JSON.stringify(payload) }),

  // Sections
  getSections: () => request('/sections'),
  getSectionTimetable: async (sectionId, forceRefresh = false) => {
    const cacheKey = `timetable_${sectionId}`;
    if (!forceRefresh) {
      const cached = apiCache.get(cacheKey);
      if (cached && !cached.isStale) return cached.data;
    }
    const data = await request(`/sections/${sectionId}/timetable`);
    if (data) {
      apiCache.set(cacheKey, data, 60000);
      try { localStorage.setItem(`apy_tt_cache_${sectionId}`, JSON.stringify(data.timetable_by_day || data)); } catch {}
    }
    return data;
  },
  createSection: (payload) => {
    apiCache.invalidate();
    return request('/sections/create', { method: 'POST', body: JSON.stringify(payload) });
  },
  updateTimetable: (sectionId, payload) => {
    apiCache.invalidate();
    return request(`/sections/${sectionId}/timetable`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  // Date-specific extras use confirmed writes, independently of regular logs.
  getExtraClasses: (start, end) => request(`/attendance/extra-classes?${new URLSearchParams({ start_date: start, end_date: end })}`),
  addExtraClass: async (payload) => {
    const result = await request('/attendance/extra-classes', { method: 'POST', body: JSON.stringify(payload) });
    apiCache.invalidate();
    return result;
  },
  updateExtraClass: async (id, payload) => {
    const result = await request(`/attendance/extra-classes/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
    apiCache.invalidate();
    return result;
  },
  deleteExtraClass: async (id) => {
    const result = await request(`/attendance/extra-classes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    apiCache.invalidate();
    return result;
  },

  // Attendance
  getLogs: async (startDate = '', endDate = '', forceRefresh = false) => {
    const cacheKey = `logs_${startDate}_${endDate}`;
    if (!forceRefresh) {
      const cached = apiCache.get(cacheKey);
      if (cached && !cached.isStale) return cached.data;
    }
    const data = await request(`/attendance/logs?start_date=${startDate || ''}&end_date=${endDate || ''}`);
    if (data) {
      apiCache.set(cacheKey, data, 20000);
      try { localStorage.setItem('apy_logs_cache', JSON.stringify(data.logs_by_date || data)); } catch {}
    }
    return data;
  },
  markAttendance: async (logDate, entries) => {
    apiCache.invalidate();
    return request('/attendance/mark', {
      method: 'POST',
      body: JSON.stringify({ log_date: logDate, entries })
    });
  },
  getSummary: async (forceRefresh = false) => {
    const cacheKey = 'summary';
    if (!forceRefresh) {
      const cached = apiCache.get(cacheKey);
      if (cached && !cached.isStale) return cached.data;
    }
    const data = await request('/attendance/summary');
    if (data) {
      apiCache.set(cacheKey, data, 30000);
      try { localStorage.setItem('apy_summary_cache', JSON.stringify(data)); } catch {}
    }
    return data;
  },
  getForecast: (targetDate) => request(`/attendance/forecast?target_date=${targetDate}`),
  getTargetCalculation: (targetPct = 75) => request(`/attendance/target-calculator?target_percentage=${targetPct}`),
  exportCsv: async () => {
    const token = getAuthToken();
    const baseUrl = getApiBase();
    const platform = getClientPlatform();
    const response = await fetch(`${baseUrl}/attendance/export-csv`, {
      headers: {
        'X-Client-Platform': platform,
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    });
    if (!response.ok) throw new Error('Failed to export CSV');
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apy_attendance_${localDate()}.csv`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();
  },

  // Admin
  triggerBackup: () => request('/admin/backup', { method: 'POST' }),
  getAdminUsers: (limit = 200) => request(`/admin/users?limit=${limit}`),
  searchStudent: (regNo) => request(`/admin/search?register_number=${encodeURIComponent(regNo)}`),
  resetStudentPin: (regNo, customPin = null) => request('/admin/reset-pin', {
    method: 'POST',
    body: JSON.stringify({ target_register_number: regNo, custom_pin: customPin || null })
  }),
  getAdminResetLogs: (limit = 25) => request(`/admin/reset-logs?limit=${limit}`),
  getAdminAuditLogs: (limit = 50) => request(`/admin/audit-logs?limit=${limit}`),
  getPlatformStats: () => request('/admin/platform-stats'),

  // Daily Reminder Notifications
  getNotificationConfig: async ({cached = false} = {}) => {
    const entry = apiCache.get('reminders');
    if (cached && entry && !entry.isStale) return entry.data;
    const generation = reminderGeneration;
    const config = await request('/notifications/config');
    if (generation === reminderGeneration) apiCache.set('reminders', config, 300000);
    return config;
  },
  saveNotificationConfig: savePreferences,
  updateNotificationPreferences: savePreferences,
  savePushSubscription: (payload) => request('/notifications/subscribe', {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  removePushSubscription: (payload) => request('/notifications/unsubscribe', {
    method: 'POST',
    body: JSON.stringify(payload || {})
  }),
  sendTestNotification: () => request('/notifications/test', { method: 'POST' }),

  // APK Update Broadcasts & Device Sync
  broadcastApkUpdate: (payload = {}) => request('/admin/broadcast-apk-update', {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  getApkBroadcasts: (limit = 20) => request(`/admin/apk-broadcasts?limit=${limit}`),
  getLatestApkInfo: () => request('/notifications/latest-apk'),
  syncUserDevice: (platform = 'android', appVersion = '') => request('/notifications/sync-device', {
    method: 'POST',
    body: JSON.stringify({ platform, app_version: appVersion })
  })
};

