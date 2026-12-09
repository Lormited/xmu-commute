import { Platform } from 'react-native';
import { classReminderPlan } from './schedule';
import type { LearningSnapshot } from './learning';
import { logRuntime } from './runtime-logger';
import { createScheduledReminderQueue, prepareReminderChannel, reminderChannels } from './scheduled-reminder-queue';

const { id: channelId, name: channelName } = reminderChannels.class;
const { serialize, settleAccount: settleClassAccount } = createScheduledReminderQueue(channelId);
export { settleClassAccount };

export function syncClassReminders(getSnapshot: () => LearningSnapshot, prompt = false) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  return serialize(async () => {
    const api = await import('expo-notifications');
    const snapshot = getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed || snapshot.loggingIn) return false;
    const { account, schedule, classReminders, classReminderMinutes } = snapshot;
    const accountId = account?.lntId ?? null;
    const plan = classReminderPlan(classReminders ? accountId : null, schedule, classReminderMinutes, Date.now());
    const permitted = await prepareReminderChannel(api, channelId, channelName, classReminders, prompt);
    const desired = new Map(plan.map(item => [item.identifier, {
      identifier: item.identifier, content: {
        title: item.course,
        autoDismiss: false,
        body: [item.course, item.time, item.rooms.join('、') || '地点待定', item.teachers.join('、')].filter(Boolean).join(' · '),
        data: { source: channelId, accountId: item.accountId, at: item.at, startAt: item.startAt,
          course: item.course, room: item.rooms.join('、'), teacher: item.teachers.join('、') },
      },
      trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: item.at, channelId },
    }]));
    const replacements = new Set<string>();
    for (const item of await api.getAllScheduledNotificationsAsync()) {
      if (!item.identifier.startsWith(channelId + ':')) continue;
      const next = desired.get(item.identifier);
      if (!next || item.content.data?.at !== next.content.data.at) await api.cancelScheduledNotificationAsync(item.identifier);
      else if (item.content.title === next.content.title && item.content.body === next.content.body
        && "autoDismiss" in item.content && item.content.autoDismiss === false) desired.delete(item.identifier);
      else replacements.add(item.identifier);
    }
    for (const item of desired.values()) {
      const latest = getSnapshot();
      if (!permitted || latest.account?.lntId !== accountId || !latest.classReminders
        || latest.classReminderMinutes !== classReminderMinutes || latest.schedule !== schedule) break;
      if (item.trigger.date <= Date.now() && !replacements.has(item.identifier)) continue;
      await api.scheduleNotificationAsync(item);
    }
    for (const item of await api.getPresentedNotificationsAsync()) {
      const { identifier, content: { data } } = item.request;
      if (identifier.startsWith(channelId + ':') && (data?.accountId !== accountId || !classReminders)) await api.dismissNotificationAsync(identifier);
    }
    return !classReminders || !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
}
