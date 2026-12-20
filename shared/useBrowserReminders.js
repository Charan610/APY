import { useEffect } from 'react';

export function useBrowserReminders(api, account, enabled) {
  useEffect(() => {
    if (!enabled) return;
    let lastReminder;
    let stopped = false;

    const checkReminders = async () => {
      try {
        if (
          typeof window === 'undefined' ||
          !('Notification' in window) ||
          Notification.permission !== 'granted'
        ) {
          return;
        }

        const now = new Date();
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const currentTimeStr = `${hours}:${minutes}`;

        const reminderKey = now.toDateString() + currentTimeStr;
        if (lastReminder === reminderKey) return;

        const config = await api
          .getNotificationConfig({ cached: true })
          .catch(() => null);
        if (stopped || lastReminder === reminderKey) return;
        if (!config || !config.enabled || !Array.isArray(config.active_times))
          return;

        const matchingTime = config.active_times.find(
          (t) => t.time_of_day === currentTimeStr,
        );
        if (matchingTime) {
          lastReminder = reminderKey;
          try {
            if ('serviceWorker' in navigator) {
              const reg = await navigator.serviceWorker.ready;
              if (stopped) return;
              await reg.showNotification('Attendance Tracker ⏰', {
                body: 'Did you attend your classes today? Tap to record your attendance.',
                icon: '/favicon.svg',
                badge: '/favicon.svg',
                tag: `attendance-reminder-${currentTimeStr}`,
                renotify: true,
                data: { url: '/?tab=today' },
              });
            } else {
              new Notification('Attendance Tracker ⏰', {
                body: 'Did you attend your classes today? Tap to record your attendance.',
                icon: '/favicon.svg',
              });
            }
          } catch (notifErr) {
            new Notification('Attendance Tracker ⏰', {
              body: 'Did you attend your classes today? Tap to record your attendance.',
              icon: '/favicon.svg',
            });
          }
        }
      } catch (e) {
        // Non-blocking catch
      }
    };

    checkReminders();
    const interval = setInterval(checkReminders, 10000);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [enabled, account, api]);
}
