import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { moveAsync } from 'expo-file-system/legacy';
import { CALLBACK, CAS_LOGIN, IDENTITY, JW_APP, LNT_HOME, createSchoolBrowser } from './school-browser';
import { defaultSettings, settingsFrom, lntTermFrom, type GlobalSettings, type Account, type SchoolDevice, type Credentials, type SchoolSessions } from './learning';
import { captureSchoolCookies, schoolHttpUrl, schoolJarFrom, setSchoolCookies } from './school-cookies';
import { credentialError, extractSchoolLoginForm, encryptSchoolPassword } from './school-auth.ts';
import { CookieJar } from 'tough-cookie';
import { numberReceipt } from './attendance.ts';
import { isPosition, wgs84ToGcj02 } from './location-attendance.ts';
import { qrReceipt } from './qr.ts';
import './runtime-logs';
import { examTermCode, examsFrom, examCacheFrom, type ExamCache } from './exams.ts';
import { logRuntime, trackRuntime } from './runtime-logger';

const fail = (code: string, httpStatus?: number) => Object.assign(Error(code), { code, httpStatus });
const validId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const validStudentNumber = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const cache = () => new File(Paths.document, 'school-learning.json');
const temporary = () => new File(Paths.document, 'school-learning.tmp');
const logoutMarker = () => new File(Paths.document, 'school-logout');
function clearAccountReminderFiles(id: number) {
  for (const suffix of ['tmp', 'json']) {
    const file = new File(Paths.document, `school-reminders-${id}.${suffix}`);
    if (file.exists) file.delete();
  }
}
const reminderJob = Platform.OS === 'android' ? requireOptionalNativeModule<{
  retainClassReminderDeliveries(ids: number[]): Promise<void>;
}>('SchoolReminderJob') : null;
async function clearUnownedReminderData(accounts: Account[] = []) {
  const owners = new Set(accounts.map(account => account.lntId));
  let failed = false;
  for (const file of Paths.document.list()) {
    const match = /^school-reminders-([1-9]\d*)\.(?:json|tmp)$/.exec(file.name);
    if (!(file instanceof File) || !match || owners.has(Number(match[1]))) continue;
    try { file.delete(); } catch { failed = true; }
  }
  try { await reminderJob?.retainClassReminderDeliveries([...owners]); } catch { failed = true; }
  if (failed) throw fail('CLEANUP_FAILED');
}
const requestTimeout = 30000;
const academicProfileUrl = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/initXsxx.do?XH=';
const endpoints = {
  profile: 'https://lnt.xmu.edu.cn/api/profile',
  todos: 'https://lnt.xmu.edu.cn/api/todos?no-intercept=true',
  lntTerms: 'https://lnt.xmu.edu.cn/api/semesters',
  courses: 'https://lnt.xmu.edu.cn/api/my-courses',
  rollcalls: 'https://lnt.xmu.edu.cn/api/radar/rollcalls?api_version=1.1.0',
  jwTerms: 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/modules/xskcb/kfdxnxqcx.do',
};
let generation = 0;
let authenticating: ReturnType<SchoolDevice['authenticate']> | null = null;
let clearing: Promise<void> | null = null;
let mustClear = false;
type System = keyof SchoolSessions;
function systemError(system: System, error: unknown) {
  const failure = error as { code?: string; message?: string; httpStatus?: number };
  const code = failure?.code ?? (['INVALID_EXAM_TERM', 'INVALID_EXAMS', 'INVALID_LNT_TERM', 'UNTRUSTED_LINK'].includes(failure?.message ?? '')
    ? failure.message! : 'INVALID_RESPONSE');
  return Object.assign(fail(code, failure?.httpStatus), { system });
}
type BoundSession = SchoolSessions & { staged?: boolean; account: Account; credentials?: Credentials };
type CachedLearning = { version: 1; account: Account };
type CachedSession = { account: Account; credentials?: Credentials; lnt?: unknown; jw?: unknown };
type SchoolResponse = { url: string; httpStatus: number; contentType: string; text: string; bytes?: Uint8Array; location: string | null; headers: readonly (readonly [string, string])[] };
const lntOrigin = new URL(LNT_HOME).origin;
const lntLogin = 'https://c-identity.xmu.edu.cn/auth/realms/xmu/protocol/cas/login';
const renewalHosts = new Set(['lnt.xmu.edu.cn', 'c-identity.xmu.edu.cn', 'ids.xmu.edu.cn']);
const redirects = new Set([301, 302, 303, 307, 308]);
let active: BoundSession | null = null;
let restored = false;
let sessionFailure = 'AUTH_REQUIRED';
let persistence = Promise.resolve();
type Recovery = { abort(): void; signal: AbortSignal; drain: Promise<void>; result: Promise<void>; waiters: number; foreground: boolean; committing: boolean; settled: boolean; backgroundCancelled: boolean };
const recovering = new Map<System, Recovery>();
const requests = new Map<AbortController, Promise<unknown>>();
const writes = new Set<Promise<unknown>>();
export const schoolBrowser = createSchoolBrowser(() => {
  generation++;
  for (const controller of requests.keys()) controller.abort();
});
function check(version: number, signal?: AbortSignal) {
  if (generation !== version || mustClear || signal?.aborted) throw fail('CANCELLED');
}
function assertLntAccount(expected: Account, actual: Account) {
  if (expected.lntId !== actual.lntId || expected.studentNumber !== actual.studentNumber) throw fail('AUTH_REQUIRED');
}
function boundSession(version: number, account: Account) {
  check(version);
  if (!active || authenticating) throw Object.assign(fail(sessionFailure), { needsLogin: true });
  if (!account) throw fail('AUTH_REQUIRED');
  assertLntAccount(account, active.account);
  return active;
}
type RequestOptions = { jar?: CookieJar; signal?: AbortSignal; read?: 'json' | 'binary' | 'navigation' };
function request(url: string, version: number, init: RequestInit, { jar, signal, read }: RequestOptions = {}) {
  check(version, signal);
  const target = schoolHttpUrl(url);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, requestTimeout);
  const started = Date.now();
  let httpStatus: number | undefined;
  let stopWaiting: (() => void) | undefined;
  const interrupted = read ? new Promise<never>((_, reject) => {
    stopWaiting = () => reject(fail('TIMEOUT'));
    controller.signal.addEventListener('abort', stopWaiting, { once: true });
  }) : null;
  const transport = (async () => {
    const { fetch } = await import('expo/fetch');
    check(version, controller.signal);
    const headers = new Headers(init.headers);
    const cookie = jar?.getCookieStringSync(target.href);
    if (cookie) headers.set('Cookie', cookie);
    const response = await fetch(target.href, { ...init, headers, credentials: 'omit', redirect: 'manual', signal: controller.signal });
    httpStatus = response.status;
    if (read) check(version, controller.signal);
    const bytes = read === 'binary' && response.status === 200 ? new Uint8Array(await response.arrayBuffer()) : undefined;
    const text = bytes ? '' : await response.text();
    check(version, controller.signal);
    const actual = schoolHttpUrl(response.url);
    if (actual.href !== target.href && read !== 'navigation') throw fail('INVALID_RESPONSE');
    return { url: actual.href, text, bytes, contentType: response.headers.get('content-type') ?? '', httpStatus: response.status,
      location: response.headers.get('location'), headers: response._rawHeaders } satisfies SchoolResponse;
  })();
  const task = (interrupted ? Promise.race([transport, interrupted]) : transport).catch(error => {
    check(version, signal);
    if ((error as { code?: string } | null)?.code === 'INVALID_RESPONSE') throw error;
    throw fail(controller.signal.aborted ? 'TIMEOUT' : 'NETWORK', httpStatus);
  }).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (stopWaiting) controller.signal.removeEventListener('abort', stopWaiting);
  });
  requests.set(controller, task);
  if (init.method === 'PUT') writes.add(task);
  const finished = () => { requests.delete(controller); writes.delete(task); };
  void task.then(finished, finished);
  void task.then(response => logRuntime('school-request', response.httpStatus < 400 ? 'success' : 'failed', { httpStatus: response.httpStatus }, Date.now() - started),
    error => logRuntime('school-request', error?.code === 'CANCELLED' ? 'cancelled' : 'failed', error, Date.now() - started));
  return task;
}
function sessionExpired(response: SchoolResponse) {
  if (response.httpStatus === 401) return true;
  if (!redirects.has(response.httpStatus) || !response.location) return false;
  try {
    const target = schoolHttpUrl(new URL(response.location, response.url).href);
    const page = target.origin + target.pathname;
    return page === CAS_LOGIN || (new URL(response.url).origin === lntOrigin && page === lntLogin);
  } catch { return false; }
}
function schoolResult(response: SchoolResponse, write = false) {
  const { httpStatus } = response;
  if (sessionExpired(response)) throw fail('AUTH_REQUIRED', httpStatus);
  if (httpStatus !== 200 && (!write || redirects.has(httpStatus))) throw fail('HTTP_ERROR', httpStatus);
  return response;
}
function cachedSession({ account, credentials, lnt, jw }: BoundSession): CachedSession {
  return { account, credentials, lnt: lnt?.serializeSync(), jw: jw?.serializeSync() };
}
async function persistSession(session: BoundSession, version: number,
  { signal, beforeCommit, login = false, rotation }: {
    signal?: AbortSignal; beforeCommit?: () => void; login?: boolean; rotation?: { system: System; jar: CookieJar };
  } = {}) {
  if (session.staged) return;
  try {
    return await persistCache(cache => {
      const { account } = session;
      const previous = cache.accounts.find(entry => entry.account.lntId === account.lntId);
      const pending = !previous && cache.pending?.account.lntId === account.lntId ? cache.pending : undefined;
      if (!login && !pending && (!previous || cache.selectedId !== account.lntId)) throw fail('AUTH_REQUIRED');
      if (previous || pending) assertLntAccount((previous ?? pending)!.account, account);
      else if (login) clearAccountReminderFiles(account.lntId);
      if (rotation) {
        const entry = previous ?? pending!;
        if (!entry.session) throw fail('AUTH_REQUIRED');
        entry.session[rotation.system] = rotation.jar.serializeSync();
        return cache;
      }
      const entry = { account, exams: previous?.exams, learning: previous?.learning ? { ...previous.learning, account } : null,
        session: cachedSession(session) };
      if (!previous) return { ...cache, pending: entry };
      return { ...cache, pending: undefined, selectedId: account.lntId, accounts: [...cache.accounts.filter(item => item.account.lntId !== account.lntId), entry] };
    }, version, signal, beforeCommit);
  } catch (error) {
    check(version, signal);
    if (['AUTH_REQUIRED', 'TIMEOUT'].includes((error as { code?: string })?.code ?? '')) throw error;
    throw fail('COOKIE_STORAGE');
  }
}
function profileAccount(value: unknown): Account {
  const profile = value as { id?: unknown; user_no?: unknown; name?: unknown; success?: boolean } | null;
  if (profile?.success === false || !validId(profile?.id) || !validStudentNumber(profile.user_no)) throw fail('INVALID_RESPONSE');
  return { lntId: profile.id, studentNumber: profile.user_no, name: typeof profile.name === 'string' ? profile.name : '' };
}
async function verifyProfile(jar: CookieJar, version: number) {
  const url = endpoints.profile;
  const response = schoolResult(await request(url, version, { headers: { Accept: 'application/json' } }, { jar }));
  const account = profileAccount(jsonResponse(response));
  setSchoolCookies(jar, url, response.headers);
  return account;
}
function recover(system: System, session: BoundSession, version: number, url: string, expired: SchoolResponse) {
  const controller = new AbortController();
  const { signal } = controller;
  let interrupt!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const abort = (code = 'CANCELLED') => { interrupt(fail(code)); controller.abort(); };
  const deadline = Date.now() + requestTimeout;
  const timer = setTimeout(() => abort('TIMEOUT'), requestTimeout);
  const drain = (async () => {
    if (system === 'lnt' && writes.size) await Promise.allSettled(writes);
    check(version, signal);
    const previous = system === 'lnt' ? schoolJarFrom(session.lnt!.serializeSync()) : undefined;
    if (previous) setSchoolCookies(previous, url, expired.headers);
    const jar = await openSession(system, () => recovery.foreground ? session.credentials : undefined, signal, previous);
    await persistSession(session, version, {
      signal, rotation: { system, jar }, beforeCommit: () => {
        if (Date.now() >= deadline) throw fail('TIMEOUT');
        recovery.committing = true;
        clearTimeout(timer);
      },
    });
    check(version);
    session[system] = jar;
  })().finally(() => { recovery.settled = true; });
  const result = trackRuntime('renewal', () => Promise.race([drain, interrupted])).finally(() => clearTimeout(timer));
  const recovery: Recovery = { abort, signal, drain, result, waiters: 0, foreground: false, committing: false, settled: false, backgroundCancelled: false };
  recovering.set(system, recovery);
  return recovery;
}
async function waitForRecovery(recovery: Recovery, version: number, signal?: AbortSignal) {
  check(version, signal);
  if (recovery.backgroundCancelled) {
    await recovery.drain.catch(() => {});
    check(version, signal);
    return false;
  }
  if (!signal) recovery.foreground = true;
  recovery.waiters++;
  let abort: (() => void) | undefined;
  try {
    if (!signal) await recovery.result;
    else await Promise.race([recovery.result, new Promise<never>((_, reject) => {
      abort = () => reject(fail('CANCELLED'));
      signal.addEventListener('abort', abort, { once: true });
    })]);
    check(version, signal);
    return true;
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    if (--recovery.waiters === 0 && signal?.aborted && !recovery.committing && !recovery.settled && !recovery.signal.aborted) {
      recovery.backgroundCancelled = true;
      recovery.abort();
    }
  }
}
function cancelRecoveries() {
  const drains = Array.from(recovering.values(), recovery => {
    recovery.abort();
    return recovery.drain;
  });
  recovering.clear();
  return drains;
}
const examOrigin = 'https://jw.xmu.edu.cn';
const examQuery = examOrigin + '/jwapp/sys/studentWdksapApp/modules/wdksap/cxxsksap.do';
async function enterExam(jar: CookieJar, version: number) {
  let url = examOrigin + '/appShow?appId=4768574631264620';
  let changed = false;
  for (let hop = 0; hop < 10; hop++) {
    const response = await request(url, version, { headers: { Accept: 'text/html' } }, { jar, read: 'navigation' });
    const page = new URL(response.url);
    if (response.httpStatus === 401) return { expired: response };
    if (page.origin !== examOrigin && page.origin !== new URL(CAS_LOGIN).origin) throw fail('UNTRUSTED_LINK');
    changed = setSchoolCookies(jar, response.url, response.headers) || changed;
    if (redirects.has(response.httpStatus)) {
      if (!response.location) throw fail('HTTP_ERROR', response.httpStatus);
      const next = schoolHttpUrl(new URL(response.location, response.url).href);
      if (next.origin !== examOrigin && next.origin + next.pathname !== CAS_LOGIN) throw fail('UNTRUSTED_LINK');
      url = next.href;
      continue;
    }
    schoolResult(response);
    if (page.origin + page.pathname === CAS_LOGIN) return { expired: response };
    if (page.origin !== examOrigin || !response.contentType.includes('html')) throw fail('INVALID_RESPONSE');
    return { changed };
  }
  throw fail('INVALID_RESPONSE');
}
type QueryContext = { version: number; account: Account; signal?: AbortSignal; binary?: boolean; renewed?: boolean };
async function query(url: string, context: QueryContext, init: RequestInit = { headers: { Accept: context.binary ? '*/*' : 'application/json' } }): Promise<unknown> {
  const { version, account, signal, binary } = context;
  check(version, signal);
  const session = boundSession(version, account);
  const system = new URL(url).origin === lntOrigin ? 'lnt' : 'jw';
  // 同时发出的请求即使稍后才收到 401，也共享这一轮续登的失败结果。
  let observed = recovering.get(system);
  if (observed && !observed.settled && await waitForRecovery(observed, version, signal)) context.renewed = true;
  const jar = session[system];
  if (!jar) throw fail('AUTH_REQUIRED');
  const entry = url === examQuery ? await enterExam(jar, version) : undefined;
  const response = entry?.expired ?? await request(url, version, init, { jar, signal, read: binary ? 'binary' : 'json' });
  check(version, signal);
  if (entry?.expired || sessionExpired(response)) {
    if (context.renewed) {
      if (session[system] !== jar) throw fail('CANCELLED');
      throw fail('AUTH_REQUIRED', response.httpStatus);
    }
    while (session[system] === jar) {
      const latest = recovering.get(system);
      const recovery = latest && latest !== observed ? latest : recover(system, session, version, url, response);
      if (await waitForRecovery(recovery, version, signal)) break;
      observed = recovery;
    }
    context.renewed = true;
    return query(url, context, init);
  }
  if (response.httpStatus !== 200) throw fail('HTTP_ERROR', response.httpStatus);
  if (binary && (!response.bytes || response.contentType.includes('json') || response.contentType.includes('html'))) throw fail('INVALID_RESPONSE');
  const data = binary ? response.bytes : jsonResponse(response);
  const latest = recovering.get(system);
  if (session[system] === jar && (!latest || latest.settled) && (setSchoolCookies(jar, url, response.headers) || entry?.changed)) {
    await persistSession(session, version, { rotation: { system, jar } });
  }
  check(version, signal);
  return data;
}
async function read(...[action, params, account, signal]: Parameters<SchoolDevice['read']>): Promise<unknown> {
  const version = generation;
  check(version, signal);
  const context = { version, account, signal };
  if (action === 'homework') {
    if (!validId(params?.activityId) || !account) throw fail('INVALID_RESPONSE');
    return query(`${lntOrigin}/api/activities/${params.activityId}`, context);
  }
  if (action === 'homeworkUpload') {
    if (!validId(params?.referenceId) || !account) throw fail('INVALID_RESPONSE');
    return query(`${lntOrigin}/api/uploads/reference/${params.referenceId}/blob`, { ...context, binary: true });
  }
  if (action === 'courses') {
    if (!validId(params?.semesterId)) throw fail('INVALID_SEMESTER');
    const courses: unknown[] = [];
    let pages = 1, total = 0;
    for (let page = 1; page <= pages; page++) {
      const result = await query(endpoints.courses, context, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ page, page_size: 100, fields: 'id,course_code,name,semester_id', conditions: { semester_id: [params.semesterId] } }),
      }) as { success?: unknown; courses?: unknown; pages?: unknown; total?: unknown } | null;
      if (result?.success === false || !Array.isArray(result?.courses) || !Number.isSafeInteger(result.pages) || (result.pages as number) < 0
        || !Number.isSafeInteger(result.total) || (result.total as number) < 0
        || page > 1 && (result.pages !== pages || result.total !== total)) throw fail('INVALID_RESPONSE');
      pages = result.pages as number; total = result.total as number;
      if (pages > Math.max(1, total) || (pages === 0 && total !== 0) || result.courses.length > 100
        || (page < pages && result.courses.length === 0)) throw fail('INVALID_RESPONSE');
      courses.push(...result.courses);
      if (courses.length > total) throw fail('INVALID_RESPONSE');
    }
    if (courses.length !== total) throw fail('INVALID_RESPONSE');
    return { courses };
  }
  if (action === 'history') {
    if (!validId(params?.courseId)) throw fail('INVALID_HISTORY_QUERY');
    const owner = boundSession(version, account).account;
    return query(`${lntOrigin}/api/course/${params.courseId}/student/${owner.lntId}/rollcalls`, context);
  }
  if (action === 'jwWeek' || action === 'jwSchedule') {
    if (!/^\d{4}[123]$/.test(params?.jwTermCode ?? '')) throw fail('INVALID_TERM');
    const form = new URLSearchParams({ XNXQDM: params.jwTermCode });
    const root = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/';
    if (action === 'jwWeek') return query(root + 'getZcxx.do?' + form, context);
    return query(root + 'queryXspkjg.do', context, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(),
    });
  }
  return query(endpoints[action], context);
}
function jsonResponse(response: { contentType: string; text: string }): unknown {
  if (!response.contentType.includes('json')) throw fail('INVALID_RESPONSE');
  try { return JSON.parse(response.text); } catch { throw fail('INVALID_RESPONSE'); }
}
async function authenticate(version: number) {
  check(version);
  let stage = 'native';
  try {
    const { default: cookies } = await import('@preeternal/react-native-cookie-manager');
    if (!await cookies.clearAllStores()) throw fail('COOKIE_STORAGE');
    stage = 'pkce';
    const random = await Crypto.getRandomBytesAsync(48);
    const state = Array.from(random.slice(0, 16), value => value.toString(16).padStart(2, '0')).join('');
    const verifier = Array.from(random.slice(16), value => value.toString(16).padStart(2, '0')).join('');
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
    const challenge = digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    check(version);
    const params = new URLSearchParams({ client_id: 'TronClassH5', response_type: 'code', scope: 'openid',
      redirect_uri: CALLBACK, state, code_challenge: challenge, code_challenge_method: 'S256' });
    stage = 'authorize';
    const code = await schoolBrowser.authenticate(`${IDENTITY}/auth?${params}`);
    check(version);
    stage = 'token';
    const tokenUrl = `${IDENTITY}/token`;
    const tokenResponse = schoolResult(await request(tokenUrl, version, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: 'TronClassH5', grant_type: 'authorization_code', code,
        redirect_uri: CALLBACK, code_verifier: verifier, scope: 'openid' }).toString(),
    }));
    let token: unknown;
    try { token = JSON.parse(tokenResponse.text).access_token; } catch { throw fail('INVALID_TOKEN'); }
    if (typeof token !== 'string' || !token.trim()) throw fail('INVALID_TOKEN');
    stage = 'academic';
    await schoolBrowser.initializeAcademic();
    check(version);
    stage = 'flush';
    let jar: CookieJar;
    try {
      jar = await captureSchoolCookies(url => cookies.getAsArray(url));
    } catch {
      check(version);
      throw fail('COOKIE_STORAGE');
    }
    check(version);
    stage = 'lnt';
    const loginUrl = LNT_HOME + 'api/login?login=access_token';
    const login = schoolResult(await request(loginUrl, version, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ access_token: token, org_id: 1 }),
    }, { jar }));
    setSchoolCookies(jar, loginUrl, login.headers);
    const account = await verifyProfile(jar, version);
    stage = 'academic-probe';
    const identityResponse = schoolResult(await request(academicProfileUrl, version, { headers: { Accept: 'application/json' } }, { jar }));
    const academicIdentity = jsonResponse(identityResponse) as { success?: boolean; data?: { XH?: unknown }[] } | null;
    if (academicIdentity?.success === false || !Array.isArray(academicIdentity?.data)
      || academicIdentity.data[0]?.XH !== account.studentNumber) throw fail('INVALID_ACADEMIC_SESSION');
    setSchoolCookies(jar, academicProfileUrl, identityResponse.headers);
    stage = 'flush';
    return await bindAccount({ account, lnt: jar, jw: jar }, version, schoolBrowser.beginCommit);
  } catch (cause) {
    const { code: rawCode, httpStatus, nativeCode } = (cause as { code?: string; httpStatus?: number; nativeCode?: number }) ?? {};
    // Only known codes and numeric statuses may leave the authentication boundary.
    const code = rawCode && ['CANCELLED', 'AUTH_REQUIRED', 'HTTP_ERROR', 'NETWORK', 'TIMEOUT', 'INVALID_RESPONSE', 'INVALID_TOKEN',
      'INVALID_ACADEMIC_SESSION', 'INVALID_CALLBACK', 'AUTH_FAILED', 'BUSY', 'UNTRUSTED_LINK', 'INVALID_AUTHORIZATION',
      'WEBVIEW_PROCESS_GONE', 'COOKIE_STORAGE'].includes(rawCode) ? rawCode : 'UNEXPECTED';
    const diagnostic = { stage, code,
      ...(typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? { httpStatus } : {}),
      ...(Number.isSafeInteger(nativeCode) ? { nativeCode } : {}) };
    if (code !== 'CANCELLED') console.warn('[school-login]', diagnostic);
    throw Object.assign(Error(code), { ...diagnostic, loginStage: stage });
  }
}
type CachedAccount = { account: Account; learning: CachedLearning | null; session: CachedSession | null; exams?: ExamCache | null };
type LocalCache = { version: 6; selectedId: number | null; settings: GlobalSettings; accounts: CachedAccount[]; pending?: CachedAccount };
const emptyCache = (): LocalCache => ({ version: 6, selectedId: null, settings: defaultSettings(), accounts: [] });
const selectedEntry = (data: LocalCache) => data.accounts.find(entry => entry.account.lntId === data.selectedId);
function learningAccount(learning: CachedLearning | null) {
  const account = learning?.account;
  if (!validId(account?.lntId) || !validStudentNumber(account.studentNumber)) throw fail('INVALID_CACHE');
  return account;
}
function readCache(): Promise<LocalCache> { return trackRuntime('cache-read', async () => {
  const file = cache();
  if (!file.exists) return emptyCache();
  const contents = await file.text();
  let data;
  try { data = JSON.parse(contents); } catch { throw fail('INVALID_CACHE'); }
  if (Number.isInteger(data?.version) && data.version >= 1 && data.version < 6) return emptyCache();
  if (data?.version !== 6 || !Array.isArray(data.accounts)) throw fail('INVALID_CACHE');
  const accounts: CachedAccount[] = data.accounts.map((entry: CachedAccount) => {
    const { account, learning, session } = entry;
    const exams = entry.exams === undefined ? undefined : examCacheFrom(entry.exams);
    if (!validId(account?.lntId) || !validStudentNumber(account.studentNumber) || typeof account.name !== 'string'
      || learning?.version !== 1) throw fail('INVALID_CACHE');
    assertLntAccount(account, learningAccount(learning));
    try {
      if (session) assertLntAccount(account, session.account);
      return { account, learning, session, exams };
    } catch { return { account, learning, session: null, exams }; }
  });
  if (new Set(accounts.map(entry => entry.account.lntId)).size !== accounts.length
    || (data.selectedId !== null && !accounts.some(entry => entry.account.lntId === data.selectedId))) throw fail('INVALID_CACHE');
  const pending = data.pending as CachedAccount | undefined;
  if (pending && (!validId(pending.account?.lntId) || !validStudentNumber(pending.account.studentNumber)
    || typeof pending.account.name !== 'string' || pending.learning !== null || !pending.session
    || accounts.some(entry => entry.account.lntId === pending.account.lntId))) throw fail('INVALID_CACHE');
  if (pending) assertLntAccount(pending.account, pending.session!.account);
  return { version: 6, selectedId: data.selectedId, settings: settingsFrom(data.settings), accounts, pending };
}); }
function persistCache(update: (previous: LocalCache) => LocalCache | Promise<LocalCache>, version: number, signal?: AbortSignal, beforeCommit?: () => void) {
  const saved = persistence.then(() => trackRuntime('cache-write', async () => {
    check(version, signal);
    const previous = await readCache();
    check(version, signal);
    const next = await update(previous);
    check(version, signal);
    const value = JSON.stringify(next);
    const file = temporary();
    try {
      try { await file.write(value); } catch { throw fail('CACHE_STORAGE'); }
      const move = { from: file.uri, to: cache().uri };
      check(version, signal);
      beforeCommit?.();
      // File.move deletes the destination first; legacy moveAsync uses Android's same-directory renameTo.
      try { await moveAsync(move); } catch { throw fail('CACHE_STORAGE'); }
    } finally { if (file.exists) file.delete(); }
    return next;
  }));
  persistence = saved.then(() => {}, () => {});
  return saved;
}
async function stopSession() {
  const version = ++generation;
  const drains = cancelRecoveries();
  for (const controller of requests.keys()) controller.abort();
  await Promise.allSettled([schoolBrowser.close(), ...drains, persistence, ...requests.values()]);
  check(version);
  return version;
}
function clear(): Promise<void> {
  if (clearing) return clearing;
  generation++; mustClear = true;
  active = null;
  restored = false;
  sessionFailure = 'AUTH_REQUIRED';
  const drains = cancelRecoveries();
  const browserClosed = schoolBrowser.close();
  for (const controller of requests.keys()) controller.abort();
  const pending = [...requests.values(), authenticating, ...drains, persistence, browserClosed];
  clearing = (async () => {
    const marker = logoutMarker();
    // An interrupted logout must never restore the previous account on the next launch.
    try { await marker.write('pending'); } catch { /* Still attempt cache and WebView removal. */ }
    await Promise.allSettled(pending);
    const results = await Promise.allSettled([
      (async () => {
        for (const file of [cache(), temporary()]) if (file.exists) file.delete();
        await clearUnownedReminderData();
      })(),
      // shortcut: Site storage and HTTP auth data are not covered; revisit library support if full erasure is required.
      import('@preeternal/react-native-cookie-manager').then(({ default: cookies }) => cookies.clearAllStores()),
    ]);
    if (results.some(result => result.status === 'rejected' || result.value === false)) throw fail('CLEANUP_FAILED');
    if (marker.exists) marker.delete();
    mustClear = false;
  })().finally(() => { clearing = null; });
  return clearing;
}
async function answerRollcall(rollcallId: string, kind: 'number' | 'qr' | 'location', payload: Record<string, unknown>, receipt: typeof numberReceipt, account: Account) {
  if (typeof rollcallId !== 'string' || !rollcallId.trim()) throw fail('INVALID_ATTENDANCE');
  const version = generation;
  if (!account) throw fail('AUTH_REQUIRED');
  const recovery = recovering.get('lnt');
  if (recovery && !recovery.settled) await waitForRecovery(recovery, version);
  const session = boundSession(version, account);
  if (!session.lnt) throw fail('AUTH_REQUIRED');
  const url = `https://lnt.xmu.edu.cn/api/rollcall/${encodeURIComponent(rollcallId)}/${kind === 'location' ? 'answer' : `answer_${kind}_rollcall`}`;
  const response = schoolResult(await request(url, version, {
    method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: Crypto.randomUUID(), ...payload }),
  }, { jar: session.lnt }), true);
  if (response.contentType.includes('html')) throw fail('INVALID_RESPONSE', response.httpStatus);
  const body = response.text.trim() ? jsonResponse(response) : null;
  if (active === session && setSchoolCookies(session.lnt, url, response.headers)) {
    await persistSession(session, version, { rotation: { system: 'lnt', jar: session.lnt } }).catch(() => {});
  }
  check(version);
  return receipt(response.httpStatus, body);
}
async function restoreCache(data: LocalCache, version: number) {
  check(version);
  const accounts = data.accounts.map(entry => entry.account);
  let reminderCleanupFailed = false;
  try { await clearUnownedReminderData(accounts); }
  catch (error) {
    reminderCleanupFailed = true;
    void logRuntime('cache-clear', 'failed', error);
  }
  check(version);
  const entry = selectedEntry(data);
  const session = entry?.session;
  if (!restored && !authenticating) {
    if (session && entry?.learning) {
      try {
        active = { account: session.account, credentials: session.credentials, lnt: session.lnt ? schoolJarFrom(session.lnt) : undefined,
          jw: session.jw ? schoolJarFrom(session.jw) : undefined };
      }
      catch { sessionFailure = 'COOKIE_STORAGE'; }
    }
    restored = true;
  }
  return { exams: entry?.exams ?? null, learning: entry?.learning ?? null, account: entry?.account.lntId === active?.account.lntId ? active?.account ?? null : null, selected: entry?.account ?? null, accounts, settings: data.settings, reminderCleanupFailed };
}


