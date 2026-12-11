import { useCallback, useState } from 'react';
import { Alert, AppState, Linking, Switch, Text } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useLearning } from '@/learning-context';
import { DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { ClassReminderSettingsRows } from '@/class-reminder-settings';
import { isBatteryOptimizationExempt } from '@/school-reminder-device';

export default function Settings() {
  const { setSettings, data, schoolRemindersAvailable, changeSchoolReminders, changeExamReminders } = useLearning();
  const [batteryExempt, setBatteryExempt] = useState(() => isBatteryOptimizationExempt());
  useFocusEffect(useCallback(() => {
    const check = () => setBatteryExempt(isBatteryOptimizationExempt());
    check();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') check(); });
    return () => subscription.remove();
  }, []));
  const [changingReminder, setChangingReminder] = useState(false);
  const [reminderError, setReminderError] = useState(false);
  const [changingExam, setChangingExam] = useState(false);
  const [examRetry, setExamRetry] = useState<boolean | null>(null);
  async function toggleReminder(enabled: boolean) {
    if (changingReminder) return;
    setChangingReminder(true);
    setReminderError(!await changeSchoolReminders(enabled));
    setChangingReminder(false);
  }
  async function toggleExam(enabled: boolean) {
    if (changingExam) return;
    setChangingExam(true);
    setExamRetry(null);
    const updated = await changeExamReminders(enabled);
    setExamRetry(updated ? null : enabled);
    setChangingExam(false);
  }
  return <DetailScreen title="设置">
    <Text accessibilityRole="header" style={s.sectionTitle}>通知</Text>
    {!batteryExempt && <Note action="打开系统设置" onPress={() => {
      void Linking.openSettings().catch(() => Alert.alert('无法打开系统设置'));
    }}>提醒功能需要允许自启动，并将省电策略设为无限制。</Note>}
    <RowGroup>
      <SettingRow icon="notifications-outline" title="签到提醒" trailing={<Switch disabled={!schoolRemindersAvailable || changingReminder || data.loggingIn} accessibilityLabel="签到提醒" value={data.reminders} onValueChange={withLightFeedback((enabled: boolean) => {
        void toggleReminder(enabled);
      })} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="考试提醒" trailing={<Switch
        accessibilityLabel="考试提醒" disabled={changingExam || data.loggingIn} value={data.examReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggleExam(enabled); })} {...settingSwitchColors} />} />
      {data.examReminders && <SettingRow haptic icon="calendar-outline" title="提前时间" value={`已选 ${data.examOffsets.length} 项`} onPress={() => router.push('/exam-reminder-settings')} />}
      <ClassReminderSettingsRows />
    </RowGroup>
    {reminderError && <Note tone="warning">提醒设置未能更新。请检查系统通知权限后重试。</Note>}
    {examRetry !== null && <Note tone="warning" action="重试" onPress={() => void toggleExam(examRetry)}>考试提醒设置未能更新或通知权限未允许，请重试。</Note>}
    <Text accessibilityRole="header" style={s.sectionTitle}>通用</Text>
    <RowGroup>
      <SettingRow icon="sync-outline" title="刷新课表" trailing={<Switch accessibilityLabel="刷新课表" accessibilityHint="开启后，普通刷新会更新课表" value={data.refreshSchedule} onValueChange={withLightFeedback((enabled: boolean) => void setSettings({ refreshSchedule: enabled }))} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="课表显示周末" last trailing={<Switch accessibilityLabel="课表显示周末" value={data.showWeekends} onValueChange={withLightFeedback((enabled: boolean) => void setSettings({ showWeekends: enabled }))} {...settingSwitchColors} />} />
    </RowGroup>
  </DetailScreen>;
}
