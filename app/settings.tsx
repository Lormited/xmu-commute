import { useState } from 'react';
import { Alert, Linking, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { conflictStyles, conflictStyleIcon, courseStyles, courseStyleIcon, listStyles, listStyleIcon } from '@/style-options';
import { Button, DetailScreen, Note, RowGroup, SettingRow, s } from '@/ui';
import { VersionUpdateSettings } from '@/version-update-view';
import { withLightFeedback } from '@/haptics';
import { ClassReminderSettingsRows } from '@/class-reminder-settings';

export default function Settings() {
  const { state, dispatch, real, data, schoolRemindersAvailable, changeSchoolReminders, changeExamReminders, setSettings } = useDemo();
  const [asking, setAsking] = useState(false);
  const [changingReminder, setChangingReminder] = useState(false);
  const [reminderError, setReminderError] = useState(false);
  const [changingExam, setChangingExam] = useState(false);
  const [examPermissionError, setExamPermissionError] = useState(false);
  async function toggleReminder(enabled: boolean) {
    if (changingReminder) return;
    setChangingReminder(true);
    setReminderError(!await changeSchoolReminders(enabled));
    setChangingReminder(false);
  }
  async function toggleExam(enabled: boolean) {
    setChangingExam(true);
    setExamPermissionError(false);
    const updated = await changeExamReminders(enabled);
    if (enabled && real) setExamPermissionError(!updated);
    setChangingExam(false);
  }
  return <DetailScreen title="设置">
    <RowGroup>
      <SettingRow icon="notifications-outline" title="签到提醒" trailing={<Switch disabled={real && (!schoolRemindersAvailable || changingReminder || data.loggingIn)} accessibilityLabel={real ? '签到提醒' : '签到提醒（模拟开关）'} value={state.reminders} onValueChange={withLightFeedback((enabled: boolean) => {
        if (real) void toggleReminder(enabled);
        else if (enabled && state.notificationPermission !== 'granted') setAsking(true);
        else dispatch({ type: 'reminders', enabled });
      })} trackColor={{ false: '#ded6e4', true: '#b09cbf' }} />} />
      {state.reminders && <Note action="打开系统设置" onPress={() => {
        void Linking.openSettings().catch(() => Alert.alert('无法打开系统设置'));
      }}>允许自启动，并将省电策略设为无限制。</Note>}
      <SettingRow icon="calendar-outline" title="考试提醒" trailing={<Switch
        accessibilityLabel="考试提醒" disabled={changingExam || data.loggingIn} value={data.examReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggleExam(enabled); })} trackColor={{ false: '#ded6e4', true: '#b09cbf' }} />} />
      {data.examReminders && <SettingRow haptic icon="time-outline" title="提前时间" value={`已选 ${data.examOffsets.length} 项`} onPress={() => router.push('/exam-reminder-settings')} />}
      <ClassReminderSettingsRows />
    </RowGroup>
    {real && reminderError && <Note tone="warning">提醒设置未能更新。请检查系统通知权限后重试。</Note>}
    {real && data.examReminders && examPermissionError && <Note tone="warning">请在系统设置中允许厦课发送考试提醒。</Note>}
    {asking && <View style={s.detailBox}><Text style={s.rowLabel}>允许提醒？</Text><Text style={s.body}>模拟权限，不开启真实通知。</Text><Button label="允许（演示）" onPress={() => { dispatch({ type: 'permission', value: 'granted' }); setAsking(false); }} /><Button secondary label="暂不允许" onPress={() => { dispatch({ type: 'permission', value: 'denied' }); setAsking(false); }} /></View>}
    {state.notificationPermission === 'denied' && !asking && <Note tone="warning" action="重新允许" onPress={() => setAsking(true)}>模拟通知权限未允许</Note>}
    <RowGroup>
      <SettingRow icon="sync-outline" title="刷新课表" trailing={<Switch accessibilityLabel="刷新课表" accessibilityHint="开启后，普通刷新会更新课表" value={state.refreshSchedule} onValueChange={withLightFeedback((enabled: boolean) => dispatch({ type: 'refresh-schedule', enabled }))} trackColor={{ false: '#ded6e4', true: '#b09cbf' }} />} />
      <SettingRow icon="calendar-outline" title="课表显示周末" trailing={<Switch accessibilityLabel="课表显示周末" value={state.showWeekends} onValueChange={withLightFeedback((enabled: boolean) => dispatch({ type: 'weekends', enabled }))} trackColor={{ false: '#ded6e4', true: '#b09cbf' }} />} />
      <SettingRow haptic icon={conflictStyleIcon} title="冲突课程样式" value={conflictStyles[state.conflictStyle]} last onPress={() => router.push('/conflict-styles')} />
    </RowGroup>
    <RowGroup>
      <SettingRow haptic icon={courseStyleIcon} title="课程样式" value={courseStyles[state.courseStyle]} onPress={() => router.push('/course-styles')} />
      <SettingRow haptic icon={listStyleIcon} title="作业样式" value={listStyles[state.listStyle]} last onPress={() => router.push('/list-styles')} />
    </RowGroup>
    <RowGroup><SettingRow haptic icon="document-text-outline" title="运行日志" last onPress={() => router.push('/runtime-logs')} /></RowGroup>
    <VersionUpdateSettings automatic={real && data.ready ? data.autoCheckUpdates : undefined} onAutomaticChange={enabled => { void setSettings({ autoCheckUpdates: enabled }); }} />
  </DetailScreen>;
}