async function openSession(system: System, getCredentials: () => Credentials | undefined, signal?: AbortSignal, previous?: CookieJar): Promise<CookieJar> {
  const version = generation;
  const jar = previous ?? new CookieJar();
  const headers = { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' };
  const lnt = system === 'lnt';
  let url = lnt ? LNT_HOME : JW_APP;
  let init: RequestInit = { headers };
  let submitted = false;
  for (let hop = 0; hop < 15; hop++) {
    const response = await request(url, version, init, { jar, signal, read: 'navigation' });
    if (response.url !== url) throw fail('INVALID_RESPONSE');
    setSchoolCookies(jar, url, response.headers);
    if (redirects.has(response.httpStatus)) {
      if (!response.location) throw fail('INVALID_RESPONSE');
      let next: URL;
      try { next = schoolHttpUrl(new URL(response.location, url).href); }
      catch { throw fail('UNTRUSTED_LINK'); }
      if (lnt ? !renewalHosts.has(next.hostname) : !['ids.xmu.edu.cn', 'jw.xmu.edu.cn'].includes(next.hostname)) throw fail('UNTRUSTED_LINK');
      url = next.href;
      init = { headers };
      continue;
    }
    if (response.httpStatus !== 200) throw fail('HTTP_ERROR', response.httpStatus);
    if (init.method === 'POST' && credentialError(response.text)) throw fail('INVALID_CREDENTIALS', response.httpStatus);
    const page = new URL(url);
    const landed = lnt ? page.origin === lntOrigin && page.pathname === '/user/index'
      : page.hostname === 'jw.xmu.edu.cn' && page.pathname.startsWith('/gsapp/sys/wdkbapp/');
    if ((submitted || previous) && landed && jar.getCookiesSync(lnt ? endpoints.profile : endpoints.jwTerms)
      .some(cookie => cookie.key === (lnt ? 'session' : 'GS_SESSIONID') && cookie.value)) return jar;
    if (submitted || page.origin + page.pathname !== CAS_LOGIN) throw fail('INVALID_RESPONSE');
    const credentials = getCredentials();
    if (!credentials) throw fail('AUTH_REQUIRED');
    const services = page.searchParams.getAll('service');
    if (services.length !== 1 || !services[0].startsWith(lnt ? 'https://c-identity.xmu.edu.cn/' : 'https://jw.xmu.edu.cn/')) {
      throw fail('UNTRUSTED_LINK');
    }
    const { fields, salt } = extractSchoolLoginForm(response.text);
    const bytes = await Crypto.getRandomBytesAsync(80);
    const password = encryptSchoolPassword(credentials.password, salt, bytes);
    init = {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Origin: page.origin, Referer: url },
      body: new URLSearchParams({ ...fields, username: credentials.username, password, cllt: 'userNameLogin', _eventId: 'submit' }).toString(),
    };
    submitted = true;
  }
  throw fail('INVALID_RESPONSE');
}

