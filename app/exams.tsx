import { useCallback } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useDemo } from '@/demo-context';
import { Button, Glass, Note, Screen, StateCard, s } from '@/ui';

export default function Exams() {
  const { data, refreshExams } = useDemo();
  const { account, authenticated, exams, examRefreshing, examMessage } = data;
  useFocusEffect(useCallback(() => {
    if (data.ready && authenticated) void refreshExams();
  }, [data.ready, authenticated, account?.lntId, refreshExams]));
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
    </View>
  </Screen>;
}
