import { Platform } from 'react-native';
import { examReminderPlan, examRevision, reconcileExamSchedules } from './exams';
import type { LearningSnapshot } from './learning';
import { logRuntime } from './runtime-logger';
import { createScheduledReminderQueue } from './scheduled-reminder-queue';

const channelId = 'school-exam';
const { serialize, clear: clearExamReminders } = createScheduledReminderQueue(channelId);
export { clearExamReminders };

export function syncExamReminders(getSnapshot: () => LearningSnapshot, prompt = false) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  return serialize(async () => {
    const api = await import('expo-notifications');
    const snapshot = getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed || snapshot.loggingIn) return false;
    const { account, exams, examReminders, examOffsets } = snapshot;
    const accountId = account?.lntId ?? null;
    const plan = examReminderPlan(accountId, exams?.rows ?? [], examReminders ? examOffsets : [], Date.now());
    if (examReminders) await api.setNotificationChannelAsync(channelId, {
      name: '考试提醒', importance: api.AndroidImportance.HIGH, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
    });
    const current = await api.getAllScheduledNotificationsAsync();
    let permission = await api.getPermissionsAsync();
    if (prompt && !permission.granted && examReminders) permission = await api.requestPermissionsAsync();
    const channel = examReminders ? await api.getNotificationChannelAsync(channelId) : null;
    const permitted = permission.granted && !!channel && channel.importance !== api.AndroidImportance.NONE;
    await reconcileExamSchedules(plan, current.map(item => ({
      identifier: item.identifier, at: Number(item.content.data?.at), revision: String(item.content.data?.revision ?? ''),
    })), api.cancelScheduledNotificationAsync, async item => {
      const latest = getSnapshot();
      if (!permitted || item.at <= Date.now() || latest.loggingIn || latest.account?.lntId !== item.accountId ||
        !latest.examReminders || !latest.examOffsets.includes(item.offset)) return;
      await api.scheduleNotificationAsync({
        identifier: item.identifier,
        content: {
          title: item.exam.course, body: item.exam.date + ' ' + item.exam.time + ' · ' + (item.exam.room || '地点待定'),
          autoDismiss: false,
          data: { source: 'school-exam', accountId: item.accountId, at: item.at, revision: examRevision(item.exam) },
        },
        trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: item.at, channelId },
      });
    });
    for (const item of await api.getPresentedNotificationsAsync()) {
      const { identifier, content: { data } } = item.request;
      if (identifier.startsWith('school-exam:') && data?.accountId !== accountId) await api.dismissNotificationAsync(identifier);
    }
    return !examReminders || !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
}
