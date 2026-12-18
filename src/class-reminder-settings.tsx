import { useRef, useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { useLearning } from './learning-context';
import { withLightFeedback } from './haptics';
import type { GlobalSettings } from './learning';
import { Button, c, SettingRow, settingSwitchColors, s } from './ui';

export function ClassReminderSettingsRows({ finishToggle }: { finishToggle: (enabled: boolean, updated: boolean) => Promise<boolean> }) {
  const { data, setSettings } = useLearning();
  const [draft, setDraft] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [retry, setRetry] = useState<Partial<GlobalSettings> | null>(null);
  const request = useRef(0);
  async function save(change: Partial<GlobalSettings>) {
    const version = ++request.current;
    setRetry(null);
    const ok = await setSettings(change);
    const blocked = change.classReminders !== undefined && await finishToggle(change.classReminders, ok);
    if (version === request.current) setRetry(ok || blocked ? null : change);
  }
  async function toggle(enabled: boolean) {
    setChanging(true);
    await save({ classReminders: enabled });
    setChanging(false);
    setDraft(null);
  }
  return <>
    <SettingRow icon="time-outline" title="课前提醒" last={!data.classReminders}
      trailing={<Switch accessibilityLabel="课前提醒" disabled={changing || (data.loggingIn)} value={data.classReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggle(enabled); })}
        {...settingSwitchColors} />} />
    {data.classReminders && <SettingRow icon="time-outline" title="提前时间" last trailing={<View style={[s.inline, { alignItems: 'baseline' }]}>
      <TextInput accessibilityLabel="课前提醒提前分钟数" value={draft ?? String(data.classReminderMinutes)}
        inputMode="numeric" keyboardType="number-pad" maxLength={3} selectTextOnFocus
        onChangeText={text => {
          if (!/^\d{0,3}$/.test(text)) return;
          setDraft(text);
          const minutes = Number(text);
          if (minutes >= 1 && minutes <= 999) void save({ classReminderMinutes: minutes });
        }} onBlur={() => setDraft(null)}
        style={[s.body, { minWidth: 54, textAlign: 'right', color: c.ink, paddingVertical: 6 }]} />
      <Text style={s.body}>分钟</Text>
    </View>} />}
    {retry && <Button secondary label="重试课前提醒设置" onPress={() => void save(retry)} />}
  </>;
}
