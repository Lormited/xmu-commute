import { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { useDemo } from './demo-context';
import { withLightFeedback } from './haptics';
import { syncClassReminders } from './school-reminder-device';
import { c, Note, SettingRow, s } from './ui';

export function ClassReminderSettingsRows() {
  const { data, real, setSettings } = useDemo();
  const [draft, setDraft] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState(false);
  async function toggle(enabled: boolean) {
    setChanging(true);
    const saved = await setSettings({ classReminders: enabled });
    const synced = saved && (!real || await syncClassReminders(enabled));
    setError(!synced);
    setChanging(false);
    setDraft(null);
  }
  return <>
    <SettingRow icon="time-outline" title="课前提醒" last={!data.classReminders}
      trailing={<Switch accessibilityLabel="课前提醒" disabled={changing || (real && data.loggingIn)} value={data.classReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggle(enabled); })}
        trackColor={{ false: '#ded6e4', true: '#b09cbf' }} />} />
    {data.classReminders && <SettingRow icon="alarm-outline" title="提前时间" last trailing={<View style={s.inline}>
      <TextInput accessibilityLabel="课前提醒提前分钟数" value={draft ?? String(data.classReminderMinutes)}
        inputMode="numeric" keyboardType="number-pad" maxLength={3} selectTextOnFocus
        onChangeText={text => {
          if (!/^\d{0,3}$/.test(text)) return;
          setDraft(text);
          const minutes = Number(text);
          if (minutes >= 1 && minutes <= 999) void setSettings({ classReminderMinutes: minutes }).then(saved => setError(!saved));
        }} onBlur={() => setDraft(null)}
        style={{ minWidth: 54, textAlign: 'right', color: c.ink, fontSize: 16, paddingVertical: 8 }} />
      <Text style={s.small}>分钟</Text>
    </View>} />}
    {error && <Note tone="warning">课前提醒设置未能更新或通知权限未允许，请重试。</Note>}
  </>;
}
