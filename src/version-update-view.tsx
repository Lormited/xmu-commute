import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, Switch } from 'react-native';
import Constants from 'expo-constants';
import { withLightFeedback } from './haptics';
import { checkLatestRelease, createVersionUpdateChecks, type AvailableUpdate } from './version-updates';
import { RowGroup, SettingRow } from './ui';

const UpdateContext = createContext<(() => void) | null>(null);

function showAvailableUpdate(release: AvailableUpdate) {
  Alert.alert('发现新版本', `厦课 ${release.version} 已发布。`, [
    { text: '稍后', style: 'cancel' },
    { text: '前往下载', onPress: () => { void Linking.openURL(release.url).catch(() => Alert.alert('无法打开下载页面')); } },
  ], { cancelable: true });
}

export function simulateAvailableUpdate() {
  showAvailableUpdate({ version: '9.9.9', url: 'https://github.com/Lormited/xmu-commute/releases' });
}

export function VersionUpdateProvider({ automatic, children }: { automatic: boolean | undefined; children: ReactNode }) {
  const [checks] = useState(() => createVersionUpdateChecks(
    () => checkLatestRelease(Constants.expoConfig?.version ?? ''),
    (release, manual) => {
      if (release) showAvailableUpdate(release);
      else if (manual) Alert.alert('暂无可用更新');
    },
    manual => {
      if (manual) Alert.alert('检查更新失败', '请检查网络或稍后重试。');
    },
  ));
  useEffect(() => {
    if (Platform.OS === 'android') void checks.startup(automatic);
  }, [automatic, checks]);
  return <UpdateContext.Provider value={() => { void checks.manual(); }}>{children}</UpdateContext.Provider>;
}

export function VersionUpdateSettings({ automatic, onAutomaticChange }: { automatic?: boolean; onAutomaticChange?: (enabled: boolean) => void }) {
  const check = useContext(UpdateContext);
  if (!check || Platform.OS !== 'android') return null;
  return <RowGroup>
    {automatic !== undefined && onAutomaticChange && <SettingRow icon="sync-outline" title="自动检查更新" trailing={<Switch accessibilityLabel="自动检查更新" value={automatic} onValueChange={withLightFeedback(onAutomaticChange)} trackColor={{ false: '#ded6e4', true: '#b09cbf' }} />} />}
    <SettingRow icon="cloud-download-outline" title="检查更新" value={Constants.expoConfig?.version} last onPress={check} />
  </RowGroup>;
}
