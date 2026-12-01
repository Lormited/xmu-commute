import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { courseFor, historyDate, methodLabel, schoolClock } from '@/demo-data';
import { activeRollcalls } from '@/demo-state';
import { currentCourseIndex, schoolWeekday } from '@/schedule';
import { attendedSessionIds } from '@/learning';
import { TodayCourseCard } from '@/today-course-card';
import { Glass, Icon, ResourceBlock, RowGroup, Screen, Section, StateCard, Tap, TodoRow, c, s } from '@/ui';

export default function Today() {
  const { state, real, data, todayDate, todos: list, login, timetable, homeRefreshAt } = useDemo();
  const { width } = useWindowDimensions();
  const [{ firstShownAt, previousRefreshAt }] = useState(() => ({ firstShownAt: new Date(), previousRefreshAt: homeRefreshAt }));
  const courseAt = homeRefreshAt && homeRefreshAt !== previousRefreshAt ? homeRefreshAt : firstShownAt;
  const [carouselWidth, setCarouselWidth] = useState(width);
  const carousel = useRef<ScrollViewInstance>(null);
  const contentWidth = useRef<number | null>(null);
  const { week, today, courseIndex } = useMemo(() => {
    const week = timetable.weekFor(courseAt);
    const day = real ? schoolWeekday(courseAt) : 0;
    const today = timetable.sessionsForWeek(week).filter(item => item.day === day).sort((a, b) => a.start - b.start);
    return { week, today, courseIndex: real ? currentCourseIndex(today, courseAt) : today.length ? 0 : -1 };
  }, [timetable, courseAt, real]);
  const attended = real && historyDate(courseAt) === historyDate(todayDate) ? attendedSessionIds(today, data.history, courseAt) : new Set<string>();
  const title = real ? schoolClock(todayDate).toLocaleDateString('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'long' }).replace('星期', ' · 星期') : '10月26日 · 星期一';
  const active = real ? data.rollcalls : activeRollcalls(state);
  const cardWidth = Math.min(Math.min(carouselWidth, 440) - 84, 300);
  const courseId = today[courseIndex]?.id;
  const offset = Math.max(0, courseIndex) * (cardWidth + 12);
  const centerCourse = useCallback(() => carousel.current?.scrollTo({ x: offset, animated: false }), [offset]);
  useEffect(() => { contentWidth.current = null; centerCourse(); }, [centerCourse, courseId, courseAt]);
  const attendanceCards = active.length > 0 && <View style={{ marginHorizontal: 24, marginTop: state.loggedIn && courseId && (real || state.load === 'ready') ? 2 : 22, marginBottom: 22, gap: 10 }}>{active.map(item => {
    const course = real ? timetable.courseFor(item.courseId) : courseFor(item.courseId, state.longText);
    const name = item.title ?? course?.title ?? '签到活动';
    const method = item.method;
    return <Tap haptic key={item.id} label={name + '，' + methodLabel[method] + '，去签到'} onPress={() => router.push({ pathname: '/attendance', params: { id: item.id } })}>
        <Glass style={{ padding: 14, minHeight: 72, flexDirection: 'row', gap: 12, alignItems: 'center', borderRadius: 22 }}>
          <View style={{ width: 36, height: 36, borderRadius: 13, backgroundColor: course?.tint ?? c.pale, alignItems: 'center', justifyContent: 'center' }}><Icon name={method === 'number' ? 'keypad-outline' : method === 'qr' ? 'scan-outline' : 'locate-outline'} size={20} color={course?.color ?? c.icon} /></View>
          <View style={{ flex: 1, gap: 4 }}><Text style={s.todoTitle} numberOfLines={1}>{name}</Text><Text style={s.todoMeta}>{methodLabel[method]}</Text></View>
          <View style={{ backgroundColor: '#eee5f3', borderRadius: 16, minHeight: 40, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 12, color: c.secondary, fontWeight: '600' }}>去签到</Text></View>
        </Glass>
    </Tap>;
  })}</View>;
  if (!state.loggedIn) return <Screen tab title={title}>
    <StateCard icon="school-outline" title="登录后查看学习数据" action="学校统一登录" busy={real && data.loggingIn} onPress={login} />
  </Screen>;
  return <Screen tab pullHaptic resource="jw" title={title}>
    <Section title="今日课程" action="全部课表" onPress={() => router.navigate('/schedule')} />
    <ResourceBlock resource="jw" emptyTitle="今天没有课程">
      {courseId ? <ScrollView ref={carousel} onLayout={event => setCarouselWidth(event.nativeEvent.layout.width)} onContentSizeChange={width => {
        if (contentWidth.current === width) return;
        contentWidth.current = width;
        centerCourse();
      }}
        horizontal directionalLockEnabled nestedScrollEnabled bounces overScrollMode="always" showsHorizontalScrollIndicator={false} snapToInterval={cardWidth + 12} decelerationRate="fast" contentContainerStyle={{ paddingHorizontal: (carouselWidth - cardWidth) / 2, gap: 12, paddingBottom: 20 }}>
        {today.map(session => {
          const course = timetable.courseFor(session.courseId, session)!;
          const signed = attended.has(session.id);
          return <Tap haptic key={session.id} label={'查看' + course.title + '课程详情' + (signed ? '，已签到' : '')} onPress={() => router.push({ pathname: '/course', params: { id: course.id, session: session.id, week } })}>
            <TodayCourseCard session={session} width={cardWidth} attended={signed} />
          </Tap>;
        })}
      </ScrollView> : <StateCard icon="sunny-outline" title="今天没有课程" />}
    </ResourceBlock>
    {attendanceCards}
    <View style={{ marginTop: state.load === 'ready' ? 23 : 43 }}><Section title="作业" action="查看全部" onPress={() => router.navigate('/learning')} /></View>
    <ResourceBlock resource="lnt" emptyTitle="暂无作业">
      <View style={{ marginHorizontal: 24 }}><RowGroup>{list.slice(0, 3).map((todo, index) => <TodoRow key={todo.id} todo={todo} flushTop={index === 0} last={index === 2} />)}</RowGroup></View>
    </ResourceBlock>
  </Screen>;
}
