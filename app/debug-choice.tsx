import { Text } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { accountCardStyles } from '@/debug-options';
import { Button, Choice, SheetScreen, s } from '@/ui';

export default function DebugChoice() {
  const { data, setSettings } = useLearning();
  if (!data.developerMode) return <SheetScreen title="账号卡片"><Text style={s.body}>请先开启开发者模式。</Text></SheetScreen>;
  return <SheetScreen title="账号卡片" height={308}>
    {(Object.keys(accountCardStyles) as (keyof typeof accountCardStyles)[]).map(style =>
      <Choice key={style} title={accountCardStyles[style]} selected={data.accountCardStyle === style} onPress={() => void setSettings({ accountCardStyle: style })} />)}
    <Button haptic secondary label="查看效果" onPress={() => router.dismissTo('/profile')} />
  </SheetScreen>;
}
