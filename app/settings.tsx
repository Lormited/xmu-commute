import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Switch, Text } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { showSystemToast } from '@/system-toast';
import { withLightFeedback } from '@/haptics';
import { homeworkLimitLabel, usePendingHomeworkLimit } from '@/homework-limit';
import { ClassReminderSettingsRows } from '@/class-reminder-settings';
import { isBatteryOptimizationExempt } from '@/school-reminder-device';
import { getBlockedReminderChannels, type ReminderName } from '@/scheduled-reminder-queue';

export default function Settings() {
  const { setSettings, data, schoolRemindersAvailable, changeSchoolReminders, changeExamReminders } = useLearning();
  const homeworkLimit = usePendingHomeworkLimit() ?? data.homeworkLimit;
  const [batteryExempt, setBatteryExempt] = useState(() => isBatteryOptimizationExempt());
  const [blockedReminders, setBlockedReminders] = useState<ReminderName[]>([]);
  const [attemptedReminders, setAttemptedReminders] = useState<ReminderName[]>([]);
  const relevantReminders = [
    ...(data.reminders ? ['签到提醒'] : []),
    ...(data.examReminders ? ['考试提醒'] : []),
    ...(data.classReminders ? ['课前提醒'] : []),
    ...attemptedReminders,
  ];
  const hasRelevantReminders = relevantReminders.length > 0;
  const shouldCheckAccess = useRef(hasRelevantReminders);
  const accessRequest = useRef(0);
  useLayoutEffect(() => {
    shouldCheckAccess.current = hasRelevantReminders;
    if (!hasRelevantReminders) {
      accessRequest.current++;
      setBlockedReminders(current => current.length ? [] : current);
    }
  }, [hasRelevantReminders]);
  const checkNotificationAccess = useCallback(async () => {
    const request = ++accessRequest.current;
    try {
      const blocked = await getBlockedReminderChannels();
      if (request === accessRequest.current) {
        setBlockedReminders(blocked);
        setAttemptedReminders(current => current.filter(name => blocked.includes(name)));
      }
      return blocked;
    } catch {
      return [];
    }
  }, []);
  useFocusEffect(useCallback(() => {
    const check = () => {
      setBatteryExempt(isBatteryOptimizationExempt());
      if (shouldCheckAccess.current) void checkNotificationAccess();
    };
    check();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') check(); });
    return () => subscription.remove();
  }, [checkNotificationAccess, data.ready]));
  async function finishToggle(name: ReminderName, enabled: boolean, updated: boolean) {
    if (!updated && enabled) setAttemptedReminders(current => current.includes(name) ? current : [...current, name]);
    else if (updated) setAttemptedReminders(current => current.filter(item => item !== name));
    return enabled && (await checkNotificationAccess()).includes(name);
  }
  const [changingReminder, setChangingReminder] = useState(false);
  const [examSave, setExamSave] = useState<boolean | 'saving' | null>(null);
  async function toggleReminder(enabled: boolean) {
    if (changingReminder) return;
    setChangingReminder(true);
    const updated = await changeSchoolReminders(enabled);
    await finishToggle('签到提醒', enabled, updated);
    setChangingReminder(false);
  }
  async function toggleExam(enabled: boolean) {
    if (examSave === 'saving') return;
    setExamSave('saving');
    const updated = await changeExamReminders(enabled);
    const blocked = await finishToggle('考试提醒', enabled, updated);
    setExamSave(updated || blocked ? null : enabled);
  }
  const visibleBlocked = blockedReminders.filter(name => relevantReminders.includes(name));
  const channelsUnavailable = Platform.OS === 'android' && Number(Platform.Version) < 26;
  const openSettings = () => { void Linking.openSettings().catch(() => showSystemToast('无法打开系统设置')); };
  return <DetailScreen title="设置">
    <Text accessibilityRole="header" style={s.sectionTitle}>通知</Text>
    {!channelsUnavailable && !batteryExempt && <Note action="打开系统设置" onPress={openSettings}>提醒功能需要允许自启动，并将省电策略设为无限制。</Note>}
    {visibleBlocked.length > 0 && (channelsUnavailable
      ? <Note tone="warning">{visibleBlocked.join('、')}需要 Android 8.0 或更高版本，当前系统不支持。</Note>
      : <Note tone="warning" action="打开系统设置" onPress={openSettings}>{visibleBlocked.join('、')}受系统通知权限或频道限制，请在系统设置中允许通知。</Note>)}
    <RowGroup>
      <SettingRow icon="notifications-outline" title="签到提醒" trailing={<Switch disabled={!schoolRemindersAvailable || changingReminder || data.loggingIn} accessibilityLabel="签到提醒" value={data.reminders} onValueChange={withLightFeedback((enabled: boolean) => {
        void toggleReminder(enabled);
      })} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="考试提醒" trailing={<Switch
        accessibilityLabel="考试提醒" disabled={examSave === 'saving' || data.loggingIn} value={data.examReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggleExam(enabled); })} {...settingSwitchColors} />} />
      {data.examReminders && <SettingRow haptic icon="calendar-outline" title="提前时间" value={`已选 ${data.examOffsets.length} 项`} onPress={() => router.push('/exam-reminder-settings')} />}
      <ClassReminderSettingsRows finishToggle={(enabled, updated) => finishToggle('课前提醒', enabled, updated)} />
    </RowGroup>
    {typeof examSave === 'boolean' && <Button secondary label="重试考试提醒设置" onPress={() => void toggleExam(examSave)} />}
    <Text accessibilityRole="header" style={s.sectionTitle}>通用</Text>
    <RowGroup>
      <SettingRow icon="sync-outline" title="刷新课表" trailing={<Switch accessibilityLabel="刷新课表" accessibilityHint="开启后，普通刷新会更新课表" value={data.refreshSchedule} onValueChange={withLightFeedback((enabled: boolean) => void setSettings({ refreshSchedule: enabled }))} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="课表显示周末" trailing={<Switch accessibilityLabel="课表显示周末" value={data.showWeekends} onValueChange={withLightFeedback((enabled: boolean) => void setSettings({ showWeekends: enabled }))} {...settingSwitchColors} />} />
      <SettingRow haptic icon="document-text-outline" title="作业显示数量" value={homeworkLimitLabel(homeworkLimit)} last onPress={() => router.push('/homework-limit')} />
    </RowGroup>
  </DetailScreen>;
}
