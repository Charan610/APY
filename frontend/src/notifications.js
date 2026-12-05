import { api } from './api';

export function urlBase64ToUint8Array(base64String) {
  if (!base64String || typeof base64String !== 'string') {
    throw new Error('VAPID public key must be a valid base64 string.');
  }
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/\-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    console.warn('Web Push / Service Worker not supported in this browser.');
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    if (registration) {
      registration.update();
    }

    // Activation must not interrupt the intro or a user's attendance edits.
    // The network-first navigation handler picks up new releases on the next visit.
    await navigator.serviceWorker.ready;
    return registration;
  } catch (error) {
    console.error('Service Worker registration failed:', error);
    return null;
  }
}

export function isNative() {
  return false;
}

export async function scheduleNativeReminders() {}

export async function sendNativeTestNotification() {
  return api.sendTestNotification();
}

export function isPushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function getNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestNotificationPermissionAndSubscribe(vapidPublicKey) {
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported by your current browser.');
  }

  // 1. Resolve VAPID key if not provided
  let keyToUse = vapidPublicKey;
  if (!keyToUse) {
    const config = await api.getNotificationConfig();
    keyToUse = config?.vapid_public_key;
  }

  if (!keyToUse || typeof keyToUse !== 'string' || keyToUse.length < 20) {
    throw new Error('Server VAPID public key could not be retrieved. Please check connection and try again.');
  }

  // 2. Request browser notification permission
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied' ? 'Notification permission was denied in browser settings. Please allow notifications for this site.' : 'Notification permission was not granted.');
  }

  // 3. Register / retrieve service worker registration
  const registration = await registerServiceWorker();
  if (!registration) {
    throw new Error('Could not initialize service worker for push notifications.');
  }

  // 4. Subscribe to push manager with VAPID key
  const convertedKey = urlBase64ToUint8Array(keyToUse);
  
  // Unsubscribe any previous/stale subscription so the active VAPID key is guaranteed
  try {
    const existingSub = await registration.pushManager.getSubscription();
    if (existingSub) {
      await existingSub.unsubscribe();
    }
  } catch (e) {
    console.warn('Subscription reset note:', e);
  }

  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: convertedKey
  });

  const subJson = subscription.toJSON();
  return {
    endpoint: subJson.endpoint,
    keys: {
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth
    }
  };
}

export async function ensureActivePushSubscription(vapidPublicKey) {
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported by your current browser.');
  }

  const permission = Notification.permission;
  if (permission === 'denied') {
    throw new Error('Notifications are blocked in your browser settings. Please allow notifications for this site in your browser bar.');
  }

  let keyToUse = vapidPublicKey;
  if (!keyToUse) {
    const config = await api.getNotificationConfig();
    keyToUse = config?.vapid_public_key;
  }

  if (!keyToUse) {
    throw new Error('Server VAPID public key could not be retrieved.');
  }

  if (permission !== 'granted') {
    const reqPerm = await Notification.requestPermission();
    if (reqPerm !== 'granted') {
      throw new Error(reqPerm === 'denied' ? 'Notifications are blocked in your browser settings. Please allow notifications for this site in your browser bar.' : 'Notification permission was not granted.');
    }
  }

  const registration = await registerServiceWorker();
  if (!registration) {
    throw new Error('Could not initialize service worker for push notifications.');
  }

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    const convertedKey = urlBase64ToUint8Array(keyToUse);
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: convertedKey
    });
  }

  const subJson = subscription.toJSON();
  const subData = {
    endpoint: subJson.endpoint,
    keys: {
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth
    }
  };

  await api.savePushSubscription(subData);
  return subData;
}

export async function unsubscribeFromPush() {
  if (!isPushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      return endpoint;
    }
  } catch (e) {
    console.error('Error unsubscribing:', e);
  }
  return null;
}


// Shared settings UI calls these only for the native application.
export function captureNativeReminderSession() { return null; }
export async function getNativeNotificationDiagnostics() { return null; }
export async function openNativeExactAlarmSettings() { return null; }

export function assertNativeReminderSession() {}
