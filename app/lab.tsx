import { useState } from 'react';
import { Switch, Text, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, Choice, DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { styleSheets } from '@/style-options';
import { cleanCode, type Method, type AttendanceResult } from '@/learning-model';
import { sendTestReminder, type TestReminder } from '@/test-reminders';
import { VersionUpdateDebugRow } from '@/version-update-view';
import { showSystemToast } from '@/system-toast';

const methods = { number: '四位数字码', qr: '二维码', radar: '雷达' } as const;
const outcomes = { success: '签到成功', ended: '签到已结束', failed: '签到失败' } as const;

export default function Lab() {
  const { data, demo, setDemo, simulation, startSimulation, endSimulation, setSettings, schoolRemindersAvailable } = useLearning();
  const [code, setCode] = useState('0000');
  const [method, setMethod] = useState<Method>('number');
  const [outcome, setOutcome] = useState<AttendanceResult>('success');
  const [testing, setTesting] = useState(false);
  async function testReminder(kind: TestReminder) {
    if (testing || !schoolRemindersAvailable) return;
    setTesting(true);
    try {
      if (!await sendTestReminder(kind)) showSystemToast('请允许通知权限');
    } catch {
      showSystemToast('发起提醒失败');
    } finally {
      setTesting(false);
    }
  }
  function startSimulatedAttendance() {
    startSimulation({ method, outcome, code });
    router.dismissTo('/');
  }
  if (!data.developerMode) return <DetailScreen title="调试设置"><Note>请先在关于页开启开发者模式。</Note></DetailScreen>;
  const demoRow = <SettingRow icon="images-outline" title="演示数据" trailing={<Switch accessibilityLabel="演示数据" value={demo}
    onValueChange={withLightFeedback((enabled: boolean) => { setDemo(enabled); router.dismissTo('/'); })} {...settingSwitchColors} />} />;
  if (demo) return <DetailScreen title="调试设置"><RowGroup>{demoRow}</RowGroup></DetailScreen>;
  return <DetailScreen title="调试设置">
    <Text accessibilityRole="header" style={s.sectionTitle}>外观</Text>
    <RowGroup>
      {Object.entries(styleSheets).map(([route, sheet], index, sheets) =>
        <SettingRow key={route} haptic icon={sheet.icon} title={sheet.title} value={sheet.currentLabel(data)}
          last={index === sheets.length - 1} onPress={() => router.push(`/${route}`)} />)}
    </RowGroup>
    <Text accessibilityRole="header" style={s.sectionTitle}>诊断</Text>
    <RowGroup>
      {demoRow}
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
