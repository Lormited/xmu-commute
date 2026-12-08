import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useDemo } from '@/demo-context';
import { Button, DetailScreen, Note, s } from '@/ui';

export default function CourseDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, real, timetable } = useDemo();
  const course = timetable.courseFor(id);
  if (!state.loggedIn || !course) return <DetailScreen title="课程详情"><Note>{real ? '当前课程不可用，请返回学习页。' : state.loggedIn ? '找不到这门演示课程。请返回课表重新选择。' : '本次演示已退出，个人课程不再显示。'}</Note><Button label={real ? '返回学习' : '返回我的'} onPress={() => router.dismissTo(real ? '/learning' : '/profile')} /></DetailScreen>;
  const arrangements = timetable.courseArrangements(id);
  return <DetailScreen title="课程详情">
    <Text selectable style={s.title}>{course.title}</Text>
    <View style={s.detailBox}>
      <View style={s.detailLine}><Text style={s.small}>任课教师</Text><Text selectable style={s.rowLabel}>{course.teacher || '未提供'}</Text></View>
      <View style={s.detailLine}><Text style={s.small}>授课学期</Text><Text selectable style={s.rowLabel}>{timetable.name}</Text></View>
    </View>
    <View style={s.detailBox}>
      <Text style={s.rowLabel}>上课时间</Text>
      {arrangements.length === 0 ? <Note>暂无本学期排课</Note> : arrangements.map(item =>
        <View key={JSON.stringify([item.day, item.start, item.length, item.time, item.room])} style={s.detailLine}>
          <Text selectable style={s.rowLabel}>{'周' + ['一', '二', '三', '四', '五', '六', '日'][item.day] + ' ' + item.time}</Text>
          <Text selectable style={s.body}>{'第 ' + (item.start + 1) + '—' + (item.start + item.length) + ' 节 · ' + (item.room || '教室未提供')}</Text>
          <Text selectable style={s.small}>{'第 ' + item.weeks.join('、') + ' 周'}</Text>
        </View>
      )}
    </View>
  </DetailScreen>;
}
