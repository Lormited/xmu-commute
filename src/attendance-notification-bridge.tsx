import { useEffect } from 'react';
import { Platform } from 'react-native';
import { router, useRootNavigationState } from 'expo-router';
import type { NotificationResponse } from 'expo-notifications';
import { useDemo } from './demo-context';
import { schoolLearning } from './school-reminder-device';
import { logRuntime } from './runtime-logger';

export function AttendanceNotificationBridge() {
  const { data: { ready } } = useDemo();
  const navigation = useRootNavigationState();
  useEffect(() => {
    if (Platform.OS !== 'android' || !ready || !navigation?.key) return;
    let active = true;
    let subscription: { remove(): void } | undefined;
    void import('expo-notifications').then(api => {
      if (!active) return;
      // Current attendance reminders are posted directly by the native job.
      void api.getAllScheduledNotificationsAsync().then(items => Promise.all(items.filter(item => item.identifier.startsWith('school-attendance:')).map(item => api.cancelScheduledNotificationAsync(item.identifier)))).catch(error => { void logRuntime('notification', 'failed', error); });
      const seen = new Set<string>();
      function handle(response: NotificationResponse | null) {
        if (!active || response?.actionIdentifier !== api.DEFAULT_ACTION_IDENTIFIER) return;
        const { date, request: { identifier, content: { data } } } = response.notification;
        const key = `${identifier}:${date}`;
        if (seen.has(key)) return;
        seen.add(key);
        const { source, rollcallId, accountId } = data ?? {};
        try {
          const snapshot = schoolLearning.getSnapshot();
          if (source === 'school' && snapshot.authenticated && !snapshot.loggingIn && accountId === snapshot.account?.lntId && typeof rollcallId === 'string' && rollcallId.trim()) {
            router.push({ pathname: '/attendance', params: { id: rollcallId } });
          } else if (source === 'school-exam' && !snapshot.loggingIn && snapshot.account && accountId === snapshot.account.lntId) {
            router.push('/exams');
          }
          const latest = active ? api.getLastNotificationResponse()?.notification : undefined;
          if (latest?.request.identifier === identifier && latest.date === date) {
            api.clearLastNotificationResponse();
          }
        } catch {}
      }
      subscription = api.addNotificationResponseReceivedListener(handle);
      handle(api.getLastNotificationResponse());
    }).catch(() => {});
    return () => { active = false; subscription?.remove(); };
  }, [ready, navigation?.key]);
  return null;
}
