import { Text, View } from 'react-native';
import { useLearning } from '@/learning-context';
import { dateTimeLabel } from '@/learning-model';
import { Button, Glass, Note, Screen, StateCard, s } from '@/ui';

export default function Exams() {
  const { data, refreshExams } = useLearning();
  const { account, authenticated, exams, examRefreshing, examMessage } = data;
  return <Screen back title="考试安排">
    <View style={{ marginHorizontal: 24, gap: 16 }}>
      <Button secondary label="刷新考试安排" busy={examRefreshing} disabled={!authenticated || data.loggingIn} onPress={refreshExams} />
      {examMessage && <Note tone="warning">{examMessage}</Note>}
      {!account && <StateCard icon="calendar-outline" title="请先登录学校账号" />}
      {account && !authenticated && <Note tone="warning">学校会话已失效，请重新登录后刷新。</Note>}
      {exams?.rows.map(exam => <Glass key={exam.id} style={{ padding: 20, gap: 10 }}>
        <Text selectable style={s.rowLabel}>{exam.course}</Text>
        <Text selectable style={s.body}>{dateTimeLabel(exam.date, exam.time)}</Text>
        <Text selectable style={s.small}>{exam.room || '地点待定'}</Text>
      </Glass>)}
      {account && !exams && !examRefreshing && <StateCard icon="calendar-outline" title="尚未获取考试安排" />}
      {exams?.rows.length === 0 && <StateCard icon="calendar-outline" title="暂无已排考试" />}
    </View>
  </Screen>;
}
