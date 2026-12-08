import { Platform } from 'react-native';
import { classReminderPlan } from './schedule';
import type { LearningSnapshot } from './learning';
import { logRuntime } from './runtime-logger';

const channelId = 'school-class';
let pending = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const task = pending.then(work);
  pending = task.then(() => {}, () => {});
  return task;
}

export function clearClassReminders() {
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

export function syncClassReminders(getSnapshot: () => LearningSnapshot, prompt = false) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  return serialize(async () => {
    const api = await import('expo-notifications');
    const snapshot = getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed) return false;
    const { account, schedule, classReminders, classReminderMinutes, loggingIn } = snapshot;
    const accountId = loggingIn ? null : account?.lntId ?? null;
    const plan = classReminderPlan(classReminders ? accountId : null, schedule, classReminderMinutes, Date.now());
    if (classReminders) await api.setNotificationChannelAsync(channelId, {
      name: '课前提醒', importance: api.AndroidImportance.HIGH, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
    });
    let permission = await api.getPermissionsAsync();
    if (prompt && !permission.granted && classReminders) permission = await api.requestPermissionsAsync();
    const channel = classReminders ? await api.getNotificationChannelAsync(channelId) : null;
    const permitted = permission.granted && !!channel && channel.importance !== api.AndroidImportance.NONE;
    const desired = new Map(plan.map(item => [item.identifier, {
      identifier: item.identifier, content: {
        title: item.course,
        body: [item.course, item.time, item.rooms.join('、') || '地点待定', item.teachers.join('、')].filter(Boolean).join(' · '),
        data: { source: channelId, accountId: item.accountId, at: item.at, startAt: item.startAt,
          course: item.course, room: item.rooms.join('、'), teacher: item.teachers.join('、') },
      },
      trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: item.at, channelId },
    }]));
    for (const item of await api.getAllScheduledNotificationsAsync()) {
      if (!item.identifier.startsWith(channelId + ':')) continue;
      const next = desired.get(item.identifier);
      if (next && item.content.data?.at === next.content.data.at && item.content.title === next.content.title && item.content.body === next.content.body) desired.delete(item.identifier);
      else await api.cancelScheduledNotificationAsync(item.identifier);
    }
    for (const item of desired.values()) {
      const latest = getSnapshot();
      if (!permitted || latest.loggingIn || latest.account?.lntId !== accountId || !latest.classReminders
        || latest.classReminderMinutes !== classReminderMinutes || latest.schedule !== schedule) break;
      if (item.trigger.date <= Date.now()) continue;
      await api.scheduleNotificationAsync(item);
    }
    for (const item of await api.getPresentedNotificationsAsync()) {
      const { identifier, content: { data } } = item.request;
      if (identifier.startsWith(channelId + ':') && (data?.accountId !== accountId || !classReminders)) await api.dismissNotificationAsync(identifier);
    }
    return !classReminders || !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
}
