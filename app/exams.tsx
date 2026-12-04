import { useCallback, useEffect, useState } from 'react';
import { AppState, Switch, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useDemo } from '@/demo-context';
import { syncExamReminders } from '@/school-reminder-device';
import { examOffsets } from '@/exams';
import { Button, Glass, Note, RowGroup, Screen, SettingRow, StateCard, s } from '@/ui';

const labels = { 15: '15 分钟', 30: '30 分钟', 60: '1 小时', 1440: '1 天' };

export default function Exams() {
  const { data, refreshExams, setSettings } = useDemo();
  const [permissionMessage, setPermissionMessage] = useState(false);
  const { account, authenticated, exams, examRefreshing, examMessage } = data;
  useFocusEffect(useCallback(() => {
    if (data.ready && authenticated) void refreshExams();
  }, [data.ready, authenticated, account?.lntId, refreshExams]));
  useEffect(() => {
    if (!permissionMessage) return;
    const subscription = AppState.addEventListener('change', status => {
      if (status === 'active') void syncExamReminders().then(ok => setPermissionMessage(!ok));
    });
    return () => subscription.remove();
  }, [permissionMessage]);
  return <Screen back title="考试安排">
    <View style={{ marginHorizontal: 24, gap: 16 }}>
      <Button secondary label="刷新考试安排" busy={examRefreshing} onPress={refreshExams} />
      {examMessage && <Note tone="warning">{examMessage}</Note>}
      {!account && <StateCard icon="calendar-outline" title="请先登录学校账号" />}
      {account && !authenticated && <Note tone="warning">学校会话已失效，请重新登录后刷新。</Note>}
      {exams && <Text style={s.small}>{exams.term} 学期</Text>}
      {exams?.rows.map(exam => <Glass key={exam.id} style={{ padding: 20, gap: 10 }}>
        <Text selectable style={s.rowLabel}>{exam.course}</Text>
        <Text selectable style={s.body}>{exam.date} {exam.time}</Text>
        <Text selectable style={s.small}>{exam.room || '地点待定'}</Text>
      </Glass>)}
      {exams?.rows.length === 0 && <StateCard icon="calendar-outline" title="暂无已排考试" />}
      <Text style={s.cardTitle}>提前提醒</Text>
      {!!data.examOffsets.length && <Button secondary label="检查通知权限" onPress={async () => { const ok = await syncExamReminders(true); setPermissionMessage(!ok); return ok; }} />}
      {permissionMessage && <Note tone="warning">请在系统设置中允许厦课发送考试提醒。</Note>}
      <RowGroup>{examOffsets.map((offset, index) => <SettingRow key={offset} icon="notifications-outline"
        title={labels[offset]} last={index === examOffsets.length - 1}
        trailing={<Switch accessibilityLabel={labels[offset]} value={data.examOffsets.includes(offset)}
          onValueChange={enabled => void setSettings(current => ({ examOffsets: enabled ? [...new Set([...current.examOffsets, offset])] : current.examOffsets.filter(item => item !== offset) }))} />} />)}</RowGroup>
    </View>
  </Screen>;
}
