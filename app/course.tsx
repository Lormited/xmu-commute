import { useEffect, useMemo } from 'react';
import { Clipboard, Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { useLearning } from '@/learning-context';
import { Button, DetailScreen, Note, Tap, c, s } from '@/ui';
import { lightFeedback } from '@/haptics';
import { showSystemToast } from '@/system-toast';

export default function CourseDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, timetable } = useLearning();
  const detail = useMemo(() => {
    const course = timetable.courseFor(id);
    return course && { course, arrangements: timetable.courseArrangements(id) };
  }, [timetable, id]);
  const unavailable = !data.account || !detail;
  useEffect(() => { if (data.ready && unavailable) showSystemToast('课程不可用'); }, [data.ready, unavailable]);
  if (unavailable) return <DetailScreen title="课程详情"><Button label="返回学习" onPress={() => router.dismissTo({ pathname: '/learning', params: { section: 'courses' } })} /></DetailScreen>;
  const { course, arrangements } = detail;
  const group = course.qqGroup;
  const [groupMatch, extraNumber] = group?.matchAll(/[0-9０-９]{6,}/g) ?? [];
  const groupNumber = !extraNumber && groupMatch && groupMatch[0].length <= 10
    ? { text: groupMatch[0], digits: groupMatch[0].normalize('NFKC'), start: groupMatch.index }
    : undefined;
  return <DetailScreen title="课程详情">
    <Text selectable style={s.title}>{course.title}</Text>
    <View style={s.detailBox}>
      <View style={s.detailLine}><Text style={s.small}>任课教师</Text><Text selectable style={s.rowLabel}>{course.teacher || '未提供'}</Text></View>
      <View style={s.detailLine}><Text style={s.small}>授课学期</Text><Text selectable style={s.rowLabel}>{timetable.name}</Text></View>
      {group && <View style={s.detailLine}>
        <Text style={s.small}>课程群号</Text>
        <Text style={s.rowLabel}>{groupNumber ? <>
          {group.slice(0, groupNumber.start)}
          <Text accessibilityHint="长按复制群号" onLongPress={() => {
            Clipboard.setString(groupNumber.digits);
            lightFeedback();
            showSystemToast('已复制');
          }}>{groupNumber.text}</Text>{'\u2060'}
          <Tap label="打开 QQ 群名片" role="link" style={{ width: 24, height: 20, alignItems: 'center', justifyContent: 'center' }} onPress={() => {
            void Linking.openURL(`mqqapi://card/show_pslcard?src_type=internal&version=1&uin=${groupNumber.digits}&card_type=group&source=qrcode`)
              .catch(() => showSystemToast('无法打开 QQ'));
          }}>
            <Svg width={18} height={18} viewBox="0 0 24 24" accessible={false}>
              <Path d="M5.5 11c0-5 2.5-8.5 6.5-8.5s6.5 3.5 6.5 8.5l2 4.5c.6 1.4-.7 2.1-2.1 1.5l-1.4-.8c0 1.2-.4 2-1 2.7l2.4 1c.9.4.7 1.6-.3 1.6H5.9c-1 0-1.2-1.2-.3-1.6l2.4-1c-.6-.7-1-1.5-1-2.7l-1.4.8c-1.4.6-2.7-.1-2.1-1.5L5.5 11Z M6 11c3.5 1.4 8.5 1.4 12 0 M15 12l.5 3 M9.5 7.5v.5m5-.5v.5 M11 9.5q1 1 2 0"
                fill="none" stroke={c.icon} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </Tap>
          {group.slice(groupNumber.start + groupNumber.text.length)}
        </> : group}</Text>
      </View>}
    </View>
    <View style={s.detailBox}>
      <Text style={s.rowLabel}>上课时间</Text>
      {arrangements.length === 0 ? <Note>暂无本学期排课</Note> : arrangements.map(item =>
        <View key={JSON.stringify([item.day, item.start, item.length, item.time, item.room])} style={s.detailLine}>
          <Text selectable style={s.rowLabel}>{'周' + ['一', '二', '三', '四', '五', '六', '日'][item.day] + ' ' + item.time}</Text>
          <Text selectable style={s.body}>{'第 ' + (item.start + 1) + '-' + (item.start + item.length) + ' 节 · ' + (item.room || '教室未提供')}</Text>
          <Text selectable style={s.small}>{item.weeks.join('、')}</Text>
        </View>
      )}
    </View>
  </DetailScreen>;
}
