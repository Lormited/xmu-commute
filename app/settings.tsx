import { useCallback, useState } from 'react';
import { Alert, AppState, Linking, Switch, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useDemo } from '@/demo-context';
import { Button, DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { ClassReminderSettingsRows } from '@/class-reminder-settings';
import { isBatteryOptimizationExempt } from '@/school-reminder-device';

export default function Settings() {
  const { state, dispatch, real, data, schoolRemindersAvailable, changeSchoolReminders, changeExamReminders } = useDemo();
  const [batteryExempt, setBatteryExempt] = useState(() => real && isBatteryOptimizationExempt());
  useFocusEffect(useCallback(() => {
    if (!real) return;
    const check = () => setBatteryExempt(isBatteryOptimizationExempt());
    check();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') check(); });
    return () => subscription.remove();
  }, [real]));
  const [asking, setAsking] = useState(false);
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
    {!batteryExempt && <Note action={real ? "打开系统设置" : undefined} onPress={real ? () => {
      void Linking.openSettings().catch(() => Alert.alert('无法打开系统设置'));
    } : undefined}>提醒功能需要允许自启动，并将省电策略设为无限制。</Note>}
    <RowGroup>
      <SettingRow icon="notifications-outline" title="签到提醒" trailing={<Switch disabled={real && (!schoolRemindersAvailable || changingReminder || data.loggingIn)} accessibilityLabel={real ? '签到提醒' : '签到提醒（模拟开关）'} value={state.reminders} onValueChange={withLightFeedback((enabled: boolean) => {
        if (real) void toggleReminder(enabled);
        else if (enabled && state.notificationPermission !== 'granted') setAsking(true);
        else dispatch({ type: 'reminders', enabled });
      })} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="考试提醒" trailing={<Switch
        accessibilityLabel="考试提醒" disabled={changingExam || data.loggingIn} value={data.examReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggleExam(enabled); })} {...settingSwitchColors} />} />
      {data.examReminders && <SettingRow haptic icon="calendar-outline" title="提前时间" value={`已选 ${data.examOffsets.length} 项`} onPress={() => router.push('/exam-reminder-settings')} />}
      <ClassReminderSettingsRows />
    </RowGroup>
    {real && reminderError && <Note tone="warning">提醒设置未能更新。请检查系统通知权限后重试。</Note>}
    {examRetry !== null && <Note tone="warning" action="重试" onPress={() => void toggleExam(examRetry)}>考试提醒设置未能更新或通知权限未允许，请重试。</Note>}
    {asking && <View style={s.detailBox}><Text style={s.rowLabel}>允许提醒？</Text><Text style={s.body}>模拟权限，不开启真实通知。</Text><Button label="允许（演示）" onPress={() => { dispatch({ type: 'permission', value: 'granted' }); setAsking(false); }} /><Button secondary label="暂不允许" onPress={() => { dispatch({ type: 'permission', value: 'denied' }); setAsking(false); }} /></View>}
    {state.notificationPermission === 'denied' && !asking && <Note tone="warning" action="重新允许" onPress={() => setAsking(true)}>模拟通知权限未允许</Note>}
    <Text accessibilityRole="header" style={s.sectionTitle}>通用</Text>
    <RowGroup>
      <SettingRow icon="sync-outline" title="刷新课表" trailing={<Switch accessibilityLabel="刷新课表" accessibilityHint="开启后，普通刷新会更新课表" value={state.refreshSchedule} onValueChange={withLightFeedback((enabled: boolean) => dispatch({ type: 'refresh-schedule', enabled }))} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="课表显示周末" trailing={<Switch accessibilityLabel="课表显示周末" value={state.showWeekends} onValueChange={withLightFeedback((enabled: boolean) => dispatch({ type: 'weekends', enabled }))} {...settingSwitchColors} />} />
      <SettingRow haptic icon="flask-outline" title="调试设置" last onPress={() => router.push('/lab')} />
    </RowGroup>
  </DetailScreen>;
}
