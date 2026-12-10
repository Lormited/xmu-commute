import { Alert, Linking, Switch, Text } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { DetailScreen, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { VersionUpdateSettings } from '@/version-update-view';

export default function About() {
  const { real, data, setSettings } = useDemo();
  async function enableDeveloperMode(enabled: boolean) {
    if (!await setSettings({ developerModeUnlocked: true, developerMode: enabled })) Alert.alert('设置保存失败，请重试');
  }
  return <DetailScreen title="关于">
    <Text style={[s.title, { textAlign: 'center' }]}>厦课</Text>
    <RowGroup>
      <SettingRow haptic icon="logo-github" title="GitHub 仓库" onPress={() => { void Linking.openURL('https://github.com/Lormited/xmu-commute').catch(() => Alert.alert('无法打开仓库')); }} />
      <VersionUpdateSettings preview={!real} automatic={!real || data.ready ? data.autoCheckUpdates : undefined} onAutomaticChange={enabled => { void setSettings({ autoCheckUpdates: enabled }); }}
        onUnlock={() => { void enableDeveloperMode(true); }} />
      <SettingRow haptic icon="document-text-outline" title="查看日志" last={!data.developerModeUnlocked} onPress={() => router.push('/runtime-logs')} />
      {data.developerModeUnlocked && <SettingRow icon="code-slash-outline" title="开发者模式" last={!data.developerMode} trailing={<Switch accessibilityLabel="开发者模式" value={data.developerMode}
        onValueChange={withLightFeedback((enabled: boolean) => { void enableDeveloperMode(enabled); })} {...settingSwitchColors} />} />}
      {data.developerMode && <SettingRow haptic icon="flask-outline" title="调试设置" last onPress={() => router.push('/lab')} />}
    </RowGroup>
  </DetailScreen>;
}
