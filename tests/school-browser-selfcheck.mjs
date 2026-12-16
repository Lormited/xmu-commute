import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import React from 'react';
import { CookieJar } from 'tough-cookie';
import { ES2022, transpileSource } from './test-module.mjs';
import { findElement } from './react-tree.mjs';
import * as examsModule from '../src/exams.ts';
import * as demo from '../src/demo.ts';
import * as learningModule from '../src/learning.ts';
import { configureRuntimeLogger } from '../src/runtime-logger.ts';
import * as model from '../src/learning-model.ts';
import * as gestures from '../src/gestures.ts';
import * as styleOptions from '../src/style-options.ts';
import * as browserModule from '../src/school-browser.ts';
import * as scheduleModule from '../src/schedule.ts';
import * as attendanceModule from '../src/attendance.ts';
import * as locationModule from '../src/location-attendance.ts';
import * as qrModule from '../src/qr.ts';

const { CALLBACK, IDENTITY, JW_APP, createSchoolBrowser, schoolUrl } = browserModule;
const { createLearning, historyView, todoView } = learningModule;
const require = createRequire(import.meta.url);
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const academicPage = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/*default/index.do';
const academicProfileUrl = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/initXsxx.do?XH=';
// The school's jw-xskcbBS.js reads this envelope, not a top-level array.
const academicTerms = { datas: { kfdxnxqcx: { rows: [{ DM: '20261', MC: '测试学期' }] } } };
const profile = { id: 42, user_no: '001234', name: '测试同学' };
const recoveryAccount = { lntId: 42, studentNumber: '001234', name: '测试同学' };
const cacheName = 'school-learning.json';
const envelope = f => JSON.parse(f.files.get(cacheName) ?? 'null');
const selectedEntry = f => envelope(f)?.accounts.find(entry => entry.account.lntId === envelope(f).selectedId);
const savedSession = f => selectedEntry(f)?.session;
const lntRoot = 'https://lnt.xmu.edu.cn/';
const rollcallsUrl = lntRoot + 'api/radar/rollcalls?api_version=1.1.0';
const casLogin = 'https://ids.xmu.edu.cn/authserver/login';
const webCookies = [
  { name: 'lnt_session', value: 'web-lnt', domain: 'lnt.xmu.edu.cn', path: '/' },
  { name: 'TGC', value: 'web-ids', domain: 'ids.xmu.edu.cn', path: '/authserver' },
  { name: 'KEYCLOAK_SESSION', value: 'web-identity', domain: 'c-identity.xmu.edu.cn', path: '/' },
  { name: 'mobile_session', value: 'web-mobile', domain: 'c-mobile.xmu.edu.cn', path: '/' },
  { name: 'JSESSIONID', value: 'web-jw', domain: 'jw.xmu.edu.cn', path: '/' },
].map(cookie => ({ ...cookie, secure: true, httpOnly: true }));
const todo = { id: 7, course_id: 3, course_name: '课程', title: '学校返回的作业', type: 'homework', end_time: null, is_locked: false };
const course = { id: 3, course_code: '001-A', name: '学校课程', semester_id: 9 };
const learningFixture = (overrides = {}) => ({
  version: 1, account: recoveryAccount, todos: [todo], todosAt: 1000,
  term: { id: 9, name: 'LNT 秋季' }, courses: [course], coursesAt: 1000,
  schedule: null, scheduleAt: null, refreshSchedule: false, rollcalls: [], attendance: {},
  history: [], historyAt: null, ...overrides,
});
const cacheEnvelope = (learning, session = null) => {
  const account = learning?.account ?? session?.account;
  return JSON.stringify({ version: 5, selectedId: account?.lntId ?? null,
    settings: { ...learningModule.defaultSettings(), refreshSchedule: learning?.refreshSchedule ?? false },
    accounts: account ? [{ account, learning: learning?.account ? learning : null, session }] : [] });
};
const academicWeeks = { success: true, currentZc: '8', zcList: Array.from({ length: 18 }, (_, i) => ({ ZC: i + 1 })) };
const authorization = IDENTITY + '/auth?' + new URLSearchParams({ redirect_uri: CALLBACK, state: 'test-state' });
// RNCWebViewClient.createWebViewEvent: direct Android requests omit a frame flag.
const androidNavigation = url => ({ target: 1, url, loading: true, title: '', canGoBack: false, canGoForward: false });
function loadModule(path, mocks, globals = {}) {
  const exports = {};
  const source = transpileSource(path, ES2022);
  runInNewContext(source, { exports, __DEV__: true, JSON, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    require: name => Object.hasOwn(mocks, name) ? mocks[name] : require(name), ...globals });
  return exports;
}
function response(url, body, status = 200, contentType = 'application/json', headers = []) {
  const rawHeaders = [['content-type', contentType], ...headers];
  const result = new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: rawHeaders });
  Object.defineProperties(result, { url: { value: url }, _rawHeaders: { value: rawHeaders } });
  return result;
}
const redirect = (url, location, headers = []) => response(url, '', 302, 'text/html', [['location', location], ...headers]);
const requestCookie = call => new Headers(call.options.headers).get('cookie') ?? '';
const requestPaths = f => f.calls.map(call => new URL(call.url).pathname);
function fixture(files = new Map(), { timers = {} } = {}) {
  const calls = [], cookieCalls = [], cacheMoves = [], logs = [];
  const runtimeRecords = [];
  const runtimeLogger = loadModule('../src/runtime-logger.ts', {});
  const runtimeLogs = loadModule('../src/runtime-logs.ts', {
    expo: { requireOptionalNativeModule: () => ({ appendRuntimeLog: (...fields) => runtimeRecords.push(fields) }) },
    'react-native': { Platform: { OS: 'android' } }, './runtime-logger': runtimeLogger,
  });
  const cookies = new Map(webCookies.map(cookie => [cookie.name, cookie]));
  const document = '/private/app/files';
  const f = { files, calls, cookieCalls, cacheMoves, cookies, logs, runtimeRecords, runtimeLogger, cookieLoads: 0, cookieUnavailable: false,
    failWrite: false, failMove: false, failRead: false, failReadAfterMove: false, failClear: false, failCapture: false, failDelete: null,
    classCleanupCalls: [], failClassCleanup: false,
    failCrypto: false, captureGate: null, writeGate: null, moveGate: null, beforeMove: null, handler: null,
    console: Object.fromEntries(['info', 'warn'].map(level => [level, (...args) => logs.push([level, ...args])])) };
  class File {
    constructor(root, name) { this.name = posix.relative(document, posix.resolve(root.uri ?? root, name)); }
    get uri() { return this.name; }
    get exists() { return files.has(this.name); }
    async text() { if (f.failRead && this.name === cacheName) throw Error('DISK'); return files.get(this.name); }
    async write(value) {
      if (this.name === 'school-learning.tmp' && f.writeGate) await f.writeGate.promise;
      if (f.failWrite) throw Error('DISK');
      files.set(this.name, value);
    }
    delete() { if (f.failDelete === this.name) throw Error('DISK'); files.delete(this.name); }
  }
  const fetch = async (url, options) => {
    url = String(url);
    calls.push({ url, options });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    if (f.handler) { const result = await f.handler(url, options); if (result) return result; }
    if (url === lntRoot) return redirect(url, '/user/index');
    if (url === lntRoot + 'user/index') return response(url, '<html>课程</html>', 200, 'text/html');
    if (url.endsWith('/token')) return response(url, { access_token: 'one-use-access-token' });
    if (url.includes('/api/login')) return response(url, '', 200, 'application/json', [['Set-Cookie', 'lnt_session=manual-lnt; Path=/; Secure; HttpOnly']]);
    if (url.includes('kfdxnxqcx')) return response(url, academicTerms);
    if (url === academicProfileUrl) return response(url, { data: [{ XH: profile.user_no }] });
    if (url.includes('queryXspkjg.do')) return response(url, { success: true, pkjgList: [] });
    if (url.includes('getZcxx.do')) return response(url, academicWeeks);
    if (url.endsWith('/api/semesters')) return response(url, { semesters: [{ id: 9, name: 'LNT 秋季', is_active: true }] });
    if (url.includes('/my-courses')) return response(url, { courses: [course], pages: 1, total: 1 });
    if (url.endsWith('/profile')) return response(url, profile);
    if (url.includes('/todos')) return response(url, { todo_list: [todo] });
    if (url === rollcallsUrl) return response(url, { rollcalls: [] });
    if (url.includes('/rollcalls')) return response(url, { rollcalls: [] });
    throw Error('Unexpected request');
  };
  const deviceModule = loadModule('../src/school-device.ts', {
    expo: { requireOptionalNativeModule: () => ({
      retainClassReminderDeliveries: async ids => {
        f.classCleanupCalls.push(Array.from(ids));
        if (f.failClassCleanup) throw Error('CLEANUP_FAILED');
      },
    }) },
    'react-native': { Platform: { OS: 'android' } },
    'expo/fetch': { fetch },
    get '@preeternal/react-native-cookie-manager'() {
      f.cookieLoads++;
      if (f.cookieUnavailable) throw Error('Native CookieManager is unavailable');
      return { __esModule: true, default: {
        getAsArray: async url => {
          if (f.captureGate) await f.captureGate.promise;
          if (f.failCapture) throw Error('COOKIE_SNAPSHOT');
          const { hostname, pathname } = new URL(url);
          return [...cookies.values()].filter(cookie => hostname === cookie.domain &&
            (pathname === cookie.path || pathname.startsWith(cookie.path.endsWith('/') ? cookie.path : cookie.path + '/')));
        },
        flush: async () => { cookieCalls.push('flush'); },
        clearAllStores: async () => { cookieCalls.push('clearAllStores'); if (f.failClear) throw Error('COOKIE_STORAGE'); cookies.clear(); return true; },
      } };
    },
    'expo-file-system': { File, Paths: { document: { uri: document, list: () => [...files.keys()].map(name => new File(document, name)) } } },
    'expo-file-system/legacy': { moveAsync: async ({ from, to }) => {
      f.beforeMove?.();
      if (f.moveGate) await f.moveGate.promise;
      if (f.failMove) throw Error('DISK');
      files.set(to, files.get(from)); files.delete(from);
      cacheMoves.push(to);
      if (f.failReadAfterMove && to === cacheName) f.failRead = true;
    } },
    'expo-crypto': { randomUUID, getRandomBytesAsync: async size => {
      if (f.prepareGate) await f.prepareGate.promise;
      if (f.failCrypto) throw Object.assign(Error('password=private-password'), { code: 'private-token' });
      return randomBytes(size);
    },
      digestStringAsync: async (_algorithm, text) => createHash('sha256').update(text).digest('base64'),
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, CryptoEncoding: { BASE64: 'base64' } },
    './school-browser': browserModule,
    './learning': learningModule, './exams.ts': examsModule, './exam-notifications': { syncExamReminders: async () => true },
    './school-cookies': loadModule('../src/school-cookies.ts', { './school-browser.ts': browserModule }),
    './attendance.ts': attendanceModule,
    './location-attendance.ts': locationModule,
    './qr.ts': qrModule,
    './runtime-logs': runtimeLogs, './runtime-logger': runtimeLogger,
  }, { Headers, Uint8Array, console: f.console, ...timers });
  const loaded = deviceModule.schoolBrowser.loaded;
  deviceModule.schoolBrowser.loaded = (page, url) => {
    if (page?.kind === 'academic' && url.startsWith('https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/')) {
      for (const cookie of webCookies) cookies.set(cookie.name, cookie);
    }
    loaded(page, url);
  };
  return Object.assign(f, deviceModule, { learning: createLearning(deviceModule.schoolDevice, () => f.learningNow?.() ?? Date.now()) });
}
async function boundFixture(learning = learningFixture(), options) {
  const jar = new CookieJar();
  for (const { name, value, domain, path } of webCookies) {
    jar.setCookieSync(`${name}=${value}; Path=${path}; Secure; HttpOnly`, `https://${domain}${path}`);
  }
  const f = fixture(new Map([[cacheName, cacheEnvelope(learning, { account: recoveryAccount, cookies: jar.serializeSync() })]]), options);
  assert.deepEqual(JSON.parse(JSON.stringify((await f.schoolDevice.load()).account)), recoveryAccount);
  return f;
}
async function authorize(f) {
  await tick();
  const page = f.schoolBrowser.getSnapshot();
  assert.equal(page.kind, 'authorize');
  const auth = new URL(page.url);
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('redirect_uri'), CALLBACK);
  assert.match(auth.searchParams.get('state'), /^[0-9a-f]{32}$/);
  f.schoolBrowser.navigating(page, CALLBACK + '&code=single-code&state=' + auth.searchParams.get('state'));
  await tick();
  return auth;
}
async function initialize(f) {
  const page = f.schoolBrowser.getSnapshot();
  assert.equal(page.kind, 'academic');
  assert.equal(page.url, JW_APP);
  f.schoolBrowser.loaded(page, 'https://ids.xmu.edu.cn/authserver/login');
  assert.equal(f.schoolBrowser.getSnapshot(), page);
  f.schoolBrowser.loaded(page, academicPage);
  await tick();
}
test('old cache versions are discarded and the next settings write survives reopening', async () => {
  const learning = learningFixture();
  const oldAccount = JSON.parse(cacheEnvelope(learning));
  oldAccount.settings.reminders = true;
  for (const data of [learning, { version: 2 }, { version: 3 }, { ...oldAccount, version: 4 }]) {
    const f = fixture(new Map([[cacheName, JSON.stringify(data)], ['school-reminders-42.json', '{}']]));
    const loaded = await f.schoolDevice.load();
    assert.deepEqual(Array.from(loaded.accounts), []);
    assert.equal(loaded.selected, null);
    assert.equal(loaded.learning, null);
    assert.deepEqual(loaded.settings, learningModule.defaultSettings());
    assert.equal(f.files.has('school-reminders-42.json'), false);
    await f.schoolDevice.saveSettings({ showWeekends: true });
    const reopened = await fixture(f.files).schoolDevice.load();
    assert.equal(reopened.settings.showWeekends, true);
    assert.equal(reopened.account, null);
    assert.deepEqual(f.calls, []);
  }
});

test('current learning data loads without an authenticated school session or network request', async () => {
  const learning = learningFixture();
  const f = fixture(new Map([[cacheName, cacheEnvelope(learning)]]));
  const loaded = await f.schoolDevice.load();
  assert.deepEqual(loaded.learning, learning);
  assert.equal(loaded.account, null);
  await f.learning.restore();
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.ok(f.learning.getSnapshot().account);
  assert.equal(await f.learning.refresh(), false);
  assert.deepEqual(f.calls, []);
});

test('a current learning cache keeps its data and gains a durable session on manual login', async () => {
  const learning = learningFixture();
  const files = new Map([[cacheName, cacheEnvelope(learning)]]);
  const f = fixture(files);
  await f.learning.restore();
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.ok(f.learning.getSnapshot().account);
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  const login = f.schoolDevice.authenticate();
  await authorize(f); await initialize(f);
  assert.deepEqual(structuredClone((await login).learning), learning);
  const reopened = fixture(files);
  const loaded = await reopened.schoolDevice.load();
  assert.deepEqual(loaded.account && JSON.parse(JSON.stringify(loaded.account)), recoveryAccount);
  assert.deepEqual(loaded.learning, learning);
  assert.doesNotMatch(JSON.stringify(loaded.learning), /manual-lnt|web-ids/);
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /lnt_session=manual-lnt/);
  assert.deepEqual([...files.keys()], ['school-learning.json']);
});

test('pre-login preferences round-trip in the current envelope without an account', async () => {
  const f = fixture();
  const preferences = { version: 1, refreshSchedule: true };
  await f.schoolDevice.saveSettings({ refreshSchedule: true });
  assert.deepEqual(envelope(f), JSON.parse(cacheEnvelope(preferences)));
  const loaded = await fixture(f.files).schoolDevice.load();
  assert.equal(loaded.learning, null);
  assert.equal(loaded.settings.refreshSchedule, true);
  assert.equal(loaded.account, null);
});

test('current cache with incomplete settings reports a storage failure and preserves the file', async () => {
  const data = JSON.parse(cacheEnvelope(learningFixture()));
  delete data.settings.examReminders;
  const raw = JSON.stringify(data);
  const f = fixture(new Map([[cacheName, raw]]));
  assert.equal(await f.learning.restore(), false);
  assert.equal(f.learning.getSnapshot().metadataRestoreFailed, true);
  assert.equal(await f.learning.setSettings({ reminders: true }), false);
  assert.equal(f.files.get(cacheName), raw);
  assert.deepEqual(f.calls, []);
});

test('homework limit defaults on upgrade and follows the user across accounts and reopening', async () => {
  const cache = JSON.parse(cacheEnvelope(learningFixture()));
  delete cache.settings.homeworkLimit;
  cache.settings.showWeekends = true;
  const account = { lntId: 43, studentNumber: '004343', name: '第二账号' };
  cache.accounts.push({ account, learning: learningFixture({ account }), session: null });
  const f = fixture(new Map([[cacheName, JSON.stringify(cache)]]));
  await f.learning.restore();
  assert.equal(f.learning.getSnapshot().homeworkLimit, 3);
  assert.equal(f.learning.getSnapshot().showWeekends, true);
  assert.equal(await f.learning.setSettings({ homeworkLimit: 10 }), true);
  assert.equal(await f.learning.selectAccount(43), true);
  assert.equal(f.learning.getSnapshot().homeworkLimit, 10);
  assert.equal(await f.learning.setSettings({ homeworkLimit: 'all' }), true);
  const reopened = fixture(f.files);
  await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().homeworkLimit, 'all');
  assert.deepEqual([...f.calls, ...reopened.calls], []);
});

test('global settings persist through the device when the selected learning cache is damaged', async () => {
  const damaged = learningFixture({ coursesAt: null });
  const second = { lntId: 43, studentNumber: '004343', name: '第二账号' };
  const before = JSON.parse(cacheEnvelope(damaged));
  before.settings.reminders = true;
  before.accounts.push({ account: second, learning: learningFixture({ account: second }), session: null });
  const f = fixture(new Map([[cacheName, JSON.stringify(before)]]));
  await f.learning.restore();
  assert.equal(await f.learning.setSettings({ reminders: false, showWeekends: true }), true);
  assert.match(f.learning.getSnapshot().message, /读取失败/);
  assert.deepEqual(envelope(f), { ...before, settings: { ...before.settings, reminders: false, showWeekends: true } });
  const reopened = fixture(f.files);
  assert.equal(await reopened.learning.restore(), true);
  assert.equal(reopened.learning.getSnapshot().reminders, false);
  assert.equal(reopened.learning.getSnapshot().showWeekends, true);
  assert.match(reopened.learning.getSnapshot().message, /读取失败/);
  assert.deepEqual([...f.calls, ...reopened.calls], []);
});

test('two authorized accounts keep independent caches and sessions across switching, cancellation, reopening and removal', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'tuesday', BJDM: '001-A', KCMC: '周二课程', JASMC: '教室', JSXM: '张老师', XQ: 2, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'tuesday-next', KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150' }];
  const f = await boundFixture(learningFixture({ schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }));
  const app = pages(f);
  app.todoClock.now = monday;
  const second = { lntId: 43, studentNumber: '004343', name: '第二账号' };
  await f.learning.restore();
  assert.equal(await f.learning.setSettings({ showWeekends: true, autoCheckUpdates: false, developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }), true);
  f.handler = async url => {
    if (url.endsWith('/profile')) return response(url, { id: second.lntId, user_no: second.studentNumber, name: second.name });
    if (url === academicProfileUrl) return response(url, { data: [{ XH: second.studentNumber }] });
    if (url.includes('/todos')) return response(url, { todo_list: [{ ...todo, title: '第二账号待办' }] });
    if (url.includes('/course/3/student/43/rollcalls')) return response(url, { rollcalls: [
      { rollcall_id: 11, rollcall_time: '2026-11-16T01:15:00Z', title: '课堂签到', student_status: 'on_leave', status: 'on_sick_leave' },
      { rollcall_id: 12, rollcall_time: '2026-11-15T01:15:00Z', title: '课堂签到', student_status: 'on_call', status: 'on_call_leave_early' },
    ] });
  };
  const login = f.learning.login(); await authorize(f); await initialize(f);
  assert.equal(await login, true);
  assert.deepEqual(Array.from(f.learning.getSnapshot().accounts, item => item.lntId).sort(), [42, 43]);
  assert.equal(f.learning.getSnapshot().todos[0]?.title, '第二账号待办');
  const history = f.learning.getSnapshot().history;
  assert.deepEqual(Array.from(history, item => item.status), ['on_sick_leave', 'on_call_leave_early']);
  assert.deepEqual(Array.from(history, item => model.historyLabel(historyView(item).status)), ['未知', '未知']);
  assert.deepEqual(selectedEntry(f).learning.history.map(item => item.status), ['on_sick_leave', 'on_call_leave_early']);
  const saved = f.files.get(cacheName);
  const cancelled = f.learning.login(); await tick(); f.schoolBrowser.cancel();
  assert.equal(await cancelled, false);
  assert.equal(f.files.get(cacheName), saved);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().account.lntId, 43);

  app.render();
  assert.equal(app.today().props.title, '11月16日 星期一');
  app.find(app.profile(), props => props?.title === '退出账号').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/accounts', params: { mode: 'logout' } }]);
  assert.equal(app.find(app.accountsPage(), props => props?.label === '新增账号').props.haptic, true);
  const exit = app.accountsPage(true, 'logout');
  assert.equal(app.accountsPage().props.height, 'auto');
  assert.equal(exit.props.height, 'auto');
  assert.ok(app.find(exit, props => props?.children === '退出会清除账号厦课缓存'));
  assert.equal(app.find(exit, props => props?.label === '确定').props.disabled, true);
  const choices = React.Children.toArray(exit.props.children).flatMap(fragment => React.Children.toArray(fragment.props?.children)).filter(child => child.props?.multiple);
  assert.equal(choices.length, 2);
  assert.ok(choices.every(choice => !choice.props.selected));
  choices[0].props.onPress();
  assert.equal(app.find(app.accountsPage(true, 'logout'), props => props?.label === '确定').props.disabled, false);

  app.find(app.lab(), props => props?.label === '发起模拟签到').props.onPress(); app.render();
  assert.ok(app.attendanceEntry('模拟签到'));
  app.todoClock.now = Date.parse('2026-11-17T10:30:00+08:00');
  app.render();
  assert.equal(app.today().props.title, '11月16日 星期一');
  const gate = deferred();
  f.handler = async url => { if (url.includes('/todos')) { await gate.promise; return response(url, { todo_list: [todo] }); } };
  configureRuntimeLogger((...fields) => f.runtimeRecords.push(fields));
  try { assert.equal(await f.learning.selectAccount(42), true); }
  finally { configureRuntimeLogger(() => {}); }
  assert.ok(f.runtimeRecords.some(([operation, result, duration, status, code]) => operation === 'account-switch' && result === 'success' && Number.isSafeInteger(duration) && status === null && code === null));
  assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /004343|001234|第二账号/);
  assert.equal(f.learning.getSnapshot().todos[0].title, todo.title);
  assert.equal(f.learning.getSnapshot().history.length, 0);
  app.render();
  assert.equal(app.attendanceEntry('模拟签到'), undefined, 'switching accounts clears the previous account’s simulation');
  const home = app.today();
  assert.equal(home.props.title, '11月17日 星期二');
  const carousel = app.find(home, props => props?.horizontal);
  const scrolls = [];
  carousel.props.ref.current = { scrollTo: value => scrolls.push(value) };
  carousel.props.onContentSizeChange(1000);
  assert.deepEqual(React.Children.toArray(carousel.props.children).map(card => card.props.children.props.session.day), [1, 1]);
  assert.equal(scrolls.at(-1).x, 312);
  assert.equal(app.find(app.profile(), props => props?.label === '确认退出'), undefined);
  assert.equal(f.learning.getSnapshot().showWeekends, true);
  assert.equal(f.learning.getSnapshot().autoCheckUpdates, false);
  assert.equal(f.learning.getSnapshot().developerModeUnlocked, true);
  assert.equal(f.learning.getSnapshot().developerMode, true);
  assert.equal(f.learning.getSnapshot().attendanceCodeQuery, true);
  gate.resolve(); await f.learning.refresh();
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().account.lntId, 42);
  assert.equal(reopened.learning.getSnapshot().accounts.length, 2);
  assert.equal(await reopened.learning.logout(), true);
  assert.equal(reopened.learning.getSnapshot().account.lntId, 43);
  assert.deepEqual(Array.from(reopened.learning.getSnapshot().accounts, item => item.lntId), [43]);
  assert.equal(await reopened.learning.selectAccount(43), true);
  assert.deepEqual(Array.from(reopened.learning.getSnapshot().history, item => model.historyLabel(historyView(item).status)), ['未知', '未知']);
  assert.equal(await reopened.learning.logout(), true);
  const final = fixture(f.files); await final.learning.restore();
  assert.equal(final.learning.getSnapshot().accounts.length, 0);
  assert.equal(final.learning.getSnapshot().account, null);
  assert.equal(final.learning.getSnapshot().showWeekends, true);
  assert.equal(final.learning.getSnapshot().autoCheckUpdates, false);
  assert.equal(final.learning.getSnapshot().developerModeUnlocked, true);
  assert.equal(final.learning.getSnapshot().developerMode, true);
  assert.equal(final.learning.getSnapshot().attendanceCodeQuery, true);
});

test('batch logout removes only selected accounts and selects the first survivor', async () => {
  for (const [ids, remaining, selected] of [[[43], [42, 44], 42], [[42, 44], [43], 43], [[42, 43, 44], [], null]]) {
    const f = await boundFixture(learningFixture());
    const data = envelope(f);
    for (const id of [43, 44]) {
      const account = { ...recoveryAccount, lntId: id, studentNumber: String(id) };
      data.accounts.push({ account, learning: learningFixture({ account }), session: null });
    }
    data.settings.showWeekends = true;
    f.files.set(cacheName, JSON.stringify(data));
    await f.learning.restore();
    const reads = () => f.runtimeRecords.filter(([operation]) => operation === 'cache-read').length;
    const before = reads();
    assert.equal(await f.learning.logout(ids), true);
    assert.equal(reads() - before, 1);
    assert.deepEqual(f.classCleanupCalls.at(-1), remaining);
    const reopened = fixture(f.files);
    await reopened.learning.restore();
    const snapshot = reopened.learning.getSnapshot();
    assert.deepEqual(Array.from(snapshot.accounts, account => account.lntId), remaining);
    assert.equal(snapshot.account?.lntId ?? null, selected);
    assert.equal(snapshot.showWeekends, true);
  }
});
test('account selection and removal publish the committed cache even if the next disk read fails', async () => {
  for (const removing of [false, true]) {
    const data = JSON.parse(cacheEnvelope(learningFixture()));
    const account = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
    data.accounts.push({ account, learning: learningFixture({ account }), session: null });
    data.settings.showWeekends = true;
    const f = fixture(new Map([[cacheName, JSON.stringify(data)]]));
    await f.learning.restore();
    f.failReadAfterMove = true;
    assert.equal(await (removing ? f.learning.logout([42]) : f.learning.selectAccount(43)), true);
    assert.equal(f.failRead, true);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.account.lntId, 43);
    assert.deepEqual(Array.from(snapshot.accounts, item => item.lntId), removing ? [43] : [42, 43]);
    assert.equal(envelope(f).selectedId, 43);
    assert.equal(snapshot.showWeekends, true);
    assert.equal(snapshot.reminderCleanupFailed, false);
  }
});

test('class delivery cleanup failure is retried after the account commit', async () => {
  const f = await boundFixture(learningFixture());
  await f.learning.restore();
  f.failClassCleanup = true;
  assert.equal(await f.learning.logout(), false);
  assert.deepEqual(envelope(f).accounts, []);
  assert.equal(f.learning.getSnapshot().reminderCleanupFailed, true);
  f.failClassCleanup = false;
  assert.equal(await f.learning.logout(), true);
  assert.equal(f.learning.getSnapshot().reminderCleanupFailed, false);
  assert.deepEqual(f.classCleanupCalls.at(-1), []);
});
test('failed logout keeps the reminder dedupe until the account commit and retries cleanup independently', async () => {
  for (const restart of [false, true]) {
    const f = await boundFixture(learningFixture());
    const other = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
    const data = envelope(f);
    data.accounts.push({ account: other, learning: learningFixture({ account: other }), session: null });
    data.settings.reminders = true;
    f.files.set(cacheName, JSON.stringify(data));
    const own = 'school-reminders-42.json', temporary = 'school-reminders-42.tmp', unrelated = 'school-reminders-43.json';
    f.files.set(own, JSON.stringify({ accountId: 42, sent: ['81'] }));
    f.files.set(temporary, '{}');
    f.files.set(unrelated, JSON.stringify({ accountId: 43, sent: ['92'] }));
    const original = f.files.get(own), otherReminder = f.files.get(unrelated);
    await f.learning.restore();
    for (const failure of ['failClear', 'failMove']) {
      f[failure] = true;
      assert.equal(await f.learning.logout(), false);
      assert.equal(envelope(f).selectedId, 42);
      assert.equal(f.files.get(own), original);
      assert.equal(f.files.has(temporary), true);
      assert.equal(f.files.get(unrelated), otherReminder);
      f[failure] = false;
    }
    f.failDelete = own;
    assert.equal(await f.learning.logout(), false);
    assert.equal(envelope(f).selectedId, 43);
    assert.deepEqual(envelope(f).accounts.map(entry => entry.account), [other]);
    assert.equal(f.learning.getSnapshot().account.lntId, 43);
    assert.equal(f.learning.getSnapshot().authenticated, false);
    assert.equal(f.learning.getSnapshot().reminderCleanupFailed, true);
    assert.equal(f.files.get(own), original);
    assert.equal(f.files.get(unrelated), otherReminder);
    const next = restart ? fixture(f.files) : f;
    if (restart) {
      next.failDelete = own;
      await next.learning.restore();
      assert.equal(next.learning.getSnapshot().reminderCleanupFailed, true);
    }
    const app = pages(next);
    app.render();
    const cleanup = app.find(app.profile(), props => props?.title === '清理其他账号提醒数据');
    assert.ok(cleanup);
    assert.equal(app.find(app.profile(), props => props?.title === '清除学校登录数据'), undefined);
    assert.equal(await next.learning.logout(), false);
    next.failDelete = null;
    cleanup.props.onPress();
    app.render();
    await app.find(app.profile(), props => props?.label === '确认清理').props.onPress();
    app.render();
    assert.equal(next.learning.getSnapshot().reminderCleanupFailed, false);
    assert.equal(app.find(app.profile(), props => props?.title === '清理其他账号提醒数据'), undefined);
    assert.equal(next.learning.getSnapshot().account.lntId, 43);
    assert.deepEqual(Array.from(next.learning.getSnapshot().accounts, account => account.lntId), [43]);
    assert.equal(next.learning.getSnapshot().reminders, true);
    assert.equal(next.files.has(own), false);
    assert.equal(next.files.has(temporary), false);
    assert.equal(next.files.get(unrelated), otherReminder);
    assert.deepEqual(next.calls, []);
  }
});

test('the device rejects wrong-account reads, submissions and saves, and never restores mismatched cookies', async () => {
  const other = { ...recoveryAccount, lntId: 43 };
  const f = await boundFixture();
  const previous = f.files.get(cacheName);
  const learning = learningFixture({ account: other });
  await assert.rejects(f.schoolDevice.read('todos', undefined, other), { code: 'AUTH_REQUIRED' });
  await assert.rejects(f.schoolDevice.answerNumber('81', '0007', other), { code: 'AUTH_REQUIRED' });
  await assert.rejects(f.schoolDevice.save(learning), { code: 'AUTH_REQUIRED' });
  assert.deepEqual(f.calls, []);
  assert.equal(f.files.get(cacheName), previous);
  const reopened = fixture(new Map([[cacheName, cacheEnvelope(learning, savedSession(f))]]));
  await reopened.learning.restore();
  assert.deepEqual(reopened.learning.getSnapshot().account, other);
  assert.equal(reopened.learning.getSnapshot().authenticated, false);
  assert.equal(await reopened.learning.refresh(), false);
  assert.deepEqual(reopened.calls, []);
});

test('overlapping learning and cookie writes preserve the latest data and session in either order', async () => {
  for (const cookiesFirst of [false, true]) {
    const f = await boundFixture(), commit = deferred(), committing = deferred();
    const learning = learningFixture({ todosAt: 2000 });
    f.moveGate = commit;
    f.beforeMove = committing.resolve;
    f.handler = async url => response(url, { todo_list: [todo] }, 200, 'application/json', [
      ['Set-Cookie', 'lnt_session=rotated-lnt; Path=/; Secure'],
    ]);
    const save = () => f.schoolDevice.save(learning);
    const rotate = () => f.schoolDevice.read('todos', undefined, recoveryAccount);
    const first = (cookiesFirst ? rotate : save)();
    await committing.promise;
    const second = (cookiesFirst ? save : rotate)();
    await tick();
    commit.resolve();
    await Promise.all([first, second]);
    assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
    assert.deepEqual([...f.files.keys()], [cacheName]);
    const reopened = fixture(f.files);
    assert.deepEqual((await reopened.schoolDevice.load()).learning, learning);
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(requestCookie(reopened.calls[0]), 'lnt_session=rotated-lnt');
  }
});

test('a failed bound-session save reports a shared login failure and preserves the cache', async () => {
  const f = await boundFixture(learningFixture());
  const before = f.files.get(cacheName);
  f.failMove = true;
  f.handler = async url => response(url, { todo_list: [todo] }, 200, 'application/json', [
    ['Set-Cookie', 'lnt_session=rotated-lnt; Path=/; Secure'],
  ]);
  await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'COOKIE_STORAGE', needsLogin: true });
  assert.equal(f.files.get(cacheName), before);
  assert.equal(f.files.has('school-learning.tmp'), false);
});

test('LNT courses use the selected semester and collect every page before returning', async () => {
  const f = await boundFixture();
  f.handler = async (url, options) => {
    if (!url.endsWith('/api/my-courses')) return;
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    assert.deepEqual(body.conditions.semester_id, [9]);
    assert.equal(body.page_size, 100);
    assert.equal(body.fields, 'id,course_code,name,semester_id');
    return response(url, { courses: [{ ...course, id: body.page }], pages: 2, total: 2 });
  };
  for (const semesterId of [undefined, 0, -1, '9', 1.5]) {
    await assert.rejects(f.schoolDevice.read('courses', { semesterId }, recoveryAccount), { code: 'INVALID_SEMESTER' });
  }
  const result = await f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount);
  assert.deepEqual(Array.from(result.courses, item => item.id), [1, 2]);
  assert.deepEqual(f.calls.map(call => JSON.parse(call.options.body).page), [1, 2]);
});

test('expired course POST follows the official HTTP redirect chain and replays after durable cookie rotation', async () => {
  const f = await boundFixture();
  const previous = f.files.get(cacheName);
  const identity = IDENTITY + '/auth?state=synthetic';
  const mobile = 'https://c-mobile.xmu.edu.cn/identity-web-login-callback?_h5=true';
  const commit = deferred();
  f.moveGate = commit;
  let attempts = 0;
  f.handler = async url => {
    if (url.endsWith('/my-courses') && attempts++ === 0) return redirect(url, casLogin, [
      ['Set-Cookie', 'lnt_session=; Path=/; Max-Age=0'],
      ['Set-Cookie', 'recovery_hint=test; Path=/; Secure'],
    ]);
    if (url === lntRoot) return redirect(url, casLogin, [['Set-Cookie', 'lnt_session=rotated-lnt; Path=/; Secure; HttpOnly']]);
    if (url === casLogin) return redirect(url, identity, [['Set-Cookie', 'TGC=rotated-ids; Path=/authserver; Secure; HttpOnly']]);
    if (url === identity) return redirect(url, mobile);
    if (url === mobile) return redirect(url, lntRoot + 'user/index');
    if (url === lntRoot + 'user/index') return response(url, '<html>课程</html>', 200, 'text/html', [
      ['Set-Cookie', 'scope=rotated-root; Path=/; Secure; HttpOnly'],
      ['set-cookie', 'scope=rotated-api; Path=/api; Secure; HttpOnly'],
    ]);
  };
  const result = f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount);
  void result.catch(() => {});
  await tick();
  try {
    assert.deepEqual(f.calls.slice(1).map(call => call.url), [lntRoot, casLogin, identity, mobile, lntRoot + 'user/index']);
    assert.ok(f.calls.slice(1, 6).every(call => (call.options.method ?? 'GET') === 'GET'));
    assert.equal(requestCookie(f.calls[1]), 'recovery_hint=test');
    assert.match(requestCookie(f.calls[2]), /^TGC=web-ids$/);
    assert.match(requestCookie(f.calls[3]), /^KEYCLOAK_SESSION=web-identity$/);
    assert.match(requestCookie(f.calls[4]), /^mobile_session=web-mobile$/);
    assert.match(requestCookie(f.calls[5]), /(?:^|; )lnt_session=rotated-lnt(?:;|$)/);
    assert.deepEqual(f.cacheMoves, []);
    assert.equal(f.files.get(cacheName), previous);
    assert.equal(attempts, 1);
    assert.equal(f.schoolBrowser.getSnapshot(), null);
  } finally { commit.resolve(); }
  assert.deepEqual(Array.from((await result).courses), [course]);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.equal(attempts, 2);
  assert.equal(f.calls.at(-1).options.method, 'POST');
  assert.equal(f.calls.at(-1).options.body, f.calls[0].options.body);
  assert.equal(f.calls.at(-1).url, f.calls[0].url);
  assert.match(requestCookie(f.calls.at(-1)), /scope=rotated-api.*scope=rotated-root/);

  const reopened = fixture(f.files);
  await reopened.schoolDevice.load();
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /lnt_session=rotated-lnt/);
  assert.match(requestCookie(reopened.calls[0]), /scope=rotated-api.*scope=rotated-root/);
});

test('the original LNT query decides renewal without a separate profile request', async () => {
  const f = await boundFixture();
  f.handler = async url => {
    if (url.endsWith('/profile')) return response(url, {}, 503);
    if (url.includes('/todos')) return response(url, {}, 401);
  };
  await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'AUTH_REQUIRED' });
  assert.deepEqual(requestPaths(f), ['/api/todos', '/', '/user/index', '/api/todos']);
});

test('concurrent LNT reads share recovery, keep valid successes and replay only expiry results once', async () => {
  const f = await boundFixture(), late = deferred(), recovery = deferred(), sent = new Map();
  const validHistory = { rollcalls: [{ rollcall_id: 61, rollcall_time: '2026-11-08T08:00:00+08:00', title: '课堂签到', student_status: 'on_call', status: 'on_call_fine' }] };
  f.handler = async url => {
    if (url === lntRoot) await recovery.promise;
    if (!url.includes('/student/')) return;
    const courseId = Number(new URL(url).pathname.split('/')[3]);
    const count = (sent.get(courseId) ?? 0) + 1;
    sent.set(courseId, count);
    if (count === 1 && courseId >= 5) await late.promise;
    if (count === 1 && courseId === 6) return response(url, validHistory, 200, 'application/json', [['Set-Cookie', 'lnt_session=stale; Path=/; Secure']]);
    if (count === 1 || courseId === 5) return response(url, {}, 401);
  };
  const requests = [3, 4, 5, 6].map(courseId => f.schoolDevice.read('history', { courseId }, recoveryAccount));
  const rejected = assert.rejects(requests[2], { code: 'AUTH_REQUIRED' });
  await tick();
  recovery.resolve();
  await Promise.all(requests.slice(0, 2));
  late.resolve();
  await rejected;
  assert.deepEqual(await requests[3], validHistory);
  assert.deepEqual([...sent.values()], [2, 2, 2, 1]);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.equal(CookieJar.deserializeSync(savedSession(f).cookies).getCookieStringSync(lntRoot), 'lnt_session=web-lnt');
});


test('a late rejection from a replaced session preserves the current session', async () => {
  const f = await boundFixture(), retried = deferred(), late = deferred(), counts = new Map();
  f.handler = async url => {
    if (!url.includes('/student/')) return;
    const courseId = Number(new URL(url).pathname.split('/')[3]);
    const count = (counts.get(courseId) ?? 0) + 1;
    counts.set(courseId, count);
    if (count === 1) return response(url, {}, 401);
    if (courseId === 3) {
      retried.resolve();
      await late.promise;
      return response(url, {}, 401);
    }
    return response(url, { rollcalls: [] });
  };
  const stale = assert.rejects(f.schoolDevice.read('history', { courseId: 3 }, recoveryAccount), { code: 'CANCELLED' });
  await retried.promise;
  try {
    await f.schoolDevice.read('history', { courseId: 4 }, recoveryAccount);
  } finally { late.resolve(); }
  await stale;
  assert.deepEqual((await f.schoolDevice.load()).account, recoveryAccount);
  await f.schoolDevice.read('todos', undefined, recoveryAccount);
});

test('refresh homework and semester expiry share one renewal before courses and batch save', async () => {
  const f = await boundFixture(learningFixture()), renewal = deferred(), bothStarted = deferred(), counts = new Map();
  await f.learning.restore();
  f.handler = async url => {
    if (url === lntRoot) await renewal.promise;
    if (!url.endsWith('/api/activities/7') && !url.endsWith('/api/semesters')) return;
    const count = (counts.get(url) ?? 0) + 1;
    counts.set(url, count);
    if (count === 1) {
      if (counts.size === 2) bothStarted.resolve();
      await bothStarted.promise;
      return response(url, {}, 401);
    }
    if (url.endsWith('/api/activities/7')) return response(url, { ...todo, data: { description: '正文' }, uploads: [] });
  };
  const refreshing = f.learning.refresh();
  await tick();
  try {
    assert.deepEqual([...counts.values()], [1, 1]);
    assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
    assert.deepEqual(f.cacheMoves, []);
  } finally { renewal.resolve(); }
  assert.equal(await refreshing, true);
  assert.deepEqual([...counts.values()], [2, 2]);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
  assert.equal(f.learning.getSnapshot().todos[0].detail.description, '正文');
});

test('each attendance PUT waits for durable recovery and an expired write is never replayed', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0 };
  for (const submit of [
    device => device.answerNumber('81', '0007', recoveryAccount),
    device => device.submitQr('83', 'opaque', recoveryAccount),
    device => device.submitLocation('82', position, recoveryAccount),
  ]) {
    const f = await boundFixture();
    const commit = deferred();
    f.moveGate = commit;
    let expired = true;
    f.handler = async (url, options) => {
      if (url.includes('/todos') && expired) { expired = false; return response(url, {}, 401); }
      if (options.method === 'PUT') return response(url, {}, 401);
    };
    const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
    void read.catch(() => {});
    await tick();
    const answer = assert.rejects(submit(f.schoolDevice), { code: 'AUTH_REQUIRED' });
    void answer.catch(() => {});
    await tick();
    try {
      assert.deepEqual(f.cacheMoves, []);
      assert.equal(f.calls.some(call => call.options.method === 'PUT'), false);
    } finally { commit.resolve(); }
    await read;
    await answer;
    assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1);
    assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  }
});

test('recovery waits for an in-flight attendance PUT to settle', async () => {
  const f = await boundFixture(), put = deferred();
  let expired = true;
  f.handler = async (url, options) => {
    if (options.method === 'PUT') { await put.promise; return response(url, { success: true }); }
    if (url.includes('/todos') && expired) { expired = false; return response(url, {}, 401); }
  };
  const answer = f.schoolDevice.answerNumber('81', '0007', recoveryAccount);
  const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
  await tick();
  try { assert.equal(f.calls.some(call => call.url === lntRoot), false); }
  finally { put.resolve(); }
  assert.equal((await answer).result, 'success');
  await read;
  assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
});

test('a timed-out attendance PUT stays in flight until the transport settles', async () => {
  const timers = new Map(), put = deferred();
  const f = await boundFixture(undefined, { timers: {
    setTimeout(fn) { const key = Symbol(); timers.set(key, fn); return key; },
    clearTimeout(key) { timers.delete(key); },
  } });
  let expired = true;
  f.handler = async (url, options) => {
    if (options.method === 'PUT') { await put.promise; return response(url, { success: true }); }
    if (url.includes('/todos') && expired) { expired = false; return response(url, {}, 401); }
  };
  const answer = assert.rejects(f.schoolDevice.answerNumber('81', '0007', recoveryAccount), { code: 'TIMEOUT' });
  void answer.catch(() => {});
  await tick();
  const [writeDeadline] = timers.values();
  const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
  await tick();
  try {
    writeDeadline();
    assert.equal(f.calls.find(call => call.options.method === 'PUT').options.signal.aborted, true);
    assert.equal(await Promise.race([answer.then(() => 'rejected'), tick().then(() => 'pending')]), 'pending');
    assert.equal(f.calls.some(call => call.url === lntRoot), false);
  } finally { put.resolve(); }
  await answer;
  await read;
  assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  assert.equal(timers.size, 0);
});

test('failed renewal or an expired retry keeps the confirmed learning batch', async () => {
  for (const failure of ['interactive', 'write', 'move', 'expired todos', 'expired history', 'expired exams']) {
    const history = failure === 'expired history';
    const exams = failure === 'expired exams';
    const cache = learningFixture({ historyAt: 1000 });
    const target = history ? '/student/42/' : exams ? '/api/semesters' : '/todos';
    const f = await boundFixture(cache);
    await f.learning.restore();
    const raw = f.files.get(cacheName), before = f.learning.getSnapshot();
    const replayed = failure.startsWith('expired');
    f.failWrite = failure === 'write';
    f.failMove = failure === 'move';
    f.handler = async url => {
      if (url.includes(target)) return response(url, {}, 401, 'application/json', [['Set-Cookie', 'lnt_session=; Path=/; Max-Age=0']]);
      if (url === lntRoot) return redirect(url, failure === 'interactive' ? casLogin : '/user/index', [['Set-Cookie', 'lnt_session=renewed; Path=/; Secure']]);
      if (url === casLogin) return response(url, '<html>login</html>', 200, 'text/html');
    };
    const refreshed = history ? f.learning.refreshHistory() : exams ? f.learning.refreshExams() : f.learning.refresh();
    assert.equal(await refreshed, false, failure);
    assert.equal(f.learning.getSnapshot().authenticated, false);
    assert.strictEqual(f.learning.getSnapshot().todos, before.todos);
    assert.strictEqual(f.learning.getSnapshot().account, before.account);
    assert.strictEqual(f.learning.getSnapshot().history, before.history);
    assert.equal(f.learning.getSnapshot().historyAt, before.historyAt);
    const requests = f.calls.length;
    await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { needsLogin: true });
    assert.equal(f.calls.length, requests, 'invalidated sessions cannot start another read');
    if (replayed) {
      const loaded = await fixture(f.files).schoolDevice.load();
      for (const key of ['account', 'term', 'courses', 'todos', 'history']) assert.deepEqual(loaded.learning[key], cache[key], key);
      assert.match(requestCookie(f.calls.filter(call => call.url.includes(target)).at(-1)), /lnt_session=renewed/);
      const app = pages(f);
      app.render();
      const login = app.loginButton('profile').props.onPress();
      await authorize(f);
      f.schoolBrowser.cancel();
      assert.equal(await login, false);
    } else assert.equal(f.files.get(cacheName), raw);
    assert.equal(requestCookie(f.calls.find(call => call.url === lntRoot)), '');
    assert.ok(f.cacheMoves.length >= (replayed ? 1 : 0));
    assert.equal(f.calls.filter(call => call.url.includes(target)).length, replayed ? 2 : 1);
    assert.equal(f.calls.some(call => call.url.endsWith('/profile')), false);
    assert.equal(f.files.has('school-learning.tmp'), false);
  }
});

test('HTTP recovery stops at interactive login or a destination outside the redirect allowlist', async () => {
  for (const location of [casLogin, 'https://jw.xmu.edu.cn/', 'https://other.xmu.edu.cn/', 'https://ids.xmu.edu.cn.example.invalid/']) {
    const f = await boundFixture();
    const saved = f.files.get(cacheName);
    f.handler = async url => url.includes('/todos') ? response(url, {}, 401)
      : url === lntRoot ? redirect(url, location)
      : response(url, '<form><input id="pwdEncryptSalt" type="hidden"><input type="password"></form>', 200, 'text/html');
    await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount));
    assert.deepEqual(requestPaths(f), ['/api/todos', '/', ...(location === casLogin ? ['/authserver/login'] : [])]);
    assert.equal(f.files.get(cacheName), saved);
    assert.deepEqual(f.cacheMoves, []);
    assert.equal(f.schoolBrowser.getSnapshot(), null);
    if (location === casLogin) {
      const login = f.learning.login();
      await tick();
      assert.equal(f.schoolBrowser.getSnapshot()?.kind, 'authorize');
      f.schoolBrowser.cancel();
      assert.equal(await login, false);
    }
  }
});

test('recovery timeout retains the previous session on restart after a late school response', async () => {
  for (const stalledUrl of [lntRoot, lntRoot + 'user/index']) {
    const timers = new Map(), gate = deferred();
    const f = await boundFixture(undefined, { timers: {
      setTimeout(fn, delay) { const key = Symbol(); timers.set(key, { fn, delay }); return key; },
      clearTimeout(key) { timers.delete(key); },
    } });
    const previous = f.files.get(cacheName);
    f.handler = async url => {
      if (url.includes('/todos')) return response(url, {}, 401);
      if (url === stalledUrl) await gate.promise;
    };
    const read = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'AUTH_REQUIRED' });
    void read.catch(() => {});
    await tick();
    const [deadline] = timers.values();
    try {
      assert.equal(f.calls.at(-1).url, stalledUrl);
      assert.deepEqual(f.cacheMoves, []);
      assert.equal(deadline.delay, 30_000);
      deadline.fn();
      assert.equal(await Promise.race([read.then(() => 'rejected'), tick().then(() => 'pending')]), 'rejected');
      assert.equal(f.calls.at(-1).options.signal.aborted, true);
      assert.equal(f.files.get(cacheName), previous);
    } finally { gate.resolve(); }
    await tick();
    assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
    assert.deepEqual(f.cacheMoves, []);
    assert.equal(timers.size, 0);
    const reopened = fixture(f.files);
    assert.deepEqual(JSON.parse(JSON.stringify((await reopened.schoolDevice.load()).account)), recoveryAccount);
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.match(requestCookie(reopened.calls[0]), /lnt_session=web-lnt/);
  }
});

test('a renewal that crosses its deadline during staging keeps the prior session and skips replay', async () => {
  let now = Date.now();
  class Clock extends Date { static now() { return now; } }
  const f = await boundFixture(learningFixture(), { timers: { Date: Clock } });
  const previous = f.files.get(cacheName);
  const stage = deferred();
  f.writeGate = stage;
  f.handler = async url => {
    if (url.includes('/todos')) return response(url, {}, 401);
    if (url === lntRoot) return redirect(url, '/user/index', [['Set-Cookie', 'lnt_session=late; Path=/; Secure']]);
  };
  const read = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'AUTH_REQUIRED' });
  await tick();
  now += 30_001;
  stage.resolve();
  await read;
  assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
  assert.deepEqual(f.cacheMoves, []);
  assert.equal(f.files.get(cacheName), previous);
  assert.equal(f.files.has('school-learning.tmp'), false);
  const reopened = fixture(f.files);
  await reopened.schoolDevice.load();
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /lnt_session=web-lnt/);
});

test('a dispatched renewal replacement settles past the deadline before retrying or reporting disk failure', async () => {
  for (const failMove of [false, true]) {
    let now = Date.now();
    class Clock extends Date { static now() { return now; } }
    const timers = new Map(), gate = deferred();
    const f = await boundFixture(undefined, { timers: {
      Date: Clock,
      setTimeout(fn) { const key = Symbol(); timers.set(key, fn); return key; },
      clearTimeout(key) { timers.delete(key); },
    } });
    f.moveGate = gate;
    f.failMove = failMove;
    let attempts = 0;
    f.handler = async url => {
      if (url.includes('/todos') && ++attempts === 1) return response(url, {}, 401);
      if (url === lntRoot) return redirect(url, '/user/index', [['Set-Cookie', 'lnt_session=renewed; Path=/; Secure']]);
    };
    const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
    const outcome = failMove ? assert.rejects(read, { code: 'COOKIE_STORAGE' }) : read;
    void outcome.catch(() => {});
    await tick();
    try {
      assert.equal(f.files.has('school-learning.tmp'), true);
      assert.equal(timers.size, 0, 'the renew deadline ends at dispatch');
      now += 30_001;
      assert.equal(attempts, 1);
    } finally { gate.resolve(); }
    await outcome;
    assert.equal(attempts, failMove ? 1 : 2);
    assert.deepEqual(f.cacheMoves, failMove ? [] : [cacheName]);
    assert.equal(f.files.has('school-learning.tmp'), false);
    const reopened = fixture(f.files);
    await reopened.schoolDevice.load();
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(requestCookie(reopened.calls[0]), `lnt_session=${failMove ? 'web-lnt' : 'renewed'}`);
  }
});

test('logout cancels recovery and drains pending navigation or replacement before clearing the cache and WebView cookies', async () => {
  for (const stalledUrl of [lntRoot, lntRoot + 'user/index', null]) {
    const gate = deferred();
    const f = await boundFixture();
    await f.learning.restore();
    if (!stalledUrl) f.moveGate = gate;
    f.handler = async url => {
      if (url.includes('/todos')) return response(url, {}, 401);
      if (url === stalledUrl) await gate.promise;
    };
    const read = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'CANCELLED' });
    void read.catch(() => {});
    await tick();
    const answer = assert.rejects(f.schoolDevice.answerNumber('81', '0007', recoveryAccount), { code: 'CANCELLED' });
    void answer.catch(() => {});
    const logout = f.learning.logout();
    await tick();
    try {
      assert.deepEqual(f.cacheMoves, []);
      assert.equal(f.cookieCalls.includes('clearAllStores'), false);
      assert.equal(envelope(f).selectedId, recoveryAccount.lntId);
      if (stalledUrl) assert.equal(f.calls.at(-1).options.signal.aborted, true);
      else assert.equal(f.files.has('school-learning.tmp'), true);
    } finally { gate.resolve(); }
    await Promise.all([read, answer]);
    assert.equal(await logout, true);
    assert.deepEqual(f.cacheMoves, stalledUrl ? [cacheName] : [cacheName, cacheName]);
    assert.deepEqual(envelope(f).accounts, []);
    assert.equal(f.cookies.size, 0);
    assert.deepEqual(f.cookieCalls, ['clearAllStores']);
    assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
    assert.equal(f.calls.some(call => call.options.method === 'PUT'), false);
  }
});

test('invalid or failed later course pages retain the entire saved learning batch', async () => {
  const f = fixture(), login = f.learning.login(); await authorize(f); await initialize(f);
  assert.equal(await login, true);
  const before = f.learning.getSnapshot(), saved = f.files.get('school-learning.json');
  for (const failure of ['network', 'shape', 'changed-pages', 'missing-course', 'oversized-page']) {
    f.handler = async (url, options) => {
      if (!url.endsWith('/api/my-courses')) return;
      const { page } = JSON.parse(options.body);
      if (failure === 'oversized-page') return response(url, { courses: Array.from({ length: 101 }, (_, index) => ({ ...course, id: index + 1 })), pages: 1, total: 101 });
      if (page === 1) return response(url, { courses: [course], pages: 2, total: 2 });
      if (failure === 'network') throw Error('NETWORK');
      return response(url, failure === 'shape' ? {} : { courses: failure === 'missing-course' ? [] : [{ ...course, id: 4 }], pages: failure === 'changed-pages' ? 1 : 2, total: 2 });
    };
    assert.equal(await f.learning.refresh(), false, failure);
    assert.deepEqual(selectedEntry(f).learning.courses, JSON.parse(JSON.stringify(before.courses)));
    for (const key of ['account', 'term', 'courses', 'coursesAt', 'schedule', 'scheduleAt', 'history', 'historyAt']) {
      assert.strictEqual(f.learning.getSnapshot()[key], before[key], failure + ':' + key);
    }
  }
});

test('two-site login saves the verified session before success and the first timetable request', async t => {
  const f = fixture(); let authorized;
  configureRuntimeLogger((...fields) => f.runtimeRecords.push(fields));
  t.after(() => configureRuntimeLogger(() => {}));
  const commit = deferred();
  f.moveGate = commit;
  const unsubscribe = f.learning.subscribe(() => {
    if (f.learning.getSnapshot().authenticated) {
      authorized ??= { cache: f.files.get(cacheName), requests: f.calls.map(call => call.url) };
    }
  });
  const login = f.learning.login();
  const loginRequests = [IDENTITY + '/token', lntRoot + 'api/login?login=access_token', lntRoot + 'api/profile', academicProfileUrl];
  const auth = await authorize(f);
  assert.equal(authorized, undefined, 'a callback or token alone is not authentication success');
  const body = new URLSearchParams(f.calls[0].options.body);
  assert.equal(body.get('code'), 'single-code');
  assert.equal(body.get('client_id'), 'TronClassH5');
  assert.match(body.get('code_verifier'), /^[0-9a-f]{64}$/);
  assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), auth.searchParams.get('code_challenge'));
  await initialize(f);
  try {
    assert.equal(authorized, undefined);
    assert.deepEqual(f.calls.map(call => call.url), loginRequests);
    assert.deepEqual(JSON.parse(f.calls[1].options.body), { access_token: 'one-use-access-token', org_id: 1 });
    assert.match(requestCookie(f.calls[2]), /lnt_session=manual-lnt/);
    assert.equal(requestCookie(f.calls[3]), 'JSESSIONID=web-jw');
    assert.equal(f.files.has('school-learning.tmp'), true);
    assert.equal(f.files.has(cacheName), false);
    assert.deepEqual(f.cacheMoves, []);
  } finally { commit.resolve(); }
  assert.equal(await login, true);
  unsubscribe();
  assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
  assert.deepEqual(authorized.requests, loginRequests);
  assert.deepEqual(f.calls.map(call => call.url), [
    ...loginRequests, lntRoot + 'api/todos?no-intercept=true', lntRoot + 'api/semesters', rollcallsUrl, lntRoot + 'api/activities/7', lntRoot + 'api/my-courses',
    lntRoot + 'api/course/3/student/42/rollcalls', 'https://jw.xmu.edu.cn' + timetablePaths[0], 'https://jw.xmu.edu.cn' + timetablePaths[1] + '?XNXQDM=20261',
    'https://jw.xmu.edu.cn' + timetablePaths[2],
  ]);
  assert.equal(f.schoolBrowser.getSnapshot(), null);
  assert.equal(requestCookie(f.calls.find(call => call.url.endsWith('queryXspkjg.do'))), 'JSESSIONID=web-jw');
  assert.deepEqual(f.cookieCalls, ['clearAllStores'], 'a new official login clears the prior WebView identity');
  const stored = savedSession(f);
  const staged = JSON.parse(authorized.cache);
  assert.deepEqual(staged.accounts, []);
  assert.equal(staged.selectedId, null);
  assert.deepEqual(staged.pending.account, recoveryAccount);
  assert.equal(staged.pending.learning, null);
  assert.equal(CookieJar.deserializeSync(staged.pending.session.cookies).getCookieStringSync(lntRoot), 'lnt_session=manual-lnt');
  const sessionOnly = await fixture(new Map([[cacheName, authorized.cache]])).schoolDevice.load();
  assert.equal(sessionOnly.learning, null);
  assert.equal(sessionOnly.account, null);
  assert.deepEqual(sessionOnly.accounts, []);
  assert.deepEqual(stored.account, recoveryAccount);
  assert.equal(CookieJar.deserializeSync(stored.cookies).getCookieStringSync(lntRoot), 'lnt_session=manual-lnt');
  assert.ok(stored.cookies.cookies.some(cookie => cookie.key === 'TGC' && cookie.path === '/authserver' && cookie.httpOnly));
  assert.equal(f.learning.getSnapshot().account.studentNumber, '001234');
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  const saved = f.files.get('school-learning.json');
  const { learning } = await f.schoolDevice.load();
  assert.equal(learning.version, 1);
  assert.deepEqual(learning.account, recoveryAccount);
  assert.deepEqual(learning.history, []);
  assert.ok(learning.historyAt !== null && learning.todosAt !== null);
  assert.doesNotMatch(saved, /single-code|access-token|code_verifier/);
  assert.doesNotMatch(JSON.stringify(learning), /manual-lnt|web-(lnt|ids|identity|mobile|jw)|TGC|JSESSIONID|cookies/i);
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.deepEqual(reopened.learning.getSnapshot().todos, [todo]);
  assert.equal(reopened.learning.getSnapshot().authenticated, true);
  assert.equal(await reopened.learning.refresh(), true);
  assert.deepEqual(reopened.calls.map(call => call.url), [lntRoot + 'api/todos?no-intercept=true', lntRoot + 'api/semesters', rollcallsUrl, lntRoot + 'api/activities/7', lntRoot + 'api/my-courses']);
  assert.equal(await f.learning.logout(), true);
  assert.deepEqual(envelope(f).accounts, []);
  assert.deepEqual(f.cookieCalls, ['clearAllStores', 'clearAllStores']);
  assert.equal(f.cookies.size, 0);
});
test('invalid token, failed LNT login, and failed JW identity checks cannot report success', async () => {
  for (const phase of ['token', 'academic', 'login']) {
    const f = fixture();
    f.handler = async url => {
      if (phase === 'token' && url.endsWith('/token')) return response(url, {});
      if (phase === 'academic' && url === academicProfileUrl) return response(url, '<html>login</html>', 200, 'text/html');
      if (phase === 'login' && url.includes('/api/login')) return response(url, {}, 201);
    };
    const login = f.learning.login();
    await authorize(f);
    if (phase !== 'token') await initialize(f);
    assert.equal(await login, false);
    assert.equal(f.learning.getSnapshot().authenticated, false);
    assert.equal(f.files.size, 0);
    assert.equal(f.calls.some(call => call.url.endsWith('/profile')), phase === 'academic');
    assert.equal(f.schoolBrowser.getSnapshot(), null);
  }
});
test('an invalid JW term response fails the first timetable update after authorization', async () => {
  const f = fixture();
  const termsUrl = 'https://jw.xmu.edu.cn' + timetablePaths[0];
  f.handler = async url => { if (url === termsUrl) return response(url, {}); };
  const login = f.learning.login();
  await authorize(f); await initialize(f);
  assert.equal(await login, true);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.match(f.learning.getSnapshot().message, /教务课表更新失败/);
  assert.equal(f.calls.at(-1).url, termsUrl);
  assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
  assert.deepEqual(selectedEntry(f).learning.todos, [todo]);
  assert.equal(selectedEntry(f).learning.scheduleAt, null);
});
test('an expired academic session requires unified login while denied or unavailable resources retain authentication', async t => {
  t.after(() => configureRuntimeLogger(() => {}));
  for (const [status, location, requiresLogin] of [[401, null, true], [302, casLogin, true], [302, '/maintenance', false], [302, null, false], [403, null, false], [404, null, false]]) {
    const f = fixture();
    configureRuntimeLogger((...fields) => f.runtimeRecords.push(fields));
    f.handler = async url => url.endsWith('queryXspkjg.do') ? location ? redirect(url, location) : response(url, {}, status) : undefined;
    const login = f.learning.login();
    await authorize(f); await initialize(f);
    assert.equal(await login, !requiresLogin);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.authenticated, !requiresLogin);
    assert.deepEqual({ ...snapshot.account }, recoveryAccount);
    assert.deepEqual(snapshot.todos, [todo]);
    assert.equal(snapshot.loggingIn, false);
    assert.deepEqual(selectedEntry(f).learning.todos, [todo]);
    assert.equal(selectedEntry(f).learning.scheduleAt, null);
    if (requiresLogin) {
      assert.match(snapshot.message, /学校登录失效，请重新登录/);
      const before = f.calls.length;
      assert.equal(await f.learning.refresh(), false);
      assert.equal(await f.learning.refreshHistory(), false);
      assert.equal(f.calls.length, before);
    } else assert.match(snapshot.message, /教务课表更新失败/);
    assert.equal(f.schoolBrowser.getSnapshot(), null);
    assert.equal(f.calls.filter(call => call.url.endsWith('queryXspkjg.do')).length, 1);
    assert.ok(f.runtimeRecords.some(([operation, result, , httpStatus]) => operation === 'school-request' && result === 'failed' && httpStatus === status));
  }
});

test('manual login verifies the JW session own student number and only saves scoped cookies', async () => {
  for (const [body, valid] of [
    [{ data: [{ XH: '009999' }] }, false],
    [{ data: [{ XH: 1234 }] }, false],
    [{ data: [] }, false],
    [{ success: false, data: [{ XH: '001234' }] }, false],
    [{ data: [{ XH: '001234' }] }, true],
  ]) {
    const f = await boundFixture(), identity = deferred();
    const previous = f.files.get(cacheName);
    f.handler = async url => {
      if (url !== academicProfileUrl) return;
      await identity.promise;
      return response(url, body, 200, 'application/json', [
        ['Set-Cookie', 'JSESSIONID=identity-jw; Path=/; Secure'],
        ['Set-Cookie', 'wrong=scope; Domain=lnt.xmu.edu.cn; Path=/; Secure'],
      ]);
    };
    const login = f.learning.login();
    await authorize(f); await initialize(f);
    try {
      const call = f.calls.at(-1);
      assert.equal(call.url, academicProfileUrl);
      assert.equal(call.options.method ?? 'GET', 'GET');
      assert.equal(call.options.body, undefined);
      assert.equal(requestCookie(call), 'JSESSIONID=web-jw');
      assert.equal(f.learning.getSnapshot().authenticated, true);
      assert.equal(f.learning.getSnapshot().loggingIn, true);
      assert.deepEqual(JSON.parse(JSON.stringify(f.learning.getSnapshot().account)), recoveryAccount);
      assert.deepEqual(f.cacheMoves, []);
    } finally { identity.resolve(); }
    assert.equal(await login, valid);
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.equal(f.calls.filter(call => call.url === academicProfileUrl).length, 1);
    if (!valid) {
      assert.equal(f.learning.getSnapshot().loggingIn, false);
      assert.deepEqual(JSON.parse(JSON.stringify(f.learning.getSnapshot().account)), recoveryAccount);
      assert.deepEqual(f.cacheMoves, []);
      assert.equal(f.files.get(cacheName), previous);
      continue;
    }
    assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
    const jar = CookieJar.deserializeSync(savedSession(f).cookies);
    assert.equal(jar.getCookieStringSync(academicProfileUrl), 'JSESSIONID=identity-jw');
    assert.equal(jar.getCookieStringSync(lntRoot), 'lnt_session=manual-lnt');
    assert.equal(f.calls.filter(call => call.url.includes('kfdxnxqcx')).length, 1);
  }
});
test('login failures identify their stage without logging credentials or external error text', async () => {
  const cases = [
    ['native', 'UNEXPECTED', /登录组件/], ['pkce', 'UNEXPECTED', /登录准备/],
    ['authorize', 'INVALID_CALLBACK', /统一认证/], ['token', 'INVALID_TOKEN', /授权验证/],
    ['academic', 'NETWORK', /教务登录页面/], ['academic-probe', 'INVALID_ACADEMIC_SESSION', /教务会话/],
    ['lnt', 'HTTP_ERROR', /LNT 登录/], ['flush', 'COOKIE_STORAGE', /登录状态保存/],
    ['network', 'NETWORK', /授权验证/],
  ];
  for (const [stage, code, message] of cases) {
    const f = fixture();
    f.cookieUnavailable = stage === 'native'; f.failCrypto = stage === 'pkce'; f.failCapture = stage === 'flush';
    f.handler = async url => {
      if (url.endsWith('/token') && stage === 'network') throw Error('https://secret.test/?code=private-code&token=private-token');
      if (url.endsWith('/token') && stage === 'token') return response(url, {});
      if (url === academicProfileUrl && stage === 'academic-probe') return response(url, {});
      if (url.includes('/api/login') && stage === 'lnt') return response(url, {}, 503);
    };
    const login = f.learning.login();
    if (stage === 'authorize') {
      await tick(); f.schoolBrowser.navigating(f.schoolBrowser.getSnapshot(), CALLBACK + '&code=private-code&state=wrong');
    } else if (!['native', 'pkce'].includes(stage)) {
      await authorize(f);
      if (stage === 'academic') f.schoolBrowser.fail(f.schoolBrowser.getSnapshot(), 'NETWORK', { nativeCode: -2 });
      else if (['academic-probe', 'lnt', 'flush'].includes(stage)) await initialize(f);
    }
    assert.equal(await login, false);
    assert.match(f.learning.getSnapshot().message, message, stage);
    const diagnostic = JSON.parse(JSON.stringify(f.logs.at(-1)));
    assert.deepEqual(diagnostic, ['warn', '[school-login]', {
      stage: stage === 'network' ? 'token' : stage, code,
      ...(stage === 'academic' ? { nativeCode: -2 } : {}), ...(stage === 'lnt' ? { httpStatus: 503 } : {}),
    }]);
    assert.doesNotMatch(JSON.stringify(f.logs), /private-|https?:|single-code|access-token|test-session|001234/);
    assert.ok(f.runtimeRecords.some(([operation, result, , status, errorCode]) => operation === 'login' && result === 'failed' && errorCode === code && (stage !== 'lnt' || status === 503)));
    assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /private-|https?:|single-code|access-token|test-session|001234/);
    assert.equal(f.learning.getSnapshot().authenticated, false);
  }
});
test('callback validation is centralized and stale pages cannot complete a later login', async () => {
  const browser = createSchoolBrowser();
  const valid = CALLBACK + '&code=single-code&state=test-state';
  for (const value of [valid + '#fragment', valid + '&code=duplicate', valid + '&state=test-state', valid + '&_h5=false',
    CALLBACK + '&code=value&state=wrong', CALLBACK + '&state=test-state']) {
    const pending = browser.authenticate(authorization);
    const rejected = assert.rejects(pending, { code: 'INVALID_CALLBACK' });
    const page = browser.getSnapshot();
    assert.equal(browser.navigating(page, 'https://c-mobile.xmu.edu.cn/home?code=x'), false);
    assert.equal(browser.navigating(page, value), true);
    await rejected;
  }
  const first = browser.authenticate(authorization), old = browser.getSnapshot();
  const cancelled = assert.rejects(first, { code: 'CANCELLED' }); browser.cancel(); await cancelled;
  const next = browser.authenticate(authorization), page = browser.getSnapshot();
  browser.navigating(old, valid); browser.fail(old, 'NETWORK');
  assert.equal(browser.getSnapshot(), page);
  browser.navigating(page, valid); assert.equal(await next, 'single-code');
  for (const url of ['http://lnt.xmu.edu.cn/', 'https://lnt.xmu.edu.cn.evil.test/', 'https://evil.test@lnt.xmu.edu.cn/', 'https://lnt.xmu.edu.cn:8443/']) {
    assert.equal(schoolUrl(url), false);
    await assert.rejects(browser.authenticate(url), { code: 'UNTRUSTED_LINK' });
  }
});
test('failed file replacement keeps the old cache and removes temporary data', async () => {
  const previous = { version: 1, refreshSchedule: false };
  const replacement = { version: 1, refreshSchedule: true };
  const f = fixture(new Map([[cacheName, cacheEnvelope(previous)]]));
  f.failMove = true;
  await assert.rejects(f.schoolDevice.saveSettings({ refreshSchedule: true }), { code: 'CACHE_STORAGE' });
  assert.equal(f.files.get(cacheName), cacheEnvelope(previous));
  assert.equal((await f.schoolDevice.load()).settings.refreshSchedule, false);
  assert.equal(f.files.has('school-learning.tmp'), false);
  f.failMove = false; await f.schoolDevice.saveSettings({ refreshSchedule: true });
  assert.equal((await f.schoolDevice.load()).settings.refreshSchedule, true);
});
test('the profile cleanup clears an invalid cache and enables official login', async () => {
  const f = fixture(new Map([[cacheName, '{invalid-json'], ['school-reminders-42.json', '{}'], ['school-reminders-43.tmp', '{}'],
    ['unrelated.json', '{}']])), app = pages(f);
  await f.learning.restore();
  const context = app.render();
  assert.equal(context.data.authenticated, false);
  assert.match(context.data.message, /学校本机数据读取失败/);
  assert.deepEqual(f.calls, []);
  assert.equal(app.find(app.settings(), props => props?.title === '清除学校登录数据'), undefined);
  app.find(app.profile(), props => props?.title === '清除学校登录数据').props.onPress();
  app.render();
  f.failClear = true;
  f.failDelete = 'school-reminders-42.json';
  await app.find(app.profile(), props => props?.label === '确认退出').props.onPress();
  assert.match(app.render().data.message, /本机数据清理失败/);
  assert.ok(app.find(app.profile(), props => props?.title === '清除学校登录数据'));
  f.failClear = false;
  f.failDelete = null;
  await app.find(app.profile(), props => props?.label === '确认退出').props.onPress();
  await tick();
  assert.equal(f.files.has(cacheName), false);
  assert.deepEqual([...f.files.keys()], ['unrelated.json']);
  assert.deepEqual(f.cookieCalls, ['clearAllStores', 'clearAllStores']);
  assert.deepEqual(app.navigations, [], 'logout stays on the existing profile tab');
  app.render();
  const login = app.loginButton('profile').props.onPress();
  await authorize(f); await initialize(f);
  assert.equal(await login, true);
});
test('cookie library failures remain visible and a failed current-account removal can be retried', async () => {
  const missing = fixture(); missing.cookieUnavailable = true;
  assert.equal(missing.cookieLoads, 0, 'importing school code does not load a native-only dependency');
  assert.equal(await missing.learning.login(), false);
  assert.equal(missing.calls.length, 0);
  assert.equal(missing.schoolBrowser.getSnapshot(), null);
  const account = await boundFixture(); await account.learning.restore();
  account.cookieUnavailable = true;
  assert.equal(await account.learning.logout(), false);
  assert.equal(envelope(account).selectedId, recoveryAccount.lntId);
  account.cookieUnavailable = false;
  assert.equal(await account.learning.logout(), true);
  assert.equal(account.cookies.size, 0); assert.deepEqual(envelope(account).accounts, []);
});

test('authentication, cookie snapshot or cache storage failure preserves cached data and allows manual retry', async () => {
  const saved = cacheEnvelope(learningFixture());
  for (const cached of [false, true]) for (const phase of ['token', 'snapshot', 'storage']) {
    const f = fixture(cached ? new Map([['school-learning.json', saved]]) : undefined), app = pages(f);
    await f.learning.restore(); app.render();
    f.failCapture = phase === 'snapshot';
    f.failMove = phase === 'storage';
    f.handler = async url => phase === 'token' && url.endsWith('/token') ? response(url, {}, 503) : undefined;
    const login = f.learning.login();
    await authorize(f); if (phase !== 'token') await initialize(f);
    assert.equal(await login, false);
    const failed = app.render();
    assert.equal(failed.data.authenticated, false);
    assert.equal(failed.data.account?.lntId ?? null, cached ? recoveryAccount.lntId : null);

    assert.deepEqual(failed.data.todos, cached ? [todo] : []);
    assert.equal(f.files.get('school-learning.json'), cached ? saved : undefined);
    if (phase !== 'token') assert.equal(failed.data.message, '登录状态保存失败，请重新登录');
    assert.equal(f.calls.some(call => call.url.endsWith('/profile')), phase === 'storage');
    assert.equal(savedSession(f), cached ? null : undefined);
    const requestCount = f.calls.length;
    failed.refresh(); await tick();
    assert.equal(await f.learning.refresh(), false);
    assert.equal(f.calls.length, requestCount, 'ordinary refresh cannot bypass an unfinished login');
    app.render();
    const retry = app.loginButton('profile'); assert.ok(retry); assert.equal(f.learning.getSnapshot().loggingIn, false);
    f.failCapture = false; f.failMove = false; f.handler = null;
    const retried = retry.props.onPress(); await authorize(f); await initialize(f);
    assert.equal(await retried, true);
    assert.deepEqual(savedSession(f).account, recoveryAccount, 'explicit login retries cookie saving');
    assert.equal(app.render().data.authenticated, true);
    assert.equal(app.loginButton('profile'), undefined);
    assert.deepEqual(app.navigations, cached ? [] : [['dismissTo', '/']]);
  }
});

test('manual login selects the verified identity and preserves global preferences', async () => {
  const oldLearning = learningFixture({ refreshSchedule: true, attendance: { 81: 'success' } });
  const preferences = { version: 1, refreshSchedule: true };
  for (const [cachedLearning, lntId, keepBatch, keepPreference] of [
    [oldLearning, 43, false, true],
    [oldLearning, 42, true, true],
    [preferences, 43, false, true],
    [preferences, 42, false, true],
    [null, 43, false, false],
  ]) {
    const f = cachedLearning?.account ? await boundFixture(cachedLearning) : fixture(new Map([[cacheName, cacheEnvelope(cachedLearning)]]));
    await f.learning.restore();
    const account = { lntId, studentNumber: lntId === 42 ? recoveryAccount.studentNumber : '009999', name: '本次登录同学' };
    const business = deferred(), reading = deferred();
    f.handler = async url => {
      if (url.endsWith('/profile')) return response(url, { id: lntId, user_no: account.studentNumber, name: account.name });
      if (url === academicProfileUrl) return response(url, { data: [{ XH: account.studentNumber }] });
      if (url.includes('/todos')) { reading.resolve(); await business.promise; return response(url, {}, 503); }
    };
    const login = f.learning.login();
    await authorize(f); await initialize(f);
    try {
      assert.equal(await Promise.race([reading.promise.then(() => true), login]), true, 'login starts business reads');
      const authorized = f.learning.getSnapshot();
      assert.equal(authorized.authenticated, true);
      assert.deepEqual({ ...authorized.account }, account);
      assert.deepEqual(authorized.todos, keepBatch ? [todo] : []);
      assert.deepEqual(authorized.courses, keepBatch ? [course] : []);
      assert.deepEqual(authorized.attendance, keepBatch ? { 81: 'success' } : {});
      assert.equal(authorized.refreshSchedule, keepPreference);
      assert.deepEqual(f.cacheMoves, [cacheName]);
    } finally { business.resolve(); }
    assert.equal(await login, true);
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.deepEqual(f.learning.getSnapshot().todos, keepBatch ? [todo] : []);
    assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
    const reopened = fixture(f.files);
    assert.deepEqual(selectedEntry(f).learning.account, account);
    assert.deepEqual(selectedEntry(f).learning.todos, keepBatch ? [todo] : []);
    assert.ok(selectedEntry(f).learning.coursesAt !== null);
    assert.equal(CookieJar.deserializeSync(savedSession(f).cookies).getCookieStringSync(lntRoot), 'lnt_session=manual-lnt');
    if (lntId !== recoveryAccount.lntId) await assert.rejects(f.schoolDevice.save(oldLearning), { code: 'AUTH_REQUIRED' });
    await reopened.learning.restore();
    assert.deepEqual({ ...reopened.learning.getSnapshot().account }, account);
    if (!keepBatch) {
      assert.equal(await reopened.learning.refresh(), true);
      const batch = reopened.learning.getSnapshot();
      assert.ok(batch.scheduleAt !== null && batch.historyAt !== null);
      assert.ok(batch.historyAt !== null);
      assert.equal(reopened.calls.some(({ url }) => url.endsWith('/profile')), false);
      assert.deepEqual(selectedEntry(f).learning.account, account);
    }
  }
});

test('aborting a reminder read aborts its HTTP request without touching a foreground read', async () => {
  const f = await boundFixture();
  const foreground = deferred();
  f.handler = (url, options) => {
    if (url.includes('/todos')) return foreground.promise;
    if (url === rollcallsUrl) return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('ABORT')), { once: true }));
  };
  const controller = new AbortController();
  const reading = f.schoolDevice.read('todos', undefined, recoveryAccount);
  const cancelled = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  await tick();
  try {
    controller.abort();
    assert.equal(f.calls.find(call => call.url === rollcallsUrl).options.signal.aborted, true);
    assert.equal(f.calls.find(call => call.url.includes('/todos')).options.signal.aborted, false);
  } finally { foreground.resolve(response(f.calls.find(call => call.url.includes('/todos')).url, { todo_list: [] })); }
  await cancelled;
  await reading;
  const count = f.calls.length;
  await assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  assert.equal(f.calls.length, count);
});

test('stopping a reminder releases its renewal wait and preserves renewal shared with foreground', async () => {
  for (const shared of [false, true]) {
    const f = await boundFixture(), renewal = deferred();
    f.handler = (url, options) => {
      if (url === rollcallsUrl) return response(url, {}, 401);
      if (url === lntRoot) return Promise.race([renewal.promise,
        new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('ABORT')), { once: true }))]);
    };
    const controller = new AbortController();
    const stopped = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
    await tick();
    const refreshing = shared ? f.schoolDevice.read('todos', undefined, recoveryAccount) : null;
    await tick();
    controller.abort();
    await stopped;
    const renewalRequest = f.calls.find(call => call.url === lntRoot);
    try { assert.equal(renewalRequest.options.signal.aborted, !shared); }
    finally { renewal.resolve(redirect(lntRoot, '/user/index')); }
    if (shared) await refreshing;
    else await f.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(f.calls.filter(call => call.url === rollcallsUrl).length, 1);
  }
});

test('abort after accepted response preserves rotated cookies and discards the reminder result', async () => {
  const f = await boundFixture(), writing = deferred();
  f.writeGate = writing;
  f.handler = url => url === rollcallsUrl ? response(url, { rollcalls: [] }, 200, 'application/json', [
    ['Set-Cookie', 'lnt_session=rotated; Path=/; Secure'],
  ]) : undefined;
  const controller = new AbortController();
  const stopped = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  await tick();
  controller.abort();
  writing.resolve();
  await stopped;
  assert.match(f.files.get(cacheName), /rotated/);
});

test('ordinary LNT failures and academic expiry do not trigger HTTP recovery', async () => {
  for (const kind of ['academic', 'redirect', 'html', 'json', 'server', 'network']) {
    const f = await boundFixture();
    f.handler = async url => {
      if (kind === 'network') throw Error('network');
      return kind === 'academic' ? response(url, {}, 401)
        : kind === 'redirect' ? redirect(url, '/maintenance')
        : kind === 'html' ? response(url, '<html>gateway</html>', 200, 'text/html')
        : kind === 'json' ? response(url, '{broken') : response(url, {}, 503);
    };
    await assert.rejects(f.schoolDevice.read(kind === 'academic' ? 'jwTerms' : 'todos', undefined, recoveryAccount), {
      code: kind === 'academic' ? 'AUTH_REQUIRED' : ['redirect', 'server'].includes(kind) ? 'HTTP_ERROR' : kind === 'network' ? 'NETWORK' : 'INVALID_RESPONSE',
    });
    assert.equal(f.schoolBrowser.getSnapshot(), null);
    assert.equal(f.calls.length, 1);
  }
});

test('undocumented identity redirects, broad login markup, and resource 403 do not trigger recovery', async () => {
  const realm = IDENTITY.replace('/protocol/openid-connect', '');
  for (const [reply, code, httpStatus] of [
    [url => redirect(url, realm + '/login-actions/authenticate'), 'HTTP_ERROR', 302],
    [url => redirect(url, realm + '/account'), 'HTTP_ERROR', 302],
    [url => response(url, '<form><input id="pwdEncryptSalt"></form>', 200, 'text/html'), 'INVALID_RESPONSE'],
    [url => response(url, {}, 403), 'HTTP_ERROR', 403],
  ]) {
    const f = await boundFixture();
    f.handler = reply;
    await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code, ...(httpStatus ? { httpStatus } : {}) });
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.cacheMoves, []);
  }
});

test('activity reads and number PUT reuse school sessions, exact ids, string codes and UUID device ids', async () => {
  const f = await boundFixture();
  const activity = { rollcall_id: 'school-81', course_id: 301, course_title: '真实字段模拟活动', is_number: true };
  f.handler = async (url, options) => url === rollcallsUrl ? response(url, { rollcalls: [activity] })
    : options.method === 'PUT' ? response(url, { success: true, message: '学校已记录签到' }) : undefined;
  assert.deepEqual(await f.schoolDevice.read('rollcalls', undefined, recoveryAccount), { rollcalls: [activity] });
  const receipt = await f.schoolDevice.answerNumber('school-81', '0007', recoveryAccount);
  assert.equal(receipt.result, 'success'); assert.equal(receipt.message, '学校已记录签到');
  const call = f.calls[1], body = JSON.parse(call.options.body);
  assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/school-81/answer_number_rollcall');
  assert.equal(call.options.method, 'PUT');
  assert.equal(new Headers(call.options.headers).get('Content-Type'), 'application/json');
  assert.equal(requestCookie(call), 'lnt_session=web-lnt');
  assert.equal(body.numberCode, '0007');
  assert.match(body.deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(body).sort(), ['deviceId', 'numberCode']);
  assert.equal(f.logs.length, 0); assert.deepEqual(f.cacheMoves, []);
});

test('number PUT uses the uncertain-result fallback for unconfirmed responses and never retries a write', async () => {
  for (const [status, body, expected] of [
    [200, '', 'success'], [200, { success: false }, 'failed'], [200, { error: true }, 'failed'],
    [422, {}, 'failed'], [403, {}, 'failed'],
    [409, { is_expired: true, message: '签到已结束' }, 'ended'], [503, { message: '响应说明' }, 'failed'],
  ]) {
    const f = await boundFixture(); f.handler = async url => response(url, body, status);
    const receipt = await f.schoolDevice.answerNumber('81', '0206', recoveryAccount);
    assert.equal(receipt.result, expected);
    if (expected === 'failed') assert.match(receipt.message, /^提交结果未知，请核实本人记录/);
    if (body.message) assert.ok(receipt.message.includes(body.message));
    assert.equal(f.calls.length, 1);
  }
  const f = await boundFixture(); f.handler = async () => { throw Error('cookie=private-cookie'); };
  await assert.rejects(f.schoolDevice.answerNumber('81', '0206', recoveryAccount), { code: 'NETWORK' });
  assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
});

test('location PUT converts coordinates to GCJ-02 and keeps nullable fields without persisting them', async () => {
  const f = await boundFixture();
  f.handler = async url => response(url, { success: true, message: '学校确认定位签到' });
  const receipt = await f.schoolDevice.submitLocation('location/82', {
    latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0,
    timestamp: 1000, mocked: false,
  }, recoveryAccount);
  assert.equal(receipt.result, 'success'); assert.equal(receipt.message, '学校确认定位签到');
  const call = f.calls[0], { deviceId, ...position } = JSON.parse(call.options.body);
  assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/location%2F82/answer');
  assert.equal(call.options.method, 'PUT');
  assert.equal(new Headers(call.options.headers).get('Content-Type'), 'application/json');
  assert.deepEqual(position, { latitude: 24.43836134127115, longitude: 118.10796917066408, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0 });
  assert.match(deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0); assert.deepEqual(f.cacheMoves, []);
});

test('location requests reject invalid device coordinates and preserve school expiry or uncertain feedback', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0 };
  const invalid = fixture();
  for (const value of [null, {}, { ...position, latitude: 91 }, { ...position, longitude: -181 },
    { ...position, latitude: '24.441' }, { ...position, accuracy: NaN }, { ...position, altitude: Infinity }, { ...position, speed: undefined }]) {
    await assert.rejects(invalid.schoolDevice.submitLocation('82', value), { code: 'INVALID_ATTENDANCE' });
  }
  await assert.rejects(invalid.schoolDevice.submitLocation('', position), { code: 'INVALID_ATTENDANCE' });
  assert.equal(invalid.calls.length, 0);
  for (const [status, body, expected] of [[409, { is_expired: true, message: '学校确认结束' }, 'ended'], [200, { success: false }, 'failed']]) {
    const f = await boundFixture(); f.handler = async url => response(url, body, status);
    const receipt = await f.schoolDevice.submitLocation('82', position, recoveryAccount);
    assert.equal(receipt.result, expected);
    if (expected === 'failed') assert.match(receipt.message, /提交结果未知/);
    assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
  }
});

test('number requests reject invalid input, login pages and malformed receipts', async () => {
  const invalid = fixture();
  for (const [id, code] of [['', '0206'], ['81', '206'], ['81', 206], ['81', 'abcd']]) {
    await assert.rejects(invalid.schoolDevice.answerNumber(id, code), { code: 'INVALID_ATTENDANCE' });
  }
  assert.equal(invalid.calls.length, 0);
  for (const [kind, code] of [['401', 'AUTH_REQUIRED'], ['redirect', 'AUTH_REQUIRED'], ['html', 'AUTH_REQUIRED'], ['json', 'INVALID_RESPONSE']]) {
    const f = await boundFixture();
    f.handler = async url => kind === '401' ? response(url, {}, 401)
      : kind === 'redirect' ? redirect(url, casLogin)
      : kind === 'html' ? response(url, '<html>login</html>', 200, 'text/html') : response(url, '{broken');
    await assert.rejects(f.schoolDevice.answerNumber('81', '0206', recoveryAccount), { code });
    assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
  }
});

test('a school p scan sends one PUT with decoded opaque data and returns the school receipt', async () => {
  const f = fixture();
  const activity = { rollcall_id: 83, course_id: course.id, course_title: '扫码活动' };
  f.handler = async (url, options) => url === rollcallsUrl ? response(url, { rollcalls: [activity] })
    : options.method === 'PUT' ? response(url, { status: 'on_call' }) : undefined;
  const login = f.learning.login();
  await authorize(f); await initialize(f);
  assert.equal(await login, true);
  const before = f.calls.length;
  const receipt = await f.learning.submitQr('83', '/scanner-jumper?p=4~%102b!3~++opaque%2B%2F%3D%2525%1F%1E%0A%E7%A0%81++');
  assert.deepEqual(receipt, { result: 'success', message: '签到成功' });
  assert.equal(f.calls.length, before + 1);
  const call = f.calls[before], { deviceId, ...body } = JSON.parse(call.options.body);
  assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/83/answer_qr_rollcall');
  assert.equal(call.options.method, 'PUT');
  assert.deepEqual(body, { data: '  opaque+/=%25~!\n码  ' });
  assert.match(deviceId, /^[0-9a-f-]{36}$/);
});

test('QR PUT preserves opaque data and only confirmed receipts settle the activity', async () => {
  const success = { result: 'success', message: '签到成功' };
  const ended = { result: 'ended', message: '签到已结束' };
  const expired = { result: 'failed', message: '二维码已过期，请重新扫描新码' };
  const unknown = { result: 'failed', message: '提交结果未知，请核实本人记录' };
  const rollcall = { id: 'qr/83', courseId: '3', method: 'qr', time: '', title: '测试扫码活动' };
  const opaque = '  opaque+/=%25\n码  ';
  for (const [status, body, expected] of [
    [200, { status: 'on_call' }, success], [200, { success: true }, unknown], [201, { status: 'on_call' }, unknown],
    [409, { error_code: 'rollcall_already_closed' }, ended], [409, { error_code: 'qr_code_expired' }, expired],
    [404, { error_code: 'not_found_qr_rollcall' }, unknown], [409, { errorCode: 'rollcall_already_closed', is_expired: true }, unknown],
    [200, { error_code: 'rollcall_already_closed' }, unknown], [503, { error_code: 'rollcall_already_closed' }, unknown],
    [200, '', unknown], [200, { status: 'absent' }, unknown], [503, { status: 'on_call' }, unknown],
  ]) {
    const f = await boundFixture(learningFixture({ rollcalls: [rollcall] }));
    await f.learning.restore();
    f.handler = async url => response(url, body, status);
    const receipt = await f.learning.submitQr(rollcall.id, JSON.stringify({ rollcallId: rollcall.id, data: opaque }));
    assert.deepEqual(receipt, expected);
    const call = f.calls[0], payload = JSON.parse(call.options.body);
    assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/qr%2F83/answer_qr_rollcall');
    assert.equal(call.options.method, 'PUT');
    assert.deepEqual(Object.keys(payload).sort(), ['data', 'deviceId']);
    assert.equal(payload.data, opaque);
    assert.match(payload.deviceId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(f.learning.getSnapshot().rollcalls, [rollcall]);
    f.learning.attendanceDismissed({ ids: [rollcall.id] }); await tick();
    const remaining = expected.result === 'failed' ? [rollcall] : [];
    assert.deepEqual(f.learning.getSnapshot().rollcalls, remaining);
    assert.deepEqual(selectedEntry(f).learning.rollcalls, remaining);
    assert.equal(f.calls.filter(item => item.options.method === 'PUT').length, 1); assert.equal(f.logs.length, 0);
  }
  for (const [kind, code] of [['401', 'AUTH_REQUIRED'], ['redirect', 'AUTH_REQUIRED'], ['html', 'AUTH_REQUIRED'], ['json', 'INVALID_RESPONSE']]) {
    const f = await boundFixture();
    f.handler = async url => kind === '401' ? response(url, {}, 401)
      : kind === 'redirect' ? redirect(url, casLogin)
      : kind === 'html' ? response(url, '<html>login</html>', 200, 'text/html') : response(url, '{broken');
    await assert.rejects(f.schoolDevice.submitQr('83', { opaque: [' x ', 7] }, recoveryAccount), { code });
    assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
  }
});
test('cancellation drains late login results; unreadable-cache cleanup survives reopen', async () => {
  const f = fixture(), gate = deferred();
  f.handler = async url => { if (url.endsWith('/token')) { await gate.promise; f.cookies.set('late', 'late-session'); return response(url, { access_token: 'late-token' }); } };
  const login = f.learning.login();
  await authorize(f);
  f.schoolBrowser.cancel(); await tick();
  assert.equal(f.calls[0].options.signal.aborted, true);
  assert.deepEqual(f.cookieCalls, ['clearAllStores']);
  gate.resolve(); assert.equal(await login, false);
  assert.equal(f.files.size, 0);
  assert.equal(f.schoolBrowser.getSnapshot(), null);
  assert.equal(f.calls.length, 1);
  for (const blockedFile of [null, cacheName]) {
    const broken = await boundFixture();
    broken.failClear = blockedFile === null;
    broken.failDelete = blockedFile;
    await assert.rejects(broken.schoolDevice.clear(), { code: 'CLEANUP_FAILED' });
    assert.ok(broken.runtimeRecords.some(([operation, result, , , code]) => operation === 'cache-clear' && result === 'failed' && code === 'CLEANUP_FAILED'));
    assert.equal(broken.files.get('school-logout'), 'pending');
    assert.equal(broken.cookieCalls.includes('clearAllStores'), true, 'file errors do not skip session removal');
    await assert.rejects(broken.schoolDevice.authenticate(), { code: 'CLEANUP_REQUIRED' });
    const reopened = fixture(broken.files);
    const loaded = await reopened.schoolDevice.load();
    assert.equal(loaded.learning, null);
    assert.equal(loaded.account, null);
    assert.equal(reopened.files.size, 0);
    assert.deepEqual(reopened.cookieCalls, ['clearAllStores']);
    assert.equal(reopened.cookies.size, 0);
  }
});
// Execute the Provider and page callbacks with native rendering/effects replaced.
function pages(f, { development = true, reminders = null } = {}) {
  const loadPage = (path, mocks, globals) => loadModule(path, mocks, { __DEV__: development, ...globals });
  let context, cursor = 0, pulses = 0, stateUpdates = 0;
  let effectIndex = 0;
  const providerEffects = [];

  const slots = [], navigations = [], alerts = [], focusEffects = [], effects = [];
  const todayEffects = [], todayFocusEffects = [], settingsFocusEffects = [], scheduleFocusEffects = [];
  const derivations = { timetable: 0, history: 0 };
  const schedule = { ...scheduleModule, schoolScheduleView(...args) {
    derivations.timetable++;
    return scheduleModule.schoolScheduleView(...args);
  } };
  const learningViews = { todoView, historyView(item) { derivations.history++; return historyView(item); } };
  const todoClock = { now: Date.now(), timers: new Set(), listeners: new Set(),
    emit(status) { for (const listener of this.listeners) listener(status); },
    get timer() { return [...this.timers].at(-1) ?? null; } };
  f.learningNow = () => todoClock.now;
  class TodoDate extends Date {
    constructor(...args) { super(...(args.length ? args : [todoClock.now])); }
    static now() { return todoClock.now; }
  }
  const react = { ...React, useEffect: effect => effects.push(effect), useMemo: factory => factory(), useCallback: callback => callback,

    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    useRef: value => slots[cursor++] ??= { current: value },
    useState(value) {
      const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(slot.value, value)) stateUpdates++;
        slot.value = value;
      }];
    },
  };
  const native = { Alert: { alert: message => alerts.push(message) }, Linking: { openSettings: async () => f.openApplicationSettings?.() }, AppState: { addEventListener(_event, listener) {
    todoClock.listeners.add(listener);
    return { remove() { todoClock.listeners.delete(listener); } };
  } }, Platform: { OS: 'android' }, View: 'View', Text: 'Text', ScrollView: 'ScrollView', Switch: 'Switch', TextInput: 'TextInput', Pressable: 'Pressable',
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
    StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 400, height: f.windowHeight ?? 800 }) };
  const learningContext = loadPage('../src/learning-context.tsx', {
    react: { ...react, useContext: () => context, useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps), useEffect(effect, deps) {
      const index = effectIndex++, previous = providerEffects[index];
      if (!previous || deps.some((value, position) => !Object.is(value, previous.deps[position]))) {
        const entry = { deps, cleanup: null };
        providerEffects[index] = entry;
        effects.push(() => {
          previous?.cleanup?.();
          entry.cleanup = effect();
          return entry.cleanup;
        });
      }
    } }, 'react-native': native, './learning-model': model,
    './demo': demo, './schedule': schedule, './learning': learningViews,
    './school-reminder-device': { schoolLearning: f.learning, schoolRemindersAvailable: reminders !== null, syncClassReminders: f.syncClassReminders ?? (async () => true), syncExamReminders: f.syncExamReminders ?? (async () => true),
      syncSchoolReminders: reminders?.sync ?? (async () => reminders),
      refreshAttendanceNotices: f.refreshAttendanceNotices ?? (async () => {}),
      setSchoolReminders: reminders?.set },
  }, { Date: TodoDate,
    setTimeout(callback, delay) {
      const timer = { delay, callback() { todoClock.timers.delete(timer); callback(); } };
      todoClock.timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { todoClock.timers.delete(timer); },
  });
  let scrollConfig, drag, nativeScroll, holdSpring = false;
  const shared = value => ({ get: () => value, set: next => { if (next?.pendingSpring !== true) value = next; } });
  const pageScroll = loadPage('../src/page-scroll.tsx', {
    react: { ...react, useContext: () => scrollConfig }, 'react-native': native, './learning-context': learningContext, './gestures': gestures,
    'react-native-reanimated': { __esModule: true, default: { View: 'View', ScrollView: 'ScrollView' },
      Easing: { bezier: () => null }, useSharedValue: shared, useAnimatedScrollHandler: handlers => { nativeScroll = handlers; return handlers; },
      useAnimatedStyle: factory => factory(), withSpring: value => holdSpring ? { pendingSpring: true } : value, withTiming: value => value },
    'react-native-gesture-handler': { GestureDetector: 'GestureDetector', useNativeGesture: () => ({}),
      usePanGesture: handlers => { drag = handlers; return handlers; }, useSimultaneousGestures: () => ({}) },
    'react-native-worklets': { scheduleOnRN: callback => callback() },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
  });
  let learningParams = {};
  const router = Object.fromEntries(['push', 'back', 'navigate', 'replace', 'dismissTo'].map(name => [name, value => {
    navigations.push([name, value]);
    if (name === 'navigate' && value?.pathname === '/learning') learningParams = value.params;
  }]));
  const haptics = loadPage('../src/haptics.ts', { 'react-native': native, 'expo-haptics': {
    AndroidHaptics: { Virtual_Key: 'virtual-key' },
    performAndroidHapticsAsync: async type => { assert.equal(type, 'virtual-key'); pulses++; },
    ImpactFeedbackStyle: { Light: 'light' }, impactAsync: async () => assert.fail('Android must use the system virtual-key pulse'),
  } });
  const pressGuard = loadPage('../src/press-guard.ts', { react, './gestures': gestures, './haptics': haptics });
  const ui = loadPage('../src/ui.tsx', {
    react, 'react-native': native, './learning-context': learningContext, 'expo-router': { router },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView', ScrollView: 'AnimatedScrollView' },
      useSharedValue: shared, useAnimatedStyle: factory => factory(), cancelAnimation() {}, withTiming: value => value,
      withRepeat: value => value, Easing: { linear: value => value } },
    '@expo/vector-icons': {}, 'expo-blur': { BlurView: 'BlurView' }, 'expo-linear-gradient': {},
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }, './press-guard': pressGuard,
    './page-scroll': pageScroll, './status-motion': {}, './haptics': haptics,
  });
  const todayCard = loadPage('../src/today-course-card.tsx', { 'react-native': native, './learning-context': learningContext, './learning-model': model, './ui': ui });
  const pageMocks = { react, 'react-native': native, 'expo-router': { router, useFocusEffect: callback => focusEffects.push(callback) }, '@/learning-context': learningContext,
    '@/learning-model': model, '@/schedule': schedule, '@/ui': ui,
    '@/today-course-card': todayCard, '@/learning': learningModule };
  function memo(factory, deps) {
    const index = cursor++, slot = slots[index];
    if (!slot || deps.some((value, position) => !Object.is(value, slot.deps[position]))) {
      slots[index] = { deps, value: factory() };
    }
    return slots[index].value;
  }
  const today = loadPage('../app/(tabs)/index.tsx', { ...pageMocks,
    react: { ...react, useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps),
      useEffect: (effect, deps) => memo(() => todayEffects.push(effect), deps) },
    'expo-router': { router, useFocusEffect: callback => todayFocusEffects.push(callback) },
  });
  function renderToday() {
    cursor = 50; todayFocusEffects.length = 0;
    const page = today.default();
    todayEffects.splice(0).forEach(effect => effect());
    return page;
  }
  const profilePage = loadPage('../app/(tabs)/profile.tsx', pageMocks);
  function renderProfile() { cursor = 120; return profilePage.default(); }
  const labPage = loadPage('../app/lab.tsx', { ...pageMocks, '@/haptics': haptics, '@/style-options': styleOptions,
    '@/test-reminders': { sendTestReminder: f.sendTestReminder ?? (async () => true) }, '@/version-update-view': { VersionUpdateDebugRow: 'VersionUpdateDebugRow' } });
  const aboutPage = loadPage('../app/about.tsx', { ...pageMocks, '@/haptics': haptics, '@/version-update-view': { VersionUpdateSettings: () => null } });
  const historyPage = loadPage('../app/history.tsx', { ...pageMocks, react: { ...react, useMemo: memo },
    '@/learning': learningViews, '@/swipe-pages': { SwipePages: 'SwipePages' } });
  let accountsFocused = true, accountsMode;
  const accountsPage = loadPage('../app/accounts.tsx', { ...pageMocks, 'expo-router': { router, useNavigation: () => ({ isFocused: () => accountsFocused }), useLocalSearchParams: () => ({ mode: accountsMode }) } });
  const classSettings = loadPage('../src/class-reminder-settings.tsx', { react, 'react-native': native,
    './learning-context': learningContext, './haptics': haptics, './school-reminder-device': { syncClassReminders: async () => true }, './ui': ui });
  const homeworkLimit = loadPage('../src/homework-limit.tsx', pageMocks);
  const settingsPage = loadPage('../app/settings.tsx', { ...pageMocks, '@/homework-limit': homeworkLimit,
    'expo-router': { router, useFocusEffect: callback => settingsFocusEffects.push(callback) },
    '@/haptics': haptics, '@/class-reminder-settings': classSettings,
    '@/school-reminder-device': { isBatteryOptimizationExempt: () => f.batteryExempt === true },
  });
  const examsPage = loadPage('../app/exams.tsx', pageMocks);
  const learningMocks = { react, 'react-native': native, 'expo-router': { router }, './learning-context': learningContext,
    './learning-model': model, './ui': ui };
  const courseList = loadPage('../src/course-list.tsx', learningMocks);
  const learningPage = loadPage('../app/(tabs)/learning.tsx', { ...pageMocks,
    'expo-router': { useLocalSearchParams: () => learningParams, useNavigation: () => ({
      setParams: params => { learningParams = { ...learningParams, ...params }; },
    }) },
    '@/course-list': courseList, '@/swipe-pages': { SwipePages: 'SwipePages' } });
  const styleSheet = loadPage('../src/style-sheet.tsx', {
    ...learningMocks, './course-list': courseList, './style-options': styleOptions,
  });
  function renderLearning() { cursor = 180; return learningPage.default(); }
  const params = { id: '3' };
  const courseDetail = loadPage('../app/course.tsx', { ...pageMocks,
    'expo-router': { router, useLocalSearchParams: () => params } });
  const todoDetails = loadPage('../app/todo.tsx', { ...pageMocks, react, 'expo-file-system': { Directory: { pickDirectoryAsync: async () => f.todoDirectory } }, '@/school-reminder-device': { schoolLearning: f.learning }, '@/learning': learningModule,
    'expo-router': { useLocalSearchParams: () => params } });
  const schedulePage = loadPage('../app/(tabs)/schedule.tsx', { ...pageMocks, react,
    'expo-router': { router, useFocusEffect: callback => scheduleFocusEffects.push(callback) }, '@/swipe-pages': { SwipePages: 'SwipePages' } });
  function renderSchedule() { scheduleFocusEffects.length = 0; return schedulePage.default(); }
  const conflictsPage = loadPage('../app/conflicts.tsx', { ...pageMocks, 'expo-router': { router, useLocalSearchParams: () => params } });
  function expand(node) {
    if (!React.isValidElement(node)) return node;
    if (typeof node.type === 'function' && !Object.values(ui).includes(node.type)) return expand(node.type(node.props));
    return React.cloneElement(node, undefined, ...React.Children.toArray(node.props.children).map(expand));
  }
  const find = (root, predicate) => findElement(root, node => predicate(node.props, node));
  function screen(page) {
    const root = page === 'today' ? renderToday() : page === 'schedule' ? renderSchedule()
      : page === 'learning' ? renderLearning() : renderProfile();
    return root.type(root.props);
  }
  return {
    navigations, alerts, find, expand, todoClock, derivations,
    get pulses() { return pulses; },
    get stateUpdates() { return stateUpdates; },
    focusToday() { const cleanups = todayFocusEffects.map(effect => effect()); return () => cleanups.forEach(cleanup => cleanup?.()); },
    historyPage() { cursor = 30; return historyPage.default(); },
    accountsPage(focused = true, mode) { cursor = 140; accountsFocused = focused; accountsMode = mode; return accountsPage.default(); },
    about: () => aboutPage.default(),
    focusHistory() { focusEffects.at(-1)?.(); },
    pageTree(screen) { return screen.type(screen.props); },
    historyContents(index) { cursor = 30; const screen = historyPage.default(); const swipe = find(screen, props => props?.max === 1); const block = swipe.props.children(index); return block.type(block.props); },
    pull(config, distance = 200, canceled = false, { startOffset = 0, endOffset = startOffset, springPending = false } = {}) {
      scrollConfig = config; pageScroll.PageScroll({ children: null }); if (!drag.enabled) return false;
      holdSpring = springPending;
      nativeScroll.onScroll({ contentOffset: { y: startOffset } });
      drag.onBegin(); drag.onUpdate({ translationY: distance });
      nativeScroll.onScroll({ contentOffset: { y: endOffset } });
      drag.onDeactivate({ canceled }); drag.onFinalize();
      holdSpring = false;
      return true;
    },
    runStartupEffects: () => effects.splice(0).map(effect => effect()),
    pullToRefresh(page, distance, canceled) { return this.pull(find(screen(page), props => props?.value?.pull && props.value.rotation).props.value, distance, canceled); },
    learningPage: renderLearning,
    homeworkSheet() {
      cursor = 110;
      return expand(loadPage('../app/homework-limit.tsx', { ...pageMocks, '@/homework-limit': homeworkLimit }).default());
    },
    settings() { cursor = 100; settingsFocusEffects.length = 0; return settingsPage.default(); },
    focusSettings() { const cleanups = settingsFocusEffects.map(effect => effect()); return () => cleanups.forEach(cleanup => cleanup?.()); },
    examsPage: () => examsPage.default(),
    profile: renderProfile,
    tabBar(navigateToTab, defaultPrevented = false) {
      const Tabs = Object.assign(() => null, { Screen: 'Screen' });
      const layout = loadPage('../app/(tabs)/_layout.tsx', { ...pageMocks, 'expo-router': { Tabs }, '@/haptics': haptics,
        'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) } }).default();
      return layout.props.tabBar({ state: { index: 0, routes: ['index', 'schedule', 'learning', 'profile'].map(name => ({ name, key: name })) },
        emitter: { emit: () => ({ defaultPrevented }) }, navigateToTab });
    },
    stylePage(route) {
      const page = loadPage(`../app/${route}.tsx`, {
        '@/style-sheet': styleSheet,
      });
      return expand(page.default());
    },
    lab() { cursor = 160; return labPage.default(); },
    courseList: (preview = false) => courseList.CourseList({ preview }),
    courseDetail: (id, session, week) => { Object.assign(params, { id, session, week }); return courseDetail.default(); },
    todoDetail: (id, accountId) => { cursor = 70; Object.assign(params, { id, accountId }); return todoDetails.default(); },
    today: () => renderToday(),
    schedulePage: renderSchedule,
    focusSchedule() { const cleanups = scheduleFocusEffects.map(effect => effect()); return () => cleanups.forEach(cleanup => cleanup?.()); },
    weekGrid: week => { const page = renderSchedule(); const pager = find(page, props => typeof props?.children === 'function'); return expand(pager.props.children(week)); },
    conflicts: (session, week) => { Object.assign(params, { session, week }); return conflictsPage.default(); },
    render() { cursor = 0; effectIndex = 0; context = learningContext.LearningProvider({ children: null }).props.value; return context; },
    loginButton(page) {
      if (context.data.account) {
        const name = page === 'lnt' ? 'learning' : page === 'jw' ? 'schedule' : page;
        const notice = find(screen(name), (_, node) => node.type === ui.SchoolLoginNotice);
        return notice?.type(notice.props);
      }
      const tree = page === 'today' ? renderToday() : page === 'profile' ? renderProfile()
        : ui.ResourceBlock({ resource: page, children: null, emptyTitle: '暂无数据' });
      return find(tree, props => props?.label === '学校统一登录' || props?.action === '学校统一登录');
    },
    refreshButton(page = 'today') { return find(screen(page), props => props?.label?.includes('同步')); },
    attendanceEntry(title) {
      return find(renderToday(), props => props?.label?.startsWith(title + '，') && props.label.endsWith('去签到'));
    },
  };
}

test('home content navigation, settings switches and valid pulls each vibrate once', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f, { reminders: { set: enabled => f.learning.setSettings({ reminders: enabled }) } });
  app.render();
  for (const action of ['全部课表', '查看全部']) {
    const section = app.find(app.today(), props => props?.action === action);
    const tap = app.find(section.type(section.props), props => props?.label === action);
    const before = app.pulses;
    tap.type(tap.props).props.onPress();
    assert.equal(app.pulses, before + 1);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations)), [['navigate', '/schedule'], ['navigate', { pathname: '/learning', params: { section: 'homework' } }]]);
  const before = app.pulses;
  app.pullToRefresh('today', 80);
  app.pullToRefresh('today', 200, true);
  app.refreshButton('today').props.onPress();
  assert.equal(app.pulses, before, 'short, canceled and toolbar refreshes keep original feedback');
  assert.equal(app.pullToRefresh('profile'), false);
  assert.equal(app.pullToRefresh('schedule'), false);
  assert.equal(app.refreshButton('profile'), undefined);
  assert.equal(app.refreshButton('schedule'), undefined);
  app.pullToRefresh('today');
  assert.equal(app.pulses, before + 1);
  for (const title of ['签到提醒', '刷新课表', '课表显示周末']) {
    const row = app.find(app.settings(), props => props?.title === title);
    const count = app.pulses;
    row.props.trailing.props.onValueChange(!row.props.trailing.props.value);
    assert.equal(app.pulses, count + 1, title);
  }
});

test('only the current pull at the top can refresh and vibrate before the previous spring settles', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const tree = app.pageTree(app.today());
  const config = app.find(tree, props => props?.value?.pull && props.value.rotation).props.value;
  app.pull(config, 200, true, { springPending: true });
  assert.equal(config.pull.get(), 96, 'the canceled gesture is still animating');
  app.pull(config, 20, false, { startOffset: 30 });
  assert.equal(app.pulses, 0);
  app.pull(config, 200, false, { endOffset: 30 });
  assert.equal(app.pulses, 0, 'leaving the top before release is not a refresh');
  app.pull(config);
  assert.equal(app.pulses, 1);
});

test('account rows disable during selection and a late completion cannot navigate away from another page', async () => {
  const app = pages(fixture());
  const context = app.render();
  context.data = { ...context.data, accounts: [recoveryAccount, { ...recoveryAccount, lntId: 43, name: 'Other account' }], account: recoveryAccount };
  let selections = 0;
  let selected = deferred();
  context.selectAccount = id => { assert.equal(id, 43); selections++; return selected.promise; };
  const row = focused => {
    const screen = app.accountsPage(focused);
    const item = app.find(screen, props => props?.title === 'Other account');
    const tap = item.type(item.props);
    return tap.type(tap.props);
  };
  row(true).props.onPress();
  const pending = row(true);
  assert.equal(pending.props.disabled, true);
  assert.equal(pending.props.accessibilityState.disabled, true);
  if (!pending.props.disabled) pending.props.onPress();
  assert.equal(selections, 1);
  assert.equal(app.pulses, 1);
  row(false); selected.resolve(true); await tick();
  assert.deepEqual(app.navigations, []);
  selected = deferred(); row(true).props.onPress(); selected.resolve(true); await tick();
  assert.equal(selections, 2);
  assert.equal(app.pulses, 2);
  assert.deepEqual(app.navigations, [['dismissTo', '/']]);
});

test('history empty-day view all navigates with exactly one pulse', async () => {
  const f = await boundFixture(learningFixture());
  await f.learning.restore();
  const yesterday = new Date(Date.now() - 86_400_000);
  f.handler = async url => /\/course\/3\/student\/42\/rollcalls/.test(url) ? response(url, { rollcalls: [
    { rollcall_id: 11, rollcall_time: model.historyDate(yesterday) + 'T04:00:00Z', title: 'Previous class', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
  ] }) : undefined;
  assert.equal(await f.learning.refreshHistory(), true);
  const app = pages(f); app.render();
  const card = app.find(app.historyContents(0), props => props?.action === '查看全部');
  assert.ok(card);
  const button = app.find(card.type(card.props), props => props?.label === '查看全部');
  const tap = button.type(button.props);
  tap.type(tap.props).props.onPress();
  assert.equal(app.pulses, 1);
  assert.equal(app.find(app.historyPage(), props => props?.max === 1).props.index, 1);
  assert.ok(app.find(app.historyContents(1), props => props?.children === course.name));
});

test('offline home and learning open the same account-scoped todo with one pulse each', async () => {
  const cachedTodo = { ...todo, end_time: '2026-12-31T16:05:00Z', is_locked: true };
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture({ todos: [cachedTodo] }))]]));
  await f.learning.restore();
  const app = pages(f), context = app.render();
  assert.equal(context.data.authenticated, false);
  const learningPager = app.find(app.learningPage(), props => typeof props?.children === 'function');
  const expected = { pathname: '/todo', params: { id: 'homework:3:7', accountId: String(context.data.account.lntId) } };
  for (const page of [app.today(), learningPager.props.children(0)]) {
    const row = app.find(page, props => props?.todo?.id === expected.params.id);
    assert.ok(row);
    const tap = row.type(row.props);
    assert.ok(app.find(tap, props => Array.isArray(props?.children) && props.children[0] === '课程' && props.children[1] === ' ' + context.todos[0].deadline));
    const before = app.pulses;
    tap.type(tap.props).props.onPress();
    assert.equal(app.pulses, before + 1);
    assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', expected]);
  }
  const detail = JSON.stringify(app.todoDetail(expected.params.id, expected.params.accountId));
  for (const text of ['学校返回的作业', '课程', '2027年1月1日 0:05', '正文', '附件', '暂不可用']) assert.ok(detail.includes(text), text);
  assert.doesNotMatch(detail, /锁定/);
  assert.ok(detail.indexOf('附件') < detail.indexOf('正文'));
  assert.match(JSON.stringify(app.todoDetail(expected.params.id, '999')), /这项作业当前不可用/);
  const previewRow = app.find(app.stylePage('list-styles'), props => props?.todo);
  assert.equal(previewRow.type(previewRow.props).props.onPress, undefined);
  assert.equal(f.calls.length, 0);
});

test('saving homework attachments checks size and cleans only newly created files on write failure', async () => {
  const upload = { reference_id: 11, name: '作业.pdf', size: 3, type: 'document', allow_download: true, status: 'ready' };
  const f = await boundFixture(learningFixture({ todos: [{ ...todo, detail: { description: '<img src="image">', uploads: [upload] } }] }));
  await f.learning.restore();
  const files = new Map([['其他.pdf', 'existing']]);
  let failWrite = true;
  f.todoDirectory = {
    list: () => [...files.keys()].map(name => ({ name })),
    createFile(name) {
      files.set(name, '');
      return { async write(bytes) { files.set(name, bytes[0]); if (failWrite) throw Error('DISK'); files.set(name, Array.from(bytes)); },
        delete() { files.delete(name); } };
    },
  };
  let payload = 'ab';
  f.handler = async url => url.endsWith('/api/uploads/reference/11/blob') ? response(url, payload, 200, 'application/octet-stream') : undefined;
  const app = pages(f); app.render();
  const render = () => app.todoDetail('homework:3:7', String(recoveryAccount.lntId));
  assert.match(JSON.stringify(render()), /\[图片\]/);
  async function save(message) {
    const button = app.find(render(), props => props?.accessibilityRole === 'button');
    assert.equal(button.props.disabled, false);
    button.props.onPress(); await tick();
    assert.match(JSON.stringify(render()), new RegExp(message));
  }
  await save('附件未保存');
  assert.deepEqual([...files], [['其他.pdf', 'existing']]);
  payload = 'abc';
  await save('附件未保存');
  assert.deepEqual([...files], [['其他.pdf', 'existing']]);
  failWrite = false;
  await save('附件已保存');
  assert.deepEqual(files.get(upload.name), [97, 98, 99]);
  await save('附件未保存');
  assert.deepEqual(files.get(upload.name), [97, 98, 99]);
});

test('cached home without a school session does not accept pull feedback', async () => {
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture())]]));
  await f.learning.restore();
  const app = pages(f), context = app.render();
  assert.equal(context.data.account?.lntId, recoveryAccount.lntId);
  assert.equal(context.data.authenticated, false);
  for (const page of ['today', 'schedule', 'learning', 'profile']) assert.equal(app.pullToRefresh(page), false);
  const scroll = app.find(app.pageTree(app.historyPage()), props => props?.value?.refresh).props.value;
  assert.equal(app.pull(scroll), false);
  assert.equal(app.pulses, 0);
  assert.equal(context.todos.length, 1);
  assert.deepEqual(f.calls, []);
});

test('account sheets fit content and keep scrolling bounded for different account counts and windows', async () => {
  for (const loggedIn of [false, true]) {
    const f = loggedIn ? await boundFixture() : fixture(); await f.learning.restore();
    const app = pages(f); app.render();
    for (const mode of [undefined, 'logout']) {
      const sheet = app.accountsPage(true, mode);
      assert.equal(sheet.props.height, 'auto');
      assert.equal(!!app.find(sheet, props => props?.title === recoveryAccount.name), loggedIn);
      const tree = sheet.type(sheet.props);
      const panel = app.find(tree, props => props?.accessibilityViewIsModal);
      assert.equal(panel.props.style.height, undefined);
      assert.equal(panel.props.style.maxHeight, 620);
      const scroll = app.find(panel, (_, node) => node.type === 'AnimatedScrollView');
      assert.equal(scroll.props.style.flexGrow, 0);
      assert.equal(scroll.props.style.flexShrink, 1);
      assert.ok(app.find(scroll, props => props?.label === (mode === 'logout' ? '确定' : '新增账号')));
      assert.equal(tree.props.style.height, undefined);
      assert.equal(tree.props.style.paddingBottom, 8);
    }
    f.windowHeight = 500;
    const sheet = app.accountsPage();
    const shortPanel = app.find(sheet.type(sheet.props), props => props?.accessibilityViewIsModal);
    assert.equal(shortPanel.props.style.maxHeight, 492);
    const fixedPanel = app.find(sheet.type({ ...sheet.props, height: 380 }), props => props?.accessibilityViewIsModal);
    assert.equal(fixedPanel.props.style.height, 380);
    assert.equal(fixedPanel.props.style.maxHeight, undefined);
  }
});

test('notification settings show background permission guidance until the battery exemption is granted', async () => {
  const f = fixture();
  await f.learning.restore();
  let opened = 0, syncs = 0, attendanceChecks = 0;
  f.refreshAttendanceNotices = async () => { attendanceChecks++; };
  f.openApplicationSettings = () => { opened++; };
  f.syncExamReminders = f.syncClassReminders = async () => { syncs++; return true; };
  const app = pages(f, { reminders: { set: enabled => f.learning.setSettings({ reminders: enabled }) } });
  app.render(); app.runStartupEffects(); await tick(); app.render(); app.runStartupEffects();
  const setting = () => app.find(app.settings(), props => props?.title === '签到提醒').props.trailing;
  const details = () => app.find(app.settings(), props => props?.action === '打开系统设置');
  assert.equal(setting().props.value, false);
  const rows = React.Children.toArray(app.settings().props.children);
  assert.equal(rows[0].props.children, '通知');
  assert.equal(rows[1].props.action, '打开系统设置');
  assert.equal(React.Children.toArray(rows[2].props.children)[0].props.title, '签到提醒');
  assert.equal(rows[3].props.children, '通用');
  assert.equal(React.Children.toArray(rows[4].props.children)[0].props.title, '刷新课表');
  assert.match(String(details()?.props.children), /允许自启动/);
  assert.match(String(details()?.props.children), /省电策略设为无限制/);
  await details().props.onPress();
  assert.equal(opened, 1);
  setting().props.onValueChange(true);
  await tick();
  app.render();
  assert.equal(setting().props.value, true);
  assert.ok(details());
  setting().props.onValueChange(false);
  await tick();
  app.render();
  assert.equal(setting().props.value, false);
  assert.ok(details());
  const reminderListeners = [...app.todoClock.listeners];
  assert.equal(reminderListeners.length, 1);
  const unfocus = app.focusSettings();
  assert.equal(app.todoClock.listeners.size, 2);
  f.batteryExempt = true;
  app.todoClock.emit('background');
  assert.ok(details());
  app.todoClock.emit('active');
  assert.equal(attendanceChecks, 1);
  assert.equal(details(), undefined);
  setting().props.onValueChange(true);
  await tick(); app.render();
  assert.equal(setting().props.value, true);
  assert.equal(details(), undefined);
  f.batteryExempt = false;
  app.todoClock.emit('active');
  assert.ok(details());
  unfocus();
  assert.deepEqual([...app.todoClock.listeners], reminderListeners);
  const previousSyncs = syncs;
  app.todoClock.emit('active');
  assert.equal(syncs, previousSyncs + 2, 'exam and class reminders still sync after leaving settings');
  assert.equal(attendanceChecks, 3, 'foreground attendance checks share the reminder listener');
  f.batteryExempt = true;
  app.settings();
  const leave = app.focusSettings();
  assert.equal(details(), undefined);
  leave();
  const reopened = pages(f);
  reopened.render();
  assert.equal(reopened.find(reopened.settings(), props => props?.action === '打开系统设置'), undefined);
});


test('the reminder toggle owns its sync without a second Provider effect', async () => {
  const f = fixture();
  await f.learning.restore();
  let syncs = 0;
  const sync = async () => { syncs++; return true; };
  const app = pages(f, { reminders: { sync, set: async enabled => {
    if (!await f.learning.setSettings({ reminders: enabled })) return false;
    return sync();
  } } });
  const context = app.render(); app.runStartupEffects(); await tick();
  assert.equal(syncs, 1);
  assert.equal(await context.changeSchoolReminders(true), true);
  app.render(); app.runStartupEffects(); await tick();
  assert.equal(syncs, 2);
  assert.equal(f.learning.getSnapshot().reminders, true);
});

test('course cards and bottom-tab changes vibrate once; style choices retain their original feedback', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const card = app.find(app.courseList(), props => props?.label === '查看课程：学校课程');
  card.type(card.props).props.onPress();
  assert.equal(app.pulses, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/course', params: { id: '3' } }]);
  const tabs = [];
  const bar = app.tabBar(key => tabs.push(key));
  for (const label of ['今日', '课表', '学习', '我的']) {
    const tab = app.find(bar, props => props?.label === label);
    const before = app.pulses;
    tab.type(tab.props).props.onPress();
    assert.equal(app.pulses, before + (label === '今日' ? 0 : 1), label);
  }
  assert.deepEqual(tabs, ['schedule', 'learning', 'profile']);
  const before = app.pulses;
  const blockedBar = app.tabBar(key => tabs.push(key), true);
  const blockedTab = app.find(blockedBar, props => props?.label === '课表');
  blockedTab.type(blockedTab.props).props.onPress();
  assert.equal(app.pulses, before);
  assert.deepEqual(tabs, ['schedule', 'learning', 'profile']);
  assert.ok(app.find(app.stylePage('debug-choice'), props => props?.children === '请先开启开发者模式。'));
  await app.render().setSettings({ developerModeUnlocked: true, developerMode: true }); app.render();
  for (const [page, heading, title, field, value] of [
    ['debug-choice', '账号卡片', '原版 · 学号在上', 'accountCardStyle', 'original'],
    ['course-styles', '课程样式', '双列卡片', 'courseStyle', 'grid'],
    ['conflict-styles', '冲突课程样式', '重叠', 'conflictStyle', 'stack'],
    ['list-styles', '作业样式', '独立浅底', 'listStyle', 'soft'],
  ]) {
    const row = () => app.find(app.lab(), props => props?.title === heading);
    row().props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['push', '/' + page]);
    const sheet = app.stylePage(page);
    assert.equal(sheet.props.title, heading);
    const choice = app.find(sheet, props => props?.title === title);
    assert.equal(choice.props.selected, false);
    const tap = choice.type(choice.props);
    tap.type(tap.props).props.onPress();
    assert.equal(app.pulses, before, title);
    await tick();
    assert.equal(app.render().data[field], value);
    assert.equal(row().props.value, title);
    assert.ok(app.find(app.stylePage(page), props => props?.title === title).props.selected);
  }
  for (const [page, label, target] of [
    ['debug-choice', '查看效果', '/profile'], ['conflict-styles', '查看课表', '/schedule'],
  ]) {
    app.find(app.stylePage(page), props => props?.label === label).props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['dismissTo', target]);
  }
});

test('every login button opens the WebView directly; cancellation stays on the caller and refresh recovers first data failures', async () => {
  for (const [page, failure] of [['today', 'semesters'], ['profile', 'todos'], ['lnt', 'save'], ['jw', 'todos']]) {
    const f = fixture(), app = pages(f); app.render();
    const cancelled = app.loginButton(page).props.onPress(); await tick();
    assert.equal(f.schoolBrowser.getSnapshot().kind, 'authorize');
    f.schoolBrowser.cancel(); assert.equal(await cancelled, false);
    assert.equal(app.render().data.account, null);
    assert.deepEqual(app.navigations, []);
    if (failure === 'save') f.beforeMove = () => { f.failMove = f.cacheMoves.length > 0; };
    else f.handler = async url => url.includes('/' + failure) ? response(url, {}, 503) : undefined;
    const login = app.loginButton(page).props.onPress();
    await authorize(f); await initialize(f);
    if (failure === 'save') {
      assert.equal(await login, false);
      assert.equal(app.render().data.account, null);
      f.beforeMove = null; f.failMove = false;
      const retry = app.loginButton(page).props.onPress();
      await authorize(f); await initialize(f);
      assert.equal(await retry, true);
      continue;
    }
    assert.equal(await login, true);
    const failed = app.render();

    assert.deepEqual({ ...failed.data.account }, recoveryAccount); assert.equal(failed.data.authenticated, true);
    assert.equal(app.loginButton('profile'), undefined);
    assert.equal(f.schoolBrowser.getSnapshot(), null);
    const refresh = app.refreshButton(); assert.ok(refresh); assert.equal(refresh.props.disabled, false);
    f.handler = null; f.beforeMove = null; f.failMove = false;
    refresh.props.onPress(); await tick();
    assert.equal(app.render().data.account.studentNumber, '001234');
    assert.equal(f.calls.filter(call => call.url.includes('/api/login')).length, 1, 'refresh does not authenticate again');
    assert.deepEqual(app.navigations, page === 'today' ? [] : [['dismissTo', '/']]);
    assert.equal(await f.learning.logout(), true); assert.equal(app.render().data.account, null);
  }
  assert.equal(existsSync(new URL('../app/login.tsx', import.meta.url)), false);
  assert.doesNotMatch(readFileSync(new URL('../app/_layout.tsx', import.meta.url), 'utf8'), /name="login"/);
});


test('the real homepage refresh renders separate school activities and opens each exact id without fixture course lookup', async () => {
  const f = await boundFixture(learningFixture({ todos: [] })), app = pages(f);
  await f.learning.restore(); app.render();
  f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [
    { rollcall_id: 81, course_id: 301, course_title: '学校数字码活动', is_number: true },
    { rollcall_id: 82, course_id: 301, course_title: '学校二维码活动' },
    { rollcall_id: 83, course_id: 302, course_name: '学校定位活动', is_radar: true },
  ] }) : url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  app.refreshButton().props.onPress(); await tick();
  const context = app.render();
  assert.equal(context.data.rollcalls.length, 3);
  for (const [title, id] of [['学校数字码活动', '81'], ['学校二维码活动', '82'], ['学校定位活动', '83']]) {
    const entry = app.attendanceEntry(title); assert.ok(entry);
    entry.props.onPress();
    assert.equal(app.navigations.at(-1)[1].pathname, '/attendance');
    assert.equal(app.navigations.at(-1)[1].params.id, id);
  }
});

function browserHost(f) {
  const disposed = [], effects = [];
  const pageRef = { stopLoading: () => disposed.push('stop'), clearHistory: () => disposed.push('history'),
    clearFormData: () => disposed.push('form'), clearCache: () => disposed.push('cache') };
  const host = loadModule('../src/school-browser-view.tsx', {
    react: { ...React, useRef: value => ({ current: value === null ? pageRef : value }),
      useLayoutEffect: effect => effects.push(effect()), useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
    'react-native': { Modal: 'Modal', View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' },
    'react-native-webview': { __esModule: true, default: 'WebView' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    './school-device': f, './school-browser': browserModule, './runtime-logger': f.runtimeLogger,
  }, { console: f.console });
  return { ...host, disposed, detach: () => effects.splice(0).forEach(dispose => dispose()) };
}

test('school login shows native progress during the first timetable request and finishes without a browser', async () => {
  const f = fixture(), host = browserHost(f), gate = deferred();
  f.handler = async url => url.endsWith('queryXspkjg.do') ? gate.promise : undefined;
  const login = f.learning.login();
  await authorize(f); await initialize(f); await tick();
  assert.equal(f.schoolBrowser.getSnapshot(), null);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().loggingIn, true);
  const modal = host.SchoolBrowserHost({ loginProgress: f.learning.getSnapshot().loginProgress });
  assert.equal(modal.type, 'Modal');
  assert.ok(!modal.props.children.props.request);
  gate.resolve(response('https://jw.xmu.edu.cn' + timetablePaths[2], { success: true, pkjgList: [] }));
  assert.equal(await login, true);
  assert.equal(f.learning.getSnapshot().loggingIn, false);
  assert.ok(f.learning.getSnapshot().schedule);
  assert.equal(host.SchoolBrowserHost(), null);
});

test('manual login preparation can be cancelled before the school page opens', async () => {
  const f = fixture(), host = browserHost(f);
  f.prepareGate = deferred();
  const login = f.learning.login(); await tick();
  assert.equal(f.schoolBrowser.getSnapshot().kind, 'pending');
  const modal = host.SchoolBrowserHost({ loginProgress: f.learning.getSnapshot().loginProgress });
  assert.equal(modal.type, 'Modal');
  modal.props.onRequestClose();
  f.prepareGate.resolve();
  assert.equal(await login, false);
  assert.equal(f.schoolBrowser.getSnapshot(), null);
  assert.equal(f.learning.getSnapshot().loginProgress, null);
  assert.deepEqual(f.calls, []);
  assert.equal(f.files.size, 0);
});

test('cancelling during token exchange or cookie capture cannot reopen the modal or publish late data', async () => {
  const f = fixture(), gate = deferred();
  f.handler = async url => { if (url.endsWith('/token')) await gate.promise; };
  const login = f.learning.login(); await authorize(f);
  assert.equal(f.schoolBrowser.getSnapshot()?.kind, 'pending');
  f.schoolBrowser.cancel();
  assert.equal(f.schoolBrowser.getSnapshot(), null);
  assert.equal(f.calls[0].options.signal.aborted, true);
  gate.resolve(); assert.equal(await login, false);
  assert.match(f.learning.getSnapshot().message, /已取消/);
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.equal(f.calls.length, 1); assert.equal(f.files.size, 0);
  assert.equal(f.schoolBrowser.getSnapshot(), null);

  for (const failCapture of [false, true]) {
    const capturing = fixture(); capturing.captureGate = deferred(); capturing.failCapture = failCapture;
    const finishing = capturing.learning.login(); await authorize(capturing); await initialize(capturing);
    assert.equal(capturing.calls.length, 1);
    capturing.schoolBrowser.cancel(); capturing.captureGate.resolve();
    assert.equal(await finishing, false);
    assert.equal(capturing.learning.getSnapshot().authenticated, false);
    assert.equal(capturing.learning.getSnapshot().message, '已取消学校登录');
    assert.equal(capturing.calls.length, 1);
    assert.equal(capturing.files.size, 0);
    assert.equal(capturing.schoolBrowser.getSnapshot(), null);
    assert.equal(capturing.logs.some(([, tag]) => tag === '[school-login]'), false);
  }
});

test('cancelling manual verification preserves the previous session on restart', async () => {
  const f = await boundFixture(), verification = deferred();
  const previous = f.files.get(cacheName);
  f.handler = async url => { if (url.endsWith('/profile')) await verification.promise; };
  const login = f.learning.login();
  await authorize(f); await initialize(f);
  assert.equal(f.calls.at(-1).url, lntRoot + 'api/profile');
  f.schoolBrowser.cancel();
  verification.resolve();
  assert.equal(await login, false);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.deepEqual(JSON.parse(JSON.stringify(f.learning.getSnapshot().account)), recoveryAccount);
  assert.deepEqual(f.cacheMoves, []);
  assert.equal(f.files.get(cacheName), previous);
  const reopened = fixture(f.files);
  assert.deepEqual(JSON.parse(JSON.stringify((await reopened.schoolDevice.load()).account)), recoveryAccount);
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /lnt_session=web-lnt/);
});

test('Android Back cancels login staging but waits for a dispatched replacement to settle', async () => {
  for (const [phase, failMove] of [['writeGate', false], ['moveGate', false], ['moveGate', true]]) {
    const f = await boundFixture(), gate = deferred();
    const host = browserHost(f);
    const previous = f.files.get(cacheName);
    const committing = phase === 'moveGate';
    const succeeds = committing && !failMove;
    f[phase] = gate;
    f.failMove = failMove;
    const login = f.learning.login();
    await authorize(f); await initialize(f);
    try {
      const modal = host.SchoolBrowserHost();
      assert.equal(modal.type, 'Modal');
      assert.equal(f.files.has('school-learning.tmp'), committing);
      assert.equal(f.files.get(cacheName), previous);
      modal.props.onRequestClose();
      assert.equal(host.SchoolBrowserHost()?.type ?? null, committing ? modal.type : null);
      assert.equal(f.learning.getSnapshot().authenticated, true);
      assert.deepEqual(JSON.parse(JSON.stringify(f.learning.getSnapshot().account)), recoveryAccount);
    } finally { gate.resolve(); }
    assert.equal(await login, succeeds);
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.deepEqual(f.cacheMoves, succeeds ? [cacheName, cacheName] : []);
    if (!succeeds) assert.equal(f.files.get(cacheName), previous);
    if (failMove) assert.equal(f.logs.find(([, tag]) => tag === '[school-login]')?.[2].code, 'COOKIE_STORAGE');
    assert.equal(host.SchoolBrowserHost(), null);
    assert.equal(f.files.has('school-learning.tmp'), false);
    const reopened = fixture(f.files);
    await reopened.schoolDevice.load();
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(requestCookie(reopened.calls[0]), `lnt_session=${succeeds ? 'manual-lnt' : 'web-lnt'}`);
  }
});

test('mounted login WebView restricts navigation, clears its instance, and keeps the modal until completion', async () => {
  const f = fixture(), host = browserHost(f);
  const auth = f.schoolBrowser.authenticate(authorization);
  const modal = host.SchoolBrowserHost(), component = modal.props.children, web = component.type(component.props);
  assert.equal(web.props.source.uri, authorization);
  assert.equal(web.props.userAgent, undefined);
  assert.equal(web.props.cacheEnabled, false);
  assert.equal(web.props.sharedCookiesEnabled, true);
  assert.equal(web.props.webviewDebuggingEnabled, false);
  assert.equal(web.props.startInLoadingState, true);
  const loadingComponent = web.props.renderLoading(), loading = loadingComponent.type(loadingComponent.props);
  assert.equal(loading.props.children[1].props.children, '正在打开学校登录页面');
  assert.equal(loading.props.children[1].props.accessibilityLiveRegion, 'polite');
  assert.equal(web.props.onShouldStartLoadWithRequest({ url: 'https://evil.test/' }), false);
  assert.equal(web.props.onShouldStartLoadWithRequest({ url: 'https://ids.xmu.edu.cn/authserver/login' }), true);
  for (const fields of [{ lockIdentifier: 1 }, { navigationType: 'other', isTopFrame: true }]) {
    for (const query of ['&code=value&state=test-state', '&code=value&state=wrong', '&error=access_denied&state=test-state']) {
      assert.equal(web.props.onShouldStartLoadWithRequest({ ...androidNavigation(CALLBACK + query), ...fields }), true);
      assert.equal(f.schoolBrowser.getSnapshot().kind, 'authorize', 'neither Android request shape may complete or cancel login');
    }
  }
  web.props.onLoadStart({ nativeEvent: androidNavigation(CALLBACK + '&code=value&state=test-state') });
  let settled = false; void auth.then(() => { settled = true; }); await tick();
  assert.equal(settled, false, 'cleanup waits until the login page actually unmounts');
  assert.equal(host.SchoolBrowserHost().type, 'Modal');
  host.detach();
  assert.equal(await auth, 'value'); assert.deepEqual(host.disposed, ['stop', 'history', 'form', 'cache']);
  const invalid = f.schoolBrowser.authenticate(authorization);
  const invalidRejected = assert.rejects(invalid, { code: 'INVALID_CALLBACK' });
  const invalidPage = host.SchoolBrowserHost().props.children;
  invalidPage.type(invalidPage.props).props.onLoadStart({ nativeEvent: androidNavigation(CALLBACK + '&code=value&state=wrong') });
  host.detach();
  await invalidRejected;
  const interrupted = f.schoolBrowser.authenticate(authorization);
  const rejected = assert.rejects(interrupted, { code: 'WEBVIEW_PROCESS_GONE' });
  const next = host.SchoolBrowserHost().props.children; next.type(next.props).props.onRenderProcessGone();
  host.detach();
  await rejected; assert.equal(host.SchoolBrowserHost(), null);
  for (const kind of ['native', 'http']) {
    const pending = f.schoolBrowser.authenticate(authorization);
    const failure = assert.rejects(pending, kind === 'native' ? { code: 'NETWORK', nativeCode: -2 } : { code: 'HTTP_ERROR', httpStatus: 502 });
    const component = host.SchoolBrowserHost().props.children, web = component.type(component.props);
    const nativeEvent = { ...androidNavigation(authorization), code: -2, statusCode: 502, description: 'private-token' };
    if (kind === 'native') web.props.onError({ nativeEvent });
    else {
      web.props.onHttpError({ nativeEvent: { ...nativeEvent, url: 'https://lnt.xmu.edu.cn/favicon.ico' } });
      assert.notEqual(f.schoolBrowser.getSnapshot(), null, 'subresource HTTP errors do not abort login');
      web.props.onHttpError({ nativeEvent });
    }
    host.detach(); await failure;
  }
  assert.ok(f.runtimeRecords.some(([operation, result]) => operation === 'login-browser' && result === 'start'));
  assert.ok(f.runtimeRecords.some(([operation, result]) => operation === 'login-browser' && result === 'stop'));
  assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /https?:|private-token|test-state|code=value/);
});

test('course and week requests use the existing session and reject invalid term parameters before sending', async () => {
  const f = await boundFixture();
  for (const jwTermCode of [undefined, '', '2026-1', '20261&XH=other', 'https://example.invalid']) {
    await assert.rejects(f.schoolDevice.read('jwWeek', jwTermCode === undefined ? undefined : { jwTermCode }, recoveryAccount), { code: 'INVALID_TERM' });
  }
  assert.equal(f.calls.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(await f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount))), { courses: [course] });
  assert.deepEqual(await f.schoolDevice.read('jwWeek', { jwTermCode: '20261' }, recoveryAccount), academicWeeks);
  assert.equal(f.calls[0].url, 'https://lnt.xmu.edu.cn/api/my-courses');
  assert.equal(f.calls[1].url, 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/getZcxx.do?XNXQDM=20261');
  assert.deepEqual(f.calls.map(requestCookie), ['lnt_session=web-lnt', 'JSESSIONID=web-jw']);
  assert.equal(f.schoolBrowser.getSnapshot(), null);
});

test('empty style previews render noninteractive labels in each selected layout', async () => {
  const f = await boundFixture(learningFixture({ courses: [], todos: [] }));
  await f.learning.restore();
  const app = pages(f);
  let context = app.render();
  for (const courseStyle of ['grid', 'list']) {
    await context.setSettings({ courseStyle }); context = app.render();
    const sheet = app.stylePage('course-styles');
    assert.ok(app.find(sheet, props => props?.children === '课程名称'));
    const list = app.courseList(true);
    assert.ok(app.find(list, props => props?.children === '课程名称'));
    assert.equal(!!app.find(list, props => props?.name === 'book-outline'), courseStyle === 'list');
    assert.equal(app.find(list, props => props?.onPress), undefined);
  }
  for (const listStyle of ['space', 'soft', 'group']) {
    await context.setSettings({ listStyle }); context = app.render();
    const group = app.find(app.stylePage('list-styles'), (_, node) => node.type?.name === 'RowGroup');
    const container = group.type(group.props);
    const [row] = React.Children.toArray(container.props.children);
    assert.ok(row);
    const content = row.type(row.props);
    assert.ok(app.find(content, props => props?.children === '作业标题'));
    assert.equal(content.props.onPress, undefined);
    assert.equal(!!content.props.style.flat().find(style => style?.backgroundColor), listStyle === 'soft');
    assert.equal(!!container.props.style.backgroundColor, listStyle === 'group');
  }
  assert.equal(context.todos.length, 0);
  assert.equal(context.data.courses.length, 0);
});

test('learning tabs use independent school collections, preserve switching, and open real course details', async () => {
  for (const hasCourses of [true, false]) {
    const f = fixture(), app = pages(f); app.render();
    f.handler = async url => url.includes('/my-courses') ? response(url, { courses: hasCourses ? [course] : [], pages: hasCourses ? 1 : 0, total: hasCourses ? 1 : 0 })
      : url.includes('/todos') ? response(url, { todo_list: hasCourses ? [] : [todo] }) : undefined;
    const login = f.learning.login(); await authorize(f); await initialize(f); assert.equal(await login, true);
    let context = app.render(), page = app.learningPage();
    assert.equal(context.data.schedule.currentWeek, 8);
    assert.doesNotMatch(JSON.stringify(page), /测试学期|第 \d+ 周/);
    const segments = app.find(page, props => props?.labels?.[0] === '作业');
    segments.props.onChange(1);
    context = app.render(); page = app.learningPage();

    assert.doesNotMatch(JSON.stringify(page), /测试学期|第 \d+ 周/);
    let pager = app.find(page, props => typeof props?.children === 'function');
    assert.equal(pager.props.index, 1);
    const courseBlock = pager.props.children(1), todoBlock = pager.props.children(0);
    assert.equal(courseBlock.props.resource, 'courses');
    const renderedCourses = courseBlock.type(courseBlock.props), renderedTodos = todoBlock.type(todoBlock.props);
    assert.equal(renderedCourses.props.title, hasCourses ? undefined : '暂无课程');
    assert.equal(renderedTodos.props.title, hasCourses ? '暂无作业' : undefined);
    assert.equal(context.todos.length, hasCourses ? 0 : 1);
    assert.equal(React.Children.toArray(app.courseList().props.children).length, hasCourses ? 1 : 0);
    if (hasCourses) {
      assert.equal(context.data.courseStyle, 'list');
      for (const value of ['grid', 'list']) {
        await context.setSettings({ courseStyle: value }); context = app.render();
        assert.equal(context.data.courseStyle, value);
        const list = app.courseList();
        assert.equal(!!app.find(list, props => props?.name === 'book-outline'), value === 'list');
        assert.match(JSON.stringify(list), /学校课程/);
        assert.doesNotMatch(JSON.stringify(list), /001-A|教学班代码/);
        assert.doesNotMatch(JSON.stringify(list), /设计思维与方法/);
        app.find(list, props => props?.label === '查看课程：学校课程').props.onPress();
        assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/course', params: { id: '3' } }]);
      }
      assert.equal(React.Children.toArray(app.courseList(true).props.children).length, 1, 'style preview uses the saved course');
      const details = JSON.stringify(app.courseDetail('3'));
      assert.match(details, /学校课程/); assert.match(details, /2026-2027学年 第1学期/);
      assert.match(details, /上课时间/); assert.match(details, /暂无本学期排课/);
      assert.doesNotMatch(details, /海韵|测试学期|教学班代码|001-A|授课周/);
      const unavailable = app.courseDetail('unknown');
      assert.match(JSON.stringify(unavailable), /当前课程不可用/);
      app.find(unavailable, props => props?.label === '返回学习').props.onPress();
      assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['dismissTo', { pathname: '/learning', params: { section: 'courses' } }]);
    }
    pager.props.onChange(0);
    app.render();
    assert.equal(app.find(app.learningPage(), props => props?.labels?.[0] === '作业').props.index, 0, 'the pager callback and segment callback keep one selection');
    await f.learning.logout(); app.render();
    page = app.learningPage(); pager = app.find(page, props => typeof props?.children === 'function');
    const loggedOut = pager.props.children(1);
    assert.equal(loggedOut.type(loggedOut.props).props.action, '学校统一登录');
    assert.doesNotMatch(JSON.stringify(app.courseDetail('3')), /001-A|学校课程/);
  }
});
test('timetable requests require the bound account and send only the term', async () => {
  const f = await boundFixture();
  await assert.rejects(f.schoolDevice.read('jwSchedule', { jwTermCode: 'invalid' }, recoveryAccount), { code: 'INVALID_TERM' });
  for (const account of [undefined, { ...recoveryAccount, studentNumber: '009999' }, { ...recoveryAccount, lntId: 99 }]) {
    await assert.rejects(f.schoolDevice.read('jwSchedule', { jwTermCode: '20261' }, account), { code: 'AUTH_REQUIRED' });
    assert.equal(f.calls.length, 0);
  }
  await f.schoolDevice.read('jwSchedule', { jwTermCode: '20261' }, recoveryAccount);
  const request = f.calls.at(-1);
  assert.ok(request.url.endsWith('/queryXspkjg.do'));
  assert.equal(request.options.method, 'POST');
  assert.equal(new Headers(request.options.headers).get('Content-Type'), 'application/x-www-form-urlencoded');
  assert.equal(request.options.body, 'XNXQDM=20261');
  assert.equal(f.calls.length, 1);
});

test('decrement at the minimum teaching week keeps following the calendar into Monday', async () => {
  const sunday = Date.parse('2026-11-15T23:55:00+08:00');
  const schedule = { jwTermCode: '20261', name: '测试学期', currentWeek: 1, weeks: [1, 2], weekAt: sunday, rows: [] };
  const f = await boundFixture(learningFixture({ schedule, scheduleAt: sunday }));
  await f.learning.restore();
  const app = pages(f);
  app.todoClock.now = sunday;
  assert.equal(app.render().week, 1);
  app.schedulePage().props.titleProps.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
  assert.equal(app.render().week, 1);
  app.todoClock.now += 10 * 60_000;
  assert.equal(app.render().week, 2);
});

test('school timetable reaches today, selected weeks and conflict details through the provider', async () => {
  const f = fixture(), app = pages(f);
  const morning = Date.parse('2026-11-16T07:30:00+08:00');
  app.todoClock.now = Date.parse('2026-11-15T23:55:00+08:00');
  app.render();
  const weekday = 1;
  const row = { WID: 'school-row', BJDM: '001-A', KCMC: '学校课程', JASMC: '学校教室 101', JSXM: '张老师', XQ: weekday, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const englishTermName = 'Fall semester of the 2026-2027 academic year';
  f.handler = async url => url.includes('kfdxnxqcx') ? response(url, { datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: englishTermName }] } } })
    : url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: [row, { ...row, WID: 'monday-later', ZCMC: '10周' }, { ...row, WID: 'second-room', XQ: 3, KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150', JASMC: '学校教室 102', ZCMC: '8-10周，双周' }, { ...row, WID: 'overlap', BJDM: 'other-class', KCMC: '重叠课程', JSXM: '李老师', JASMC: '学校教室 202' }] })
    : url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  const login = app.loginButton('today').props.onPress();
  app.todoClock.now = morning;
  await authorize(f); await initialize(f); assert.equal(await login, true);
  let context = app.render();
  assert.equal(context.todos.length, 0);
  assert.equal(context.timetable.currentWeek, 8);
  assert.equal(context.week, 8);
  assert.equal(context.data.showWeekends, false);
  assert.equal(context.timetable.sessionsForWeek(8).length, 3);
  assert.match(JSON.stringify(app.courseList()), /张老师/);
  assert.doesNotMatch(JSON.stringify(app.courseList()), /001-A|教学班代码/);
  assert.doesNotMatch(JSON.stringify(app.schedulePage()), /测试学期|节次方案/);
  const today = app.today();
  const carousel = app.find(today, props => props?.horizontal);
  assert.ok(carousel, 'the first timetable after login uses the new day');
  const card = app.find(today, props => props?.label === '查看学校课程课程详情，未发起签到');
  assert.ok(card, 'today displays school lessons even when there are no todos');
  const schoolBlock = app.find(today, props => props?.resource === 'jw' && props?.emptyTitle);
  assert.equal(schoolBlock.type(schoolBlock.props).props.title, undefined, 'the resource gate exposes school lessons');
  const pulses = app.pulses;
  card.type(card.props).props.onPress();
  assert.equal(app.pulses, pulses + 1);
  const route = app.navigations.at(-1)[1];
  assert.equal(route.pathname, '/course');
  const details = JSON.stringify(app.courseDetail(route.params.id, route.params.session, route.params.week));
  assert.match(details, /08:00 — 09:40/); assert.match(details, /10:10 — 11:50/); assert.match(details, /学校教室 101/); assert.match(details, /学校教室 102/); assert.match(details, /张老师/);
  assert.equal((details.match(/周一 08:00 — 09:40/g) ?? []).length, 1);
  assert.equal((details.match(/周三 10:10 — 11:50/g) ?? []).length, 1);
  assert.equal((details.match(/8周、10周/g) ?? []).length, 1);
  assert.equal((details.match(/8-10周，双周/g) ?? []).length, 1);
  assert.match(details, /第 1-2 节 · 学校教室 101/);
  assert.match(details, /第 3-4 节 · 学校教室 102/);
  assert.equal(context.data.schedule.name, englishTermName);
  assert.match(details, /2026-2027学年 第1学期/);
  assert.doesNotMatch(details, /Fall semester|教学班代码|001-A/);
  const learningCard = app.find(app.courseList(), props => props?.label === '查看课程：学校课程');
  learningCard.props.onPress();
  const learningRoute = app.navigations.at(-1)[1];
  assert.equal(JSON.stringify(app.courseDetail(learningRoute.params.id, learningRoute.params.session, learningRoute.params.week)), details);
  const wednesday = app.find(app.weekGrid(8), props => props?.label === '学校课程，周三，第3至4节');
  assert.ok(wednesday); wednesday.props.onPress();
  const scheduleRoute = app.navigations.at(-1)[1];
  assert.equal(JSON.stringify(app.courseDetail(scheduleRoute.params.id, scheduleRoute.params.session, scheduleRoute.params.week)), details);
  await context.setSettings({ showWeekends: true }); context = app.render();
  const grid = app.weekGrid(8);
  const overlap = app.find(grid, props => props?.label?.includes('2门课程重叠'));
  assert.ok(overlap); overlap.props.onPress();
  const conflictRoute = app.navigations.at(-1)[1];
  assert.equal(conflictRoute.pathname, '/conflicts');
  const conflictList = app.conflicts(conflictRoute.params.session, 8);
  const other = app.find(conflictList, props => props?.label === '查看重叠课程课程详情');
  assert.ok(other); other.props.onPress();
  const otherRoute = app.navigations.at(-1)[1];
  const otherDetail = JSON.stringify(app.courseDetail(otherRoute.params.id, otherRoute.params.session, otherRoute.params.week));
  assert.match(otherDetail, /学校教室 202/); assert.match(otherDetail, /李老师/);
  assert.doesNotMatch(otherDetail, /学校教室 101|学校教室 102/);
  const pagerFor = page => app.find(page, props => typeof props?.children === 'function');
  assert.equal(app.schedulePage().props.headerAction, false);
  pagerFor(app.schedulePage()).props.onChange(9); context = app.render();
  assert.equal(context.week, 9);
  assert.deepEqual(context.timetable.sessionsForWeek(9), []);
  assert.equal(JSON.stringify(app.courseDetail('3', undefined, 9)), details);
  const emptyGrid = app.weekGrid(9); assert.match(JSON.stringify(emptyGrid), /08:00/);
  assert.equal(app.find(emptyGrid, props => props?.label?.includes('课程重叠')), undefined);
  const returnButton = app.schedulePage().props.headerAction;
  assert.equal(returnButton.props.label, '回到当前周');
  returnButton.props.onPress(); context = app.render();
  assert.equal(context.week, 8);
  assert.equal(pagerFor(app.schedulePage()).props.index, 8);
  assert.equal(app.schedulePage().props.headerAction, false);
  pagerFor(app.schedulePage()).props.onChange(7); context = app.render();
  const requestCount = f.calls.length;
  const previousToday = context.todayDate, previousTimetable = context.timetable;
  const listenerCount = app.todoClock.listeners.size;
  app.todoClock.now += 7 * 86_400_000;
  app.schedulePage();
  let updates = app.stateUpdates;
  const unfocus = app.focusSchedule();
  assert.equal(app.stateUpdates, updates + 1, 'focus updates the calendar date before the next render');
  assert.equal(app.todoClock.listeners.size, listenerCount + 1);
  context = app.render();
  assert.strictEqual(context.timetable, previousTimetable);
  assert.equal(context.week, 7, 'returning to the tab preserves a manually selected week');
  app.schedulePage().props.headerAction.props.onPress(); context = app.render();
  assert.equal(context.week, 9, 'returning to the current week uses the actual date even without refresh');
  assert.equal(app.schedulePage().props.headerAction, false);
  assert.ok(app.find(app.weekGrid(9), props => props?.accessibilityLabel === '今天，周一，11月23日'));
  app.todoClock.now += 7 * 86_400_000;
  updates = app.stateUpdates;
  app.todoClock.emit('active');
  assert.equal(app.stateUpdates, updates + 1, 'foreground return updates the calendar date before the next render');
  context = app.render();
  assert.strictEqual(context.timetable, previousTimetable);
  assert.equal(context.week, 10, 'foreground return follows the school calendar after clearing manual selection');
  assert.equal(app.schedulePage().props.headerAction, false);
  assert.strictEqual(context.todayDate, previousToday);
  assert.equal(f.calls.length, requestCount, 'calendar changes do not refresh school data');
  unfocus();
  assert.equal(app.todoClock.listeners.size, listenerCount);
  assert.equal(await f.learning.refresh(), true);
  context = app.render();
  assert.equal(context.timetable.currentWeek, 10);
  assert.equal(context.week, 10);
});

test('course list details retain the original fields and linked teacher outside the selected week', async () => {
  const f = fixture(), app = pages(f); app.render();
  f.handler = async url => url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: [
    { WID: 'odd-week', BJDM: '001-A', KCMC: '学校课程', JASMC: '学校教室 301', JSXM: '王老师', XQ: 2, KSJCDM: 1, JSJCDM: 1, KSSJ: '0800', JSSJ: '0845', ZCMC: '1-15周，单周', JCFADM: 'a' },
  ] }) : undefined;
  const login = f.learning.login(); await authorize(f); await initialize(f); assert.equal(await login, true);
  const context = app.render();
  assert.equal(context.data.schedule.rows.length, 1);
  assert.equal(context.timetable.sessionsForWeek(context.timetable.currentWeek).length, 0);
  const schoolBlock = app.find(app.today(), props => props?.resource === 'jw' && props?.emptyTitle);
  const empty = app.find(schoolBlock.type(schoolBlock.props), props => props?.title === '今天没有课程');
  assert.ok(empty, 'a lesson-free today shows the empty card when the term has schedule rows');
  const details = JSON.stringify(app.courseDetail('3'));
  assert.match(details, /周二 08:00 — 08:45/); assert.match(details, /1-15周，单周/);
  assert.doesNotMatch(details, /授课周|1、3、5、7、9、11、13、15|教学班代码|001-A/);
  assert.match(JSON.stringify(app.courseList()), /王老师/);
  assert.match(details, /学校教室 301/);
  assert.match(details, /王老师/);
});

test('history uses the course and profile ids at the school boundary with one request per course', async () => {
  const f = await boundFixture();
  const history = { rollcalls: [{ rollcall_id: 11, rollcall_time: '2026-11-09T08:17:00Z', title: '课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true }] };
  f.handler = async url => /\/course\/\d+\/student\//.test(url) ? response(url, history) : undefined;
  const data = await f.schoolDevice.read('history', { courseId: 3 }, recoveryAccount);
  assert.deepEqual(data, history);
  assert.equal(f.calls[0].url, 'https://lnt.xmu.edu.cn/api/course/3/student/42/rollcalls');
  assert.equal(f.calls.length, 1);
  for (const params of [undefined, { courseId: '../4' }, { courseId: -1 }]) {
    await assert.rejects(f.schoolDevice.read('history', params, recoveryAccount), { code: 'INVALID_HISTORY_QUERY' });
  }
  for (const owner of [undefined, { ...recoveryAccount, lntId: 43 }, { ...recoveryAccount, lntId: '42?other=1' }]) {
    await assert.rejects(f.schoolDevice.read('history', { courseId: 3 }, owner), { code: 'AUTH_REQUIRED' });
  }
  assert.equal(f.calls.length, 1, 'invalid identifiers never reach fetch');
});

test('history page entry, toolbar and pull context refresh history independently and render school results', async () => {
  const f = fixture();
  const login = f.learning.login(); await authorize(f); await initialize(f); assert.equal(await login, true);
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  f.handler = async url => url.includes('/rollcalls') ? response(url, { rollcalls: [
    { rollcall_id: 11, rollcall_time: model.historyDate(now) + 'T04:00:00Z', title: '本日课堂', student_status: 'on_call', status: 'on_call_fine', student_status_detail: '学校确认', is_number: true },
    { rollcall_id: 12, rollcall_time: model.historyDate(yesterday) + 'T04:00:00Z', title: '昨日课堂', student_status: 'absent', status: 'absent', student_status_detail: null, type: 'qr_rollcall' },
    { rollcall_id: 13, rollcall_time: '2026-11-09T00:17:00Z', title: '2026-11-09 08:17 课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
    { rollcall_id: 14, rollcall_time: '2026-09-09T00:07:00Z', title: '零点课堂', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
    { rollcall_id: 15, rollcall_time: '2026-11-09T01:17:00Z', title: '2026-11-09 23:59 课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
  ] }) : undefined;
  const app = pages(f); app.render(); app.runStartupEffects(); await tick();
  app.render(); app.runStartupEffects();
  let screen = app.historyPage();
  f.calls.length = 0; app.focusHistory(); await tick(); app.render();
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].url, /\/course\/3\/student\/42\/rollcalls/);
  assert.equal(app.derivations.history, 0, 'the provider leaves history formatting to its page');
  screen = app.historyPage();
  let swipe = app.find(screen, props => props?.max === 1);
  const today = app.historyContents(0), all = app.historyContents(1);
  assert.equal(app.derivations.history, 5, 'both pages reuse the formatted history');
  const historyRows = app.find(all, props => Array.isArray(props?.children) && props.children.some(item => item?.key === '3:13'));
  const fixedRecords = historyRows.props.children.map(item => item.key).filter(key => ['3:13', '3:14', '3:15'].includes(key));
  assert.deepEqual(fixedRecords, ['3:15', '3:13', '3:14']);
  const text = tree => JSON.stringify(tree, (key, value) => key === '_owner' || typeof value === 'function' ? undefined : value);
  assert.doesNotMatch(text(all), /本日课堂|昨日课堂|2026-11-09 08:17 课堂签到|零点课堂|23:59/);
  assert.ok(app.find(today, props => props?.children === course.name), 'the card title is only the course name');
  assert.ok(app.find(all, props => React.Children.toArray(props?.children).join('') === '11月9日 8:17 数字签到'));
  assert.ok(app.find(all, props => React.Children.toArray(props?.children).join('') === '11月9日 9:17 数字签到'));
  assert.ok(app.find(all, props => React.Children.toArray(props?.children).join('') === '9月9日 8:07 数字签到'));
  assert.match(text(today), /已签到/); assert.match(text(today), /数字签到/); assert.match(text(today), /学校确认/);
  assert.doesNotMatch(text(today), /缺勤/); assert.match(text(all), /缺勤/); assert.match(text(all), /二维码签到/);
  const segments = app.find(screen, props => props?.labels?.includes('全部'));
  segments.props.onChange(1); assert.equal(app.find(app.historyPage(), props => props?.max === 1).props.index, 1);
  swipe.props.onChange(0); assert.equal(app.find(app.historyPage(), props => props?.max === 1).props.index, 0);
  const tree = app.pageTree(screen), button = app.find(tree, props => props?.label === '刷新历史签到');
  let historyCompleted;
  const unsubscribe = f.learning.subscribe(() => {
    if (!f.learning.getSnapshot().historyRefreshing && !historyCompleted) historyCompleted = app.render();
  });
  assert.ok(button); f.calls.length = 0; button.props.onPress(); await tick();
  unsubscribe();
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].url, /rollcalls/);
  assert.ok(historyCompleted?.historyRefreshing || historyCompleted?.historySyncResult === 'success', 'history never returns to idle between saving and feedback');
  const completed = app.render();
  assert.equal(completed.historyRefreshing, false);
  assert.equal(completed.historySyncResult, 'success');
  app.runStartupEffects();
  assert.equal(app.todoClock.timer.delay, 1000);
  app.todoClock.timer.callback();
  assert.equal(app.render().historySyncResult, null);
  const savedHandler = f.handler;
  f.handler = async url => url.includes('/rollcalls') ? response(url, {}, 500) : savedHandler(url);
  button.props.onPress(); await tick();
  const failed = app.render();
  assert.equal(failed.historySyncResult, null);
  assert.match(failed.data.historyMessage, /历史签到读取失败/);
  f.handler = savedHandler;
  button.props.onPress(); await tick();
  assert.equal(app.render().historySyncResult, 'success');
  const scroll = app.find(tree, props => props?.value?.refresh);
  assert.ok(scroll, 'pull-to-refresh receives the same history-specific action');
  const priorPulses = app.pulses;
  f.calls.length = 0; app.pull(scroll.props.value); await tick();
  assert.equal(app.pulses, priorPulses + 1);
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].url, /rollcalls/);
  f.calls.length = 0; app.render(); app.refreshButton().props.onPress(); await tick();
  assert.equal(f.calls.some(call => /\/course\/\d+\/student\//.test(call.url)), false);
  assert.equal(f.calls.some(call => call.url === rollcallsUrl), true);
});


test('real refresh goes directly from busy to success on the first completed snapshot', async () => {
  const f = await boundFixture();
  f.handler = async url => url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  await f.learning.restore();
  const app = pages(f);
  app.render();
  app.runStartupEffects();
  await tick();
  app.render();
  app.runStartupEffects();

  const task = f.learning.refresh();
  assert.equal(app.render().refreshing, true);
  app.runStartupEffects();
  let completed;
  const unsubscribe = f.learning.subscribe(() => {
    if (!f.learning.getSnapshot().refreshing && !completed) completed = app.render();
  });
  assert.equal(await task, true);
  unsubscribe();
  assert.equal(completed?.data.message, null);
  assert.equal(completed?.refreshing, false);
  assert.equal(completed?.syncResult, 'success', 'the finished snapshot already includes the feedback');
  app.runStartupEffects();
  const firstTimer = app.todoClock.timer;
  assert.equal(firstTimer.delay, 1000);

  app.render().refreshHistory();
  await tick();
  assert.equal(app.render().historySyncResult, 'success');
  app.runStartupEffects();
  const historyTimer = app.todoClock.timer;
  assert.equal(historyTimer.delay, 1000);
  assert.notEqual(firstTimer, historyTimer);
  assert.equal(app.todoClock.timers.size, 2, 'both results have independent timers');

  const another = f.learning.refresh();
  assert.equal(app.render().refreshing, true);
  app.runStartupEffects();
  assert.equal(app.todoClock.timers.has(firstTimer), false, 'starting again cancels the previous result timer');
  assert.equal(app.todoClock.timers.has(historyTimer), true);
  assert.equal(await another, true);
  assert.equal(app.render().syncResult, 'success');
  app.runStartupEffects();
  const secondTimer = app.todoClock.timer;
  firstTimer.callback(); // A timer callback already queued before cancellation may still run.
  assert.equal(app.render().syncResult, 'success');
  historyTimer.callback();
  assert.equal(app.render().historySyncResult, null);
  assert.equal(app.render().syncResult, 'success');
  secondTimer.callback();
  assert.equal(app.render().syncResult, null);
  app.runStartupEffects();
  assert.equal(app.todoClock.timers.size, 0);
});

test('a late history result cannot clear or replace the request after switching accounts', async () => {
  const f = await boundFixture();
  const other = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
  const data = envelope(f);
  data.accounts.push({ account: other, learning: learningFixture({ account: other }), session: null });
  f.files.set(cacheName, JSON.stringify(data));
  f.handler = async url => url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  await f.learning.restore();
  const app = pages(f);
  const first = deferred(), next = deferred();
  const tasks = [first.promise, next.promise];
  f.learning.refreshHistory = () => tasks.shift();
  app.render().refreshHistory();
  assert.equal(app.render().historyRefreshing, true);
  assert.equal(await app.render().selectAccount(other.lntId), true);
  assert.equal(app.render().historyRefreshing, false);
  assert.equal(await app.render().selectAccount(recoveryAccount.lntId), true);
  await tick();
  assert.equal(app.render().data.account.lntId, recoveryAccount.lntId);
  app.render().refreshHistory();
  first.resolve(true);
  await tick();
  assert.equal(app.render().historyRefreshing, true);
  assert.equal(app.render().historySyncResult, null);
  next.resolve(true);
  await tick();
  assert.equal(app.render().historyRefreshing, false);
  assert.equal(app.render().historySyncResult, 'success');
});


test('settings share the lavender switch colors, reminder icons and the minutes baseline', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f);
  await app.render().setSettings({ examReminders: true, classReminders: true, classReminderMinutes: 25 });
  app.render();
  const page = app.settings();
  const classRows = app.find(page, (_, node) => node.type?.name === 'ClassReminderSettingsRows');
  assert.ok(classRows);
  const rows = classRows.type(classRows.props);
  for (const title of ['签到提醒', '考试提醒', '刷新课表', '课表显示周末', '课前提醒']) {
    const control = app.find(title === '课前提醒' ? rows : page, props => props?.title === title).props.trailing;
    assert.equal(control.props.trackColor.false, '#ded6e4', title);
    assert.equal(control.props.trackColor.true, '#8c7c9b', title);
    assert.equal(control.props.thumbColor, '#fff', title);
  }
  const examTime = app.find(page, props => props?.title === '提前时间');
  assert.equal(examTime.props.icon, app.find(page, props => props?.title === '考试提醒').props.icon);
  const classTime = app.find(rows, props => props?.title === '提前时间');
  assert.equal(classTime.props.icon, app.find(rows, props => props?.title === '课前提醒').props.icon);
  const minutes = classTime.props.trailing;
  const [input, unit] = minutes.props.children;
  assert.equal(minutes.props.style[1].alignItems, 'baseline');
  assert.equal(input.props.value, '25');
  assert.equal(unit.props.children, '分钟');
  assert.equal(input.props.style[0].fontSize, unit.props.style.fontSize);
  assert.equal(input.props.style[0].lineHeight, unit.props.style.lineHeight);
});

test('general settings preview homework limits while dragging and save on release only', async () => {
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture())]]));
  await f.learning.restore();
  const app = pages(f);
  app.render();
  const settings = () => app.expand(app.settings());
  const slider = () => app.find(settings(), p => p?.accessibilityRole === 'adjustable' && p.accessibilityLabel === '作业显示数量');
  assert.equal(slider()?.props.accessibilityValue.text, '3 条');
  const track = slider().props;
  track.onLayout({ nativeEvent: { layout: { width: 324 } } });
  assert.equal(track.onStartShouldSetResponder(), true);
  track.onResponderGrant({ nativeEvent: { locationX: 72 } });
  for (const [x, label] of [[0, '1 条'], [162, '6 条'], [324, '全部'], [282, '10 条']]) {
    track.onResponderMove({ nativeEvent: { locationX: x } });
    assert.equal(slider().props.accessibilityValue.text, label);
    assert.ok(app.find(settings(), p => p?.children === label));
    await tick();
    assert.equal(app.render().data.homeworkLimit, 3);
  }
  track.onResponderRelease({ nativeEvent: { locationX: 282 } });
  await tick();
  assert.equal(app.render().data.homeworkLimit, 10);
  assert.equal(slider().props.accessibilityValue.text, '10 条');
  const onlyRow = app.find(app.today(), props => props?.todo);
  assert.equal(onlyRow.props.last, true);
  assert.deepEqual(f.calls, []);
});

test('the homework settings sheet opens at the inline value and updates both rows on release', async () => {
  const f = fixture(), app = pages(f);
  await f.learning.restore();
  await app.render().setSettings({ homeworkLimit: 10 });
  app.render();
  const row = () => app.find(app.settings(), p => p?.title === '作业显示数量' && p.onPress);
  assert.equal(row()?.props.value, '10 条');
  row().props.onPress();
  assert.deepEqual(app.navigations, [['push', '/homework-limit']]);
  const sheet = () => app.homeworkSheet();
  assert.equal(sheet().props.title, '作业显示数量');
  const track = app.find(sheet(), p => p?.accessibilityRole === 'adjustable').props;
  assert.equal(track.accessibilityValue.text, '10 条');
  track.onLayout({ nativeEvent: { layout: { width: 324 } } });
  track.onResponderGrant({ nativeEvent: { locationX: 282 } });
  track.onResponderMove({ nativeEvent: { locationX: 324 } });
  assert.ok(app.find(sheet(), p => p?.children === '全部'));
  assert.equal(row().props.value, '10 条');
  track.onResponderRelease({ nativeEvent: { locationX: 324 } });
  await tick();
  app.render();
  assert.equal(row().props.value, '全部');
  assert.equal(app.find(app.expand(app.settings()), p => p?.accessibilityRole === 'adjustable').props.accessibilityValue.text, '全部');
});

for (const inline of [true, false]) {
  test(`the ${inline ? 'inline' : 'sheet'} homework slider reports a failed save and can retry`, async () => {
    const f = fixture(), app = pages(f);
    await f.learning.restore();
    await app.render().setSettings({ homeworkLimit: 10 });
    app.render();
    const slider = () => app.find(inline ? app.expand(app.settings()) : app.homeworkSheet(),
      props => props?.accessibilityRole === 'adjustable').props;
    function dragToAll() {
      const track = slider();
      const event = { nativeEvent: { locationX: 324 } };
      track.onLayout({ nativeEvent: { layout: { width: 324 } } });
      track.onResponderGrant(event);
      track.onResponderRelease(event);
    }

    f.failMove = true;
    dragToAll();
    await tick();
    app.render();
    assert.deepEqual(app.alerts, ['设置保存失败，请重试']);
    assert.equal(slider().accessibilityValue.text, '10 条');
    assert.equal(envelope(f).settings.homeworkLimit, 10);

    f.failMove = false;
    dragToAll();
    await tick();
    app.render();
    assert.deepEqual(app.alerts, ['设置保存失败，请重试']);
    assert.equal(slider().accessibilityValue.text, '全部');
    assert.equal(envelope(f).settings.homeworkLimit, 'all');
  });
}

test('settings timetable switch persists across reopening', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const setting = () => app.find(app.settings(), props => props?.title === '刷新课表').props.trailing;
  assert.equal(setting().props.value, false);
  setting().props.onValueChange(true); await tick(); app.render();
  assert.equal(setting().props.value, true);
  assert.deepEqual(envelope(f), JSON.parse(cacheEnvelope({ refreshSchedule: true })));
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.equal(pages(reopened).render().data.refreshSchedule, true);
});

test('the settings page writes the global automatic update preference before reopening', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const setting = () => app.find(app.about(), props => typeof props?.onAutomaticChange === 'function').props;
  assert.equal(setting().automatic, true);
  setting().onAutomaticChange(false); await tick(); app.render();
  assert.equal(setting().automatic, false);
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().autoCheckUpdates, false);
});


const ordinaryPaths = ['/api/activities/7', '/api/my-courses', '/api/semesters', '/api/radar/rollcalls', '/api/todos'];
const timetablePaths = ['/gsapp/sys/wdkbapp/modules/xskcb/kfdxnxqcx.do', '/gsapp/sys/wdkbapp/wdkcb/getZcxx.do', '/gsapp/sys/wdkbapp/wdkcb/queryXspkjg.do'];
test('every ordinary page header and pull callback uses the same setting-controlled batch and school todo previews', async () => {
  for (const enabled of [false, true]) {
    const f = await boundFixture(learningFixture({ refreshSchedule: enabled })); await f.learning.restore();
    const app = pages(f);
    const schoolTodos = [null, '2026-11-14T12:00:00Z', '2026-11-12T12:00:00Z', '2026-11-13T12:00:00Z']
      .map((end_time, index) => ({ ...todo, id: index + 1, title: '学校待办' + (index + 1), end_time, type: '学校类型', is_locked: true }));
    f.handler = async url => url.includes('/todos') ? response(url, { todo_list: schoolTodos }) : undefined;
    for (const page of ['today', 'learning']) for (const entry of ['header', 'pull']) {
      app.render(); const start = f.calls.length, pulses = app.pulses;
      if (entry === 'header') app.refreshButton(page).props.onPress(); else app.pullToRefresh(page);
      assert.equal(app.pulses, pulses + (entry === 'pull' ? 1 : 0), page + ':' + entry);
      assert.equal(f.learning.getSnapshot().refreshing, true, page + ':' + entry + ' starts the batch');
      app.render(); const busyPulses = app.pulses;
      assert.equal(app.pullToRefresh(page), false);
      assert.equal(app.pulses, busyPulses);
      assert.equal(await f.learning.refresh(), true);
      assert.deepEqual(f.calls.slice(start).map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths.filter(path => path !== '/api/activities/7'), ...(enabled ? (page === 'today' && entry === 'header' ? timetablePaths : [timetablePaths[2]]) : [])].sort(), page + ':' + entry);
      assert.equal(app.render().todos.length, 4);
    }
    const preview = app.find(app.today(), props => Array.isArray(props?.children) && props.children.length === 3 && props.children.every(child => child?.props?.todo));
    assert.deepEqual(preview.props.children.map(child => child.props.todo.title), ['学校待办3', '学校待办4', '学校待办2']);
    const pager = app.find(app.learningPage(), props => typeof props?.children === 'function');
    const complete = app.find(pager.props.children(0), props => Array.isArray(props?.children) && props.children.length === 4 && props.children.every(child => child?.props?.todo));
    assert.deepEqual(complete.props.children.map(child => child.props.todo.title), ['学校待办3', '学校待办4', '学校待办2', '学校待办1']);
    assert.equal(complete.props.children[0].props.todo.type, '学校类型');
  }
});

test('homework and attachment reads stay on the bound LNT session and reject external redirects', async () => {
  const f = await boundFixture();
  const detail = { ...todo, data: { description: '<p>测试</p>' }, uploads: [] };
  const detailUrl = lntRoot + 'api/activities/7';
  const uploadUrl = lntRoot + 'api/uploads/reference/11/blob';
  f.handler = async url => url === detailUrl ? response(url, detail)
    : url === uploadUrl ? response(url, 'abc', 200, 'application/octet-stream') : undefined;
  assert.deepEqual(await f.schoolDevice.read('homework', { activityId: 7 }, recoveryAccount), detail);
  assert.deepEqual(Array.from(await f.schoolDevice.read('homeworkUpload', { referenceId: 11 }, recoveryAccount)), [97, 98, 99]);
  assert.deepEqual(f.calls.map(call => call.url), [detailUrl, uploadUrl]);
  f.handler = async url => url === uploadUrl ? redirect(url, 'https://example.invalid/file') : undefined;
  await assert.rejects(f.schoolDevice.read('homeworkUpload', { referenceId: 11 }, recoveryAccount), { code: 'HTTP_ERROR' });
  assert.deepEqual(f.calls.map(call => call.url), [detailUrl, uploadUrl, uploadUrl]);
});

test('provider startup shows cache and refreshes once using the restored settings', async () => {
  for (const [enabled, reminders] of [[false, null], [true, false], [true, true]]) {
    const learning = learningFixture({ account: { ...recoveryAccount, name: '缓存账号' }, refreshSchedule: enabled,
      rollcalls: [{ id: '81', courseId: '3', method: 'number', title: '旧签到', time: '' }] });
    const f = await boundFixture(learning), gate = deferred(), app = pages(f, { reminders });
    f.handler = async url => { if (url.includes('/my-courses')) { await gate.promise; return response(url, { courses: [{ ...course, name: '启动刷新课程' }], pages: 1, total: 1 }); } };
    app.render(); app.runStartupEffects(); await tick();
    const cached = app.render();
    gate.resolve();
    assert.equal(await f.learning.refresh(), true);
    assert.equal(cached.data.account.name, recoveryAccount.name);
    assert.equal(cached.data.todosAt, 1000);
    assert.equal(cached.refreshing, true);
    assert.deepEqual(cached.data.rollcalls.map(item => item.id), ['81']);
    assert.equal(app.render().data.courses[0].name, '启动刷新课程');
    assert.deepEqual(app.render().data.rollcalls, []);
    assert.deepEqual(f.calls.map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths, ...(enabled ? timetablePaths : [])].sort());
  }
});

test('failed reminder renewal shows the homepage status and profile login without losing cached data', async () => {
  const f = await boundFixture(learningFixture()), app = pages(f);
  await f.learning.restore();
  const before = f.learning.getSnapshot();
  const cached = f.files.get(cacheName);
  f.handler = async url => {
    if (url === rollcallsUrl) return response(url, {}, 401);
    if (url === lntRoot) return redirect(url, casLogin);
    if (url === casLogin) return response(url, '<html>login</html>', 200, 'text/html');
  };
  await f.learning.refreshPendingRollcalls(before.account, new AbortController().signal, () => true);
  const { data } = app.render();
  assert.strictEqual(data.account, before.account);
  assert.equal(data.authenticated, false);
  assert.strictEqual(data.todos, before.todos);
  assert.equal(f.files.get(cacheName), cached);
  assert.deepEqual(f.calls.map(({ url }) => url), [rollcallsUrl, lntRoot, casLogin]);
  for (const page of ['today', 'profile', 'lnt', 'jw']) {
    const notice = app.loginButton(page);
    assert.equal(notice.props.action, '学校统一登录');
    assert.match(React.Children.toArray(notice.props.children).join(''), /学校登录失效，请重新登录.*已保留本机缓存/);
  }
  assert.ok(app.loginButton('profile'));
  f.failMove = true;
  assert.equal(await f.learning.setSettings({ showWeekends: true }), false);
  app.render();
  const notice = app.loginButton('profile');
  assert.match(React.Children.toArray(notice.props.children).join(''), /学校登录失效，请重新登录.*已保留本机缓存.*设置保存失败/);
  const login = notice.props.onPress(); await tick();
  app.render();
  for (const page of ['today', 'profile', 'lnt', 'jw']) assert.equal(app.loginButton(page), undefined);
  f.schoolBrowser.cancel(); assert.equal(await login, false);
  app.render();
  assert.match(React.Children.toArray(app.loginButton('profile').props.children).join(''), /已取消学校登录/);
});


test('developer mode is unlocked from About and persists globally after closing and reopening', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const row = title => app.find(app.about(), props => props?.title === title);
  assert.equal(row('开发者模式'), undefined);
  assert.equal(row('调试设置'), undefined);
  const version = app.find(app.about(), props => typeof props?.onAutomaticChange === 'function');
  version.props.onUnlock(); await tick(); app.render();
  assert.equal(row('开发者模式').props.trailing.props.value, true);
  assert.ok(row('调试设置'));
  const query = app.find(app.lab(), props => props?.title === '签到码查询');
  assert.equal(query.props.trailing.props.value, false);
  query.props.trailing.props.onValueChange(true); await tick(); app.render();
  row('开发者模式').props.trailing.props.onValueChange(false); await tick(); app.render();
  assert.equal(row('开发者模式').props.trailing.props.value, false);
  assert.equal(row('调试设置'), undefined);
  assert.equal(app.find(app.lab(), (_props, node) => node.type === 'VersionUpdateDebugRow'), undefined);
  const reopened = fixture(f.files); await reopened.learning.restore();
  const next = pages(reopened); next.render();
  const toggle = next.find(next.about(), props => props?.title === '开发者模式').props.trailing;
  assert.equal(toggle.props.value, false);
  assert.equal(reopened.learning.getSnapshot().attendanceCodeQuery, true);
  toggle.props.onValueChange(true); await tick(); next.render();
  assert.ok(next.find(next.about(), props => props?.title === '调试设置'));
});

for (const development of [true, false]) {
  test((development ? 'debug' : 'release') + ' About switch clears the local attendance card and preserves school data', async () => {
    const rollcall = { id: '81', courseId: '3', method: 'number', title: '学校签到', time: '' };
    const f = await boundFixture(learningFixture({ rollcalls: [rollcall] }));
    await f.learning.restore();
    const app = pages(f, { development });
    app.render();
    const labEntry = () => app.find(app.about(), props => props?.title === '调试设置');
    const start = () => app.find(app.lab(), props => props?.label === '发起模拟签到');
    const toggle = () => app.find(app.about(), props => props?.title === '开发者模式').props.trailing;
    assert.equal(labEntry(), undefined);
    assert.equal(start(), undefined);
    app.find(app.about(), props => typeof props?.onUnlock === 'function').props.onUnlock();
    await tick(); app.render();
    labEntry().props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['push', '/lab']);
    const saved = selectedEntry(f).learning;
    start().props.onPress(); app.render();
    assert.deepEqual(app.navigations.at(-1), ['dismissTo', '/']);
    assert.ok(app.attendanceEntry('模拟签到'));
    assert.ok(app.attendanceEntry('学校签到'));
    toggle().props.onValueChange(false); await tick(); app.render();
    assert.equal(app.attendanceEntry('模拟签到'), undefined);
    assert.equal(labEntry(), undefined);
    assert.equal(start(), undefined);
    toggle().props.onValueChange(true); await tick(); app.render();
    assert.ok(start());
    assert.equal(app.attendanceEntry('模拟签到'), undefined);
    app.attendanceEntry('学校签到').props.onPress();
    assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/attendance', params: { id: '81' } }]);
    assert.deepEqual(selectedEntry(f).learning, saved);
    assert.deepEqual(f.calls, []);
  });
}

test('release debug settings expose appearance, reminder tests and local attendance', async () => {
  const f = fixture(), sent = [];
  f.sendTestReminder = async kind => { sent.push(kind); return true; };
  const app = pages(f, { development: false, reminders: { sync: async () => true, set: async () => true } });
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const context = app.render();

  assert.equal(context.data.account, null);
  assert.deepEqual(context.data.rollcalls, []);
  const lab = app.lab();
  const labRows = React.Children.toArray(lab.props.children);
  assert.equal(labRows[0].props.children, '外观');
  assert.equal(labRows[2].props.children, '诊断');
  for (const title of ['账号卡片', '课程样式', '作业样式', '冲突课程样式', '签到码查询']) assert.ok(app.find(lab, props => props?.title === title));
  for (const [title, kind] of [['发起签到提醒', 'attendance'], ['发起考试提醒', 'exam'], ['发起课前提醒', 'class']]) {
    const action = app.find(app.lab(), props => props?.title === title);
    assert.equal(action.props.disabled, false);
    action.props.onPress();
    await tick();
    assert.equal(sent.at(-1), kind);
  }
  assert.deepEqual(sent, ['attendance', 'exam', 'class']);
  assert.equal(app.learningPage().props.headerAction, undefined);
  assert.ok(app.find(labRows[3], (_props, node) => node.type === 'VersionUpdateDebugRow'));
  assert.ok(app.find(lab, props => props?.accessibilityLabel === '模拟签到码'));
  assert.equal(app.find(app.settings(), props => props?.title === '调试设置'), undefined);
  assert.equal(app.find(app.about(), props => props?.title === '调试设置').props.icon, 'flask-outline');
  assert.equal(app.find(app.about(), props => props?.title === '开发者模式').props.icon, 'code-slash-outline');
  assert.equal(app.find(lab, props => props?.title === '签到码服务测试'), undefined);
  assert.equal(app.find(lab, props => props?.title === '运行日志'), undefined);
  const aboutRows = React.Children.toArray(React.Children.toArray(app.about().props.children)[1].props.children);
  assert.equal(aboutRows[0].props.title, 'GitHub 仓库');
  assert.equal(typeof aboutRows[1].props.onAutomaticChange, 'function');
  assert.equal(aboutRows[2].props.title, '查看日志');
  const gear = app.profile().props.headerAction;
  assert.equal(gear.props.children.props.name, 'settings-outline');
  assert.equal(gear.props.children.props.size, 23);
  assert.equal(gear.props.style[1].backgroundColor, 'transparent');
  const logEntry = app.find(app.about(), props => props?.title === '查看日志');
  assert.ok(logEntry);
  logEntry.props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/runtime-logs']);
});


test('today renders school course cards by starting section', async () => {
  const f = fixture(), app = pages(f);
  app.todoClock.now = Date.parse('2026-11-16T07:30:00+08:00');
  app.render();
  const weekday = 1;
  const rows = [
    { WID: 'section-2', BJDM: 'section-2', KCMC: '第二节课程', JASMC: '教室 2', JSXM: '张老师', XQ: weekday, KSJCDM: 2, JSJCDM: 2, KSSJ: '0800', JSSJ: '0845', ZCMC: '8周', JCFADM: 'a' },
    { WID: 'section-1', BJDM: 'section-1', KCMC: '第一节课程', JASMC: '教室 1', JSXM: '李老师', XQ: weekday, KSJCDM: 1, JSJCDM: 1, KSSJ: '1000', JSSJ: '1045', ZCMC: '8周', JCFADM: 'a' },
  ];
  f.handler = async url => url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: rows }) : undefined;
  const login = f.learning.login(); await authorize(f); await initialize(f); assert.equal(await login, true);
  app.render();
  const carousel = app.find(app.today(), props => props?.horizontal);
  assert.deepEqual(React.Children.toArray(carousel.props.children).map(card => card.props.children.props.session.start), [0, 1]);
});

test('today keeps the course card size, position and attendance gap on lesson-free days', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const tuesday = { WID: 'tuesday', BJDM: '001-A', KCMC: '周二课程', JASMC: '教室', JSXM: '张老师', XQ: 2, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  for (const [scenario, rows] of [['one lesson', [{ ...tuesday, XQ: 1 }]], ['classes on another day', [tuesday]], ['empty timetable', []], ['no timetable cache', null]]) {
    const learning = learningFixture({ todosAt: monday, rollcallsAt: monday,
      rollcalls: [{ id: '81', courseId: '3', method: 'number', title: '学校签到', time: '' }],
      ...(rows && { schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }) });
    const f = fixture(new Map([[cacheName, cacheEnvelope(learning)]]));
    await f.learning.restore();
    const app = pages(f);
    app.todoClock.now = monday;
    const context = app.render();
    assert.equal(context.data.schedule?.rows.length ?? null, rows?.length ?? null, scenario);
    if (rows?.length) assert.equal(context.timetable.sessionsForWeek(8).length, 1, scenario);
    const courseBlock = app.find(app.today(), props => props?.resource === 'jw' && props?.emptyTitle);
    const courseArea = courseBlock.type(courseBlock.props);
    if (rows) {
      const activity = app.find(app.today(), (props, node) => props?.style?.marginTop != null && app.find(node, p => p?.label?.includes('去签到')));
      assert.equal(activity.props.style.marginTop, 2, scenario);
      const carousel = app.find(courseArea, props => props?.horizontal);
      const card = carousel ? app.find(carousel, props => props?.session) : app.find(courseArea, props => props?.title === '今天没有课程');
      const style = Object.assign({}, ...[card.type(card.props).props.style].flat());
      assert.equal(style.width, 300, scenario);
      assert.equal(style.minHeight, 218, scenario);
      if (scenario === 'one lesson') {
        assert.equal(carousel.props.contentContainerStyle.paddingHorizontal, 50);
        assert.equal(carousel.props.contentContainerStyle.paddingBottom, 20);
        continue;
      }
      assert.equal(style.alignSelf, 'center', scenario);
      assert.equal(style.marginBottom, 20, scenario);
    }
    const title = rows === null ? '尚未获取数据' : '今天没有课程';
    const card = app.find(courseArea, props => props?.title === title);
    assert.ok(card, scenario);
    const rendered = card.type(card.props);
    assert.ok(app.find(rendered, props => props?.accessibilityRole === 'header' && props.children === title), scenario);
    assert.ok(app.find(rendered, props => props?.name === (rows === null ? 'file-tray-outline' : 'sunny-outline')), scenario);
    assert.equal(app.find(courseArea, props => props?.horizontal), undefined, scenario);
  }
});

test('today keeps the initial lesson until refresh and retains the last lesson after it ends', async () => {
  const f = fixture(), app = pages(f);
  app.todoClock.now = Date.parse('2026-11-16T09:30:00+08:00');
  app.render();
  const times = [['0800', '0940'], ['1010', '1150']];
  const rows = times.map(([start, end], index) => ({ WID: 'today-' + index, BJDM: '001-A', KCMC: '学校课程', JASMC: '学校教室', JSXM: '张老师', XQ: 1, KSJCDM: index + 1, JSJCDM: index + 1, KSSJ: start, JSSJ: end, ZCMC: '8周', JCFADM: 'a' }));
  f.handler = async url => url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: rows }) : undefined;
  const login = f.learning.login(); await authorize(f); await initialize(f); assert.equal(await login, true);
  app.render(); app.runStartupEffects(); await tick(); app.render();
  const requests = f.calls.length, scrolls = [];
  const carousel = () => app.find(app.today(), props => props?.horizontal);
  let cards = carousel();
  cards.props.ref.current = { scrollTo: value => scrolls.push(value) };
  assert.equal(cards.props.contentContainerStyle.paddingHorizontal, 50, 'a 300px card is centered in a 400px viewport');
  cards.props.onContentSizeChange();
  assert.equal(scrolls.at(-1).x, 0);
  assert.equal(scrolls.at(-1).animated, false);
  const leave = app.focusToday();
  const initialScrolls = scrolls.length;
  app.todoClock.now = Date.parse('2026-11-16T09:45:00+08:00');
  carousel();
  assert.equal(scrolls.at(-1).x, 0, 'time passing does not advance the initial card');
  leave(); app.focusToday();
  app.todoClock.emit('active');
  app.render(); carousel();
  assert.equal(scrolls.at(-1).x, 0, 'tab re-entry and foreground return keep the card');
  assert.equal(scrolls.length, initialScrolls, 'returning to the tab leaves horizontal browsing where it was');
  assert.equal(f.calls.length, requests, 'time, focus and resume do not query school services');

  app.refreshButton('today').props.onPress();
  assert.equal(f.learning.getSnapshot().refreshing, true);
  assert.equal(await f.learning.refresh(), true);
  app.render(); cards = carousel();
  assert.equal(scrolls.at(-1).x, 312, 'refresh centers the next lesson before it starts');
  cards.props.onLayout({ nativeEvent: { layout: { width: 700 } } });
  cards = carousel(); cards.props.onContentSizeChange();
  assert.equal(cards.props.contentContainerStyle.paddingHorizontal, 200, 'the selected card also centers in a wide viewport');
  const callsBeforeEnd = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-16T11:50:00+08:00');
  app.todoClock.emit('active');
  app.render();
  assert.ok(carousel(), 'the last lesson remains after it ends');
  assert.equal(scrolls.at(-1).x, 312);
  assert.equal(f.calls.length, callsBeforeEnd, 'the end of the day does not query school services');
  app.pullToRefresh('today');
  assert.equal(f.learning.getSnapshot().refreshing, true);
  assert.equal(await f.learning.refresh(), true);
  app.render();
  assert.ok(carousel(), 'refresh after the last lesson retains the last card');
  assert.equal(scrolls.at(-1).x, 312);
  const todayHistoryPath = '/api/course/3/student/42/rollcalls';
  assert.deepEqual(f.calls.slice(requests).map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths, todayHistoryPath, ...ordinaryPaths, todayHistoryPath].sort());
});

test('closing a successful attendance updates the school course selection and history once across timezones', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'first', BJDM: '001-A', KCMC: '学校课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'next', KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150' }];
  const f = await boundFixture(learningFixture({ schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }));
  const app = pages(f);
  app.todoClock.now = monday;
  f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [{ rollcall_id: 81, course_id: 3, course_title: '测试签到', is_number: true }] }) : undefined;
  await f.learning.restore(); assert.equal(await f.learning.refresh(), true);
  const context = app.render();
  const carousel = () => app.find(app.today(), props => props?.horizontal);
  assert.equal(app.today().props.title, '11月16日 星期一');
  const scrolls = [];
  carousel().props.ref.current = { scrollTo: value => scrolls.push(value) };
  carousel().props.onContentSizeChange();
  assert.equal(scrolls.at(-1).x, 0);
  assert.ok(app.attendanceEntry('测试签到'));
  f.schoolDevice.answerNumber = async () => ({ result: 'success', message: '学校已确认' });
  assert.equal((await context.submitNumber('81', '0007')).result, 'success');
  app.todoClock.now = Date.parse('2026-11-16T09:45:00+08:00');
  assert.strictEqual(app.render().todayDate, context.todayDate);
  f.handler = async url => url.includes('/api/course/3/student/42/rollcalls') ? response(url, { rollcalls: [{ rollcall_id: 81, rollcall_time: '2026-11-16T09:15:00+08:00', title: '本人签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true }] }) : undefined;
  const requestCount = f.calls.length;
  app.render().attendanceDismissed({ ids: ['81'] });
  assert.equal(f.learning.getSnapshot().refreshing, true);
  assert.equal(await f.learning.refresh(), true);
  const refreshed = app.render();
  assert.equal(refreshed.todayDate.getTime(), app.todoClock.now);
  assert.equal(app.today().props.title, '11月16日 星期一');
  const cards = React.Children.toArray(carousel().props.children);
  assert.equal(scrolls.at(-1).x, 312);
  assert.deepEqual(cards.map(card => card.props.children.props.attendance), ['signed', 'not-started']);
  assert.equal(app.attendanceEntry('测试签到'), undefined);
  refreshed.attendanceDismissed({ ids: ['81'] }); await tick();
  assert.strictEqual(app.render().todayDate, refreshed.todayDate);
  assert.deepEqual(f.calls.slice(requestCount).map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths, '/api/course/3/student/42/rollcalls'].sort());
});

test('today reuses its timetable and changes school date only on refresh', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'monday', BJDM: '001-A', KCMC: '周一课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const learning = learningFixture({ todosAt: monday,
    schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows: [row] }, scheduleAt: monday });
  const f = await boundFixture(learning), app = pages(f);
  app.todoClock.now = monday;
  f.handler = async url => url.includes('/api/course/3/student/42/rollcalls') ? response(url, { rollcalls: [{ rollcall_id: 81, rollcall_time: '2026-11-16T09:15:00+08:00', title: '本人签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true }] }) : undefined;
  app.render(); app.runStartupEffects(); await tick(); await f.learning.refresh(); app.render();
  const timetable = app.render().timetable;
  const builds = app.derivations.timetable;
  const carousel = page => app.find(page, props => props?.horizontal);
  const home = app.today(), scrolls = [];
  assert.equal(app.derivations.timetable, builds, 'today uses the provider timetable');
  assert.equal(home.props.title, '11月16日 星期一');
  assert.ok(app.find(carousel(home), props => props?.label === '查看周一课程课程详情，已签到'));
  carousel(home).props.ref.current = { scrollTo: value => scrolls.push(value) };
  carousel(home).props.onContentSizeChange(400, 260);
  scrolls.length = 0;
  f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [{ rollcall_id: 81, course_id: 3, course_title: '测试签到' }] }) : undefined;
  await f.learning.refreshPendingRollcalls(recoveryAccount, new AbortController().signal, () => true);
  assert.strictEqual(app.render().timetable, timetable);
  assert.ok(app.attendanceEntry('测试签到'));
  assert.equal(app.derivations.timetable, builds, 'a rollcall-only update does not rebuild the timetable');
  const requests = f.calls.length;

  app.todoClock.now = Date.parse('2026-11-24T09:00:00+08:00');
  app.todoClock.emit('active');
  assert.strictEqual(app.render().timetable, timetable);
  const resumed = app.today();
  assert.equal(resumed.props.title, '11月16日 星期一');
  assert.ok(carousel(resumed), 'foreground return does not change the displayed day');
  assert.equal(f.calls.length, requests);
  app.refreshButton('today').props.onPress();
  assert.equal(await f.learning.refresh(), true);
  assert.equal(app.render().timetable.currentWeek, 9);
  const refreshed = app.today();
  assert.equal(refreshed.props.title, '11月24日 星期二');
  assert.equal(carousel(refreshed), undefined);
  assert.ok(app.find(refreshed, props => props?.title === '今天没有课程'));
});

test('today selects the next day lessons once and preserves the carousel between refreshes', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'monday', BJDM: '001-A', KCMC: '周一课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'tuesday', KCMC: '周二课程', XQ: 2 }, { ...row, WID: 'tuesday-next', KCMC: '周二第二节', XQ: 2, KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150' }];
  const f = await boundFixture(learningFixture({ schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }));
  const app = pages(f);
  app.todoClock.now = monday;
  app.render(); app.runStartupEffects(); await tick(); await f.learning.refresh(); app.render();
  const carousel = () => app.find(app.today(), props => props?.horizontal);
  const scrolls = [];
  carousel().props.ref.current = { scrollTo: value => scrolls.push(value) };
  const requests = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-17T09:00:00+08:00');
  app.todoClock.emit('active'); app.render();
  assert.equal(app.today().props.title, '11月16日 星期一');
  assert.equal(f.calls.length, requests);
  app.refreshButton('today').props.onPress();
  assert.equal(await f.learning.refresh(), true);
  app.render();
  assert.equal(app.today().props.title, '11月17日 星期二');
  const cards = React.Children.toArray(carousel().props.children);
  assert.deepEqual(cards.map(card => card.props.children.props.session.day), [1, 1]);
  assert.equal(scrolls.at(-1).x, 0);
  scrolls.length = 0;
  const refreshedRequests = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-17T10:30:00+08:00');
  app.todoClock.emit('active'); app.render(); carousel();
  assert.deepEqual(scrolls, [], 'same-day resume preserves the selection');
  assert.equal(f.calls.length, refreshedRequests);
});

test('untimed pending activities belong to their confirmed school read date', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const tuesday = Date.parse('2026-11-17T09:00:00+08:00');
  const row = { WID: 'monday', BJDM: '001-A', KCMC: '同一课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'tuesday', XQ: 2 }];
  for (const usePolling of [false, true]) {
    const schedule = { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows };
    const f = await boundFixture(learningFixture({ todosAt: monday, schedule, scheduleAt: monday }));
    let polling = false;
    f.learning = createLearning(f.schoolDevice, () => f.learningNow(), () => polling);
    const app = pages(f);
    app.todoClock.now = monday;
    const pending = { rollcall_id: 81, course_id: 3, course_title: '测试签到', is_number: true };
    f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [pending] }) : undefined;
    await f.learning.restore(); assert.equal(await f.learning.refresh(), true);
    app.render(); app.runStartupEffects(); await tick(); await f.learning.refresh(); app.render();
    const status = () => app.find(app.today(), props => props?.session?.courseId === '3').props.attendance;
    assert.equal(status(), 'not-signed');
    assert.equal(f.learning.getSnapshot().rollcallsAt, monday);
    app.todoClock.now = tuesday;
    app.todoClock.emit('active'); app.render();
    assert.equal(app.today().props.title, '11月16日 星期一');
    assert.equal(status(), 'not-signed');
    const before = f.calls.length;
    polling = usePolling;
    assert.equal(await f.learning.refresh(), true); app.render();
    if (usePolling) {
      assert.equal(status(), 'not-started', 'a batch reusing old activities cannot make them current');
      assert.equal(f.learning.getSnapshot().rollcallsAt, monday);
      assert.ok(!f.calls.slice(before).some(call => call.url === rollcallsUrl));
      await f.learning.refreshPendingRollcalls(recoveryAccount, new AbortController().signal, () => true); app.render();
    }
    assert.equal(status(), 'not-signed');
    assert.equal(f.learning.getSnapshot().rollcallsAt, tuesday);
    const reopened = createLearning(f.schoolDevice, () => tuesday);
    await reopened.restore();
    assert.equal(reopened.getSnapshot().rollcallsAt, tuesday);
  }
});

test('today title does not schedule a midnight update or change on foreground return', () => {
  const app = pages(fixture());
  app.todoClock.now = Date.parse('2026-11-15T23:59:59+08:00');
  app.render();
  const cleanups = app.runStartupEffects();
  assert.equal(app.today().props.title, '11月15日 星期日');
  assert.equal(app.todoClock.timer, null);
  app.todoClock.now += 1000;
  app.todoClock.emit('active');
  app.render();
  assert.equal(app.today().props.title, '11月15日 星期日');
  cleanups.forEach(cleanup => { if (typeof cleanup === 'function') cleanup(); });
});

test('today limits existing homework in order and opens the complete learning list', async () => {
  const todos = Array.from({ length: 12 }, (_, i) => ({ ...todo, id: i + 1, title: '作业' + (i + 1) }));
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture({ todos }))]]));
  await f.learning.restore();
  const app = pages(f);
  const rows = page => app.find(page, props => props?.children?.[0]?.props?.todo)?.props.children;
  const context = app.render();
  assert.equal(rows(app.today()).length, 3);
  for (const [homeworkLimit, count] of [[1, 1], [10, 10], ['all', 12]]) {
    await context.setSettings({ homeworkLimit, listStyle: 'group' });
    app.render();
    const preview = rows(app.today());
    assert.deepEqual(preview.map(row => row.props.todo), context.todos.slice(0, count));
    assert.deepEqual(preview.filter(row => row.props.last), [preview.at(-1)]);
  }
  await context.setSettings({ homeworkLimit: 1 });
  app.render();
  const learning = () => app.find(app.learningPage(), props => props?.max === 1).props;
  const segments = () => app.find(app.learningPage(), props => props?.labels?.includes('课程')).props;
  assert.equal(learning().index, 0);
  const stateUpdates = app.stateUpdates;
  segments().onChange(1);
  assert.equal(learning().index, 1);
  app.today();
  assert.equal(segments().index, 1, 'ordinary tab visits remember the course segment');
  app.find(app.today(), props => props?.action === '查看全部').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations)), [['navigate', { pathname: '/learning', params: { section: 'homework' } }]]);
  const selected = learning();
  assert.equal(selected.index, 0);
  assert.equal(rows(selected.children(selected.index)).length, 12);
  learning().onChange(1);
  assert.equal(segments().index, 1, 'swiping still selects the course segment');
  assert.equal(app.stateUpdates, stateUpdates, 'learning navigation does not write to the learning provider');
  assert.deepEqual(f.calls, []);
});

test('shared todo dates change only with the ordinary refresh; missing deadlines leave no placeholder or separator', async () => {
  const items = [
    { ...todo, id: 1, end_time: '2026-11-17T10:00:00Z' },
    { ...todo, id: 2, end_time: '2026-11-18T00:05:00Z' },
    { ...todo, id: 3, end_time: null },
  ];
  const f = await boundFixture(learningFixture({ todos: items }));
  await f.learning.restore();
  f.handler = async url => url.includes('/todos') ? response(url, { todo_list: items }) : undefined;
  const app = pages(f);
  app.todoClock.now = Date.parse('2026-11-15T23:59:59+08:00');
  const context = app.render();
  assert.deepEqual(context.todos.map(item => item.deadline), ['后天 18:00', '11月18日 08:05', null]);
  const home = app.find(app.today(), props => Array.isArray(props?.children) && props.children.length === 3 && props.children.every(child => child?.props?.todo));
  const pager = app.find(app.learningPage(), props => typeof props?.children === 'function');
  const learning = app.find(pager.props.children(0), props => Array.isArray(props?.children) && props.children.length === 3 && props.children.every(child => child?.props?.todo));
  for (const rows of [home, learning]) {
    assert.deepEqual(rows.props.children.map(row => row.props.todo), context.todos);
    for (const row of rows.props.children) {
      const view = row.type(row.props), item = row.props.todo;
      const meta = app.find(view, props => props?.children?.[0] === item.course);
      assert.equal(meta.props.children.join(''), item.course + (item.deadline ? ' ' + item.deadline : ''));
      assert.equal(view.type(view.props).props.accessibilityLabel, item.title + '，' + item.course + (item.deadline ? '，' + item.deadline : ''));
      assert.doesNotMatch(JSON.stringify(view), /未设.*截止时间/);
    }
  }
  const cleanups = app.runStartupEffects();
  await f.learning.refresh();
  app.render();
  const requests = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-16T00:00:00+08:00');
  assert.deepEqual(app.render().todos.map(item => item.deadline), ['后天 18:00', '11月18日 08:05', null]);
  app.todoClock.now = Date.parse('2026-11-17T09:00:00+08:00');
  app.todoClock.emit('active');
  assert.deepEqual(app.render().todos.map(item => item.deadline), ['后天 18:00', '11月18日 08:05', null]);
  assert.equal(f.calls.length, requests, 'date changes never query school services');
  app.refreshButton('today').props.onPress();
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(app.render().todos.map(item => item.deadline), ['今天 18:00', '明天 08:05', null]);
  assert.deepEqual(f.learning.getSnapshot().todos, items, 'display changes leave raw dates and order intact');
  cleanups.forEach(cleanup => { if (typeof cleanup === 'function') cleanup(); });
  assert.equal(app.todoClock.timer, null);
  assert.equal(app.todoClock.listeners.size, 0);

});

test('exam read opens the official exam app entry and preserves read-only failure', async () => {
  const f = await boundFixture(learningFixture());
  const entry = 'https://jw.xmu.edu.cn/appShow?appId=4768574631264620';
  const landing = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/index.do';
  const examUrl = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/modules/wdksap/cxxsksap.do';
  const term = '2026-2027-1';
  const row = { KSRWID: 'test', XH: profile.user_no, XNXQDM: term, SFAPSJ: '1', KCM: '测试考试', KSRQ: '2027-01-05', KSSJMS: '2027-01-05 08:00-10:00(星期二)', JASMC: '测试房间' };
  let denied = false;
  f.handler = async (url, options) => {
    if (url === lntRoot + 'api/semesters') return response(url, { semesters: [{ id: 9, name: '2026-2027第1学期', is_active: true }] });
    if (url === entry) return denied ? response(url, '', 403, 'text/html') : redirect(url, landing);
    if (url === landing) return response(url, '<html>考试安排</html>', 200, 'text/html');
    if (url === examUrl) {
      assert.equal(options.method, 'POST');
      assert.equal(new URLSearchParams(options.body).get('XNXQDM'), term);
      return response(url, { code: '0', datas: { cxxsksap: { rows: [row], totalSize: 1 } } });
    }
  };
  await f.learning.restore();
  assert.equal(await f.learning.refreshExams(), true);
  assert.deepEqual(f.calls.map(call => call.url), [lntRoot + 'api/semesters', entry, landing, examUrl]);
  assert.equal(f.learning.getSnapshot().exams.rows[0].course, row.KCM);
  denied = true;
  f.calls.length = 0;
  assert.equal(await f.learning.refreshExams(), false);
  assert.deepEqual(f.calls.map(call => call.url), [lntRoot + 'api/semesters', entry]);
  assert.equal(f.learning.getSnapshot().exams.rows[0].course, row.KCM);
  assert.match(f.learning.getSnapshot().examMessage, /403/);
});

test('exam entry follows the school app redirect without requiring an exam-app landing path', async () => {
  const f = await boundFixture(learningFixture());
  const entry = 'https://jw.xmu.edu.cn/appShow?appId=4768574631264620';
  const portal = 'https://jw.xmu.edu.cn/new/index.html';
  const examUrl = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/modules/wdksap/cxxsksap.do';
  const term = '2026-2027-1';
  const row = { KSRWID: 'test', XH: profile.user_no, XNXQDM: term, SFAPSJ: '1', KCM: '测试考试', KSRQ: '2027-01-05', KSSJMS: '2027-01-05 08:00-10:00(星期二)', JASMC: '测试房间' };
  f.handler = async (url, options) => {
    if (url === lntRoot + 'api/semesters') return response(url, { semesters: [{ id: 9, name: '2026-2027第1学期', is_active: true }] });
    if (url === entry) return redirect(url, portal);
    if (url === portal) return response(url, '<html>教务门户</html>', 200, 'text/html');
    if (url === examUrl) {
      assert.equal(options.method, 'POST');
      assert.equal(new URLSearchParams(options.body).get('XNXQDM'), term);
      return response(url, { code: '0', datas: { cxxsksap: { rows: [row], totalSize: 1 } } });
    }
  };
  await f.learning.restore();
  assert.equal(await f.learning.refreshExams(), true);
  assert.deepEqual(f.calls.map(call => call.url), [lntRoot + 'api/semesters', entry, portal, examUrl]);
});

test('exam entry accepts the canonical response URL returned by native navigation', async () => {
  const f = await boundFixture(learningFixture());
  const entry = 'https://jw.xmu.edu.cn/appShow?appId=4768574631264620';
  const canonical = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/index.do';
  const examUrl = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/modules/wdksap/cxxsksap.do';
  const term = '2026-2027-1';
  const row = { KSRWID: 'test', XH: profile.user_no, XNXQDM: term, SFAPSJ: '1', KCM: '测试考试', KSRQ: '2027-01-05', KSSJMS: '2027-01-05 08:00-10:00(星期二)', JASMC: '测试房间' };
  f.handler = async (url, options) => {
    if (url === lntRoot + 'api/semesters') return response(url, { semesters: [{ id: 9, name: '2026-2027第1学期', is_active: true }] });
    if (url === entry) return response(canonical, '<html>考试安排</html>', 200, 'text/html');
    if (url === examUrl) {
      assert.equal(options.method, 'POST');
      assert.equal(new URLSearchParams(options.body).get('XNXQDM'), term);
      return response(url, { code: '0', datas: { cxxsksap: { rows: [row], totalSize: 1 } } });
    }
  };
  await f.learning.restore();
  assert.equal(await f.learning.refreshExams(), true);
  assert.deepEqual(f.calls.map(call => call.url), [lntRoot + 'api/semesters', entry, examUrl]);
});

test('exam entry that reaches the school login page stops before the exam query', async () => {
  const f = await boundFixture(learningFixture());
  const entry = 'https://jw.xmu.edu.cn/appShow?appId=4768574631264620';
  const login = 'https://ids.xmu.edu.cn/authserver/login?service=exam';
  f.handler = async url => {
    if (url === lntRoot + 'api/semesters') return response(url, { semesters: [{ id: 9, name: '2026-2027第1学期', is_active: true }] });
    if (url === entry) return redirect(url, login);
    if (url === login) return response(url, '<html>统一身份认证</html>', 200, 'text/html');
  };
  await f.learning.restore();
  assert.equal(await f.learning.refreshExams(), false);
  assert.deepEqual(f.calls.map(call => call.url), [lntRoot + 'api/semesters', entry, login]);
  assert.match(f.learning.getSnapshot().examMessage, /登录失效/);
});

test('malformed exam cache is dropped without disabling other local account data', async () => {
  const before = JSON.parse(cacheEnvelope(learningFixture()));
  const row = { id: 'exam', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '', startAt: Date.parse('2027-01-05T08:00:00+08:00') };
  for (const [exams, valid] of [
    [{ term: '2026-2027-1', rows: [row] }, true],
    [{ term: '2026-2027-1', rows: [] }, true],
    [{ term: '2026-2027-1', rows: [{ ...row, startAt: 1 }] }, false],
    [{ term: '2026-2027-1', rows: [row, row] }, false],
    [{ term: '2026-2027-1', rows: null }, false],
  ]) {
    before.accounts[0].exams = exams;
    const f = fixture(new Map([[cacheName, JSON.stringify(before)]]));
    const loaded = await f.schoolDevice.load();
    assert.equal(loaded.selected.lntId, before.selectedId);
    assert.ok(loaded.learning);
    assert.deepEqual(JSON.parse(JSON.stringify(loaded.exams)), valid ? exams : null);
    assert.deepEqual(f.calls, []);
  }
});

test('full login waits for LNT, overlaps both JW resources and saves exams with learning data', async () => {
  const f = fixture();
  const historyStarted = deferred(), historyDone = deferred(), scheduleStarted = deferred(), scheduleDone = deferred();
  const entry = 'https://jw.xmu.edu.cn/appShow?appId=4768574631264620';
  const examUrl = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/modules/wdksap/cxxsksap.do';
  const term = '2026-2027-1';
  const row = { KSRWID: 'test', XH: profile.user_no, XNXQDM: term, SFAPSJ: '1', KCM: '测试考试', KSRQ: '2027-01-05', KSSJMS: '08:00-10:00', JASMC: '测试房间' };
  f.handler = async (url, options) => {
    if (url === lntRoot + 'api/semesters') return response(url, { semesters: [{ id: 9, name: '2026-2027第1学期', is_active: true }] });
    if (url.includes('/student/42/rollcalls')) { historyStarted.resolve(); await historyDone.promise; }
    if (url.endsWith('queryXspkjg.do')) { scheduleStarted.resolve(); await scheduleDone.promise; }
    if (url === entry) return response(url, '<html>考试安排</html>', 200, 'text/html');
    if (url === examUrl) {
      assert.equal(new URLSearchParams(options.body).get('XNXQDM'), term);
      return response(url, { code: '0', datas: { cxxsksap: { rows: [row], totalSize: 1 } } });
    }
  };
  const login = f.learning.login();
  await authorize(f); await initialize(f);
  try {
    await historyStarted.promise;
    assert.equal(f.calls.some(call => call.url === entry || call.url.includes(timetablePaths[0])), false);
    assert.equal(envelope(f).accounts.length, 0);
    historyDone.resolve();
    await scheduleStarted.promise; await tick();
    assert.ok(f.calls.some(call => call.url === examUrl));
    assert.equal(f.calls.filter(call => call.url === lntRoot + 'api/semesters').length, 1);
    assert.equal(envelope(f).accounts.length, 0);
    scheduleDone.resolve();
    assert.equal(await login, true);
  } finally { historyDone.resolve(); scheduleDone.resolve(); await login; }
  assert.equal(envelope(f).pending, undefined);
  assert.equal(selectedEntry(f).exams.rows[0].course, row.KCM);
  assert.equal(selectedEntry(f).learning.courses.length, 1);
  assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
  f.calls.length = 0;
  assert.equal(await f.learning.refresh(), true);
  assert.equal(f.calls.some(call => call.url === entry || call.url === examUrl), false);
  assert.equal(await f.learning.refreshExams(), true);
  assert.equal(f.calls.filter(call => call.url === examUrl).length, 1);
  const app = pages(f); app.render();
  const display = JSON.stringify(app.examsPage());
  assert.match(display, /2027年1月5日 8:00 — 10:00/);
  assert.doesNotMatch(display, /学期|2026-2027-1/);
  const page = readFileSync(new URL('../app/exams.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /useFocusEffect|useEffect/);
  assert.match(page, /onPress=\{refreshExams\}/);
});

test('real reminder settings report failed scheduling and retry the saved preferences', async () => {
  const f = fixture();
  const calls = [];
  let succeeds = false;
  f.syncExamReminders = async prompt => { calls.push(['exam', prompt]); return succeeds; };
  f.syncClassReminders = async prompt => { calls.push(['class', prompt]); return succeeds; };
  const app = pages(f);
  app.render();
  await f.learning.restore();
  const current = app.render();
  calls.length = 0;
  assert.equal(await current.changeExamReminders(true), false);
  assert.equal(f.learning.getSnapshot().examReminders, true);
  assert.equal(await current.setSettings({ examOffsets: [15, 30] }), false);
  assert.equal(await current.setSettings({ classReminders: true }), false);
  assert.equal(await current.setSettings({ classReminderMinutes: 25 }), false);
  assert.deepEqual(calls, [['exam', true], ['exam', false], ['class', true], ['class', false]]);
  succeeds = true;
  assert.equal(await current.setSettings({ examOffsets: [15, 30] }), true);
  assert.equal(await current.setSettings({ classReminderMinutes: 25 }), true);
  assert.deepEqual(Array.from(f.learning.getSnapshot().examOffsets), [15, 30]);
  assert.equal(f.learning.getSnapshot().classReminderMinutes, 25);
});

function switchDemo(app, enabled) {
  const toggle = app.find(app.lab(), props => props?.title === '演示数据')?.props.trailing;
  assert.ok(toggle, '调试设置提供演示数据开关');
  assert.equal(toggle.props.value, !enabled);
  toggle.props.onValueChange(enabled);
  assert.deepEqual(app.navigations.at(-1), ['dismissTo', '/']);
  return app.render();
}

test('T38/T39 demo applies the saved Today homework limit and keeps the full Learning list', async () => {
  const f = await boundFixture();
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render();
  const slider = () => app.find(app.expand(app.settings()), props => props?.accessibilityLabel === '作业显示数量').props;
  const homework = page => app.find(page, props => props?.children?.[0]?.props?.todo).props.children.map(row => row.props.todo);

  for (const [limit, label, locationX, count] of [[10, '10 条', 282, 10], ['all', '全部', 312, 12]]) {
    const track = slider();
    track.onLayout({ nativeEvent: { layout: { width: 324 } } });
    track.onResponderGrant({ nativeEvent: { locationX } });
    track.onResponderRelease({ nativeEvent: { locationX } });
    await tick();
    app.render();
    assert.equal(slider().accessibilityValue.text, label);
    assert.equal(envelope(f).settings.homeworkLimit, limit);
    const saved = new Map(f.files);

    switchDemo(app, true);
    const today = app.today();
    const preview = homework(today);
    assert.equal(preview.length, count, label);
    const pager = () => app.find(app.learningPage(), props => props?.max === 1).props;
    for (let visit = 0; visit < 2; visit++) {
      pager().onChange(1);
      app.render();
      assert.equal(pager().index, 1);
      app.find(app.today(), props => props?.action === '查看全部').props.onPress();
      assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['navigate', { pathname: '/learning', params: { section: 'homework' } }]);
      app.render();
      const selected = pager();
      assert.equal(selected.index, 0, label);
      const fullList = homework(selected.children(selected.index));
      assert.equal(fullList.length, 12, label);
      assert.deepEqual(preview, fullList.slice(0, count));
    }

    switchDemo(app, false);
    assert.deepEqual(homework(app.today()).map(item => item.title), [todo.title]);
    assert.equal(slider().accessibilityValue.text, label);
    assert.deepEqual(f.files, saved);
  }
});

test('T39 logged-out demo opens Today, uses saved appearance and closes without persisting a user', async () => {
  const f = fixture();
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true, showWeekends: true, accountCardStyle: 'original' });
  const app = pages(f);
  app.render();
  const demo = switchDemo(app, true);
  assert.equal(app.loginButton('today'), undefined);
  assert.ok(app.find(app.profile(), props => props?.children === '林知夏'));
  assert.ok(app.find(app.profile(), props => props?.accessibilityLabel === '学号，20260101234567'));
  assert.equal(demo.data.accountCardStyle, 'original');
  assert.equal(demo.data.showWeekends, true);
  assert.equal(pages(f).render().data.account, null);
  assert.equal(switchDemo(app, false).data.account, null);
  assert.ok(app.loginButton('today'));
  assert.deepEqual(f.calls, []);
});

async function openDemo(f = fixture()) {
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render();
  switchDemo(app, true);
  return app;
}

test('T39 fixed school day agrees across Today, schedule, courses, history and exams', async () => {
  const app = await openDemo();
  app.todoClock.now = Date.parse('2030-05-02T09:00:00+08:00');
  app.render();
  assert.match(app.today().props.title, /12月14日.*星期一/);
  assert.ok(app.find(app.today(), props => props?.label === '查看数据结构课程详情，已签到'));
  assert.ok(app.find(app.today(), props => props?.label === '查看计算机网络课程详情，未签到'));
  assert.equal(app.schedulePage().props.title, '第 15 周');
  assert.ok(app.find(app.weekGrid(15), props => props?.accessibilityLabel === '今天，周一，12月14日'));
  app.find(app.courseList(), props => props?.label === '查看课程：计算机网络').props.onPress();
  const { id } = app.navigations.at(-1)[1].params;
  assert.ok(app.find(app.courseDetail(id), props => props?.children === '周一 10:10 — 11:50'));
  assert.ok(app.find(app.historyContents(0), props => props?.children === '数据结构'));
  assert.ok(app.find(app.historyContents(1), props => props?.children === '操作系统'));
  assert.ok(app.find(app.examsPage(), props => props?.children === '计算机网络'));
});

test('T39 Learning opens twelve fixed homework details with read-only attachments', async () => {
  const app = await openDemo();
  const list = app.find(app.learningPage(), props => props?.max === 1).props.children(0);
  const rows = app.find(list, props => Array.isArray(props?.children) && props.children[0]?.props.todo);
  assert.equal(rows?.props.children.length, 12);
  assert.equal(rows.props.children[0].props.todo.deadline, '今天 23:59');
  for (const row of rows.props.children) {
    row.type(row.props).props.onPress();
    const { id, accountId } = app.navigations.at(-1)[1].params;
    const detail = app.todoDetail(id, accountId);
    assert.ok(app.find(detail, props => props?.children === row.props.todo.title));
    assert.ok(app.find(detail, props => props?.children === '正文'));
    assert.equal(app.find(detail, props => props?.accessibilityLabel?.startsWith('下载 ')), undefined);
  }
  const { id } = rows.props.children[0].props.todo;
  assert.ok(app.find(app.todoDetail(id, '-1'), props => props?.children === '实验指导书.pdf'));
});

test('T39 demo refreshes and history focus leave the original session and cache untouched', async () => {
  const f = await boundFixture();
  const app = await openDemo(f);
  const saved = new Map(f.files);
  app.refreshButton().props.onPress();
  app.pullToRefresh('learning');
  app.historyPage();
  app.focusHistory();
  await app.find(app.examsPage(), props => props?.label === '刷新考试安排').props.onPress();
  await tick();
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.files, saved);
  const real = switchDemo(app, false);
  assert.equal(real.data.account.studentNumber, recoveryAccount.studentNumber);
  assert.equal(real.data.authenticated, true);
  assert.equal(real.todos[0].title, todo.title);
  await real.refresh();
  assert.ok(f.calls.length > 0);
});

test('T39 profile prevents changes and private log access while keeping the exit route', async () => {
  const f = await boundFixture();
  const app = await openDemo(f);
  const saved = new Map(f.files);
  assert.ok(!app.profile().props.headerAction);
  for (const title of ['切换账号', '退出账号']) {
    assert.ok(app.find(app.profile(), props => props?.title === title).props.disabled);
  }
  app.find(app.profile(), props => props?.title === '关于').props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/about']);
  assert.equal(app.find(app.about(), props => props?.title === '查看日志'), undefined);
  assert.equal(app.find(app.about(), props => props?.onAutomaticChange), undefined);
  app.find(app.about(), props => props?.title === '调试设置').props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/lab']);
  assert.equal(app.find(app.lab(), props => props?.title === '发起签到提醒'), undefined);
  const demo = app.render();
  assert.equal(await demo.setSettings({ showWeekends: true }), false);
  assert.equal(await demo.logout([recoveryAccount.lntId]), false);
  assert.deepEqual(f.files, saved);
  assert.equal(switchDemo(app, false).data.account.lntId, recoveryAccount.lntId);
});

test('T39 foreground keeps demo day and replans local reminders without checking school attendance', async () => {
  const f = await boundFixture();
  let reads = 0, syncs = 0;
  f.refreshAttendanceNotices = async () => { reads++; };
  f.syncClassReminders = f.syncExamReminders = async () => { syncs++; return true; };
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render(); app.runStartupEffects(); await tick();
  app.render(); app.runStartupEffects(); await tick();
  const before = syncs;
  const calls = f.calls.length;
  switchDemo(app, true);
  app.runStartupEffects();
  assert.equal(app.todoClock.listeners.size, 1);
  app.schedulePage();
  const leave = app.focusSchedule();
  app.todoClock.emit('background');
  app.todoClock.now += 14 * 86400000;
  app.todoClock.emit('active');
  app.render();
  leave();
  assert.equal(reads, 0);
  assert.equal(syncs, before + 2);
  assert.equal(f.calls.length, calls);
  assert.equal(app.schedulePage().props.title, '第 15 周');
  assert.ok(app.find(app.today(), props => props?.todo?.deadline === '今天 23:59'));
  switchDemo(app, false);
  app.runStartupEffects();
  app.todoClock.emit('active');
  assert.equal(reads, 1);
  assert.equal(syncs, before + 4);
});
