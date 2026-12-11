import { Text } from 'react-native';
import { useLearning } from '@/learning-context';
import { CourseList } from '@/course-list';
import { courseStyles } from '@/style-options';
import { Choice, SheetScreen, s } from '@/ui';

export default function CourseStyles() {
  const { data, setSettings } = useLearning();
  return <SheetScreen title="课程样式" height={500}>
    {(Object.keys(courseStyles) as (keyof typeof courseStyles)[]).map(value => <Choice key={value} title={courseStyles[value]} selected={data.courseStyle === value} onPress={() => void setSettings({ courseStyle: value })} />)}
    <Text style={[s.sectionTitle, { marginTop: 16, marginBottom: 4 }]}>预览</Text>
    <CourseList preview />
  </SheetScreen>;
}
