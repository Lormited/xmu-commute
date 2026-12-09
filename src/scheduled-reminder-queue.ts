import { Platform } from 'react-native';

export function createScheduledReminderQueue(channelId: string) {
  let pending = Promise.resolve();
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const task = pending.then(work);
    pending = task.then(() => {}, () => {});
    return task;
  }
  function clear() {
    if (Platform.OS !== 'android') return Promise.resolve();
    return serialize(async () => {
      const api = await import('expo-notifications');
      for (const item of await api.getAllScheduledNotificationsAsync()) {
        if (item.identifier.startsWith(channelId + ':')) await api.cancelScheduledNotificationAsync(item.identifier);
      }
      for (const item of await api.getPresentedNotificationsAsync()) {
        if (item.request.identifier.startsWith(channelId + ':')) await api.dismissNotificationAsync(item.request.identifier);
      }
    });
  }
  return { serialize, clear };
}
