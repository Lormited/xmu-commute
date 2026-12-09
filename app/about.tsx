import { Alert, Linking, Text } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { DetailScreen, RowGroup, SettingRow, s } from '@/ui';
import { VersionUpdateSettings } from '@/version-update-view';

export default function About() {
  const { real, data, setSettings } = useDemo();
  return <DetailScreen title="关于">
    <Text style={[s.title, { textAlign: 'center' }]}>厦课</Text>
    <RowGroup><SettingRow haptic icon="document-text-outline" title="查看日志" last onPress={() => router.push('/runtime-logs')} /></RowGroup>
    <VersionUpdateSettings preview={!real} automatic={!real || data.ready ? data.autoCheckUpdates : undefined} onAutomaticChange={enabled => { void setSettings({ autoCheckUpdates: enabled }); }} />
    <RowGroup><SettingRow haptic icon="logo-github" title="GitHub 仓库" last onPress={() => { void Linking.openURL('https://github.com/Lormited/xmu-commute').catch(() => Alert.alert('无法打开仓库')); }} /></RowGroup>
  </DetailScreen>;
}
