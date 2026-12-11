import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { conflictStyles } from '@/style-options';
import { Button, Choice, SheetScreen } from '@/ui';

export default function ConflictStyles() {
  const { data, setSettings } = useLearning();
  return <SheetScreen title="冲突课程样式" height={310}>
    {(Object.keys(conflictStyles) as (keyof typeof conflictStyles)[]).map(value => <Choice key={value} title={conflictStyles[value]} selected={data.conflictStyle === value} onPress={() => void setSettings({ conflictStyle: value })} />)}
    <Button haptic secondary label="查看课表" onPress={() => router.dismissTo('/schedule')} />
  </SheetScreen>;
}
