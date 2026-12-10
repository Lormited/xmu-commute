import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Alert, AppState, Platform, Switch, Text, ToastAndroid, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { router, useRootNavigationState } from 'expo-router';
import { withLightFeedback } from './haptics';
import { checkLatestRelease, createVersionPresses, createVersionUpdateChecks, type AvailableUpdate, type UpdateDownload } from './version-updates';
import { Button, Note, RowGroup, SettingRow, SheetScreen, c, s, settingSwitchColors } from './ui';

type SimulatedRelease = Pick<AvailableUpdate, 'version' | 'body'> & { simulated: true };
type UpdateContent = { release: AvailableUpdate | SimulatedRelease } | { download: UpdateDownload };
type SimulatedCheck = 'release' | 'empty' | 'latest' | 'failure';
type ToastStyle = 'native' | 'app';
const toastIn = FadeIn.duration(140);
const toastOut = FadeOut.duration(140);
type UpdateDevice = {
  currentDownload(): Promise<UpdateDownload | null>;
  download(version: string, url: string): Promise<UpdateDownload>;
  install(): Promise<void>;
};
const device = Platform.OS === 'android' ? requireOptionalNativeModule<UpdateDevice>('VersionUpdate') : null;
const UpdateContext = createContext<{
  press: (preview: boolean, unlock: () => void) => void;
  simulate: (result: SimulatedCheck, style?: ToastStyle) => void;
  content: UpdateContent | null;
  show: (content: UpdateContent) => void;
} | null>(null);

export function VersionUpdateProvider({ automatic, children }: { automatic: boolean | undefined; children: ReactNode }) {
  const navigation = useRootNavigationState();
  const insets = useSafeAreaInsets();
  const [content, setContent] = useState<UpdateContent | null>(null);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [presses] = useState(createVersionPresses);
  function showToast(message: string, style: ToastStyle) {
    if (style === 'native' && Platform.OS === 'android') {
      setToast(null);
      ToastAndroid.show(message, ToastAndroid.SHORT);
    } else {
      setToast({ message });
    }
  }
  function report(result: UpdateContent | null, manual: boolean, style: ToastStyle = 'native') {
    if (!result) {
      if (manual) showToast('已是最新版本', style);
    } else if (manual || 'release' in result) {
      setToast(null);
      setContent(result);
      router.navigate('/version-update');
    }
  }
  function failed(manual: boolean, style: ToastStyle = 'native') {
    if (manual) showToast('检查更新失败，请稍后重试', style);
  }
  const [checks] = useState(() => createVersionUpdateChecks(async (): Promise<UpdateContent | null> => {
    if (!device) throw Error('Update module unavailable');
    const download = await device.currentDownload();
    if (download) return { download };
    const release = await checkLatestRelease(Constants.expoConfig?.version ?? '');
    return release ? { release } : null;
  }, (result, manual) => presses.report(singlePress => report(result, manual || singlePress)),
  manual => presses.report(singlePress => failed(manual || singlePress))));
  useEffect(() => {
    if (Platform.OS !== 'android' || !navigation?.key) return;
    // Clean up already-installed APKs even when online automatic checks are disabled.
    if (automatic === false) void device?.currentDownload().catch(() => {});
    void checks.startup(automatic);
  }, [automatic, checks, navigation?.key]);
  useEffect(() => presses.cancel, [presses]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(timer);
  }, [toast]);

  function press(preview: boolean, unlock: () => void) {
    presses.press(() => {
      if (preview) {
        const message = '请在正式版检查更新';
        if (Platform.OS === 'web') globalThis.alert(message);
        else Alert.alert(message);
      } else {
        void checks.manual();
      }
    }, unlock);
  }
  function simulate(result: SimulatedCheck, style: ToastStyle = 'native') {
    // A pending real result must not replace the selected simulation.
    presses.cancel();
    checks.discardPendingReport();
    if (result === 'failure') {
      failed(true, style);
    } else if (result === 'latest') {
      report(null, true, style);
    } else {
      report({ release: {
        version: '9.9.9', simulated: true,
        body: result === 'empty' ? '' : '模拟更新说明\n优化课程与作业展示。\n修复若干问题。',
      } }, true);
    }
  }
  return <UpdateContext.Provider value={{ press, simulate, content, show: setContent }}>
    {children}
    {toast && <Animated.View pointerEvents="none" entering={toastIn} exiting={toastOut}
      style={{ position: 'absolute', left: 24, right: 24, bottom: insets.bottom + 40, alignItems: 'center', zIndex: 20 }}>
      <View style={[s.glass, { maxWidth: '100%', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 22, backgroundColor: c.pale, boxShadow: '0 4px 16px rgba(83,55,95,0.12)' }]}>
        <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.ink, lineHeight: 20, textAlign: 'center' }]}>{toast.message}</Text>
      </View>
    </Animated.View>}
  </UpdateContext.Provider>;
}

