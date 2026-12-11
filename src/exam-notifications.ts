import { Platform } from 'react-native';
import { examReminderPlan, examRevision, reconcileExamSchedules } from './exams';
import type { LearningSnapshot } from './learning';
import { logRuntime } from './runtime-logger';
import { createScheduledReminderQueue, prepareReminderChannel, reminderChannels, scheduledReminders, presentedReminders, type ReminderListings } from './scheduled-reminder-queue';

const { id: channelId, name: channelName } = reminderChannels.exam;
const { serialize, settleAccount: settleExamAccount } = createScheduledReminderQueue(channelId);
export { settleExamAccount };

export function syncExamReminders(getSnapshot: () => LearningSnapshot, prompt = false, lists?: ReminderListings) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  return serialize(async () => {
    const api = await import('expo-notifications');
    const snapshot = getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed || snapshot.loggingIn) return false;
    const { account, exams, examReminders, examOffsets } = snapshot;
    const accountId = account?.lntId ?? null;
    const plan = examReminderPlan(accountId, exams?.rows ?? [], examReminders ? examOffsets : [], Date.now());
    const permitted = await prepareReminderChannel(api, channelId, channelName, examReminders, prompt);
    const current = await scheduledReminders(api, channelId, lists);
    if (current.length || plan.length) await reconcileExamSchedules(plan, current.map(item => ({
      identifier: item.identifier, at: Number(item.content.data?.at), revision: String(item.content.data?.revision ?? ''),
    })), api.cancelScheduledNotificationAsync, async (item, replace) => {
      const latest = getSnapshot();
      if (!permitted || (!replace && item.at <= Date.now()) || latest.account?.lntId !== item.accountId ||
        !latest.examReminders || !latest.examOffsets.includes(item.offset)) return;
      await api.scheduleNotificationAsync({
        identifier: item.identifier,
        content: {
          title: item.exam.course, body: item.exam.date + ' ' + item.exam.time + ' · ' + (item.exam.room || '地点待定'),
          autoDismiss: false,
          data: { source: channelId, accountId: item.accountId, at: item.at, startAt: item.exam.startAt,
            room: item.exam.room, time: item.exam.time, revision: examRevision(item.exam) },
        },
        trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: item.at, channelId },
      });
    });
    for (const item of await presentedReminders(api, channelId, lists)) {
      const { identifier, content: { data } } = item.request;
      if (data?.accountId !== accountId) await api.dismissNotificationAsync(identifier);
    }
    return !examReminders || !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
}
