import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import ts from 'typescript';
import { checkLatestRelease, createVersionUpdateChecks, createVersionPresses, versionCode } from '../src/version-updates.ts';

const assetFor = version => ({ name: 'xmuc-v1.apk', browser_download_url: `https://github.com/Lormited/xmu-commute/releases/download/v${version}/xmuc-v1.apk` });
const latest = { tag_name: 'v0.10.0', draft: false, prerelease: false, body: '更新内容\n修复问题', assets: [assetFor('0.10.0')] };
const { expo } = JSON.parse(readFileSync(new URL('../app.json', import.meta.url)));
assert.equal(expo.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
assert.equal(expo.android.package, 'dev.lormited.xmuc');
assert.equal(expo.android.versionCode, versionCode(expo.version));
const response = data => async (url, options) => {
  assert.equal(url, 'https://api.github.com/repos/Lormited/xmu-commute/releases/latest');
  assert.equal(options.headers.Accept, 'application/vnd.github+json');
  return new Response(JSON.stringify(data), { status: 200 });
};

assert.equal(versionCode('0.10.0'), 10000);
assert.equal(versionCode('0.9.99'), 9099);
assert.equal(versionCode('2.0.0'), 2000000);
for (const invalid of ['0.1', 'v0.1.0', '0.1.0-beta', '0.1000.0', '01.0.0', '2100.0.1']) assert.equal(versionCode(invalid), null);
assert.deepEqual(await checkLatestRelease('0.9.99', response(latest)), {
  version: '0.10.0', url: assetFor('0.10.0').browser_download_url, body: latest.body,
});
assert.equal((await checkLatestRelease('0.9.99', response({ ...latest, body: null }))).body, '');
assert.equal(await checkLatestRelease('0.10.0', response(latest)), null);
assert.equal(await checkLatestRelease('1.0.0', response(latest)), null);
for (const invalid of [{ ...latest, draft: true }, { ...latest, prerelease: true }, { ...latest, tag_name: 'v0.10.0-beta' }, { ...latest, assets: [] }, { ...latest, assets: [{ name: 'xmuc-v1.apk' }] }, { ...latest, assets: [assetFor('0.11.0')] }]) {
  await assert.rejects(checkLatestRelease('0.1.0', response(invalid)));
}
await assert.rejects(checkLatestRelease('0.1.0', async () => new Response(null, { status: 403 })));
assert.equal(await checkLatestRelease('0.1.0', async () => new Response(null, { status: 404 })), null);
await assert.rejects(checkLatestRelease('invalid', response(latest)));
for (const enabled of [true, false]) {
  const calls = [];
  const checks = createVersionUpdateChecks(() => checkLatestRelease('0.9.99', response(latest)), (release, manual) => {
    calls.push(manual);
    assert.equal(release.version, '0.10.0');
  }, () => assert.fail('unexpected failure'));
  await checks.startup(undefined);
  assert.deepEqual(calls, []);
  await checks.startup(enabled);
  await checks.startup(true);
  assert.deepEqual(calls, enabled ? [false] : []);
  await checks.manual();
  assert.deepEqual(calls, enabled ? [false, true] : [true]);
}
for (const outcome of ['up-to-date', 'update', 'failure']) {
  let resolveRequest;
  let requests = 0;
  const reports = [];
  const request = () => {
    requests++;
    return new Promise(resolve => { resolveRequest = resolve; });
  };
  const checks = createVersionUpdateChecks(
    () => checkLatestRelease('0.10.0', request),
    (release, manual) => reports.push([release?.version ?? null, manual]),
    manual => reports.push(['failure', manual]),
  );
  const startup = checks.startup(true);
  let completed = false;
  const manual = checks.manual().then(() => { completed = true; });
  const anotherManual = checks.manual();
  await Promise.resolve();
  assert.equal(completed, false, 'manual check must wait for the ongoing startup request');
  assert.equal(requests, 1);
  resolveRequest(outcome === 'failure' ? new Response(null, { status: 503 }) : new Response(JSON.stringify((outcome === 'update' ? { ...latest, tag_name: 'v0.11.0', assets: [assetFor('0.11.0')] } : latest))));
  await Promise.all([startup, manual, anotherManual]);
  assert.deepEqual(reports, [[outcome === 'failure' ? 'failure' : outcome === 'update' ? '0.11.0' : null, true]]);
}
{
  const reports = [];
  let finish;
  const checks = createVersionUpdateChecks(() => new Promise(resolve => { finish = resolve; }),
    (release, manual) => reports.push([release, manual]), manual => reports.push(['failure', manual]));
  const startup = checks.startup(true);
  checks.discardPendingReport();
  const manual = checks.manual();
  finish('release');
  await Promise.all([startup, manual]);
  assert.deepEqual(reports, [['release', true]], 'a later real manual check can reuse the pending request');
}
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const presses = createVersionPresses();
  let manualPresses = 0, unlocks = 0;
  const press = () => presses.press(() => manualPresses++, () => unlocks++);
  press();
  assert.equal(manualPresses, 0);
  mock.timers.tick(500);
  assert.equal(manualPresses, 1);
  for (let index = 0; index < 8; index++) {
    press();
    mock.timers.tick(100);
  }
  assert.equal(unlocks, 1);
  mock.timers.tick(500);
  assert.equal(manualPresses, 1);
  press(); presses.cancel(); mock.timers.tick(500);
  assert.equal(manualPresses, 1);

  let signal;
  let requests = 0;
  const reports = [];
  const request = async (url, options) => {
    signal = options.signal;
    if (++requests === 1) return new Promise(() => {});
    return response(latest)(url, options);
  };
  const checks = createVersionUpdateChecks(
    () => checkLatestRelease('0.10.0', request),
    (release, manual) => reports.push([release, manual]),
    manual => reports.push(['failure', manual]),
  );
  const startup = checks.startup(true);
  const manual = checks.manual();
  mock.timers.tick(15_000);
  await Promise.all([startup, manual]);
  assert.equal(signal.aborted, true);
  assert.deepEqual(reports, [['failure', true]]);
  await checks.manual();
  assert.equal(requests, 2);
  assert.deepEqual(reports, [['failure', true], [null, true]]);

  const stalledBody = checkLatestRelease('0.10.0', async () => ({ ok: true, json: () => new Promise(() => {}) }));
  const rejected = assert.rejects(stalledBody, /timed out/);
  await Promise.resolve();
  mock.timers.tick(15_000);
  await rejected;
} finally {
  mock.timers.reset();
}
function updateView(check = installed => checkLatestRelease(installed, response(latest))) {
  const alerts = [], nativeToasts = [], navigations = [], automaticChanges = [];
  const providerHooks = [], sheetHooks = [];
  let context, hooks, cursor, task = null, checks = 0, downloads = 0, installs = 0, unlocks = 0, feedback = 0, reads = 0;
  const appStateListeners = new Set();
  const appState = { currentState: 'active', addEventListener(_event, listener) { appStateListeners.add(listener); return { remove: () => appStateListeners.delete(listener) }; } };
  const native = {
    currentDownload: async () => { reads++; return task && { ...task }; },
    download: async (version, url) => {
      downloads++;
      task = { version, url, status: 'downloading', progress: 15 };
      return { ...task };
    },
    install: async () => { installs++; assert.equal(task.status, 'downloaded'); },
  };
  const react = {
    createContext: () => ({ Provider: 'UpdateContext' }),
    useContext: () => context,
    useState(initial) {
      const index = cursor++;
      if (!hooks[index]) {
        const slot = { value: typeof initial === 'function' ? initial() : initial };
        slot.set = next => { slot.value = typeof next === 'function' ? next(slot.value) : next; };
        hooks[index] = slot;
      }
      return [hooks[index].value, hooks[index].set];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const slot = hooks[index];
      if (!slot || deps.some((value, i) => !Object.is(value, slot.deps[i]))) {
        slot?.cleanup?.();
        hooks[index] = { deps, cleanup: effect() };
      }
    },
  };
  const modules = {
    react,
    'react/jsx-runtime': { Fragment, jsx, jsxs },
    'react-native': {
      Platform: { OS: 'android' }, AppState: appState,
      Switch: 'Switch', Text: 'Text', View: 'View',
      Alert: { alert: (...args) => alerts.push(args) },
      ToastAndroid: { SHORT: 0, show: (...args) => nativeToasts.push(args) },
    },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' }, FadeIn: { duration: value => value }, FadeOut: { duration: value => value } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 16 }) },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: '0.9.99' } } },
    'expo': { requireOptionalNativeModule: () => native },
    'expo-router': { useRootNavigationState: () => ({ key: 'root' }), router: { navigate: path => navigations.push(path) } },
    './version-updates': { createVersionPresses, createVersionUpdateChecks, checkLatestRelease: installed => { checks++; return check(installed); } },
    './ui': { SettingRow: 'SettingRow', SheetScreen: 'SheetScreen', RowGroup: 'RowGroup', Button: 'Button', Note: 'Note', c: {}, s: {} },
    './haptics': { withLightFeedback: action => value => { feedback++; action(value); } },
  };
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL('../src/version-update-view.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source, { exports, require: name => modules[name], alert: message => alerts.push([message]), setTimeout, clearTimeout });
  function provider(automatic = false) {
    hooks = providerHooks; cursor = 0;
    const tree = exports.VersionUpdateProvider({ automatic, children: null });
    context = tree.props.value;
    return tree;
  }
  function settings(preview = false) {
    return exports.VersionUpdateSettings({ automatic: true, onAutomaticChange: enabled => automaticChanges.push(enabled), preview, onUnlock: () => unlocks++ });
  }
  function sheet() {
    provider();
    hooks = sheetHooks; cursor = 0;
    return exports.VersionUpdateSheet();
  }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    for (const child of [node.props?.children].flat(Infinity)) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  return {
    provider, settings, sheet, find, alerts, nativeToasts, navigations, automaticChanges,
    debugSettings: () => exports.VersionUpdateDebugSettings(),
    get checks() { return checks; },
    get reads() { return reads; },
    setAppState(status) { appState.currentState = status; for (const listener of appStateListeners) listener(status); },
    get unlocks() { return unlocks; },
    get feedback() { return feedback; },
    get downloads() { return downloads; },
    get installs() { return installs; },
    get task() { return task; },
    unmountSheet() { for (const hook of sheetHooks) hook.cleanup?.(); sheetHooks.length = 0; },
    setPlatform(platform) { modules['react-native'].Platform.OS = platform; },
    press(preview = false) { settings(preview).props.children[1].props.onPress(); },
  };
}
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const tick = async (ms = 0) => { mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  const app = updateView();
  app.provider(false); await tick();
  assert.equal(app.checks, 0);
  assert.equal(app.reads, 1);
  const settings = app.settings();
  settings.props.children[0].props.trailing.props.onValueChange(false);
  assert.deepEqual(app.automaticChanges, [false]);
  assert.equal(app.feedback, 1);
  assert.equal(settings.props.children[1].props.title, '当前版本');
  assert.equal(settings.props.children[1].props.icon, 'information-circle-outline');
  assert.equal(settings.props.children[1].props.value, '0.9.99');
  app.press();
  assert.deepEqual(app.navigations, []);
  await tick(500);
  assert.deepEqual(app.navigations, ['/version-update']);
  assert.equal(app.checks, 1);
  let sheet = app.sheet();
  assert.equal(sheet.type, 'SheetScreen');
  assert.equal(sheet.props.height, 'auto');
  const hasText = (node, value) => node.type === 'Text' && [node.props.children].flat(Infinity).join('') === value;
  assert.ok(app.find(sheet, node => hasText(node, '厦课 0.10.0')));
  assert.ok(app.find(sheet, node => node.props?.children === latest.body));
  const button = label => app.find(app.sheet(), node => node.props?.label === label);
  button('下载').props.onPress();
  await tick();
  sheet = app.sheet();
  assert.equal(app.task.url, assetFor('0.10.0').browser_download_url);
  assert.ok(app.find(sheet, node => hasText(node, '15%')));
  await tick();
  assert.equal(button('取消下载'), undefined);
  app.task.progress = 60; await tick(700);
  assert.ok(app.find(app.sheet(), node => hasText(node, '60%')));
  const reads = app.reads;
  app.setAppState('background');
  app.task.progress = 65; await tick(1700);
  assert.equal(app.reads, reads);
  app.setAppState('active'); await tick();
  assert.ok(app.find(app.sheet(), node => hasText(node, '65%')));
  app.unmountSheet();
  app.press(); await tick(500);
  assert.equal(app.checks, 1);
  assert.equal(app.downloads, 1);
  assert.ok(app.find(app.sheet(), node => hasText(node, '65%')));
  app.unmountSheet();
  app.task.status = 'failed';
  app.press(); await tick(500);
  button('重新下载').props.onPress(); await tick();
  assert.equal(app.downloads, 2);
  app.unmountSheet();
  app.task.status = 'downloaded'; app.task.progress = 100;
  app.press(); await tick(500);
  button('安装').props.onPress(); await tick();
  button('安装').props.onPress(); await tick();
  assert.equal(app.installs, 2);
  assert.equal(app.downloads, 2);
  app.unmountSheet();
  app.setPlatform('web');
  app.press(true); await tick(500);
  assert.equal(app.alerts.at(-1)[0], '请在正式版检查更新');
  assert.equal(app.checks, 1);

  const automatic = updateView(installed => checkLatestRelease(installed, response({ ...latest, body: null })));
  automatic.provider(true); await tick();
  assert.deepEqual(automatic.navigations, ['/version-update']);
  const emptySheet = automatic.sheet();
  assert.ok(automatic.find(emptySheet, node => node.props?.label === '下载'));
  assert.equal(automatic.find(emptySheet, node => node.type === 'Text' && node.props?.children === ''), undefined);

  for (const [check, message] of [
    [async () => null, '已是最新版本'],
    [async () => { throw Error('offline'); }, '检查更新失败，请稍后重试'],
  ]) {
    const result = updateView(check);
    result.provider(true); await tick();
    assert.deepEqual(result.nativeToasts, [], 'automatic checks without an update stay silent');
    result.press(); await tick(500);
    assert.deepEqual(result.nativeToasts, [[message, 0]]);
    assert.deepEqual(result.navigations, []);
    assert.deepEqual(result.alerts, []);
  }

  const simulated = updateView();
  simulated.provider(false); await tick();
  const simulatedReads = simulated.reads;
  const debugRow = title => simulated.find(simulated.debugSettings(), node => node.props?.title === title);
  debugRow('发现新版本').props.onPress();
  assert.deepEqual(simulated.navigations, ['/version-update']);
  assert.ok(simulated.find(simulated.sheet(), node => hasText(node, '厦课 9.9.9')));
  assert.ok(simulated.find(simulated.sheet(), node => node.type === 'Text' && String(node.props.children).startsWith('模拟更新说明')));
  simulated.find(simulated.sheet(), node => node.props?.label === '下载').props.onPress();
  await tick();
  assert.ok(simulated.find(simulated.sheet(), node => node.type === 'Note' && node.props.children === '模拟版本仅用于验收。'));
  simulated.unmountSheet();
  debugRow('发现新版本（无说明）').props.onPress();
  const simulatedEmpty = simulated.sheet();
  assert.ok(simulated.find(simulatedEmpty, node => hasText(node, '厦课 9.9.9')));
  assert.ok(simulated.find(simulatedEmpty, node => node.props?.label === '下载'));
  assert.equal(simulated.find(simulatedEmpty, node => node.type === 'Text' && String(node.props.children).startsWith('模拟更新说明')), undefined);
  simulated.find(simulatedEmpty, node => node.props?.label === '下载').props.onPress();
  await tick();
  simulated.unmountSheet();
  debugRow('已是最新版本（原生）').props.onPress();
  debugRow('检查失败（原生）').props.onPress();
  const nativeMessages = [['已是最新版本', 0], ['检查更新失败，请稍后重试', 0]];
  assert.deepEqual(simulated.nativeToasts, nativeMessages);

  const appToast = message => simulated.find(simulated.provider(), node => hasText(node, message));
  debugRow('已是最新版本（厦课）').props.onPress();
  assert.ok(appToast('已是最新版本'));
  const overlay = simulated.find(simulated.provider(), node => node.type === 'AnimatedView');
  assert.equal(overlay.props.pointerEvents, 'none');
  assert.equal(overlay.props.style.bottom, 56);
  await tick(1999);
  assert.ok(appToast('已是最新版本'));
  await tick(1);
  assert.equal(appToast('已是最新版本'), undefined);

  debugRow('检查失败（厦课）').props.onPress();
  assert.ok(appToast('检查更新失败，请稍后重试'));
  await tick(1000);
  debugRow('检查失败（厦课）').props.onPress();
  assert.ok(appToast('检查更新失败，请稍后重试'));
  await tick(1000);
  assert.ok(appToast('检查更新失败，请稍后重试'), 'repeated feedback restarts the display time');
  await tick(1000);
  assert.equal(appToast('检查更新失败，请稍后重试'), undefined);
  assert.deepEqual(simulated.nativeToasts, nativeMessages);
  assert.deepEqual(simulated.alerts, []);
  assert.deepEqual(simulated.navigations, ['/version-update', '/version-update']);
  assert.equal(simulated.checks, 0);
  assert.equal(simulated.reads, simulatedReads);
  assert.equal(simulated.downloads, 0);
  assert.equal(simulated.installs, 0);
  simulated.press(); await tick(500);
  assert.equal(simulated.checks, 1);
  assert.ok(simulated.find(simulated.sheet(), node => hasText(node, '厦课 0.10.0')));

  let finish;
  const duringSimulation = updateView(() => new Promise(resolve => { finish = resolve; }));
  duringSimulation.provider(true); await tick();
  duringSimulation.find(duringSimulation.debugSettings(), node => node.props?.title === '发现新版本').props.onPress();
  finish({ version: '0.10.0', url: assetFor('0.10.0').browser_download_url, body: latest.body }); await tick();
  assert.deepEqual(duringSimulation.navigations, ['/version-update']);
  assert.ok(duringSimulation.find(duringSimulation.sheet(), node => hasText(node, '厦课 9.9.9')));
  duringSimulation.find(duringSimulation.sheet(), node => node.props?.label === '下载').props.onPress(); await tick();
  assert.equal(duringSimulation.downloads, 0);
  duringSimulation.unmountSheet();
  duringSimulation.press(); await tick(500);
  finish({ version: '0.10.0', url: assetFor('0.10.0').browser_download_url, body: latest.body }); await tick();
  assert.ok(duringSimulation.find(duringSimulation.sheet(), node => hasText(node, '厦课 0.10.0')));

  const duringSingle = updateView(() => new Promise(resolve => { finish = resolve; }));
  duringSingle.provider(true); await tick();
  duringSingle.press();
  finish({ version: '0.10.0', url: assetFor('0.10.0').browser_download_url, body: latest.body }); await tick(100);
  assert.deepEqual(duringSingle.navigations, []);
  await tick(500);
  assert.equal(duringSingle.checks, 1);
  assert.deepEqual(duringSingle.navigations, ['/version-update']);

  const duringUnlock = updateView(() => new Promise(resolve => { finish = resolve; }));
  duringUnlock.provider(true); await tick();
  duringUnlock.press();
  finish({ version: '0.10.0', url: assetFor('0.10.0').browser_download_url, body: '发布说明' }); await tick(100);
  for (let index = 1; index < 8; index++) { duringUnlock.press(); await tick(100); }
  assert.equal(duringUnlock.unlocks, 1);
  assert.deepEqual(duringUnlock.navigations, []);
  await tick(500);
  assert.equal(duringUnlock.checks, 1);
  assert.deepEqual(duringUnlock.navigations, ['/version-update']);
} finally {
  mock.timers.reset();
}
{
  const data = { ready: false, autoCheckUpdates: true };
  const layout = {};
  const source = ts.transpileModule(readFileSync(new URL('../app/_layout.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source + '\nexports.AppContent = AppContent;', { exports: layout, require: name => ({
    'react/jsx-runtime': { jsx, jsxs },
    '@/demo-context': { useDemo: () => ({ real: true, data }) },
    '@/version-update-view': { VersionUpdateProvider: 'UpdateProvider' },
    '@/school-browser-view': { SchoolBrowserHost: 'BrowserHost' },
    '@/notification-bridge': { NotificationBridge: 'NotificationBridge' },
  })[name] ?? {} });
  assert.equal(layout.AppContent().props.automatic, undefined);
  Object.assign(data, { ready: true, autoCheckUpdates: false });
  assert.equal(layout.AppContent().props.automatic, false);
  data.autoCheckUpdates = true;
  assert.equal(layout.AppContent().props.automatic, true);
}
console.log('Version update self-check passed');
