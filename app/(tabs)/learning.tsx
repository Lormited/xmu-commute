import { View } from 'react-native';
import { useLearning } from '@/learning-context';
import { SwipePages } from '@/swipe-pages';
import { CourseList } from '@/course-list';
import { ResourceBlock, RowGroup, Screen, Segments, TodoRow } from '@/ui';

export default function LearningScreen() {
  const { todos, learningPage, selectLearningPage } = useLearning();
  return <Screen tab scroll={false} resource="lnt" title="学习">
    <View style={{ marginHorizontal: 24, marginBottom: 18 }}><Segments labels={['作业', '课程']} index={learningPage} onChange={selectLearningPage} /></View>
    <SwipePages index={learningPage} max={1} onChange={selectLearningPage}>{index => index === 0
      ? <ResourceBlock resource="lnt" emptyTitle="暂无作业"><View style={{ marginHorizontal: 24 }}><RowGroup>{todos.map((todo, i) => <TodoRow key={todo.id} todo={todo} last={i === todos.length - 1} />)}</RowGroup></View></ResourceBlock>
      : <ResourceBlock resource="courses" emptyTitle="暂无课程"><CourseList /></ResourceBlock>}
    </SwipePages>
  </Screen>;
}
