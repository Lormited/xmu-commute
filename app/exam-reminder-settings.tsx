import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useDemo } from '@/demo-context';
import { examOffsets } from '@/exams';
import { syncExamReminders } from '@/school-reminder-device';
import { Button, Choice, Note, SheetScreen } from '@/ui';

const labels = { 15: '15 分钟', 30: '30 分钟', 60: '1 小时', 1440: '1 天' };

export default function ExamReminderSettings() {
  const { real, data, setSettings } = useDemo();
  const [permissionMessage, setPermissionMessage] = useState(false);
  const enabled = data.examOffsets.length > 0;
  useEffect(() => {
    if (!permissionMessage || !enabled) return;
    const subscription = AppState.addEventListener('change', status => {
      if (status === 'active') void syncExamReminders().then(ok => setPermissionMessage(!ok));
    });
    return () => subscription.remove();
  }, [permissionMessage, enabled]);
  return <SheetScreen title="考试提醒" height={470}>
    {examOffsets.map(offset => <Choice key={offset} multiple
      title={'提前 ' + labels[offset]} selected={data.examOffsets.includes(offset)}
      onPress={() => void setSettings(current => ({
        examOffsets: current.examOffsets.includes(offset)
          ? current.examOffsets.filter(item => item !== offset)
          : [...current.examOffsets, offset],
      }))} />)}
    {real && enabled && <Button secondary label="检查通知权限" onPress={async () => {
      setPermissionMessage(!await syncExamReminders(true));
    }} />}
    {enabled && permissionMessage && <Note tone="warning">请在系统设置中允许厦课发送考试提醒。</Note>}
  </SheetScreen>;
}
