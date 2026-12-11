import { useState } from 'react';
import { useLearning } from '@/learning-context';
import { examOffsets, type ExamOffset } from '@/exams';
import { Choice, Note, SheetScreen } from '@/ui';

const labels = { 15: '15 分钟', 30: '30 分钟', 60: '1 小时', 1440: '1 天' };

export default function ExamReminderSettings() {
  const { data, setSettings } = useLearning();
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<ExamOffset[] | null>(null);
  async function save(offsets: ExamOffset[]) {
    if (busy || data.loggingIn) return;
    setBusy(true);
    setRetry(null);
    const ok = await setSettings({ examOffsets: offsets });
    setRetry(ok ? null : offsets);
    setBusy(false);
  }
  return <SheetScreen title="考试提醒" height={380}>
    {data.examReminders && examOffsets.map(offset => <Choice key={offset} multiple
      title={'提前 ' + labels[offset]} selected={data.examOffsets.includes(offset)}
      onPress={() => {
        const selected = data.examOffsets.includes(offset);
        if (selected && data.examOffsets.length === 1) return;
        void save(selected ? data.examOffsets.filter(item => item !== offset) : [...data.examOffsets, offset]);
      }} />)}
    {retry && <Note tone="warning" action="重试" onPress={() => void save(retry)}>考试提醒时间未能更新，请重试。</Note>}
  </SheetScreen>;
}
