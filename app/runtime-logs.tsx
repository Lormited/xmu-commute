import { useCallback, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { runtimeLogs } from '@/runtime-logs';
import { Button, Note, Screen, s } from '@/ui';

export default function RuntimeLogs() {
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!runtimeLogs) return;
    setBusy(true);
    setError('');
    try { setLines((await runtimeLogs.readRuntimeLogs()).split('\n').filter(Boolean).reverse()); }
    catch { setError('运行日志读取失败'); }
    finally { setBusy(false); }
  }, []);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  async function clear() {
    if (!runtimeLogs) return;
    setBusy(true);
    setError('');
    try { await runtimeLogs.clearRuntimeLogs(); setLines([]); }
    catch { setError('运行日志清空失败'); }
    finally { setBusy(false); }
  }
  async function share() {
    if (!runtimeLogs) return;
    setBusy(true);
    setError('');
    try { await runtimeLogs.shareRuntimeLogs(); }
    catch { setError('运行日志分享失败'); }
    finally { setBusy(false); }
  }

  return <Screen title="运行日志" back scroll={false}>
    <View style={{ paddingHorizontal: 24, gap: 10, flex: 1 }}>
      {!runtimeLogs ? <Note>当前环境不支持本机运行日志。</Note> : <>
        <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Button secondary disabled={busy} label="刷新" onPress={() => void refresh()} />
          <Button secondary disabled={busy} label="清空" onPress={() => void clear()} />
          <Button disabled={busy} label="分享 TXT" onPress={() => void share()} />
        </View>
        {!!error && <Note tone="warning">{error}</Note>}
        <FlatList data={lines} keyExtractor={(_, index) => String(index)} renderItem={({ item }) => <Text selectable style={[s.small, { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#eee7f4' }]}>{item}</Text>}
          ListEmptyComponent={<Text style={s.body}>{busy ? '正在读取' : '暂无运行日志'}</Text>} contentContainerStyle={{ paddingBottom: 24 }} />
      </>}
    </View>
  </Screen>;
}
