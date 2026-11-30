import { readSchedule, scheduleRowsFrom, type SchoolSchedule } from './schedule.ts';
import { rollcallsFrom, type AttendanceReceipt, type CompletedAttendance } from './attendance.ts';
import { methodLabel, type HistoryItem, type Rollcall } from './demo-data.ts';
import { isPosition, type Position } from './location-attendance.ts';
import { qrData } from './qr.ts';
import { logRuntime } from './runtime-logger.ts';

export type Account = { lntId: number; studentNumber: string; name: string };
export type SchoolTodo = {
  id: number; course_id: number; course_name: string;
  title: string; type: string; end_time: string | null; is_locked: boolean;
  [key: string]: unknown;
};
export type SchoolTerm = { id: number; name: string };
export type SchoolCourse = {
  id: number; course_code: string; name: string; semester_id: number;
  [key: string]: unknown;
};
export type SchoolHistory = {
  course_id: number; course_name: string; rollcall_id: number; student_rollcall_id?: number | null;
  rollcall_time: string; title: string; student_status: string; status: 'on_call_fine' | 'absent';
  student_status_detail: string | null; is_number?: boolean; is_radar?: boolean; type?: string;
};
export type LearningSnapshot = {
  account: Account | null; todos: SchoolTodo[]; todosAt: number | null;
  term: SchoolTerm | null; courses: SchoolCourse[]; coursesAt: number | null;
  schedule: SchoolSchedule | null; scheduleAt: number | null; refreshSchedule: boolean;
  rollcalls: Rollcall[]; attendance: CompletedAttendance; pendingAttendance: CompletedAttendance;
  history: SchoolHistory[]; historyAt: number | null; historyRefreshing: boolean; historyMessage: string | null;
  authenticated: boolean; ready: boolean; refreshing: boolean; loggingIn: boolean; message: string | null; needsLogin: boolean;
};
export type SchoolDevice = {
  load(): Promise<{ learning: unknown; account: Account | null }>;
  save(learning: SavedLearning | { version: 1; refreshSchedule: boolean; account?: never }): Promise<void>;
  clear(): Promise<void>;
  authenticate(): Promise<{ learning: unknown; account: Account }>;
  read(action: 'todos' | 'rollcalls' | 'lntTerms' | 'jwTerms' | 'jwWeek' | 'courses' | 'history' | 'jwSchedule', params?: { semesterId?: number; jwTermCode?: string; courseId?: number; studentId?: number; studentNumber?: string }, account?: Account, signal?: AbortSignal): Promise<unknown>;
  answerNumber(rollcallId: string, numberCode: string, account: Account): Promise<AttendanceReceipt>;
  submitLocation(rollcallId: string, position: Position, account: Account): Promise<AttendanceReceipt>;
  submitQr(rollcallId: string, data: unknown, account: Account): Promise<AttendanceReceipt>;
};
export const todoKey = (item: SchoolTodo) => `${item.type}:${item.course_id}:${item.id}`;
export function todoView(item: SchoolTodo, now = new Date()) {
  let deadline: string | null = null;
  if (item.end_time) {
    const end = new Date(item.end_time);
    const days = (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000;
    const dayOfWeek = (now.getDay() + 6) % 7;
    const date = days >= 0 && days < 3 ? ['今天', '明天', '后天'][days]
      : days >= -dayOfWeek && days < 7 - dayOfWeek ? '周' + '日一二三四五六'[end.getDay()]
      : end.getMonth() + 1 + '月' + end.getDate() + '日';
    deadline = date + ' ' + String(end.getHours()).padStart(2, '0') + ':' + String(end.getMinutes()).padStart(2, '0');
  }
  return { id: todoKey(item), title: item.title, course: item.course_name, type: item.type, locked: item.is_locked, deadline };
}
export function historyView(item: SchoolHistory): HistoryItem {
  const type = item.is_radar ? methodLabel.radar : item.is_number ? methodLabel.number : item.type === 'qr_rollcall' ? methodLabel.qr
    : item.type && item.type !== 'manual' ? item.type : '教师点名';
  const at = Date.parse(item.rollcall_time), time = new Date(at + 8 * 60 * 60 * 1000).toISOString();
  return { id: item.course_id + ':' + item.rollcall_id, course: item.course_name, date: time.slice(0, 10),
    time: time.slice(11, 16), at,
    type, status: item.status === 'absent' ? 'absent' : 'success', detail: item.student_status_detail };
}
const loginRetryMessage = (code?: string, needsLogin?: boolean) => code === 'COOKIE_STORAGE' ? '学校登录状态保存失败，请重新登录'
  : code === 'SESSION_DRAINING' ? '学校登录状态仍在处理，请稍后重试'
  : code === 'AUTH_REQUIRED' || needsLogin ? '学校登录失效，请重新登录' : null;
type SchoolFailure = { code?: string; loginStage?: string; needsLogin?: boolean };
function todosFrom(value: unknown): SchoolTodo[] {
  const list = (value as { todo_list?: unknown } | null)?.todo_list;
  if ((value as { success?: unknown } | null)?.success === false || !Array.isArray(list) || !list.every(item => item && Number.isSafeInteger(item.id) && Number.isSafeInteger(item.course_id)
    && ['course_name', 'title', 'type'].every(key => typeof item[key] === 'string')
    && (item.end_time == null || (typeof item.end_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(item.end_time) && Number.isFinite(Date.parse(item.end_time))))
    && typeof item.is_locked === 'boolean')) throw Error('INVALID_TODOS');
  return [...list].sort((a, b) => (a.end_time ? Date.parse(a.end_time) : Infinity) - (b.end_time ? Date.parse(b.end_time) : Infinity));
}
function lntTermFrom(value: unknown): SchoolTerm {
  const response = value as { success?: unknown; semesters?: unknown } | null;
  const list = response?.semesters;
  if (response?.success === false || !Array.isArray(list) || !list.every(item => item && typeof item.is_active === 'boolean')) throw Error('INVALID_LNT_TERM');
  const active = list.filter(item => item.is_active);
  const term = active[0];
  if (active.length !== 1 || !Number.isSafeInteger(term.id) || term.id <= 0
    || typeof term.name !== 'string' || !term.name.trim()) throw Error('INVALID_LNT_TERM');
  return { id: term.id, name: term.name };
}
function coursesFrom(value: unknown, term: SchoolTerm): SchoolCourse[] {
  const list = (value as { courses?: unknown } | null)?.courses;
  if ((value as { success?: unknown } | null)?.success === false || !Array.isArray(list) || !list.every(item => item && Number.isSafeInteger(item.id)
    && typeof item.course_code === 'string' && typeof item.name === 'string'
    && Number.isSafeInteger(item.semester_id) && item.semester_id > 0)) throw Error('INVALID_COURSES');
  if (new Set(list.map(item => item.id)).size !== list.length) throw Error('INVALID_COURSES');
  return list.filter(item => item.semester_id === term.id);
}
function historyFrom(value: unknown, course: SchoolCourse): SchoolHistory[] {
  const list = (value as { rollcalls?: unknown } | null)?.rollcalls;
  if ((value as { success?: unknown } | null)?.success === false || !Array.isArray(list) || !list.every(item => item && Number.isSafeInteger(item.rollcall_id)
    && (item.student_rollcall_id == null || Number.isSafeInteger(item.student_rollcall_id))
    && typeof item.rollcall_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(item.rollcall_time) && Number.isFinite(Date.parse(item.rollcall_time))
    && typeof item.title === 'string' && typeof item.student_status === 'string' && ['on_call_fine', 'absent'].includes(item.status)
    && (item.student_status_detail == null || typeof item.student_status_detail === 'string')
    && (item.is_number === undefined || typeof item.is_number === 'boolean') && (item.is_radar === undefined || typeof item.is_radar === 'boolean')
    && (item.type === undefined || typeof item.type === 'string'))) throw Error('INVALID_HISTORY');
  return list.map(item => ({ ...item, course_id: course.id, course_name: course.name, student_status_detail: item.student_status_detail ?? null }));
}
const sortHistory = (items: SchoolHistory[]) => items.sort((a, b) => Date.parse(b.rollcall_time) - Date.parse(a.rollcall_time));
const remainingRollcalls = (rollcalls: Rollcall[], attendance: CompletedAttendance) =>
  rollcalls.filter(({ id }) => !Object.hasOwn(attendance, id));
type SavedLearning = { version: 1; account: Account; todos: SchoolTodo[]; todosAt: number;
  term: SchoolTerm; courses: SchoolCourse[]; coursesAt: number; schedule: SchoolSchedule | null; scheduleAt: number | null; refreshSchedule: boolean; rollcalls: Rollcall[]; attendance: CompletedAttendance; history: SchoolHistory[]; historyAt: number | null };
const loginFailures: Record<string, string> = {
  native: '学校登录组件加载失败，请检查安装版本',
  pkce: '学校登录准备失败，请重试',
  authorize: '学校统一认证失败，请重试',
  token: '学校授权验证失败，请重试',
  academic: '教务登录页面加载失败，请重试',
  'academic-probe': '教务会话验证失败，请重新登录',
  lnt: 'LNT 登录失败，请重试',
  flush: '登录状态保存失败，请重新登录',
};
function cacheFrom(value: unknown): SavedLearning | { refreshSchedule: boolean; account?: never } | null {
  if (value === null) return null;
  const data = value as SavedLearning;
  if (data?.version !== 1 || typeof data.refreshSchedule !== 'boolean') throw Error('INVALID_CACHE');
  const { account, term, schedule: cachedSchedule, scheduleAt, historyAt, rollcalls, attendance, refreshSchedule } = data;
  if (!Object.hasOwn(data, 'account') && Object.keys(data).length === 2) return { refreshSchedule };
  if (!account || !Number.isSafeInteger(account.lntId) || account.lntId <= 0
    || typeof account.studentNumber !== 'string' || !account.studentNumber.trim() || typeof account.name !== 'string'
    || !term || !Number.isSafeInteger(term.id) || term.id <= 0 || typeof term.name !== 'string' || !term.name.trim()
    || !Number.isFinite(data.todosAt) || !Number.isFinite(data.coursesAt)) throw Error('INVALID_CACHE');
  const courses = coursesFrom({ courses: data.courses }, term);
  if (courses.length !== data.courses.length) throw Error('INVALID_CACHE');
  let schedule: SchoolSchedule | null = null;
  if (cachedSchedule !== null) {
    if (!cachedSchedule || !Number.isFinite(scheduleAt)) throw Error('INVALID_CACHE');
    const { jwTermCode, name, currentWeek, weeks, weekAt, rows } = cachedSchedule;
    if (typeof jwTermCode !== 'string' || !/^\d{4}[123]$/.test(jwTermCode) || typeof name !== 'string'
      || !Number.isSafeInteger(currentWeek) || !Array.isArray(weeks) || !weeks.every(week => Number.isSafeInteger(week) && week > 0)
      || !weeks.includes(currentWeek) || !Number.isFinite(weekAt)) throw Error('INVALID_CACHE');
    schedule = { jwTermCode, name, currentWeek, weeks, weekAt, rows: scheduleRowsFrom({ success: true, pkjgList: rows }) };
  } else if (scheduleAt !== null) throw Error('INVALID_CACHE');
  if (!Array.isArray(data.history) || !(historyAt === null ? data.history.length === 0 : Number.isFinite(historyAt))) throw Error('INVALID_CACHE');
  const history = sortHistory(data.history.flatMap(item => {
    const course = courses.find(course => course.id === item?.course_id);
    if (!course) throw Error('INVALID_CACHE');
    return historyFrom({ rollcalls: [item] }, course);
  }));
  if (!Array.isArray(rollcalls) || !rollcalls.every(item => item && typeof item.id === 'string' && item.id.trim()
    && typeof item.courseId === 'string' && item.courseId.trim() && typeof item.title === 'string' && typeof item.time === 'string'
    && ['number', 'qr', 'radar'].includes(item.method)) || !attendance || typeof attendance !== 'object' || Array.isArray(attendance)
    || !Object.values(attendance).every(result => result === 'success' || result === 'ended')) throw Error('INVALID_CACHE');
  return { version: 1, account, term, courses, coursesAt: data.coursesAt, schedule, scheduleAt,
    todos: todosFrom({ todo_list: data.todos }), todosAt: data.todosAt, refreshSchedule, rollcalls, attendance, history, historyAt };
}

const attendanceSaveFailure = '签到结果已收到，但本机保存失败，请刷新核对';

export function createLearning(device: SchoolDevice, now = Date.now, pollingRollcalls = () => false) {
  const empty = { account: null, todos: [], todosAt: null, term: null, courses: [], coursesAt: null, schedule: null, scheduleAt: null, history: [], historyAt: null, historyRefreshing: false, historyMessage: null, refreshSchedule: false, rollcalls: [], attendance: {}, pendingAttendance: {}, authenticated: false, ready: true, refreshing: false, loggingIn: false, message: null, needsLogin: false };
  let state: LearningSnapshot = { ...empty, ready: false };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<LearningSnapshot>) => {
    state = { ...state, ...patch };
    if (patch.rollcalls || patch.attendance) state.rollcalls = remainingRollcalls(state.rollcalls, state.attendance);
    listeners.forEach(listener => listener());
  };
  let generation = 0;
  let identity = 0;
  let pollRevision = 0;
  let foregroundRollcalls: { identity: number; accountId: number; result: Promise<Rollcall[]> } | undefined;
  const submissions = new Map<string, { dismissed: boolean; task: Promise<AttendanceReceipt> }>();
  let writing = Promise.resolve();
  let attendanceNeedsSave = false;
  let operation: { task: Promise<boolean>; includesHistory: boolean } | null = null;
  let historyOperation: Promise<boolean> | null = null;
  let restoring: Promise<boolean> | null = null;
  let clearing: Promise<boolean> | null = null;
  let cleanupFailed = false;
  let restoreFailed = false;
  const current = (version: number) => generation === version;
  function invalidateSession(message: string) {
    generation++; operation = null; historyOperation = null;
    publish({ authenticated: false, needsLogin: true, refreshing: false, historyRefreshing: false, message });
  }
  const completed = () => ({ ...state.attendance, ...state.pendingAttendance });
  async function saveLearning(changes: Partial<SavedLearning> = {}) {
    const { account, todos, todosAt, term, courses, coursesAt, schedule, scheduleAt, refreshSchedule, rollcalls, history, historyAt } = { ...state, ...changes };
    if (!account || !term || todosAt === null || coursesAt === null) throw Error('INVALID_CACHE');
    const attendance = completed();
    await device.save({ version: 1, account, todos, todosAt, term, courses, coursesAt, schedule, scheduleAt,
      refreshSchedule, rollcalls: remainingRollcalls(rollcalls, attendance), history, historyAt, attendance });
    attendanceNeedsSave = false;
    if (state.message === attendanceSaveFailure) publish({ message: null });
  }
  function canNotifyRollcall(id: string) {
    return !Object.hasOwn(state.attendance, id) && !Object.hasOwn(state.pendingAttendance, id) && !submissions.has(id);
  }
  async function refreshPendingRollcalls(account: Account, signal: AbortSignal, valid: () => boolean) {
    const version = identity;
    const sameIdentity = () => version === identity && state.account?.lntId === account.lntId;
    const sameSession = () => sameIdentity() && state.authenticated && !state.loggingIn;
    if (!valid() || !sameSession()) return [];
    let activities: Rollcall[];
    try {
      const reading = foregroundRollcalls;
      activities = reading?.identity === version && reading.accountId === account.lntId
        ? await reading.result : rollcallsFrom(await device.read('rollcalls', undefined, account, signal));
    } catch (error) {
      const { code, needsLogin } = (error as SchoolFailure) ?? {};
      const retry = loginRetryMessage(code, needsLogin);
      if (!retry || signal.aborted || !valid() || !sameSession()) throw error;
      invalidateSession(retry);
      return [];
    }
    const saved = writing.then(async () => {
      if (!valid() || !sameSession() || state.todosAt === null) return [];
      const rollcalls = remainingRollcalls(activities, state.attendance);
      const unchanged = rollcalls.length === state.rollcalls.length && rollcalls.every((activity, index) => {
        const previous = state.rollcalls[index];
        return activity.id === previous.id && activity.courseId === previous.courseId && activity.method === previous.method
          && activity.time === previous.time && activity.title === previous.title;
      });
      if (!unchanged || attendanceNeedsSave) {
        await saveLearning({ rollcalls });
        if (!sameIdentity()) return [];
      }
      pollRevision++;
      if (!unchanged) publish({ rollcalls });
      return valid() && sameSession() ? state.rollcalls : [];
    });
    writing = saved.then(() => {}, () => {});
    return saved;
  }
  function rememberAttendance() {
    const version = identity;
    writing = writing.then(async () => {
      if (version !== identity || !state.account || state.todosAt === null) return;
      attendanceNeedsSave = true;
      await saveLearning();
    }).catch(() => {
      if (version === identity) publish({ message: attendanceSaveFailure });
    });
  }
  function restore(): Promise<boolean> {
    if (clearing || cleanupFailed) return Promise.resolve(false);
    if (restoring) return restoring;
    if (state.ready && !restoreFailed) return Promise.resolve(true);
    if (state.loggingIn || state.refreshing) return Promise.resolve(false);
    const version = generation;
    const attempt = (async () => {
      let boundAccount: Account | null = null;
      try {
        const { learning, account } = await device.load();
        if (!current(version)) return false;
        boundAccount = account;
        const saved = cacheFrom(learning);
        const cachedAccount = saved?.account ?? null;
        const recovered = restoreFailed;
        restoreFailed = false;
        attendanceNeedsSave = false;
        publish({ ...saved, account: account ?? cachedAccount, ready: true, authenticated: !!account, needsLogin: !account && !!cachedAccount,
          ...(recovered ? { message: null } : {}) });
        return true;
      } catch {
        if (current(version)) {
          restoreFailed = true;
          publish({ account: boundAccount, ready: true, authenticated: !!boundAccount, message: '学校本机数据读取失败，请重试或退出清理' });
        }
        return false;
      }
    })().finally(() => { if (restoring === attempt) restoring = null; });
    return restoring = attempt;
  }
  async function readHistory(courses: SchoolCourse[], account: Account): Promise<SchoolHistory[]> {
    const studentId = account.lntId;
    const responses = await Promise.allSettled(courses.map(async course => historyFrom(await device.read('history', { courseId: course.id, studentId }, account), course)));
    const failures = responses.filter(result => result.status === 'rejected');
    const authFailure = failures.find(({ reason }) => loginRetryMessage(reason?.code, reason?.needsLogin));
    const failure = authFailure ?? failures[0];
    if (failure) throw failure.reason;
    return sortHistory(responses.flatMap(result => result.status === 'fulfilled' ? result.value : []));
  }
  function update(login: boolean): Promise<boolean> {
    if (clearing || cleanupFailed) return Promise.resolve(false);
    if (operation && (!login || state.loggingIn)) return operation.task;
    if (!login && !state.authenticated) return Promise.resolve(false);
    if (!login && historyOperation) return historyOperation.then(() => update(false));
    if (login) { identity++; submissions.clear(); historyOperation = null; publish({ historyRefreshing: false, historyMessage: null }); }
    const version = ++generation;
    const started = Date.now();
    let diagnosticError: unknown;
    const fullBatch = login || state.todosAt === null;
    const includeSchedule = fullBatch || state.refreshSchedule;
    publish({ loggingIn: login, refreshing: !login, message: null, ...(login ? { attendance: completed(), pendingAttendance: {} } : {}) });
    const task = (async () => {
      let failure = '学校登录失败，请重试';
      let authorized = !login;
      try {
        await writing;
        if (!current(version)) return false;
        if (login) {
          const { account, learning } = await device.authenticate();
          if (!current(version)) return false;
          let saved: ReturnType<typeof cacheFrom> = null;
          try {
            saved = cacheFrom(learning);
            restoreFailed = false;
          } catch { restoreFailed = true; }
          authorized = true;
          attendanceNeedsSave = false;
          publish({ ...empty, ...saved, account, loggingIn: true, refreshing: true, authenticated: true });
        }
        if (!current(version)) return false;
        const { account } = state;
        if (!account) return false;
        failure = 'LNT 待办更新失败，已保留原数据';
        const todos = todosFrom(await device.read('todos', undefined, account));
        if (!current(version)) return false;
        failure = 'LNT 进行中签到更新失败，已保留原数据';
        const revisionAtReadStart = pollRevision;
        let rollcalls: Rollcall[] | null = null;
        if (fullBatch || !pollingRollcalls()) {
          const reading = { identity, accountId: account.lntId, result: device.read('rollcalls', undefined, account).then(rollcallsFrom) };
          foregroundRollcalls = reading;
          try { rollcalls = await reading.result; }
          finally { if (foregroundRollcalls === reading) foregroundRollcalls = undefined; }
        }
        if (!current(version)) return false;
        failure = 'LNT 当前学期读取失败，已保留原数据';
        const term = lntTermFrom(await device.read('lntTerms', undefined, account));
        if (!current(version)) return false;
        failure = 'LNT 课程更新失败，已保留原数据';
        const courses = coursesFrom(await device.read('courses', { semesterId: term.id }, account), term);
        if (!current(version)) return false;
        failure = '教务课表更新失败，已保留原数据';
        const schedule = includeSchedule ? await readSchedule(device, account.studentNumber, now, state.schedule) : state.schedule;
        if (!current(version)) return false;
        const keepHistory = state.term?.id === term.id;
        if (fullBatch) failure = '历史签到读取失败，已保留原数据';
        const history = fullBatch ? await readHistory(courses, account)
          : keepHistory ? state.history.filter(item => courses.some(course => course.id === item.course_id)) : [];
        if (!current(version)) return false;
        const updatedAt = now();
        const scheduleAt = includeSchedule ? updatedAt : schedule ? state.scheduleAt : null;
        const historyAt = fullBatch ? updatedAt : keepHistory ? state.historyAt : null;
        failure = '学校本机数据保存失败，已保留原数据';
        const saved = writing.then(async () => {
          if (!current(version)) return false;
          const latestRollcalls = rollcalls === null || (!fullBatch && pollRevision !== revisionAtReadStart)
            ? state.rollcalls : rollcalls;
          const next = { todos, todosAt: updatedAt, term, courses, coursesAt: updatedAt, schedule, scheduleAt,
            rollcalls: latestRollcalls, history, historyAt };
          await saveLearning(next);
          if (!current(version)) return false;
          restoreFailed = false;
          publish({ ...next, ready: true, needsLogin: false, ...(fullBatch ? { historyMessage: null } : {}) });
          return true;
        });
        writing = saved.then(() => {}, () => {});
        return await saved;
      } catch (error) {
        diagnosticError = error;
        if (current(version)) {
          const { code, loginStage, needsLogin: sessionUnverified } = (error as SchoolFailure) ?? {};
          const retry = loginRetryMessage(code, sessionUnverified);
          const needsLogin = !authorized || !!retry;
          const loginFailure = loginStage && Object.hasOwn(loginFailures, loginStage) ? loginFailures[loginStage] : undefined;
          publish({ ...(needsLogin ? { authenticated: false, needsLogin: true } : {}),
            message: code === 'CANCELLED' ? '已取消学校登录' : loginFailure ?? retry ?? failure });
        }
        return false;
      } finally {
        if (current(version)) { operation = null; publish({ loggingIn: false, refreshing: false }); }
      }
    })();
    void task.then(saved => logRuntime('refresh', saved ? 'success' : 'failed', diagnosticError, Date.now() - started));
    operation = { task, includesHistory: fullBatch };
    return task;
  }
  function submitAttendance(id: string, method: Rollcall['method'], valid: boolean, send: (account: Account) => Promise<AttendanceReceipt>): Promise<AttendanceReceipt> {
      const unavailable: AttendanceReceipt = { result: 'failed', message: '签到不可用，请刷新后重试' };
      const existing = submissions.get(id);
      if (existing) return existing.task;
      const { account } = state;
      if (!state.authenticated || state.loggingIn || !account || !valid || state.attendance[id] || state.pendingAttendance[id]
        || !state.rollcalls.some(item => item.id === id && item.method === method)) return Promise.resolve(unavailable);
      const version = identity;
      const active = { dismissed: false, task: null! as Promise<AttendanceReceipt> };
      const started = Date.now();
      submissions.set(id, active);
      active.task = (async () => {
        let receipt: AttendanceReceipt;
        let diagnosticError: unknown;
        try { receipt = await send(account); }
        catch (error) {
          diagnosticError = error;
          const { code, needsLogin } = (error as SchoolFailure) ?? {};
          const retry = loginRetryMessage(code);
          receipt = { result: 'failed', message: retry ?? '未收到有效回执，提交结果未知，请核实本人记录' };
          if (identity === version && (retry || needsLogin)) {
            if (needsLogin) publish({ authenticated: false, needsLogin: true });
            else invalidateSession(receipt.message);
          }
        }
        void logRuntime('attendance', receipt.result, diagnosticError, Date.now() - started);
        if (identity !== version) return { result: 'failed', message: '登录状态已改变，请刷新核对签到结果' } as AttendanceReceipt;
        if (receipt.result !== 'failed') {
          if (active.dismissed) publish({ attendance: { ...state.attendance, [id]: receipt.result } });
          else publish({ pendingAttendance: { ...state.pendingAttendance, [id]: receipt.result } });
          rememberAttendance();
        }
        return receipt;
      })().finally(() => { if (submissions.get(id) === active) submissions.delete(id); });
      return active.task;
  }
  function refreshHistory(): Promise<boolean> {
    if (clearing || cleanupFailed) return Promise.resolve(false);
    if (operation) {
      const { task, includesHistory } = operation;
      return task.then(saved => includesHistory && saved ? true : refreshHistory());
    }
    if (!state.ready) return restore().then(refreshHistory);
    if (historyOperation) return historyOperation;
    if (!state.authenticated) return Promise.resolve(false);
    const { account, courses, todosAt } = state;
    if (!account || todosAt === null) {
      publish({ historyMessage: '请先刷新个人资料和当前学期课程' });
      return Promise.resolve(false);
    }
    const version = generation;
    const started = Date.now();
    let diagnosticError: unknown;
    publish({ historyRefreshing: true, historyMessage: null });
    const task = (async () => {
      let failure = '历史签到读取失败，已保留原数据';
      try {
        const history = await readHistory(courses, account);
        if (!current(version)) return false;
        const historyAt = now();
        failure = '历史签到保存失败，已保留原数据';
        const saved = writing.then(async () => {
          if (!current(version)) return false;
          await saveLearning({ history, historyAt });
          if (!current(version)) return false;
          publish({ history, historyAt });
          return true;
        });
        writing = saved.then(() => {}, () => {});
        return await saved;
      } catch (error) {
        diagnosticError = error;
        if (current(version)) {
          const { code, needsLogin } = (error as SchoolFailure) ?? {};
          const retry = loginRetryMessage(code, needsLogin);
          publish({ ...(retry ? { authenticated: false, needsLogin: true } : {}), historyMessage: retry ?? failure });
        }
        return false;
      } finally {
        if (current(version)) { historyOperation = null; publish({ historyRefreshing: false }); }
      }
    })();
    void task.then(saved => logRuntime('refresh-history', saved ? 'success' : 'failed', diagnosticError, Date.now() - started));
    historyOperation = task;
    return task;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    restore,
    refreshPendingRollcalls,
    canNotifyRollcall,
    login: () => update(true),
    refresh: () => update(false),
    refreshHistory,
    async setRefreshSchedule(enabled: boolean): Promise<boolean> {
      if (typeof enabled !== 'boolean' || clearing || cleanupFailed || state.loggingIn) return false;
      const version = identity;
      await restore();
      const saved = writing.then(async () => {
        if (version !== identity || clearing || cleanupFailed || restoreFailed) return false;
        if (state.todosAt !== null) await saveLearning({ refreshSchedule: enabled });
        else await device.save({ version: 1, refreshSchedule: enabled });
        if (version !== identity) return false;
        publish({ refreshSchedule: enabled, message: null });
        return true;
      }).catch(() => {
        if (version === identity) publish({ message: '课表刷新设置保存失败，请重试' });
        return false;
      });
      writing = saved.then(() => {});
      return saved;
    },
    submitNumber(id: string, numberCode: string): Promise<AttendanceReceipt> {
      return submitAttendance(id, 'number', typeof numberCode === 'string' && /^\d{4}$/.test(numberCode), account => device.answerNumber(id, numberCode, account));
    },
    submitQr(id: string, rawScanText: string): Promise<AttendanceReceipt> {
      let data: unknown;
      try { data = qrData(rawScanText, id); }
      catch (error) {
        void logRuntime('attendance', 'failed', error);
        return Promise.resolve({ result: 'failed', message: (error as Error).message === 'QR_ACTIVITY_MISMATCH'
          ? '二维码与当前签到活动不符' : '二维码无效，请扫描当前活动的学校二维码' });
      }
      return submitAttendance(id, 'qr', true, account => device.submitQr(id, data, account));
    },
    submitLocation(id: string, position: Position): Promise<AttendanceReceipt> {
      return submitAttendance(id, 'radar', isPosition(position), account => device.submitLocation(id, position, account));
    },
    attendanceDismissed(context: { ids: string[] } | { openIds: string[] }) {
      const ids = [...new Set([...Object.keys(state.pendingAttendance), ...submissions.keys()])]
        .filter(id => 'openIds' in context ? !context.openIds.includes(id) : context.ids.includes(id));
      const attendance = { ...state.attendance }, pendingAttendance = { ...state.pendingAttendance };
      for (const id of ids) {
        const submission = submissions.get(id);
        if (submission) submission.dismissed = true;
        if (pendingAttendance[id]) { attendance[id] = pendingAttendance[id]; delete pendingAttendance[id]; }
      }
      if (ids.some(id => state.pendingAttendance[id])) publish({ attendance, pendingAttendance });
    },
    logout(): Promise<boolean> {
      if (clearing) return clearing;
      const version = ++generation;
      identity++; submissions.clear();
      operation = null; historyOperation = null; restoring = null;
      publish(empty);
      const task = writing.then(() => device.clear());
      writing = task.catch(() => {});
      clearing = task.then(() => { cleanupFailed = false; restoreFailed = false; attendanceNeedsSave = false; return true; }, () => {
        cleanupFailed = true;
        if (current(version)) publish({ message: '学校本机数据或网页登录状态清理失败，请重试退出' });
        return false;
      }).finally(() => { clearing = null; });
      return clearing;
    },
  };
}
