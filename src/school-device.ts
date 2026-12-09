import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { moveAsync } from 'expo-file-system/legacy';
import { CALLBACK, CAS_LOGIN, IDENTITY, LNT_HOME, createSchoolBrowser } from './school-browser';
import { defaultSettings, settingsFrom, lntTermFrom, type GlobalSettings, type Account, type SchoolDevice } from './learning';
import { captureSchoolCookies, schoolHttpUrl, schoolJarFrom, setSchoolCookies } from './school-cookies';
import type { CookieJar } from 'tough-cookie';
import { numberReceipt } from './attendance.ts';
import { isPosition } from './location-attendance.ts';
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
    const match = /^school-reminders(?:-([1-9]\d*))?\.(?:json|tmp)$/.exec(file.name);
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
type BoundSession = { account: Account; jar: CookieJar; recovery?: Promise<void> };
type CachedLearning = { version: 1; account?: Account };
type CachedSession = { account: Account; cookies: unknown };
type SchoolResponse = { url: string; httpStatus: number; contentType: string; text: string; bytes?: Uint8Array; location: string | null; headers: readonly (readonly [string, string])[] };
const lntOrigin = new URL(LNT_HOME).origin;
const renewalHosts = new Set(['lnt.xmu.edu.cn', 'ids.xmu.edu.cn', 'c-identity.xmu.edu.cn', 'c-mobile.xmu.edu.cn']);
const redirects = new Set([301, 302, 303, 307, 308]);
let active: BoundSession | null = null;
let restored = false;
let sessionFailure = 'AUTH_REQUIRED';
let persistence = Promise.resolve();
type Recovery = { abort(): void; signal: AbortSignal; drain: Promise<void>; result: Promise<void>; waiters: number; abandoned: boolean; committing: boolean };
let recovering: Recovery | null = null;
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
function boundSession(version: number, account?: Account) {
  check(version);
  if (!active || authenticating) throw Object.assign(fail(sessionFailure), { needsLogin: true });
  if (account) assertLntAccount(account, active.account);
  return active;
}
function request(url: string, version: number, init: RequestInit = {}, jar?: CookieJar, signal?: AbortSignal, binary = false, readOnly = false, navigation = false) {
  check(version, signal);
  const target = schoolHttpUrl(url);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, requestTimeout);
  const started = Date.now();
  let httpStatus: number | undefined;
  let stopWaiting: (() => void) | undefined;
  const interrupted = readOnly ? new Promise<never>((_, reject) => {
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
    if (readOnly) check(version, controller.signal);
    const bytes = binary && response.status === 200 ? new Uint8Array(await response.arrayBuffer()) : undefined;
    const text = bytes ? '' : await response.text();
    check(version, controller.signal);
    const actual = schoolHttpUrl(response.url);
    if (actual.href !== target.href && !navigation) throw fail('INVALID_RESPONSE');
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
function isLoginRedirect(url: string, response: SchoolResponse) {
  if (!redirects.has(response.httpStatus) || !response.location) return false;
  try {
    const target = schoolHttpUrl(new URL(response.location, url).href);
    const page = target.origin + target.pathname;
    return page === CAS_LOGIN || page === IDENTITY + '/auth'
      || target.origin === lntOrigin && (target.pathname === '/' || target.pathname === '/user/index');
  } catch { return false; }
}
function schoolResult(url: string, response: SchoolResponse, write = false) {
  const { httpStatus } = response;
  if (httpStatus === 401 || isLoginRedirect(url, response)) throw fail('AUTH_REQUIRED', httpStatus);
  if (httpStatus !== 200 && (!write || redirects.has(httpStatus))) throw fail('HTTP_ERROR', httpStatus);
  return response;
}
async function persistSession(session: BoundSession, version: number,
  { signal, beforeCommit, login = false }: { signal?: AbortSignal; beforeCommit?: () => void; login?: boolean } = {}) {
  try {
    const saved = await persistCache(cache => {
      const { account, jar } = session;
      const previous = cache.accounts.find(entry => entry.account.lntId === account.lntId);
      const pending = !previous && cache.pending?.account.lntId === account.lntId ? cache.pending : undefined;
      if (!login && !pending && (!previous || cache.selectedId !== account.lntId)) throw fail('AUTH_REQUIRED');
      if (previous || pending) assertLntAccount((previous ?? pending)!.account, account);
      else if (login) clearAccountReminderFiles(account.lntId);
      const entry = { account, exams: previous?.exams, learning: previous?.learning ? { ...previous.learning, account } : null, session: { account, cookies: jar.serializeSync() } };
      if (!previous) return { ...cache, pending: entry };
      return { ...cache, pending: undefined, selectedId: account.lntId, accounts: [...cache.accounts.filter(item => item.account.lntId !== account.lntId), entry] };
    }, version, signal, beforeCommit);
    return saved;
  } catch (error) {
    check(version, signal);
    if ((error as { code?: string } | null)?.code === 'AUTH_REQUIRED') throw error;
    if (!login) { active = null; sessionFailure = 'COOKIE_STORAGE'; }
    throw Object.assign(fail('COOKIE_STORAGE'), { needsLogin: !login });
  }
}
function profileAccount(value: unknown): Account {
  const profile = value as { id?: unknown; user_no?: unknown; name?: unknown; success?: boolean } | null;
  if (profile?.success === false || !validId(profile?.id) || !validStudentNumber(profile.user_no)) throw fail('INVALID_RESPONSE');
  return { lntId: profile.id, studentNumber: profile.user_no, name: typeof profile.name === 'string' ? profile.name : '' };
}
async function verifyProfile(jar: CookieJar, version: number) {
  const url = endpoints.profile;
  const response = schoolResult(url, await request(url, version, { headers: { Accept: 'application/json' } }, jar));
  const account = profileAccount(jsonResponse(response));
  setSchoolCookies(jar, url, response.headers);
  return account;
}
function recoverLnt(previous: BoundSession, version: number, expiredUrl: string, expiredResponse: SchoolResponse) {
  const started = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  let interrupt!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const abort = (code = 'CANCELLED') => { interrupt(fail(code)); controller.abort(); };
  const deadline = Date.now() + requestTimeout;
  const timer = setTimeout(() => abort('AUTH_REQUIRED'), requestTimeout);
  const drain = (async () => {
    if (writes.size) await Promise.allSettled(writes);
    check(version, signal);
    const jar = schoolJarFrom(previous.jar.serializeSync());
    setSchoolCookies(jar, expiredUrl, expiredResponse.headers);
    let url = LNT_HOME;
    for (let hop = 0; hop < 10; hop++) {
      const response = await request(url, version, { headers: { Accept: 'text/html' } }, jar, signal);
      setSchoolCookies(jar, url, response.headers);
      if (!redirects.has(response.httpStatus)) {
        if (response.httpStatus === 401 || response.httpStatus === 403) throw fail('AUTH_REQUIRED');
        if (response.httpStatus !== 200) throw fail('HTTP_ERROR', response.httpStatus);
        if (new URL(url).origin !== lntOrigin) throw fail('AUTH_REQUIRED');
        const next = { account: previous.account, jar };
        await persistSession(next, version, {
          signal, beforeCommit: () => {
            if (Date.now() >= deadline) throw fail('AUTH_REQUIRED');
            recovery.committing = true;
            clearTimeout(timer);
          },
        });
        check(version);
        active = next;
        return;
      }
      if (!response.location) throw fail('AUTH_REQUIRED');
      const next = schoolHttpUrl(new URL(response.location, url).href);
      if (!renewalHosts.has(next.hostname)) throw fail('UNTRUSTED_LINK');
      url = next.href;
    }
    throw fail('AUTH_REQUIRED');
  })().finally(() => {
    if (recovery.abandoned) delete previous.recovery;
    recovering = null;
  });
  const result = Promise.race([drain, interrupted]).catch(error => {
    if (recovery.abandoned) throw fail('CANCELLED');
    if (generation === version) active = null;
    throw Object.assign(error ?? fail('INVALID_RESPONSE'), { needsLogin: true });
  }).finally(() => clearTimeout(timer));
  const recovery: Recovery = { abort, signal, drain, result, waiters: 0, abandoned: false, committing: false };
  recovering = recovery;
  void result.then(() => logRuntime('renewal', 'success', undefined, Date.now() - started),
    error => logRuntime('renewal', error?.code === 'CANCELLED' ? 'cancelled' : 'failed', error, Date.now() - started));
  return result;
}
async function waitForRecovery(result: Promise<void>, version: number, signal?: AbortSignal) {
  check(version, signal);
  const recovery = recovering?.result === result ? recovering : null;
  if (recovery?.abandoned) result = recovery.drain.catch(() => {});
  if (recovery) recovery.waiters++;
  let abort: (() => void) | undefined;
  try {
    if (!signal) await result;
    else await Promise.race([result, new Promise<never>((_, reject) => {
      abort = () => reject(fail('CANCELLED'));
      signal.addEventListener('abort', abort, { once: true });
    })]);
    check(version, signal);
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    if (recovery && --recovery.waiters === 0 && signal?.aborted && recovering === recovery && !recovery.committing && !recovery.signal.aborted) {
      recovery.abandoned = true;
      recovery.abort();
    }
  }
}
async function query(url: string, version: number, init: RequestInit, account?: Account, canRetry = true, signal?: AbortSignal, binary = false): Promise<unknown> {
  check(version, signal);
  const pending = recovering;
  if (pending) await waitForRecovery(pending.result, version, signal);
  const session = boundSession(version, account);
  const response = await request(url, version, init, session.jar, signal, binary, true);
  check(version, signal);
  const lnt = new URL(url).origin === lntOrigin;
  const expired = response.httpStatus === 401 || isLoginRedirect(url, response);
  if (lnt && expired) {
    if (!canRetry || (pending && !pending.abandoned)) {
      if (active !== session) {
        boundSession(version, account);
        throw fail('CANCELLED');
      }
      active = null;
      sessionFailure = 'AUTH_REQUIRED';
      throw Object.assign(fail('AUTH_REQUIRED', response.httpStatus), { needsLogin: true });
    }
    if (recovering?.abandoned) await waitForRecovery(recovering.result, version, signal);
    session.recovery ??= recoverLnt(session, version, url, response);
    await waitForRecovery(session.recovery, version, signal);
    return query(url, version, init, account, false, signal, binary);
  }
  schoolResult(url, response);
  if (binary && (!response.bytes || response.contentType.includes('json') || response.contentType.includes('html'))) throw fail('INVALID_RESPONSE');
  const data = binary ? response.bytes : jsonResponse(response);
  if (session.recovery) await waitForRecovery(session.recovery, version, signal);
  if (active === session && !session.recovery && setSchoolCookies(session.jar, url, response.headers)) {
    await persistSession(session, version);
  }
  check(version, signal);
  boundSession(version, account);
  return data;
}
async function read(action: Parameters<SchoolDevice['read']>[0], params?: Parameters<SchoolDevice['read']>[1], account?: Account, signal?: AbortSignal): Promise<unknown> {
  const version = generation;
  check(version, signal);
  if (action === 'homework' || action === 'homeworkUpload') {
    const id = action === 'homework' ? params?.activityId : params?.referenceId;
    if (!validId(id) || !account) throw fail('INVALID_RESPONSE');
    const binary = action === 'homeworkUpload';
    const url = binary ? `${lntOrigin}/api/uploads/reference/${id}/blob` : `${lntOrigin}/api/activities/${id}`;
    return query(url, version, { headers: { Accept: binary ? '*/*' : 'application/json' } }, account, true, signal, binary);
  }
  if (action === 'courses') {
    if (!Number.isSafeInteger(params?.semesterId) || params!.semesterId! <= 0) throw fail('INVALID_SEMESTER');
    const courses: unknown[] = [];
    let pages = 1, total = 0;
    for (let page = 1; page <= pages; page++) {
      const result = await query(endpoints.courses, version, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ page, page_size: 100, fields: 'id,course_code,name,semester_id', conditions: { semester_id: [params!.semesterId] } }),
      }, account, true, signal) as { success?: unknown; courses?: unknown; pages?: unknown; total?: unknown } | null;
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
  const timetable = action === 'jwSchedule';
  if ((action === 'jwWeek' || timetable) && !/^\d{4}[123]$/.test(params?.jwTermCode ?? '')) throw fail('INVALID_TERM');
  if (action === 'history' && (!Number.isSafeInteger(params?.courseId) || params!.courseId! <= 0
    || !Number.isSafeInteger(params?.studentId) || params!.studentId! <= 0)) throw fail('INVALID_HISTORY_QUERY');
  if (action === 'history' && params!.studentId !== boundSession(version, account).account.lntId) throw fail('AUTH_REQUIRED');
  if (timetable && !account) throw fail('AUTH_REQUIRED');
  const url = action === 'history'
    ? `https://lnt.xmu.edu.cn/api/course/${params!.courseId}/student/${params!.studentId}/rollcalls?page=1&page_size=100`
    : action === 'jwWeek'
    ? 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/getZcxx.do?' + new URLSearchParams({ XNXQDM: params!.jwTermCode! }) : timetable ? 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/queryXspkjg.do' : endpoints[action as keyof typeof endpoints];
  return query(url, version, timetable ? {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ XNXQDM: params!.jwTermCode! }).toString(),
  } : { headers: { Accept: 'application/json' } }, account, true, signal);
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
    const tokenResponse = schoolResult(tokenUrl, await request(tokenUrl, version, {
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
    const login = schoolResult(loginUrl, await request(loginUrl, version, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ access_token: token, org_id: 1 }),
    }, jar));
    setSchoolCookies(jar, loginUrl, login.headers);
    const account = await verifyProfile(jar, version);
    stage = 'academic-probe';
    const identityResponse = schoolResult(academicProfileUrl, await request(academicProfileUrl, version, { headers: { Accept: 'application/json' } }, jar));
    const academicIdentity = jsonResponse(identityResponse) as { success?: boolean; data?: { XH?: unknown }[] } | null;
    if (academicIdentity?.success === false || !Array.isArray(academicIdentity?.data)
      || academicIdentity.data[0]?.XH !== account.studentNumber) throw fail('INVALID_ACADEMIC_SESSION');
    setSchoolCookies(jar, academicProfileUrl, identityResponse.headers);
    stage = 'flush';
    const session = { account, jar };
    const saved = await persistSession(session, version, { login: true, beforeCommit: schoolBrowser.beginCommit });
    check(version);
    active = session;
    restored = true;
    sessionFailure = 'AUTH_REQUIRED';
    const entry = saved.pending ?? selectedEntry(saved);
    return { account, exams: entry?.exams ?? null, learning: entry?.learning ?? null, accounts: saved.accounts.map(entry => entry.account), settings: saved.settings };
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
type LocalCache = { version: 4; selectedId: number | null; settings: GlobalSettings; accounts: CachedAccount[]; pending?: CachedAccount };
const emptyCache = (): LocalCache => ({ version: 4, selectedId: null, settings: defaultSettings(), accounts: [] });
const selectedEntry = (data: LocalCache) => data.accounts.find(entry => entry.account.lntId === data.selectedId);
function learningAccount(learning: CachedLearning | null) {
  if (!learning || !Object.hasOwn(learning, 'account')) return;
  const { account } = learning;
  if (!validId(account?.lntId) || !validStudentNumber(account.studentNumber)) throw fail('INVALID_CACHE');
  return account;
}
function readCache(): Promise<LocalCache> { return trackRuntime('cache-read', async () => {
  const file = cache();
  if (!file.exists) return emptyCache();
  const contents = await file.text();
  let data;
  try { data = JSON.parse(contents); } catch { throw fail('INVALID_CACHE'); }
  if (data?.version === 3) {
    for (const name of ['school-reminders.json', 'school-reminders.tmp']) {
      const legacy = new File(Paths.document, name);
      if (legacy.exists) legacy.delete();
    }
    return emptyCache();
  }
  if (data?.version !== 4 || !Array.isArray(data.accounts)) throw fail('INVALID_CACHE');
  const accounts: CachedAccount[] = data.accounts.map((entry: CachedAccount) => {
    const { account, learning, session } = entry;
    const exams = entry.exams === undefined ? undefined : examCacheFrom(entry.exams);
    if (!validId(account?.lntId) || !validStudentNumber(account.studentNumber) || typeof account.name !== 'string'
      || (learning !== null && learning?.version !== 1)) throw fail('INVALID_CACHE');
    const owner = learningAccount(learning);
    if (owner) assertLntAccount(account, owner);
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
  // Interrupted older logins could leave a session without any learning data.
  const savedAccounts = accounts.filter(entry => entry.learning !== null);
  const selectedId = savedAccounts.some(entry => entry.account.lntId === data.selectedId) ? data.selectedId : null;
  return { version: 4, selectedId, settings: settingsFrom(data.settings), accounts: savedAccounts, pending };
}); }
function persistCache(update: (previous: LocalCache) => LocalCache, version: number, signal?: AbortSignal, beforeCommit?: () => void) {
  const saved = persistence.then(() => trackRuntime('cache-write', async () => {
    check(version, signal);
    const previous = await readCache();
    check(version, signal);
    const next = update(previous);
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
function stopSession() {
  generation++;
  recovering?.abort();
  for (const controller of requests.keys()) controller.abort();
  return schoolBrowser.close();
}
function clear(): Promise<void> {
  if (clearing) return clearing;
  generation++; mustClear = true;
  active = null;
  restored = false;
  sessionFailure = 'AUTH_REQUIRED';
  const recovery = recovering;
  recovery?.abort();
  const browserClosed = schoolBrowser.close();
  for (const controller of requests.keys()) controller.abort();
  const pending = [...requests.values(), authenticating, recovery?.drain, persistence, browserClosed];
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
  const recovery = recovering;
  if (recovery) await waitForRecovery(recovery.result, version);
  const session = boundSession(version, account);
  const url = `https://lnt.xmu.edu.cn/api/rollcall/${encodeURIComponent(rollcallId)}/${kind === 'location' ? 'answer' : `answer_${kind}_rollcall`}`;
  const response = schoolResult(url, await request(url, version, {
    method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: Crypto.randomUUID(), ...payload }),
  }, session.jar), true);
  if (response.contentType.includes('html') || response.text.trim().startsWith('<')) throw fail('AUTH_REQUIRED', response.httpStatus);
  let body: unknown = null;
  if (response.text.trim()) {
    if (!response.contentType.includes('json')) throw fail('INVALID_RESPONSE');
    try { body = JSON.parse(response.text); } catch { throw fail('INVALID_RESPONSE'); }
  }
  if (active === session && setSchoolCookies(session.jar, url, response.headers)) {
    await persistSession(session, version).catch(() => {});
  }
  check(version);
  return receipt(response.httpStatus, body);
}
async function restoreCache(data: LocalCache, version: number) {
  check(version);
  let reminderCleanupFailed = false;
  try { await clearUnownedReminderData(data.accounts.map(entry => entry.account)); }
  catch (error) {
    reminderCleanupFailed = true;
    void logRuntime('cache-clear', 'failed', error);
  }
  check(version);
  const entry = selectedEntry(data);
  const session = entry?.session;
  if (!restored && !authenticating) {
    if (session && entry?.learning) {
      try { active = { account: session.account, jar: schoolJarFrom(session.cookies) }; }
      catch { sessionFailure = 'COOKIE_STORAGE'; }
    }
    restored = true;
  }
  return { exams: entry?.exams ?? null, learning: entry?.learning ?? null, account: entry?.account.lntId === active?.account.lntId ? active?.account ?? null : null, selected: entry?.account ?? null, accounts: data.accounts.map(entry => entry.account), settings: data.settings, reminderCleanupFailed };
}

export const schoolDevice: SchoolDevice = {
  async load() {
    if (logoutMarker().exists || mustClear) await clear();
    const version = generation;
    await persistence;
    return restoreCache(await readCache(), version);

  },
  async readExams(account, currentTerm) {
    const version = generation;
    boundSession(version, account);
    const term = examTermCode((currentTerm ?? lntTermFrom(await query(endpoints.lntTerms, version, { headers: { Accept: 'application/json' } }, account))).name);
    const session = boundSession(version, account);
    const examOrigin = 'https://jw.xmu.edu.cn';
    const examRoot = '/jwapp/sys/studentWdksapApp/';
    const entryUrl = examOrigin + '/appShow?appId=4768574631264620';
    let url = entryUrl;
    let entered = false;
    let changed = false;
    for (let hop = 0; hop < 10; hop++) {
      const response = await request(url, version, { headers: { Accept: 'text/html' } }, session.jar, undefined, false, true, true);
      if (active !== session) throw fail('CANCELLED');
      changed = setSchoolCookies(session.jar, response.url, response.headers) || changed;
      if (redirects.has(response.httpStatus)) {
        if (!response.location) throw fail('HTTP_ERROR', response.httpStatus);
        url = schoolHttpUrl(new URL(response.location, response.url).href).href;
        continue;
      }
      schoolResult(response.url, response);
      const target = new URL(response.url);
      if (target.origin !== examOrigin || !response.contentType.includes('html')) throw fail('AUTH_REQUIRED');
      entered = true;
      break;
    }
    if (!entered) throw fail('AUTH_REQUIRED');
    if (changed) await persistSession(session, version);
    if (active !== session) throw fail('CANCELLED');
    const result = await query(examOrigin + examRoot + 'modules/wdksap/cxxsksap.do', version, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ XNXQDM: term }).toString(),
    }, account);
    return { term, rows: examsFrom(result, term, account.studentNumber) };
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
    await persistCache(previous => {
      if (learning?.version !== 1) throw fail('INVALID_CACHE');
      const account = learningAccount(learning);
      if (!account) throw fail('AUTH_REQUIRED');
      const pending = previous.pending?.account.lntId === account.lntId ? previous.pending : undefined;
      const entry = pending ?? selectedEntry(previous);
      if (!entry) throw fail('AUTH_REQUIRED');
      assertLntAccount(entry.account, account);
      const updated = { ...entry, learning, ...(exams !== undefined ? { exams } : {}) };
      return pending
        ? { ...previous, pending: undefined, selectedId: account.lntId, accounts: [...previous.accounts, updated] }
        : { ...previous, accounts: previous.accounts.map(item => item === entry ? updated : item) };
    }, generation);
  },
  async discardLogin() {
    const browserClosed = stopSession();
    const version = generation;
    await Promise.allSettled([browserClosed, recovering?.drain, persistence, ...requests.values()]);
    active = null; restored = false; sessionFailure = 'AUTH_REQUIRED';
    const saved = await persistCache(previous => ({ ...previous, pending: undefined }), version);
    return restoreCache(saved, version);
  },
  async saveSettings(patch) {
    const saved = await persistCache(previous => ({ ...previous, settings: settingsFrom({ ...previous.settings, ...patch }) }), generation);
    return saved.settings;
  },
  async select(id) {
    const browserClosed = stopSession();
    const version = generation;
    await Promise.allSettled([browserClosed, recovering?.drain, persistence, ...requests.values()]);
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
    const browserClosed = stopSession();
    const version = generation;
    await Promise.allSettled([browserClosed, recovering?.drain, persistence, ...requests.values()]);
    const previous = await readCache();
    if (ids.some(id => !previous.accounts.some(entry => entry.account.lntId === id))) throw fail('AUTH_REQUIRED');
    const removingSelected = previous.selectedId !== null && ids.includes(previous.selectedId);
    if (removingSelected) {
      const { default: cookies } = await import('@preeternal/react-native-cookie-manager');
      if (!await cookies.clearAllStores()) throw fail('CLEANUP_FAILED');
    }
    const saved = await persistCache(cache => {
      const accounts = cache.accounts.filter(entry => !ids.includes(entry.account.lntId));
      return { ...cache, pending: undefined, accounts,
        selectedId: removingSelected ? accounts[0]?.account.lntId ?? null : cache.selectedId };
    }, version);
    if (removingSelected) { active = null; restored = false; sessionFailure = 'AUTH_REQUIRED'; }
    return restoreCache(saved, version);
  },
  clear: () => trackRuntime('cache-clear', clear), read,
  async answerNumber(rollcallId, numberCode, account) {
    if (typeof numberCode !== 'string' || !/^\d{4}$/.test(numberCode)) throw fail('INVALID_ATTENDANCE');
    return answerRollcall(rollcallId, 'number', { numberCode }, numberReceipt, account);
  },
  async submitLocation(rollcallId, position, account) {
    if (!isPosition(position)) throw fail('INVALID_ATTENDANCE');
    const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = position;
    return answerRollcall(rollcallId, 'location', { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }, numberReceipt, account);
  },
  async submitQr(rollcallId, data, account) {
    if (data === undefined) throw fail('INVALID_ATTENDANCE');
    return answerRollcall(rollcallId, 'qr', { data }, qrReceipt, account);
  },
  authenticate() {
    if (clearing || mustClear) return Promise.reject(fail('CLEANUP_REQUIRED'));
    authenticating ??= trackRuntime('login', async () => {
      if (logoutMarker().exists) throw fail('CLEANUP_REQUIRED');
      const recovery = recovering;
      if (recovery?.signal.aborted) throw fail('SESSION_DRAINING');
      const version = ++generation;
      const browserReady = schoolBrowser.prepare();
      recovery?.abort();
      for (const controller of requests.keys()) controller.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.allSettled([browserReady, recovery?.drain, persistence, ...requests.values()]),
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
