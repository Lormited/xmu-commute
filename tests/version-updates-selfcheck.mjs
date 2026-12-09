import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import ts from 'typescript';
import { checkLatestRelease, createVersionUpdateChecks, versionCode } from '../src/version-updates.ts';

const latest = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets: [{ name: 'xmuc-v1.apk' }] };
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
  version: '0.10.0', url: 'https://github.com/Lormited/xmu-commute/releases/tag/v0.10.0',
});
assert.equal(await checkLatestRelease('0.10.0', response(latest)), null);
assert.equal(await checkLatestRelease('1.0.0', response(latest)), null);
for (const invalid of [{ ...latest, draft: true }, { ...latest, prerelease: true }, { ...latest, tag_name: 'v0.10.0-beta' }, { ...latest, assets: [] }]) {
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
  resolveRequest(outcome === 'failure' ? new Response(null, { status: 503 }) : new Response(JSON.stringify({ ...latest, tag_name: outcome === 'update' ? 'v0.11.0' : latest.tag_name })));
  await Promise.all([startup, manual, anotherManual]);
  assert.deepEqual(reports, [[outcome === 'failure' ? 'failure' : outcome === 'update' ? '0.11.0' : null, true]]);
}
mock.timers.enable({ apis: ['setTimeout'] });
try {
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
{
  const alerts = [], opened = [];
  let feedbackCount = 0;
  const automaticChanges = [];
  let manualChecks = 0;
  const modules = {
    react: {
      createContext: () => ({ Provider: 'UpdateContext' }),
      useContext: () => () => { manualChecks++; },
      useState: initialize => [initialize()],
      useEffect: effect => effect(),
    },
    'react/jsx-runtime': { Fragment, jsx, jsxs },
    'react-native': {
      Platform: { OS: 'android' },
      Switch: 'Switch',
      Alert: { alert: (...args) => alerts.push(args) },
      Linking: { openURL: async url => { opened.push(url); } },
    },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: '0.9.99' } } },
    './version-updates': {
      createVersionUpdateChecks,
      checkLatestRelease: installed => checkLatestRelease(installed, response(latest)),
    },
    './ui': { RowGroup: 'RowGroup', SettingRow: 'SettingRow' },
    './haptics': { withLightFeedback: action => value => { feedbackCount++; action(value); } },
  };
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL('../src/version-update-view.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source, { exports, require: name => modules[name], alert: message => alerts.push([message]) });
  const settings = exports.VersionUpdateSettings({ automatic: true, onAutomaticChange: enabled => automaticChanges.push(enabled) });
  settings.props.children[0].props.trailing.props.onValueChange(false);
  assert.deepEqual(automaticChanges, [false]);
  assert.equal(feedbackCount, 1);
  settings.props.children[1].props.onPress();
  assert.equal(manualChecks, 1);
  modules['react-native'].Platform.OS = 'web';
  const previewSettings = exports.VersionUpdateSettings({ automatic: false, onAutomaticChange: enabled => automaticChanges.push(enabled), preview: true });
  assert.equal(previewSettings.props.children[0].props.trailing.props.value, false);
  previewSettings.props.children[1].props.onPress();
  assert.equal(alerts.at(-1)[0], '请在正式版检查更新');
  assert.equal(manualChecks, 1);
  modules['react-native'].Platform.OS = 'android';
  const provider = exports.VersionUpdateProvider({ automatic: false, children: null });
  const manual = async () => {
    provider.props.value();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(alerts.at(-1)[0], '发现新版本');
    return alerts.at(-1);
  };
  const [, , cancelButtons, options] = await manual();
  assert.equal(opened.length, 0);
  assert.equal(options.cancelable, true);
  assert.equal(cancelButtons[0].style, 'cancel');
  cancelButtons[0].onPress?.();
  assert.equal(opened.length, 0);
  const [, , confirmButtons] = await manual();
  confirmButtons[1].onPress();
  assert.deepEqual(opened, ['https://github.com/Lormited/xmu-commute/releases/tag/v0.10.0']);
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
