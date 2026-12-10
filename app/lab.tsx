import { useState } from 'react';
import { Alert, Switch, Text, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { accountCardStyles, methods, outcomes, scenarios } from '@/debug-options';
import { Button, DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { conflictStyles, conflictStyleIcon, courseStyles, courseStyleIcon, listStyles, listStyleIcon } from '@/style-options';
import { DEMO_CODE, cleanCode } from '@/demo-data';
import { sendTestReminder, type TestReminder } from '@/test-reminders';
import { VersionUpdateDebugSettings } from '@/version-update-view';
export default function Lab() {
  const { state, dispatch, real, data, setSettings, schoolRemindersAvailable } = useDemo();
  const [demoCode, setDemoCode] = useState(DEMO_CODE);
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
  function choose(kind: string) { router.push({ pathname: '/debug-choice', params: { kind } }); }
  function startSimulatedAttendance() {
    dispatch({ type: 'start-rollcall', attendanceStartAt: new Date().toISOString(), code: demoCode.length === 4 ? demoCode : DEMO_CODE });
    router.push('/attendance');
  }
  if (!data.developerMode) return <DetailScreen title="调试设置"><Note>请先在关于页开启开发者模式。</Note></DetailScreen>;
  return <DetailScreen title="调试设置">
    <Text accessibilityRole="header" style={s.sectionTitle}>外观</Text>
    <RowGroup>
      <SettingRow haptic icon="card-outline" title="账号卡片" value={accountCardStyles[state.accountCardStyle]} onPress={() => choose('account-card')} />
      <SettingRow haptic icon={courseStyleIcon} title="课程样式" value={courseStyles[state.courseStyle]} onPress={() => router.push('/course-styles')} />
      <SettingRow haptic icon={listStyleIcon} title="作业样式" value={listStyles[state.listStyle]} onPress={() => router.push('/list-styles')} />
      <SettingRow haptic icon={conflictStyleIcon} title="冲突课程样式" last value={conflictStyles[state.conflictStyle]} onPress={() => router.push('/conflict-styles')} />
    </RowGroup>
    <Text accessibilityRole="header" style={s.sectionTitle}>诊断</Text>
    <RowGroup>
      <SettingRow icon="search-outline" title="签到码查询" trailing={<Switch accessibilityLabel="签到码查询" value={data.attendanceCodeQuery}
        onValueChange={withLightFeedback((enabled: boolean) => { void setSettings({ attendanceCodeQuery: enabled }); })} {...settingSwitchColors} />} />
      <SettingRow haptic icon="notifications-outline" title="发起签到提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('attendance')} />
      <SettingRow haptic icon="calendar-outline" title="发起考试提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('exam')} />
      <SettingRow haptic icon="time-outline" title="发起课前提醒" last disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('class')} />
    </RowGroup>
    <VersionUpdateDebugSettings />
    {!real && <>
      <Text accessibilityRole="header" style={s.sectionTitle}>模拟活动</Text>
      <Text style={s.small}>模拟签到码</Text>
      <TextInput value={demoCode} onChangeText={value => setDemoCode(cleanCode(value))} accessibilityLabel="模拟签到码"
        inputMode="numeric" keyboardType="number-pad" maxLength={4} placeholder="0000" selectionColor="#8c7c9b"
        style={{ minHeight: 51, borderRadius: 19, backgroundColor: '#eee7f4', color: '#343434', textAlign: 'center', fontSize: 20, letterSpacing: 7 }} />
      <RowGroup>
        <SettingRow haptic icon="options-outline" title="演示场景" value={scenarios[state.scenario]} onPress={() => choose('scenario')} />
        <SettingRow haptic icon="scan-outline" title="签到方式" value={methods[state.method]} onPress={() => choose('method')} />
        <SettingRow haptic icon="checkmark-circle-outline" title="模拟回执" value={outcomes[state.outcome]} last onPress={() => choose('outcome')} />
      </RowGroup>
      <Note>仅虚构数据。无网络保留已有数据，其余场景重置演示记录。</Note>
      <Button haptic label="体验所选签到" disabled={!state.loggedIn || state.load !== 'ready' || state.scenario === 'offline'} onPress={() => {
        startSimulatedAttendance();
      }} />
      <Button secondary label="重置全部演示" onPress={() => { dispatch({ type: 'reset' }); router.dismissTo('/'); }} />
    </>}
  </DetailScreen>;
}