async function bindSessions(credentials: Credentials, { lnt, jw }: SchoolSessions) {
  const version = await stopSession();
  const cache = await readCache();
  const account = lnt ? await verifyProfile(lnt, version).catch(error => { throw Object.assign(error, { system: 'lnt' }); })
    : jw && cache.accounts.find(entry => entry.session?.credentials?.username === credentials.username)?.account;
  if (!account) throw fail('AUTH_REQUIRED');
  const entry = cache.accounts.find(item => item.account.lntId === account.lntId);
  if (entry) assertLntAccount(entry.account, account);
  check(version);
  active = { account, credentials, lnt, jw, staged: true };
  restored = true;
  return { account, exams: entry?.exams ?? null, learning: entry?.learning ?? null,
    accounts: cache.accounts.map(item => item.account), settings: cache.settings };
}

async function bindAccount(session: BoundSession, version: number, beforeCommit?: () => void) {
  const saved = (await persistSession(session, version, { login: true, beforeCommit }))!;
  check(version);
  active = session;
  restored = true;
  sessionFailure = 'AUTH_REQUIRED';
  const entry = saved.pending ?? selectedEntry(saved);
  return { account: session.account, exams: entry?.exams ?? null, learning: entry?.learning ?? null,
    accounts: saved.accounts.map(item => item.account), settings: saved.settings };
}

