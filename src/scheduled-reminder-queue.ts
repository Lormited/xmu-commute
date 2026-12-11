import { Platform } from 'react-native';

type Notifications = typeof import('expo-notifications');

export const reminderChannels = {
  attendance: { id: 'school-attendance', name: '签到提醒' },
  exam: { id: 'school-exam', name: '考试提醒' },
  class: { id: 'school-class', name: '课前提醒' },
} as const;

export async function prepareReminderChannel(api: Notifications, id: string, name: string, enabled: boolean, prompt: boolean) {
  if (!enabled) return false;
  const permission = await api.getPermissionsAsync();
  let channel = await api.setNotificationChannelAsync(id, {
    name, importance: api.AndroidImportance.DEFAULT, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
  });
  if (!permission.granted) {
    if (!prompt || !(await api.requestPermissionsAsync()).granted) return false;
    channel = await api.getNotificationChannelAsync(id);
  }
  return !!channel && channel.importance !== api.AndroidImportance.NONE;
}

// Join readers only until the OS query starts. A later reader may follow a write or delivery.
function reminderListing<T>(list: (api: Notifications) => Promise<T[]>, identifier: (item: T) => string) {
  let next: Promise<Map<string, T[]>> | undefined;
  return async (api: Notifications, channelId: string) => {
    next ??= Promise.resolve().then(async () => {
      next = undefined;
      const groups = new Map<string, T[]>();
      for (const item of await list(api)) {
        const tag = identifier(item);
        const separator = tag.indexOf(':');
        if (separator < 0) continue;
        const channel = tag.slice(0, separator);
        const items = groups.get(channel);
        if (items) items.push(item);
        else groups.set(channel, [item]);
      }
      return groups;
    });
    return (await next).get(channelId) ?? [];
  };
}

export const scheduledReminders = reminderListing(api => api.getAllScheduledNotificationsAsync(), item => item.identifier);
export const presentedReminders = reminderListing(api => api.getPresentedNotificationsAsync(), item => item.request.identifier);

export function createScheduledReminderQueue(channelId: string) {
  let pending = Promise.resolve();
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const task = pending.then(work);
    pending = task.then(() => {}, () => {});
    return task;
  }
  function settleAccount(accountId?: number | null) {
    if (accountId === undefined || Platform.OS !== 'android') return pending;
    return serialize(async () => {
      const api = await import('expo-notifications');
      for (const item of await scheduledReminders(api, channelId)) {
        if (accountId === null || item.content.data?.accountId !== accountId) await api.cancelScheduledNotificationAsync(item.identifier);
      }
      for (const item of await presentedReminders(api, channelId)) {
        if (accountId === null || item.request.content.data?.accountId !== accountId) await api.dismissNotificationAsync(item.request.identifier);
      }
    });
  }
  return { serialize, settleAccount };
}
