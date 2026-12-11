import { useState } from 'react';
import { Alert, Switch, Text, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { accountCardStyles, methods, outcomes } from '@/debug-options';
import { Button, Choice, DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { conflictStyles, conflictStyleIcon, courseStyles, courseStyleIcon, listStyles, listStyleIcon } from '@/style-options';
import { cleanCode, type Method, type AttendanceResult } from '@/learning-model';
import { sendTestReminder, type TestReminder } from '@/test-reminders';
import { VersionUpdateDebugRow } from '@/version-update-view';
export default function Lab() {
  const { data, simulation, startSimulation, endSimulation, setSettings, schoolRemindersAvailable } = useLearning();
  const [code, setCode] = useState('0000');
  const [method, setMethod] = useState<Method>('number');
  const [outcome, setOutcome] = useState<AttendanceResult>('success');
  const [testing, setTesting] = useState(false);
  async function testReminder(kind: TestReminder) {
    if (testing || !schoolRemindersAvailable) return;
    setTesting(true);
    try {
      if (!await sendTestReminder(kind)) Alert.alert('无法发起提醒', '请在系统设置中允许厦课发送通知。');
    } catch {
      Alert.alert('发起提醒失败');
    } finally {
      setTesting(false);
    }
  }
  function startSimulatedAttendance() {
    startSimulation({ method, outcome, code });
    router.dismissTo('/');
  }
  if (!data.developerMode) return <DetailScreen title="调试设置"><Note>请先在关于页开启开发者模式。</Note></DetailScreen>;
  return <DetailScreen title="调试设置">
    <Text accessibilityRole="header" style={s.sectionTitle}>外观</Text>
    <RowGroup>
      <SettingRow haptic icon="card-outline" title="账号卡片" value={accountCardStyles[data.accountCardStyle]} onPress={() => router.push('/debug-choice')} />
      <SettingRow haptic icon={courseStyleIcon} title="课程样式" value={courseStyles[data.courseStyle]} onPress={() => router.push('/course-styles')} />
      <SettingRow haptic icon={listStyleIcon} title="作业样式" value={listStyles[data.listStyle]} onPress={() => router.push('/list-styles')} />
      <SettingRow haptic icon={conflictStyleIcon} title="冲突课程样式" last value={conflictStyles[data.conflictStyle]} onPress={() => router.push('/conflict-styles')} />
    </RowGroup>
    <Text accessibilityRole="header" style={s.sectionTitle}>诊断</Text>
    <RowGroup>
      <SettingRow icon="search-outline" title="签到码查询" trailing={<Switch accessibilityLabel="签到码查询" value={data.attendanceCodeQuery}
        onValueChange={withLightFeedback((enabled: boolean) => { void setSettings({ attendanceCodeQuery: enabled }); })} {...settingSwitchColors} />} />
      <VersionUpdateDebugRow />
      <SettingRow haptic icon="notifications-outline" title="发起签到提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('attendance')} />
      <SettingRow haptic icon="calendar-outline" title="发起考试提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('exam')} />
      <SettingRow haptic icon="time-outline" title="发起课前提醒" last disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('class')} />
    </RowGroup>
    <Text accessibilityRole="header" style={s.sectionTitle}>模拟签到</Text>
    {simulation ? <Button secondary label="结束模拟签到" onPress={() => endSimulation(simulation.id)} /> : <>
      <Text style={s.small}>签到方式</Text>
      {(Object.keys(methods) as Method[]).map(key => <Choice key={key} title={methods[key]} selected={method === key} onPress={() => setMethod(key)} />)}
      {method === 'number' && <TextInput value={code} onChangeText={value => setCode(cleanCode(value))} accessibilityLabel="模拟签到码" inputMode="numeric" maxLength={4} placeholder="四位签到码" style={s.detailBox} />}
      <Text style={s.small}>模拟回执</Text>
      {(Object.keys(outcomes) as AttendanceResult[]).map(key => <Choice key={key} title={outcomes[key]} selected={outcome === key} onPress={() => setOutcome(key)} />)}
      <Button haptic label="发起模拟签到" disabled={method === 'number' && code.length !== 4} onPress={startSimulatedAttendance} />
    </>}
  </DetailScreen>;
}
