import { StyleSheet, Text, View } from 'react-native';
import { useDemo } from './demo-context';
import { sessionTime, todayAttendanceLabel, type Session, type TodayAttendance } from './demo-data';
import { Glass, Icon, c } from './ui';

export function TodayCourseCard({ session, width, attendance = 'not-started' }: { session: Session; width?: number; attendance?: TodayAttendance }) {
  const { state, timetable } = useDemo();
  const course = timetable.courseFor(session.courseId, session)!;
  const color = attendance === 'signed' ? c.green : attendance === 'not-signed' ? c.red : c.muted;
  return <Glass style={[k.card, { width, minHeight: state.longText ? 246 : 218 }]}>
      <View style={k.header}>
        <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[k.courseIcon, { backgroundColor: course.tint }]}><Icon name="school-outline" size={22} /></View>
        <Text selectable style={[k.meta, k.time]}>{sessionTime(session)}</Text>
      </View>
      <View style={k.information}>
        <Text style={k.meta} numberOfLines={2}>{session.room ?? course.room}</Text>
        <Text selectable style={k.name} numberOfLines={2}>{course.title}</Text>
        <View style={k.footer}>
          <Text style={[k.meta, { flexShrink: 1 }]} numberOfLines={1}>{course.teacher}</Text>
          <View style={k.attended}><Icon name={attendance === 'signed' ? 'checkmark-circle' : attendance === 'not-signed' ? 'close-circle-outline' : 'time-outline'} size={15} color={color} /><Text style={[k.attendedText, { color }]}>{todayAttendanceLabel[attendance]}</Text></View>
        </View>
      </View>
  </Glass>;
}
const k = StyleSheet.create({
  card: { padding: 22, gap: 20 },
  meta: { fontSize: 13, lineHeight: 20, color: c.muted },
  time: { flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  courseIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  information: { flex: 1, justifyContent: 'flex-end', gap: 5 },
  name: { fontSize: 24, lineHeight: 32, fontWeight: '600', color: c.ink, letterSpacing: 0 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  attended: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  attendedText: { fontSize: 12, lineHeight: 20, fontWeight: '600' },
});
