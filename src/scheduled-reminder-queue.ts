import { Platform } from 'react-native';

type Notifications = typeof import('expo-notifications');

export const reminderChannels = {
  attendance: { id: 'school-attendance', name: '签到提醒' },
  exam: { id: 'school-exam', name: '考试提醒' },
  class: { id: 'school-class', name: '课前提醒' },
} as const;

export type ReminderKind = keyof typeof reminderChannels;
export type ReminderName = (typeof reminderChannels)[ReminderKind]['name'];

function authorized(permission: Awaited<ReturnType<Notifications['getPermissionsAsync']>>) {
  return permission.granted && permission.status !== 'denied';
}

export async function getBlockedReminderChannels() {
  if (Platform.OS !== 'android') return [];
  const channels = Object.values(reminderChannels);
  if (Number(Platform.Version) < 26) return channels.map(channel => channel.name);
  const api = await import('expo-notifications');
  if (!authorized(await api.getPermissionsAsync())) return channels.map(channel => channel.name);
  const blocked = (await api.getNotificationChannelsAsync()).filter(channel => channel.importance === api.AndroidImportance.NONE);
  return channels.filter(channel => blocked.some(item => item.id === channel.id)).map(channel => channel.name);
}

export async function prepareReminderChannel(api: Notifications, id: string, name: string, enabled: boolean, prompt: boolean) {
  if (!enabled) return false;
  await api.setNotificationChannelAsync(id, {
    name, importance: api.AndroidImportance.DEFAULT, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
  });
  let permission = await api.getPermissionsAsync();
  if (prompt && !permission.granted && permission.canAskAgain !== false) permission = await api.requestPermissionsAsync();
  const channel = await api.getNotificationChannelAsync(id);
  return authorized(permission) && !!channel && channel.importance !== api.AndroidImportance.NONE;
}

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
      for (const item of await api.getAllScheduledNotificationsAsync()) {
        if (item.identifier.startsWith(channelId + ':') && (accountId === null || item.content.data?.accountId !== accountId)) await api.cancelScheduledNotificationAsync(item.identifier);
      }
      for (const item of await api.getPresentedNotificationsAsync()) {
        if (item.request.identifier.startsWith(channelId + ':') && (accountId === null || item.request.content.data?.accountId !== accountId)) await api.dismissNotificationAsync(item.request.identifier);
      }
    });
  }
  return { serialize, settleAccount };
}
