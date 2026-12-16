import { useRef, useState } from 'react';
import { Alert, Text, View, type GestureResponderEvent } from 'react-native';
import { homeworkLimits, type GlobalSettings } from '@/learning';
import { useLearning } from '@/learning-context';
import { c, Icon, s } from '@/ui';

type Limit = GlobalSettings['homeworkLimit'];
const last = homeworkLimits.length - 1;
const radius = 12;
export const homeworkLimitLabel = (limit: Limit) => limit === 'all' ? '全部' : limit + ' 条';

export function HomeworkLimitSlider({ inline = false }: { inline?: boolean }) {
  const { data, setSettings } = useLearning();
  const width = useRef(0);
  const [draft, setDraft] = useState<Limit | null>(null);
  const value = draft ?? data.homeworkLimit;
  const index = homeworkLimits.indexOf(value);
  const progress = `${index / last * 100}%` as const;
  function at(event: GestureResponderEvent) {
    const fraction = (event.nativeEvent.locationX - radius) / (width.current - 2 * radius);
    return homeworkLimits[Math.round(Math.max(0, Math.min(1, fraction)) * last)];
  }
  async function save(homeworkLimit: Limit) {
    setDraft(null);
    if (!await setSettings({ homeworkLimit })) Alert.alert('设置保存失败，请重试');
  }
  return <View style={inline && [{ paddingTop: 16, paddingBottom: 6 }, data.listStyle === 'soft' && s.softRow]}>
    {inline ? <View style={[s.inline, { gap: 11 }]}>
      <Icon name="document-text-outline" /><Text style={s.settingLabel}>作业显示数量</Text>
      <Text style={s.settingValue}>{homeworkLimitLabel(value)}</Text>
    </View> : <Text style={[s.sectionTitle, { textAlign: 'center' }]}>{homeworkLimitLabel(value)}</Text>}
    <View accessible accessibilityRole="adjustable" accessibilityLabel="作业显示数量" accessibilityValue={{ text: homeworkLimitLabel(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const next = index + (nativeEvent.actionName === 'increment' ? 1 : -1);
        if (next >= 0 && next <= last) void save(homeworkLimits[next]);
      }}
      style={{ height: 48, paddingHorizontal: radius, justifyContent: 'center' }}
      onLayout={event => { width.current = event.nativeEvent.layout.width; }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={event => { setDraft(at(event)); return true; }}
      onResponderMove={event => setDraft(at(event))}
      onResponderRelease={event => { void save(at(event)); }}
      onResponderTerminate={() => setDraft(null)}>
      <View pointerEvents="none" style={{ height: 6, borderRadius: 3, backgroundColor: '#ded6e4' }}>
        <View style={{ height: 6, borderRadius: 3, width: progress, backgroundColor: c.icon }} />
        <View style={{ position: 'absolute', left: progress, marginLeft: -radius, top: 3 - radius, width: radius * 2, height: radius * 2,
          borderRadius: radius, backgroundColor: c.icon, borderWidth: 3, borderColor: 'white' }} />
      </View>
    </View>
    {inline && data.listStyle === 'group' && <View style={s.insetRule} />}
  </View>;
}
