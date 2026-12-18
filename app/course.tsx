import { useEffect, useMemo } from 'react';
import { Clipboard, Image, Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, DetailScreen, Note, Tap, s } from '@/ui';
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
          {/* Inline views sit above the text baseline on Android. */}
          <Tap label="打开 QQ 群名片" role="link" style={{ width: 24, height: 18, alignItems: 'center', justifyContent: 'center', transform: [{ translateY: 4 }] }} onPress={() => {
            void Linking.openURL(`mqqapi://card/show_pslcard?src_type=internal&version=1&uin=${groupNumber.digits}&card_type=group&source=qrcode`)
              .catch(() => showSystemToast('无法打开 QQ'));
          }}>
            <Image source={require('../assets/qq.png')} style={{ width: 15, height: 18 }} resizeMode="contain" accessible={false} />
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