export function VersionUpdateSettings({ automatic, onAutomaticChange, preview = false, onUnlock }: {
  automatic?: boolean; onAutomaticChange?: (enabled: boolean) => void; preview?: boolean; onUnlock: () => void;
}) {
  const update = useContext(UpdateContext);
  if (!update || (!preview && Platform.OS !== 'android')) return null;
  return <>
    {automatic !== undefined && onAutomaticChange && <SettingRow icon="sync-outline" title="自动检查更新" trailing={<Switch accessibilityLabel="自动检查更新" value={automatic} onValueChange={withLightFeedback(onAutomaticChange)} {...settingSwitchColors} />} />}
    <SettingRow icon="information-circle-outline" title="当前版本" value={Constants.expoConfig?.version} onPress={() => update.press(preview, onUnlock)} />
  </>;
}

export function VersionUpdateDebugSettings() {
  const update = useContext(UpdateContext);
  if (!update) return null;
  return <>
    <Text accessibilityRole="header" style={s.sectionTitle}>检查更新模拟</Text>
    <RowGroup>
      <SettingRow haptic icon="cloud-download-outline" title="发现新版本" onPress={() => update.simulate('release')} />
      <SettingRow haptic icon="document-outline" title="发现新版本（无说明）" onPress={() => update.simulate('empty')} />
      <SettingRow haptic icon="checkmark-circle-outline" title="已是最新版本（原生）" disabled={Platform.OS !== 'android'} onPress={() => update.simulate('latest', 'native')} />
      <SettingRow haptic icon="cloud-offline-outline" title="检查失败（原生）" disabled={Platform.OS !== 'android'} onPress={() => update.simulate('failure', 'native')} />
      <SettingRow haptic icon="checkmark-circle-outline" title="已是最新版本（厦课）" onPress={() => update.simulate('latest', 'app')} />
      <SettingRow haptic icon="cloud-offline-outline" title="检查失败（厦课）" last onPress={() => update.simulate('failure', 'app')} />
    </RowGroup>
  </>;
}

export function VersionUpdateSheet() {
  const update = useContext(UpdateContext);
  const content = update?.content;
  const download = content && 'download' in content ? content.download : null;
  const release = content && 'release' in content ? content.release : null;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const downloading = download?.status === 'downloading';
  const show = update?.show;
  useEffect(() => {
    if (!downloading || !device || !show) return;
    let active = true;
    let reading = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!active || reading || AppState.currentState !== 'active') return;
      reading = true;
      let finished = false;
      try {
        const current = await device.currentDownload();
        if (active && AppState.currentState === 'active') {
          show({ download: current ?? { ...download, status: 'failed' } });
          finished = current?.status !== 'downloading';
        }
      } catch { /* A subsequent poll can read the system task. */ }
      finally {
        reading = false;
        if (!finished && active && AppState.currentState === 'active') timer = setTimeout(poll, 700);
      }
    };
    const subscription = AppState.addEventListener('change', status => {
      clearTimeout(timer);
      if (status === 'active') void poll();
    });
    void poll();
    return () => { active = false; clearTimeout(timer); subscription.remove(); };
  }, [downloading, show]);

  async function start() {
    const target = release ?? download;
    if (!target || !show || working) return;
    if ('simulated' in target) {
      setError('模拟版本仅用于验收。');
      return;
    }
    if (!device) return;
    setWorking(true);
    setError('');
    try {
      show({ download: await device.download(target.version, target.url) });
    } catch {
      setError('下载启动失败，请重试。');
    } finally {
      setWorking(false);
    }
  }

  async function install() {
    if (!device || working) return;
    setWorking(true);
    setError('');
    try {
      await device.install();
    } catch {
      setError('无法打开安装界面，请重试。');
    } finally {
      setWorking(false);
    }
  }

  return <SheetScreen title="版本更新" height="auto">
    {content && <>
      <Text style={s.title}>厦课 {release?.version ?? download?.version}</Text>
      {!!release?.body && <Text style={s.body}>{release.body}</Text>}
      {downloading ? <>
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: download.progress }} style={{ height: 8, borderRadius: 4, backgroundColor: '#e8dfea', overflow: 'hidden' }}>
          <View style={{ height: 8, width: `${download.progress}%`, backgroundColor: c.accent }} />
        </View>
        <Text style={[s.small, { textAlign: 'center' }]}>{download.progress}%</Text>
      </> : download?.status === 'downloaded' ? <Button label="安装" busy={working} onPress={() => void install()} />
        : <Button label={download?.status === 'failed' ? '重新下载' : '下载'} busy={working} onPress={() => void start()} />}
      {!!error && <Note tone="warning">{error}</Note>}
    </>}
  </SheetScreen>;
}
