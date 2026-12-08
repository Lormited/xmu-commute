import { Platform } from 'react-native';
import { examReminderPlan, examRevision, reconcileExamSchedules } from './exams';
import type { LearningSnapshot } from './learning';
import { logRuntime } from './runtime-logger';

const channelId = 'school-exam';
let pending = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const task = pending.then(work);
  pending = task.then(() => {}, () => {});
  return task;
}

export function clearExamReminders() {
  if (Platform.OS !== 'android') return Promise.resolve();
  return serialize(async () => {
    const api = await import('expo-notifications');
    for (const item of await api.getAllScheduledNotificationsAsync()) {
      if (item.identifier.startsWith('school-exam:')) await api.cancelScheduledNotificationAsync(item.identifier);
    }
    for (const item of await api.getPresentedNotificationsAsync()) {
      if (item.request.identifier.startsWith('school-exam:')) await api.dismissNotificationAsync(item.request.identifier);
    }
  });
}

export function syncExamReminders(getSnapshot: () => LearningSnapshot, prompt = false) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  return serialize(async () => {
    const api = await import('expo-notifications');
    const snapshot = getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed) return false;
    const { account, exams, examReminders, examOffsets, loggingIn } = snapshot;
    const accountId = loggingIn ? null : account?.lntId ?? null;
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
    return !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
}
