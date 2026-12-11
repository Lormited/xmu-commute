import { Platform } from 'react-native';

type Notifications = typeof import('expo-notifications');

export const reminderChannels = {
  attendance: { id: 'school-attendance', name: '签到提醒' },
  exam: { id: 'school-exam', name: '考试提醒' },
  class: { id: 'school-class', name: '课前提醒' },
} as const;

export async function prepareReminderChannel(api: Notifications, id: string, name: string, enabled: boolean, prompt: boolean) {
  if (!enabled) return false;
  await api.setNotificationChannelAsync(id, {
    name, importance: api.AndroidImportance.DEFAULT, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
  });
  let permission = await api.getPermissionsAsync();
  if (prompt && !permission.granted) permission = await api.requestPermissionsAsync();
  const channel = await api.getNotificationChannelAsync(id);
  return permission.granted && !!channel && channel.importance !== api.AndroidImportance.NONE;
}

const nativeListings = {
  scheduled: (api: Notifications) => api.getAllScheduledNotificationsAsync(),
  presented: (api: Notifications) => api.getPresentedNotificationsAsync(),
};
export type ReminderListings = typeof nativeListings;

function pairedListing<T>(list: (api: Notifications) => Promise<T>) {
  // Each channel arrives after its preceding queue work, or releases its place on failure/skip.
  const waiting = new Set([0, 1]);
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  function arrive(index: number) {
    waiting.delete(index);
    if (!waiting.size) release();
  }
  let result: Promise<T> | undefined;
  return {
    read(index: number, api: Notifications) {
      arrive(index);
      return result ??= ready.then(() => list(api));
    },
    arrive,
  };
}

export function pairedReminderWork<T>(first: (lists: ReminderListings) => Promise<T>, second: (lists: ReminderListings) => Promise<T>) {
  const scheduled = pairedListing(nativeListings.scheduled);
  const presented = pairedListing(nativeListings.presented);
  return [first, second].map((work, index) => work({
    scheduled: api => scheduled.read(index, api),
    presented: api => presented.read(index, api),
  }).finally(() => {
    scheduled.arrive(index);
    presented.arrive(index);
  }));
}

export async function scheduledReminders(api: Notifications, channelId: string, lists = nativeListings) {
  return (await lists.scheduled(api)).filter(item => item.identifier.startsWith(channelId + ':'));
}

export async function presentedReminders(api: Notifications, channelId: string, lists = nativeListings) {
  return (await lists.presented(api)).filter(item => item.request.identifier.startsWith(channelId + ':'));
}

export function createScheduledReminderQueue(channelId: string) {
  let pending = Promise.resolve();
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const task = pending.then(work);
    pending = task.then(() => {}, () => {});
    return task;
  }
  function settleAccount(accountId?: number | null, lists?: ReminderListings) {
    if (accountId === undefined || Platform.OS !== 'android') return pending;
    return serialize(async () => {
      const api = await import('expo-notifications');
      for (const item of await scheduledReminders(api, channelId, lists)) {
        if (accountId === null || item.content.data?.accountId !== accountId) await api.cancelScheduledNotificationAsync(item.identifier);
      }
      for (const item of await presentedReminders(api, channelId, lists)) {
        if (accountId === null || item.request.content.data?.accountId !== accountId) await api.dismissNotificationAsync(item.request.identifier);
      }
    });
  }
  return { serialize, settleAccount };
}