export const schoolDevice: SchoolDevice = {
  async openSession(system, credentials, signal) {
    try { return await openSession(system, () => credentials, signal); }
    catch (error) { throw systemError(system, error); }
  },
  bindSessions,
  async load() {
    if (logoutMarker().exists || mustClear) await clear();
    const version = generation;
    await persistence;
    return restoreCache(await readCache(), version);
  },
  async readExams(account, currentTerm) {
    const version = generation;
    if (!boundSession(version, account).jw) throw Object.assign(fail('AUTH_REQUIRED'), { system: 'jw' });
    let current = currentTerm;
    if (!current) {
      try { current = lntTermFrom(await read('lntTerms', undefined, account)); }
      catch (error) { throw systemError('lnt', error); }
    }
    try {
      const term = examTermCode(current.name);
      const result = await query(examQuery, { version, account }, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ XNXQDM: term }).toString(),
      });
      return { term, rows: examsFrom(result, term, account.studentNumber) };
    } catch (error) { throw systemError('jw', error); }
  },
  async saveExams(account, exams) {
    await persistCache(previous => {
      const entry = selectedEntry(previous);
      if (!entry) throw fail('AUTH_REQUIRED');
      assertLntAccount(entry.account, account);
      return { ...previous, accounts: previous.accounts.map(item => item === entry ? { ...item, exams } : item) };
    }, generation);
  },
  async save(learning, exams) {
    const login = active?.staged ? active : null;
    await persistCache(previous => {
      if (learning?.version !== 1) throw fail('INVALID_CACHE');
      const account = learningAccount(learning);
      if (login) {
        assertLntAccount(login.account, account);
        const existing = previous.accounts.find(item => item.account.lntId === account.lntId);
        if (!existing) clearAccountReminderFiles(account.lntId);
        const entry = { account, learning, exams: exams ?? existing?.exams, session: cachedSession(login) };
        return { ...previous, selectedId: account.lntId, pending: undefined,
          accounts: existing ? previous.accounts.map(item => item === existing ? entry : item) : [...previous.accounts, entry] };
      }
      const pending = previous.pending?.account.lntId === account.lntId ? previous.pending : undefined;
      const entry = pending ?? selectedEntry(previous);
      if (!entry) throw fail('AUTH_REQUIRED');
      assertLntAccount(entry.account, account);
      const updated = { ...entry, learning, ...(exams !== undefined ? { exams } : {}) };
      return pending
        ? { ...previous, pending: undefined, selectedId: account.lntId, accounts: [...previous.accounts, updated] }
        : { ...previous, accounts: previous.accounts.map(item => item === entry ? updated : item) };
    }, generation);
    if (login) login.staged = false;
  },
  async discardLogin() {
    const version = await stopSession();
    active = null; restored = false; sessionFailure = 'AUTH_REQUIRED';
    const saved = await readCache();
    return restoreCache(saved, version);
  },
  async saveSettings(patch) {
    const saved = await persistCache(previous => ({ ...previous, settings: settingsFrom({ ...previous.settings, ...patch }) }), generation);
    return saved.settings;
  },
  async select(id) {
    const version = await stopSession();
    const { default: cookies } = await import('@preeternal/react-native-cookie-manager');
    if (!await cookies.clearAllStores()) throw fail('COOKIE_STORAGE');
    const saved = await persistCache(previous => {
      if (!previous.accounts.some(entry => entry.account.lntId === id)) throw fail('AUTH_REQUIRED');
      return { ...previous, pending: undefined, selectedId: id };
    }, version);
    active = null; restored = false; sessionFailure = 'AUTH_REQUIRED';
    return restoreCache(saved, version);
  },
  async remove(ids) {
    const version = await stopSession();
    const removing = new Set(ids);
    let removingSelected = false;
    const saved = await persistCache(async cache => {
      const accounts = cache.accounts.filter(entry => !removing.has(entry.account.lntId));
      if (cache.accounts.length - accounts.length !== removing.size) throw fail('AUTH_REQUIRED');
      removingSelected = cache.selectedId !== null && removing.has(cache.selectedId);
      if (removingSelected) {
        const { default: cookies } = await import('@preeternal/react-native-cookie-manager');
        if (!await cookies.clearAllStores()) throw fail('CLEANUP_FAILED');
      }
      return { ...cache, pending: undefined, accounts,
        selectedId: removingSelected ? accounts[0]?.account.lntId ?? null : cache.selectedId };
    }, version);
    if (removingSelected) { active = null; restored = false; sessionFailure = 'AUTH_REQUIRED'; }
    return restoreCache(saved, version);
  },
  clear: () => trackRuntime('cache-clear', clear),
  async read(...args) {
    try { return await read(...args); }
    catch (error) { throw systemError(args[0].startsWith('jw') ? 'jw' : 'lnt', error); }
  },
  async answerNumber(rollcallId, numberCode, account) {
    if (typeof numberCode !== 'string' || !/^\d{4}$/.test(numberCode)) throw fail('INVALID_ATTENDANCE');
    return answerRollcall(rollcallId, 'number', { numberCode }, numberReceipt, account).catch(error => { throw systemError('lnt', error); });
  },
  async submitLocation(rollcallId, position, account) {
    if (!isPosition(position)) throw fail('INVALID_ATTENDANCE');
    const [latitude, longitude] = wgs84ToGcj02(position.latitude, position.longitude);
    const { accuracy, altitude, altitudeAccuracy, heading, speed } = position;
    return answerRollcall(rollcallId, 'location', { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }, numberReceipt, account).catch(error => { throw systemError('lnt', error); });
  },
  async submitQr(rollcallId, data, account) {
    if (data === undefined) throw fail('INVALID_ATTENDANCE');
    return answerRollcall(rollcallId, 'qr', { data }, qrReceipt, account).catch(error => { throw systemError('lnt', error); });
  },
  authenticate() {
    if (clearing || mustClear) return Promise.reject(fail('CLEANUP_REQUIRED'));
    authenticating ??= trackRuntime('login', async () => {
      if (logoutMarker().exists) throw fail('CLEANUP_REQUIRED');
      if (Array.from(recovering.values()).some(recovery => !recovery.settled && recovery.signal.aborted)) throw fail('SESSION_DRAINING');
      const version = ++generation;
      const browserReady = schoolBrowser.prepare();
      const drains = cancelRecoveries();
      for (const controller of requests.keys()) controller.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.allSettled([browserReady, ...drains, persistence, ...requests.values()]),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(fail('SESSION_DRAINING')), requestTimeout); }),
        ]);
      } finally { clearTimeout(timer); }
      check(version);
      const binding = await authenticate(version);
      check(version);
      return binding;
    }).finally(() => { schoolBrowser.close(); authenticating = null; });
    return authenticating;
  },
};
