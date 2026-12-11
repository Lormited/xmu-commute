import { useState } from 'react';
import { View } from 'react-native';
import { useLearning } from '@/learning-context';
import { SwipePages } from '@/swipe-pages';
import { CourseList } from '@/course-list';
import { ResourceBlock, RowGroup, Screen, Segments, TodoRow } from '@/ui';

export default function LearningScreen() {
  const { todos } = useLearning();
  const [page, setPage] = useState(0);
  return <Screen tab scroll={false} resource="lnt" title="学习">
    <View style={{ marginHorizontal: 24, marginBottom: 18 }}><Segments labels={['作业', '课程']} index={page} onChange={setPage} /></View>
    <SwipePages index={page} max={1} onChange={setPage}>{index => index === 0
      ? <ResourceBlock resource="lnt" emptyTitle="暂无作业"><View style={{ marginHorizontal: 24 }}><RowGroup>{todos.map((todo, i) => <TodoRow key={todo.id} todo={todo} last={i === todos.length - 1} />)}</RowGroup></View></ResourceBlock>
      : <ResourceBlock resource="courses" emptyTitle="暂无课程"><CourseList /></ResourceBlock>}
    </SwipePages>
  </Screen>;
}
