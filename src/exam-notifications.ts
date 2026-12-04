import { Platform } from 'react-native';
import { examReminderPlan, examRevision, reconcileExamSchedules } from './exams';
import { schoolLearning } from './school-reminder-device';
import { logRuntime } from './runtime-logger';

const channelId = 'school-exam';
let pending = Promise.resolve(true);

export function syncExamReminders(prompt = false) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  pending = pending.then(async () => {
    const api = await import('expo-notifications');
    const snapshot = schoolLearning.getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed) return false;
    const { account, exams, examOffsets, loggingIn } = snapshot;
    const accountId = loggingIn ? null : account?.lntId ?? null;
    const plan = examReminderPlan(accountId, exams?.rows ?? [], examOffsets, Date.now());
    if (examOffsets.length) await api.setNotificationChannelAsync(channelId, {
      name: '考试提醒', importance: api.AndroidImportance.HIGH, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
    });
    const current = await api.getAllScheduledNotificationsAsync();
    let permission = await api.getPermissionsAsync();
    if (prompt && !permission.granted && examOffsets.length) permission = await api.requestPermissionsAsync();
    const channel = examOffsets.length ? await api.getNotificationChannelAsync(channelId) : null;
    const permitted = permission.granted && channel?.importance !== api.AndroidImportance.NONE;
    await reconcileExamSchedules(plan, current.map(item => ({
      identifier: item.identifier, at: Number(item.content.data?.at), revision: String(item.content.data?.revision ?? ''),
    })), api.cancelScheduledNotificationAsync, async item => {
      if (!permitted || item.at <= Date.now()) return;
      await api.scheduleNotificationAsync({
        identifier: item.identifier,
        content: {
          title: '考试提醒', body: item.exam.course + ' · ' + item.exam.date + ' ' + item.exam.time + ' · ' + (item.exam.room || '地点待定'),
          data: { source: 'school-exam', accountId: item.accountId, at: item.at, revision: examRevision(item.exam) },
        },
        trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: item.at, channelId },
      });
    });
    for (const item of await api.getPresentedNotificationsAsync()) {
      const { identifier, content: { data } } = item.request;
      if (identifier.startsWith('school-exam:') && (data?.accountId !== accountId || !examOffsets.length)) await api.dismissNotificationAsync(identifier);
    }
    return !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
  return pending;
}
