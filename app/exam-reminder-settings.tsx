import { useDemo } from '@/demo-context';
import { examOffsets } from '@/exams';
import { Choice, SheetScreen } from '@/ui';

const labels = { 15: '15 分钟', 30: '30 分钟', 60: '1 小时', 1440: '1 天' };

export default function ExamReminderSettings() {
  const { data, setSettings } = useDemo();
  return <SheetScreen title="考试提醒" height={380}>
    {data.examReminders && examOffsets.map(offset => <Choice key={offset} multiple
      title={'提前 ' + labels[offset]} selected={data.examOffsets.includes(offset)}
      onPress={() => void setSettings(current => {
        if (!current.examOffsets.includes(offset)) return { examOffsets: [...current.examOffsets, offset] };
        if (current.examOffsets.length === 1) return {};
        return { examOffsets: current.examOffsets.filter(item => item !== offset) };
      })} />)}
  </SheetScreen>;
}
