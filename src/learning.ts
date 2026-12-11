import { decodeHTMLStrict } from 'entities';
import { coursesOnDay, readSchedule, scheduleRows, type SchoolSchedule } from './schedule.ts';
import { rollcallsFrom, type AttendanceReceipt, type CompletedAttendance } from './attendance.ts';
import { fullTodoDeadline, historyDate, methodLabel, relativeTodoDeadline, schoolClock, sessionTime, type HistoryItem, type Rollcall, type Session, type TodayAttendance } from './learning-model.ts';
import { isPosition, type Position } from './location-attendance.ts';
import { qrData } from './qr.ts';
import { defaultExamOffsets, examOffsets, type ExamOffset, type ExamCache } from './exams.ts';
import { logRuntime } from './runtime-logger.ts';

export type Account = { lntId: number; studentNumber: string; name: string };
export type GlobalSettings = {
  refreshSchedule: boolean; reminders: boolean; showWeekends: boolean;
  listStyle: 'space' | 'soft' | 'group'; courseStyle: 'grid' | 'list';
  accountCardStyle: 'original' | 'stacked'; conflictStyle: 'stack' | 'fold';
  autoCheckUpdates: boolean; examReminders: boolean; examOffsets: ExamOffset[];
  classReminders: boolean; classReminderMinutes: number;
  developerModeUnlocked: boolean; developerMode: boolean; attendanceCodeQuery: boolean;
};
export const defaultSettings = (): GlobalSettings => ({ refreshSchedule: false, reminders: false, showWeekends: false,
  listStyle: 'space', courseStyle: 'list', accountCardStyle: 'stacked', conflictStyle: 'fold',
  autoCheckUpdates: true, examReminders: false, examOffsets: [...defaultExamOffsets], classReminders: false, classReminderMinutes: 10,
  developerModeUnlocked: false, developerMode: false, attendanceCodeQuery: false });
export function settingsFrom(value: unknown): GlobalSettings {
  const settings = value as GlobalSettings;
  if (!settings || ![settings.refreshSchedule, settings.reminders, settings.showWeekends, settings.autoCheckUpdates,
    settings.examReminders, settings.classReminders, settings.developerModeUnlocked, settings.developerMode, settings.attendanceCodeQuery].every(value => typeof value === 'boolean')
    || !['space', 'soft', 'group'].includes(settings.listStyle) || !['grid', 'list'].includes(settings.courseStyle)
    || !['original', 'stacked'].includes(settings.accountCardStyle) || !['stack', 'fold'].includes(settings.conflictStyle)
    || !Array.isArray(settings.examOffsets) || !settings.examOffsets.length || settings.examOffsets.some(offset => !examOffsets.includes(offset))
    || !Number.isInteger(settings.classReminderMinutes) || settings.classReminderMinutes < 1 || settings.classReminderMinutes > 999) throw Error('INVALID_SETTINGS');
  const { refreshSchedule, reminders, showWeekends, autoCheckUpdates, listStyle, courseStyle, accountCardStyle, conflictStyle,
    examReminders, classReminders, classReminderMinutes, developerModeUnlocked, developerMode, attendanceCodeQuery } = settings;
  return { refreshSchedule, reminders, showWeekends, autoCheckUpdates, listStyle, courseStyle, accountCardStyle, conflictStyle,
    examReminders, examOffsets: examOffsets.filter(offset => settings.examOffsets.includes(offset)), classReminders, classReminderMinutes,
    developerModeUnlocked, developerMode: developerModeUnlocked && developerMode, attendanceCodeQuery };
}
export type SchoolTodo = {
  id: number; course_id: number; course_name: string;
  title: string; type: string; end_time: string | null; is_locked: boolean;
  detail?: HomeworkDetail;
};
export type HomeworkUpload = { reference_id: number; name: string; size: number; type: string; allow_download: boolean; status: string };
type HomeworkDetail = { description: string; uploads: HomeworkUpload[] };
export type SchoolTerm = { id: number; name: string };
export type SchoolCourse = {
  id: number; course_code: string; name: string; semester_id: number;
};
export type SchoolHistory = {
  course_id: number; course_name: string; rollcall_id: number; student_rollcall_id?: number | null;
  rollcall_time: string; title: string; student_status: string; status: string;
  student_status_detail: string | null; is_number?: boolean; is_radar?: boolean; type?: string;
};
export type LearningSnapshot = GlobalSettings & {
  accounts: Account[];
  account: Account | null; todos: SchoolTodo[]; todosAt: number | null;
  term: SchoolTerm | null; courses: SchoolCourse[]; coursesAt: number | null;
  schedule: SchoolSchedule | null; scheduleAt: number | null;
  rollcalls: Rollcall[]; rollcallsAt: number | null; attendance: CompletedAttendance; pendingAttendance: CompletedAttendance;
  exams: ExamCache | null; examRefreshing: boolean; examMessage: string | null; history: SchoolHistory[]; historyAt: number | null; historyRefreshing: boolean; historyMessage: string | null;
  homeRefreshAt: Date | null;
  authenticated: boolean; ready: boolean; refreshing: boolean; loggingIn: boolean; loginProgress: string | null; message: string | null; metadataRestoreFailed: boolean; reminderCleanupFailed: boolean;
};
type SchoolRead =
  | [action: 'todos' | 'rollcalls' | 'lntTerms' | 'jwTerms', params: undefined]
  | [action: 'jwWeek' | 'jwSchedule', params: { jwTermCode: string }]
  | [action: 'courses', params: { semesterId: number }]
  | [action: 'history', params: { courseId: number }]
  | [action: 'homework', params: { activityId: number }]
  | [action: 'homeworkUpload', params: { referenceId: number }];

export type SchoolDevice = {
  load(): Promise<{ learning: unknown; account: Account | null; selected: Account | null; accounts: Account[]; settings: GlobalSettings; reminderCleanupFailed?: boolean; exams?: ExamCache | null }>;
  select(id: number): ReturnType<SchoolDevice['load']>;
  remove(ids: number[]): ReturnType<SchoolDevice['load']>;
  saveSettings(settings: Partial<GlobalSettings>): Promise<GlobalSettings>;
  save(learning: SavedLearning, exams?: ExamCache): Promise<void>;
  discardLogin(): ReturnType<SchoolDevice['load']>;
  clear(): Promise<void>;
  authenticate(): Promise<{ learning: unknown; account: Account; accounts: Account[]; settings: GlobalSettings; exams?: ExamCache | null }>;
  read(...args: [...SchoolRead, account: Account, signal?: AbortSignal]): Promise<unknown>;
  readExams?(account: Account, term?: SchoolTerm): Promise<ExamCache>;
  saveExams?(account: Account, exams: ExamCache): Promise<void>;
  answerNumber(rollcallId: string, numberCode: string, account: Account): Promise<AttendanceReceipt>;
  submitLocation(rollcallId: string, position: Position, account: Account): Promise<AttendanceReceipt>;
  submitQr(rollcallId: string, data: unknown, account: Account): Promise<AttendanceReceipt>;
};
export const todoKey = (item: SchoolTodo) => `${item.type}:${item.course_id}:${item.id}`;
export function todoView(item: SchoolTodo, now = new Date()) {
  return { id: todoKey(item), title: item.title, course: item.course_name, type: item.type, deadline: relativeTodoDeadline(item.end_time, now) };
}
export function todoDetail(snapshot: Pick<LearningSnapshot, 'account' | 'todos'>, id: string, accountId: string | undefined) {
  if (!snapshot.account || String(snapshot.account.lntId) !== accountId) return;
  const item = snapshot.todos.find(todo => todoKey(todo) === id);
  if (!item) return;
  return { title: item.title, course: item.course_name,
    deadline: fullTodoDeadline(item.end_time),
    ...(item.detail ? { detail: item.detail } : {}) };
}
function homeworkDetailFrom(value: unknown): HomeworkDetail {
  const detail = value as HomeworkDetail;
  if (typeof detail?.description !== 'string' || !Array.isArray(detail.uploads)) throw Error('INVALID_RESPONSE');
  const uploads = detail.uploads.map(upload => {
    if (!upload) throw Error('INVALID_RESPONSE');
    const { reference_id, name, size, type, allow_download, status } = upload;
    if (!Number.isSafeInteger(reference_id) || reference_id <= 0 || typeof name !== 'string'
      || !Number.isSafeInteger(size) || size < 0 || typeof type !== 'string'
      || typeof allow_download !== 'boolean' || typeof status !== 'string') throw Error('INVALID_RESPONSE');
    return { reference_id, name, size, type, allow_download, status };
  });
  return { description: detail.description, uploads };
}
export const downloadableHomeworkUpload = (upload: HomeworkUpload) => upload.type === 'document' && upload.allow_download && upload.status === 'ready';
export function homeworkText(description: string) {
  const lists: (number | null)[] = [];
  let link = '';
  const text = description.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(\/?)(a|article|b|big|blockquote|br|center|cite|code|dd|del|div|dl|dt|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|s|section|small|span|strike|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|wbr)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag, closing, name: string) => {
      switch (name.toLowerCase()) {
        case 'ol': case 'ul':
          if (closing) { lists.pop(); return '\n'; }
          lists.push(name.toLowerCase() === 'ol' ? 0 : null);
          return '';
        case 'li': {
          if (closing) return '\n';
          const index = lists.length - 1;
          const number = lists[index];
          return typeof number === 'number' ? `\n${lists[index] = number + 1}. ` : '\n• ';
        }
        case 'img': return closing ? '' : '[图片]';
        case 'a': {
          if (closing) { const text = link ? ` (${link})` : ''; link = ''; return text; }
          const href = tag.match(/\s+href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
          link = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim();
          return '';
        }
        case 'td': case 'th': return closing ? '　' : '';
        case 'br': case 'hr': return '\n';
        case 'p': case 'div': case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        case 'tr': case 'table': case 'pre': return closing ? '\n' : '';
        default: return '';
      }
    });
  return decodeHTMLStrict(text).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
function historyStatus(status: string): HistoryItem['status'] {
  switch (status) {
    case 'on_call_fine': return 'success';
    case 'on_call_arrive_late': return 'late';
    case 'absent': return 'absent';
    default: return 'unknown';
  }
}
export function historyView(item: SchoolHistory): HistoryItem {
  const type = item.is_radar ? methodLabel.radar : item.is_number ? methodLabel.number : item.type === 'qr_rollcall' ? methodLabel.qr
    : item.type && item.type !== 'manual' ? item.type : '教师点名';
  const at = Date.parse(item.rollcall_time), time = schoolClock(new Date(at)).toISOString();
  return { id: item.course_id + ':' + item.rollcall_id, course: item.course_name, date: time.slice(0, 10),
    time: time.slice(11, 16), at,
    type, status: historyStatus(item.status), detail: item.student_status_detail };
}
export function todayAttendanceStatuses(sessions: Session[], history: SchoolHistory[], rollcalls: Rollcall[], date: Date, rollcallsAt: number | null) {
  const day = historyDate(date);
  const readToday = rollcallsAt !== null && historyDate(new Date(rollcallsAt)) === day;
  const statuses = new Map<string, TodayAttendance>();
  const courseSessions = new Map<string, Session[]>();
  for (const session of sessions) {
    const group = courseSessions.get(session.courseId);
    if (group) group.push(session); else courseSessions.set(session.courseId, [session]);
  }
  const recorded = new Set<string>();
  function match(courseId: string, time: string, allowUntimed = false) {
    const at = /(?:Z|[+-]\d{2}:\d{2})$/.test(time) ? Date.parse(time) : NaN;
    if (Number.isFinite(at) ? historyDate(new Date(at)) !== day : !allowUntimed || !!time) return;
    const candidates = courseSessions.get(courseId);
    if (!candidates) return;
    const matches = candidates.length === 1 ? candidates : candidates.filter(session => {
      const [start, end] = sessionTime(session).split(' — ');
      return at >= Date.parse(`${day}T${start}:00+08:00`) && at <= Date.parse(`${day}T${end}:00+08:00`);
    });
    return matches.length === 1 ? matches[0].id : undefined;
  }
  for (const item of history) {
    if (rollcalls.length && item.status !== 'absent') recorded.add(item.course_id + ':' + item.rollcall_id);
    const id = match(String(item.course_id), item.rollcall_time);
    if (!id || statuses.get(id) === 'not-signed') continue;
    const status = historyStatus(item.status);
    if (status === 'absent') statuses.set(id, 'not-signed');
    else if (status === 'unknown') statuses.set(id, 'unknown');
    else if (!statuses.has(id)) statuses.set(id, 'signed');
  }
  for (const item of rollcalls) {
    const id = match(item.courseId, item.time, readToday);
    if (id && !recorded.has(item.courseId + ':' + item.id)) statuses.set(id, 'not-signed');
  }
  return statuses;
}
const refreshFailureLabels = {
  todos: 'LNT 待办更新失败',
  homework: '部分作业详情更新失败',
  term: 'LNT 当前学期读取失败',
  courses: 'LNT 课程更新失败',
  history: '历史签到读取失败',
  rollcalls: 'LNT 进行中签到更新失败',
  schedule: '教务课表更新失败',
  exams: '考试安排更新失败',
};
type RefreshResource = keyof typeof refreshFailureLabels;
type ReadResource = <T>(kind: RefreshResource, read: () => Promise<T>) => Promise<T | undefined>;

type SchoolFailure = { code?: string; httpStatus?: number; loginStage?: string; needsLogin?: boolean };
function loginRetryMessage(error: unknown) {
  const { code, needsLogin } = (error as SchoolFailure) ?? {};
  return code === 'COOKIE_STORAGE' ? '学校登录状态保存失败，请重新登录'
    : code === 'SESSION_DRAINING' ? '学校登录状态仍在处理，请稍后重试'
    : code === 'AUTH_REQUIRED' || needsLogin ? '学校登录失效，请重新登录' : null;
}
function readFailure(responses: PromiseSettledResult<unknown>[]) {
  const failures = responses.filter(result => result.status === 'rejected');
  return failures.find(({ reason }) => loginRetryMessage(reason)) ?? failures[0];
}
function todosFrom(list: unknown, cached = false): SchoolTodo[] {
  if (!Array.isArray(list)) throw Error('INVALID_TODOS');
  return list.map(row => {
    if (!row) throw Error('INVALID_TODOS');
    const { id, course_id, course_name, title, type, end_time, is_locked } = row;
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(course_id)
      || typeof course_name !== 'string' || typeof title !== 'string' || typeof type !== 'string'
      || !(end_time == null || typeof end_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(end_time) && Number.isFinite(Date.parse(end_time)))
      || typeof is_locked !== 'boolean') throw Error('INVALID_TODOS');
    const item: SchoolTodo = { id, course_id, course_name, title, type, end_time, is_locked };
    if (cached && type === 'homework' && row.detail !== undefined) {
      try { item.detail = homeworkDetailFrom(row.detail); } catch {}
    }
    return item;
  }).sort((a, b) => (a.end_time ? Date.parse(a.end_time) : Infinity) - (b.end_time ? Date.parse(b.end_time) : Infinity));
}
export function lntTermFrom(value: unknown): SchoolTerm {
  const response = value as { success?: unknown; semesters?: unknown } | null;
  const list = response?.semesters;
  if (response?.success === false || !Array.isArray(list) || !list.every(item => item && typeof item.is_active === 'boolean')) throw Error('INVALID_LNT_TERM');
  const active = list.filter(item => item.is_active);
  const term = active[0];
  if (active.length !== 1 || !Number.isSafeInteger(term.id) || term.id <= 0
    || typeof term.name !== 'string' || !term.name.trim()) throw Error('INVALID_LNT_TERM');
  return { id: term.id, name: term.name };
}
function coursesFrom(list: unknown, term: SchoolTerm): SchoolCourse[] {
  if (!Array.isArray(list)) throw Error('INVALID_COURSES');
  const courses: SchoolCourse[] = [];
  const ids = new Set<number>();
  for (const row of list) {
    if (!row) throw Error('INVALID_COURSES');
    const { id, course_code, name, semester_id } = row;
    if (!Number.isSafeInteger(id) || ids.has(id) || typeof course_code !== 'string' || typeof name !== 'string'
      || !Number.isSafeInteger(semester_id) || semester_id <= 0) throw Error('INVALID_COURSES');
    ids.add(id);
    if (semester_id === term.id) courses.push({ id, course_code, name, semester_id });
  }
  return courses;
}
function historyRecord(item: SchoolHistory, course: SchoolCourse, day?: string) {
  if (!(item && Number.isSafeInteger(item.rollcall_id)
    && (item.student_rollcall_id == null || Number.isSafeInteger(item.student_rollcall_id))
    && typeof item.rollcall_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(item.rollcall_time) && Number.isFinite(Date.parse(item.rollcall_time))
    && typeof item.title === 'string' && typeof item.student_status === 'string' && typeof item.status === 'string'
    && (item.student_status_detail == null || typeof item.student_status_detail === 'string')
    && (item.is_number === undefined || typeof item.is_number === 'boolean') && (item.is_radar === undefined || typeof item.is_radar === 'boolean')
    && (item.type === undefined || typeof item.type === 'string'))) throw Error('INVALID_HISTORY');
  if (day !== undefined && historyDate(new Date(item.rollcall_time)) !== day) return;
  const { rollcall_id, rollcall_time, title, student_status, status, student_status_detail,
    student_rollcall_id, is_number, is_radar, type } = item;
  return { course_id: course.id, course_name: course.name, rollcall_id, rollcall_time, title, student_status, status,
    student_status_detail: student_status_detail ?? null,
    ...(student_rollcall_id !== undefined && { student_rollcall_id }), ...(is_number !== undefined && { is_number }),
    ...(is_radar !== undefined && { is_radar }), ...(type !== undefined && { type }) };
}
function historyFrom(value: unknown, course: SchoolCourse, day?: string): SchoolHistory[] {
  const response = value as { success?: unknown; rollcalls?: unknown } | null;
  if (response?.success === false || !Array.isArray(response?.rollcalls)) throw Error('INVALID_HISTORY');
  const history: SchoolHistory[] = [];
  for (const row of response.rollcalls) {
    const record = historyRecord(row, course, day);
    if (record) history.push(record);
  }
  return history;
}
const sortHistory = (items: SchoolHistory[]) => items.sort((a, b) => Date.parse(b.rollcall_time) - Date.parse(a.rollcall_time));
const remainingRollcalls = (rollcalls: Rollcall[], attendance: CompletedAttendance) =>
  rollcalls.filter(({ id }) => !Object.hasOwn(attendance, id));
type SavedLearning = { version: 1; account: Account; todos: SchoolTodo[]; todosAt: number | null;
  term: SchoolTerm | null; courses: SchoolCourse[]; coursesAt: number | null; schedule: SchoolSchedule | null; scheduleAt: number | null; rollcalls: Rollcall[]; rollcallsAt: number | null; attendance: CompletedAttendance; history: SchoolHistory[]; historyAt: number | null };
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
function cacheFrom(value: unknown): SavedLearning | null {
  if (value === null) return null;
  const data = value as SavedLearning;
  if (data?.version !== 1) throw Error('INVALID_CACHE');
  const { account, term, schedule: cachedSchedule, scheduleAt, historyAt, rollcalls, attendance } = data;
  if (!account || !Number.isSafeInteger(account.lntId) || account.lntId <= 0
    || typeof account.studentNumber !== 'string' || !account.studentNumber.trim() || typeof account.name !== 'string'
    || !(data.todosAt === null ? Array.isArray(data.todos) && !data.todos.length : Number.isFinite(data.todosAt))
    || !(data.coursesAt === null ? term === null && Array.isArray(data.courses) && !data.courses.length
      : term && Number.isSafeInteger(term.id) && term.id > 0 && typeof term.name === 'string' && term.name.trim() && Number.isFinite(data.coursesAt))) throw Error('INVALID_CACHE');
  const courses = term ? coursesFrom(data.courses, term) : [];
  if (courses.length !== data.courses.length) throw Error('INVALID_CACHE');
  let schedule: SchoolSchedule | null = null;
  if (cachedSchedule !== null) {
    if (!cachedSchedule || !Number.isFinite(scheduleAt)) throw Error('INVALID_CACHE');
    const { jwTermCode, name, currentWeek, weeks, weekAt, rows } = cachedSchedule;
    if (typeof jwTermCode !== 'string' || !/^\d{4}[123]$/.test(jwTermCode) || typeof name !== 'string'
      || !Number.isSafeInteger(currentWeek) || !Array.isArray(weeks) || !weeks.every(week => Number.isSafeInteger(week) && week > 0)
      || !weeks.includes(currentWeek) || !Number.isFinite(weekAt)) throw Error('INVALID_CACHE');
    schedule = { jwTermCode, name, currentWeek, weeks, weekAt, rows: scheduleRows(rows) };
  } else if (scheduleAt !== null) throw Error('INVALID_CACHE');
  if (!Array.isArray(data.history) || !(historyAt === null ? data.history.length === 0 : Number.isFinite(historyAt))) throw Error('INVALID_CACHE');
  const owners = new Map(courses.map(course => [course.id, course]));
  const history = sortHistory(data.history.map(item => {
    const course = owners.get(item?.course_id);
    if (!course) throw Error('INVALID_CACHE');
    return historyRecord(item, course)!;
  }));
  if (!Array.isArray(rollcalls) || !rollcalls.every(item => item && typeof item.id === 'string' && item.id.trim()
    && typeof item.courseId === 'string' && item.courseId.trim() && typeof item.title === 'string' && typeof item.time === 'string'
    && ['number', 'qr', 'radar'].includes(item.method)) || !attendance || typeof attendance !== 'object' || Array.isArray(attendance)
    || !Object.values(attendance).every(result => result === 'success' || result === 'ended')) throw Error('INVALID_CACHE');
  return { version: 1, account, term, courses, coursesAt: data.coursesAt, schedule, scheduleAt,
    todos: todosFrom(data.todos, true), todosAt: data.todosAt, rollcalls, rollcallsAt: typeof data.rollcallsAt === 'number' && Number.isFinite(new Date(data.rollcallsAt).getTime()) ? data.rollcallsAt : null, attendance, history, historyAt };
}

const reminderCleanupFailure = '账号提醒清理失败，请重试';
const attendanceSaveFailure = '签到结果已收到，但本机保存失败，请刷新核对';

export function createLearning(device: SchoolDevice, now = Date.now, pollingRollcalls = (_account: Account) => false, stopReminders = async (_accountId: number) => {}, settleReminderAccount = async (_accountId?: number | null) => {}) {
  const empty = { account: null, todos: [], todosAt: null, term: null, courses: [], coursesAt: null, schedule: null, scheduleAt: null, exams: null, examRefreshing: false, examMessage: null, history: [], historyAt: null, historyRefreshing: false, historyMessage: null, homeRefreshAt: null, rollcalls: [], rollcallsAt: null, attendance: {}, pendingAttendance: {}, authenticated: false, ready: true, refreshing: false, loggingIn: false, loginProgress: null, message: null, metadataRestoreFailed: false, reminderCleanupFailed: false };
  let state: LearningSnapshot = { ...empty, ...defaultSettings(), accounts: [], ready: false };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<LearningSnapshot>) => {
    state = { ...state, ...patch };
    if (patch.rollcalls || patch.attendance) state.rollcalls = remainingRollcalls(state.rollcalls, state.attendance);
    listeners.forEach(listener => listener());
  };
  let generation = 0;
  let identity = 0;
  let pollRevision = 0;
  let foregroundRollcalls: { identity: number; accountId: number; at: number; result: Promise<Rollcall[]> } | undefined;
  const submissions = new Map<string, { dismissed: boolean; task: Promise<AttendanceReceipt> }>();
  let writing = Promise.resolve();
  let attendanceNeedsSave = false;
  let operation: { task: Promise<boolean>; historySaved: boolean } | null = null;
  let historyOperation: Promise<boolean> | null = null;
  let examOperation: Promise<boolean> | null = null;
  let restoring: Promise<boolean> | null = null;
  let initialLogin: Promise<boolean> | null = null;
  let changingAccount = false;
  const current = (version: number) => generation === version;
  function handleSessionFailure(error: unknown, version: number): string | null {
    const message = loginRetryMessage(error);
    if (message && identity === version && state.authenticated) {
      generation++;
      if (!state.loggingIn) operation = null;
      historyOperation = null;
      publish({ authenticated: false, refreshing: false,
        historyRefreshing: false, historyMessage: null, message });
    }
    return message;
  }
  const completed = () => ({ ...state.attendance, ...state.pendingAttendance });
  async function saveLearning(changes: Partial<SavedLearning> = {}, exams?: ExamCache) {
    const { account, todos, todosAt, term, courses, coursesAt, schedule, scheduleAt, rollcalls, rollcallsAt, history, historyAt } = { ...state, ...changes };
    if (!account) throw Error('INVALID_CACHE');
    const attendance = completed();
    await device.save({ version: 1, account, todos, todosAt, term, courses, coursesAt, schedule, scheduleAt,
      rollcalls: remainingRollcalls(rollcalls, attendance), rollcallsAt, history, historyAt, attendance }, exams);
    attendanceNeedsSave = false;
    if (state.message === attendanceSaveFailure) publish({ message: null });
  }
  function canNotifyRollcall(id: string) {
    return state.rollcalls.some(item => item.id === id)
      && !Object.hasOwn(state.attendance, id) && !Object.hasOwn(state.pendingAttendance, id) && !submissions.has(id);
  }
  async function refreshPendingRollcalls(account: Account, signal: AbortSignal, valid: () => boolean) {
    const version = identity;
    const sameIdentity = () => version === identity && state.account?.lntId === account.lntId;
    const sameSession = () => sameIdentity() && state.authenticated && !state.loggingIn;
    if (!valid() || !sameSession()) return [];
    let activities: Rollcall[];
    let rollcallsAt = now();
    try {
      const reading = foregroundRollcalls;
      if (reading?.identity === version && reading.accountId === account.lntId) {
        rollcallsAt = reading.at;
        activities = await reading.result;
      } else activities = rollcallsFrom(await device.read('rollcalls', undefined, account, signal));
    } catch (error) {
      if (signal.aborted || !valid() || !sameSession() || !handleSessionFailure(error, version)) throw error;
      return [];
    }
    const saved = writing.then(async () => {
      if (!valid() || !sameSession()) return [];
      const rollcalls = remainingRollcalls(activities, state.attendance);
      const unchanged = rollcalls.length === state.rollcalls.length && rollcalls.every((activity, index) => {
        const previous = state.rollcalls[index];
        return activity.id === previous.id && activity.courseId === previous.courseId && activity.method === previous.method
          && activity.time === previous.time && activity.title === previous.title;
      });
      const dayChanged = rollcalls.some(item => !item.time) && (state.rollcallsAt === null || historyDate(new Date(state.rollcallsAt)) !== historyDate(new Date(rollcallsAt)));
      const changed = !unchanged || dayChanged || state.rollcallsAt === null;
      if (changed || attendanceNeedsSave) {
        await saveLearning(changed ? { rollcalls, rollcallsAt } : {});
        if (!sameIdentity()) return [];
      }
      pollRevision++;
      if (changed) publish({ rollcalls, rollcallsAt });
      return valid() && sameSession() ? state.rollcalls : [];
    });
    writing = saved.then(() => {}, () => {});
    return saved;
  }
  function rememberAttendance() {
    const version = identity;
    writing = writing.then(async () => {
      if (version !== identity || !state.account) return;
      attendanceNeedsSave = true;
      await saveLearning();
    }).catch(() => {
      if (version === identity) publish({ message: attendanceSaveFailure });
    });
  }
  function refreshAfterAttendance() {
    const version = identity;
    if (operation) {
      void operation.task.then(() => {
        if (version === identity) void update('normal');
      });
    } else void update('normal');
  }
  async function cleanReminderOwner(accountId: number | null) {
    try {
      await settleReminderAccount(accountId);
      return true;
    } catch (error) {
      void logRuntime('cache-clear', 'failed', error);
      return false;
    }
  }
  function accountSnapshot(data: Awaited<ReturnType<SchoolDevice['load']>>) {
    const { learning, account, selected, accounts, settings, exams = null } = data;
    let saved: SavedLearning | null = null;
    let message: string | null = null;
    try { saved = cacheFrom(learning); }
    catch (error) { void logRuntime('cache-read', 'failed', error); message = '学校本机数据读取失败，请重试或退出清理'; }
    if (selected && !saved && !message) message = '学校学习数据缺失，请重新登录';
    return { ...empty, ...saved, ...settings, exams, accounts, account: account ?? selected, authenticated: !!account && !!saved,
      reminderCleanupFailed: !!data.reminderCleanupFailed, message };
  }
  async function publishAccount(data: Awaited<ReturnType<SchoolDevice['load']>>, version: number, homeRefreshAt: Date | null = null) {
    if (!current(version)) return;
    const snapshot = accountSnapshot(data);
    const cleaned = await cleanReminderOwner(snapshot.account?.lntId ?? null);
    if (!current(version)) return;
    const reminderCleanupFailed = snapshot.reminderCleanupFailed || !cleaned;
    attendanceNeedsSave = false;
    publish({ ...snapshot, homeRefreshAt, reminderCleanupFailed, message: snapshot.message ?? (reminderCleanupFailed ? reminderCleanupFailure : null) });
  }
  function restore(retryCleanup = false): Promise<boolean> {
    if (changingAccount) return Promise.resolve(false);
    if (restoring) return restoring;
    if (state.ready && !state.metadataRestoreFailed && !retryCleanup) return Promise.resolve(true);
    if (state.loggingIn || state.refreshing) return Promise.resolve(false);
    const version = generation;
    const attempt = (async () => {
      try {
        await publishAccount(await device.load(), version);
        return current(version);
      } catch {
        if (current(version)) {
          publish(retryCleanup ? { message: reminderCleanupFailure } : { ready: true, metadataRestoreFailed: true, message: '学校本机数据读取失败，请重试或退出清理' });
        }
        return false;
      }
    })().finally(() => { if (restoring === attempt) restoring = null; });
    return restoring = attempt;
  }
  async function readHomework(todo: SchoolTodo, account: Account) {
    const response = await device.read('homework', { activityId: todo.id }, account) as { id?: unknown; course_id?: unknown; type?: unknown; data?: { description?: unknown }; uploads?: unknown } | null;
    if (response?.id !== todo.id || response.course_id !== todo.course_id || response.type !== todo.type) throw Error('INVALID_RESPONSE');
    return homeworkDetailFrom({ description: response.data?.description, uploads: response.uploads });
  }
  async function readTodos(account: Account, version: number, resource: ReadResource) {
    const listed = await resource('todos', async () => {
      const response = await device.read('todos', undefined, account) as { success?: unknown; todo_list?: unknown } | null;
      if (response?.success === false) throw Error('INVALID_TODOS');
      return todosFrom(response?.todo_list);
    });
    if (!current(version) || listed === undefined) return;
    const previous = new Map(state.todos.map(item => [todoKey(item), item.detail]));
    const details = new Map<string, Promise<HomeworkDetail | undefined>>();
    await Promise.all(listed.map(async todo => {
      if (todo.type !== 'homework') return;
      const key = todoKey(todo);
      let reading = details.get(key);
      if (!reading) {
        reading = resource('homework', () => readHomework(todo, account));
        details.set(key, reading);
      }
      const detail = await reading ?? previous.get(key);
      if (detail) todo.detail = detail;
    }));
    return { todos: listed, todosAt: now() };
  }
  async function readHistory(courses: SchoolCourse[], account: Account, day?: string): Promise<SchoolHistory[]> {
    const responses = await Promise.allSettled(courses.map(async course => historyFrom(await device.read('history', { courseId: course.id }, account), course, day)));
    const failure = readFailure(responses);
    if (failure) throw failure.reason;
    return responses.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  }
  function update(mode: 'full' | 'normal'): Promise<boolean> {
    const login = mode === 'full';
    if (changingAccount) return Promise.resolve(false);
    if (operation && (!login || state.loggingIn)) return operation.task;
    if (!login && (!state.authenticated || !state.account)) return Promise.resolve(false);
    if (!login && historyOperation) {
      const version = identity;
      return historyOperation.then(() => version === identity && update('normal'));
    }
    if (login) { identity++; submissions.clear(); historyOperation = null; examOperation = null; }
    const version = ++generation;
    const loginIdentity = identity;
    const started = Date.now();
    const refreshAt = new Date(now());
    let diagnosticError: unknown;
    const includeSchedule = login || state.refreshSchedule;
    const progress = (loginProgress: string) => { if (login && current(version)) publish({ loginProgress }); };
    publish({ loggingIn: login, refreshing: !login, message: null, ...(login ? { attendance: completed(), pendingAttendance: {}, examRefreshing: false, historyRefreshing: false, historyMessage: null } : { homeRefreshAt: refreshAt }) });
    const previous = state;
    const active = { task: null! as Promise<boolean>, historySaved: false };
    let remindersClean = true;
    active.task = (async () => {
      let failure = '学校登录失败，请重试';
      let authorized = !login;
      let newAccount = false;
      let sessionError: unknown;
      let changesCurrent = false;
      let reminderOwnerKnown = true;
      try {
        await writing;
        if (!current(version)) return false;
        if (login) {
          await settleReminderAccount();
          if (!current(version)) return false;
          const authentication = device.authenticate();
          progress('正在验证学校登录');
          const { account, learning, accounts, settings, exams = null } = await authentication;
          if (!current(version)) return false;
          let saved: ReturnType<typeof cacheFrom> = null;
          try { saved = cacheFrom(learning); } catch (error) { void logRuntime('cache-read', 'failed', error); }
          authorized = true;
          newAccount = !accounts.some(item => item.lntId === account.lntId);
          attendanceNeedsSave = false;
          changesCurrent = state.account !== null && state.account.lntId !== account.lntId;
          publish({ ...empty, ...saved, ...settings, exams, accounts, account, loggingIn: true, loginProgress: '正在读取待办与作业', refreshing: true, authenticated: true, homeRefreshAt: new Date(now()) });
          if (changesCurrent && !newAccount) void logRuntime('account-switch', 'success', undefined, Date.now() - started);
        }
        if (!current(version)) return false;
        const { account } = state;
        if (!account) return false;
        const failures: { kind: RefreshResource; error: unknown }[] = [];
        async function resource<T>(kind: RefreshResource, read: () => Promise<T>): Promise<T | undefined> {
          try { return await read(); }
          catch (error) {
            failures.push({ kind, error });
            void logRuntime('school-request', 'failed', error);
            return undefined;
          }
        }
        const next: Partial<SavedLearning> = {};
        let historySaved = false;
        const revisionAtReadStart = pollRevision;
        const day = historyDate(refreshAt);

        async function updateHistory(courses: SchoolCourse[], schedule: SchoolSchedule | null, sameTerm: boolean) {
          const historyCourses = login ? courses : coursesOnDay(courses, schedule, refreshAt);
          if (!login && !historyCourses.length) return;
          const previous = sameTerm ? next.history ?? state.history : [];
          const fetched = await resource('history', () => readHistory(historyCourses, account!, login ? undefined : day));
          if (!current(version)) return;
          if (fetched !== undefined) {
            if (login) next.history = sortHistory(fetched);
            else {
              const ids = new Set(historyCourses.map(course => course.id));
              next.history = sortHistory([
                ...previous.filter(item => !ids.has(item.course_id) || historyDate(new Date(item.rollcall_time)) !== day),
                ...fetched,
              ]);
            }
            next.historyAt = now();
            historySaved = login;
          } else {
            next.history = previous;
            next.historyAt = sameTerm ? state.historyAt : null;
          }
        }

        progress('正在读取 LNT 学习数据');
        const updateCourses = async () => {
          const term = await resource('term', async () => lntTermFrom(await device.read('lntTerms', undefined, account)));
          if (!current(version) || !term) return;
          const courses = await resource('courses', async () => {
            const response = await device.read('courses', { semesterId: term.id }, account) as { success?: unknown; courses?: unknown } | null;
            if (response?.success === false) throw Error('INVALID_COURSES');
            return coursesFrom(response?.courses, term);
          });
          if (!current(version) || courses === undefined) return term;
          const sameTerm = state.term?.id === term.id;
          next.term = term;
          next.courses = courses;
          next.coursesAt = now();
          if (!sameTerm) {
            next.history = [];
            next.historyAt = null;
          } else {
            const owners = new Map(courses.map(course => [course.id, course.name]));
            next.history = state.history.filter(item => owners.has(item.course_id)).map(item =>
              item.course_name === owners.get(item.course_id) ? item : { ...item, course_name: owners.get(item.course_id)! });
          }
          // Ordinary history waits for the updated timetable when timetable refresh is enabled.
          if (login || !includeSchedule) await updateHistory(courses, state.schedule, sameTerm);
          return term;
        };
        const updateRollcalls = async () => {
          if (!login && pollingRollcalls(account)) return;
          const reading = { identity, accountId: account.lntId, at: now(), result: device.read('rollcalls', undefined, account).then(rollcallsFrom) };
          foregroundRollcalls = reading;
          try {
            const rollcalls = await resource('rollcalls', () => reading.result);
            if (rollcalls !== undefined) {
              next.rollcalls = rollcalls;
              next.rollcallsAt = reading.at;
            }
          } finally { if (foregroundRollcalls === reading) foregroundRollcalls = undefined; }
        };
        const [todos, fetchedTerm] = await Promise.all([readTodos(account, version, resource), updateCourses(), updateRollcalls()]);
        if (!current(version)) return false;
        Object.assign(next, todos);

        progress('正在读取教务数据');
        const examSkipped = login && !!device.readExams && !fetchedTerm;
        const [schedule, exams] = await Promise.all([
          includeSchedule ? resource('schedule', () => readSchedule(device, account, now, state.schedule)) : undefined,
          login && device.readExams && fetchedTerm
            ? resource('exams', () => device.readExams!(account, fetchedTerm))
            : undefined,
        ]);
        if (!current(version)) return false;
        if (schedule !== undefined) {
          next.schedule = schedule;
          next.scheduleAt = now();
        }
        if (!login && schedule !== undefined && next.courses !== undefined) {
          await updateHistory(next.courses, schedule, state.term?.id === next.term?.id);
        }
        if (!current(version)) return false;

        const sessionFailure = failures.find(({ kind, error }) => loginRetryMessage(error)
          && (kind !== 'exams' || (error as SchoolFailure)?.needsLogin));
        sessionError = sessionFailure?.error;
        diagnosticError = (sessionFailure ?? failures.find(({ kind }) => kind !== 'homework') ?? failures[0])?.error;
        const labels = [...new Set(failures.map(({ kind }) => refreshFailureLabels[kind]))];
        if (examSkipped) labels.push('考试安排未更新（当前学期读取失败）');
        const message = labels.length ? labels.join('；') + '，已保留可用数据' : null;
        const examMessage = examSkipped ? '当前学期读取失败，考试安排未更新' : failures.some(({ kind }) => kind === 'exams') ? '考试安排更新失败，已保留原数据' : null;
        if (login && newAccount && !Object.keys(next).length && exams === undefined) {
          failure = message ?? '学校学习数据读取失败，请重试';
          throw diagnosticError ?? Error('INVALID_RESPONSE');
        }
        progress('正在保存学习数据');
        failure = attendanceNeedsSave ? attendanceSaveFailure : '学校本机数据保存失败，已保留原数据';
        const saved = writing.then(async () => {
          if (!current(version)) return false;
          if (!login && pollRevision !== revisionAtReadStart) {
            delete next.rollcalls;
            delete next.rollcallsAt;
          }
          if (Object.keys(next).length || exams !== undefined || attendanceNeedsSave) await saveLearning(next, exams);
          if (identity !== loginIdentity) return false;
          publish({ ...next, ...(exams !== undefined ? { exams } : {}), ...(login ? { examMessage, historyMessage: null } : {}),
            accounts: newAccount ? [...state.accounts, account] : state.accounts,
            ...(current(version) ? { message } : {}) });
          return current(version);
        });
        writing = saved.then(() => {}, () => {});
        const success = await saved;
        active.historySaved = success && historySaved;
        if (success && newAccount && changesCurrent) void logRuntime('account-switch', 'success', undefined, Date.now() - started);
        if (success && sessionFailure) {
          const retry = handleSessionFailure(sessionFailure.error, loginIdentity);
          if (message && identity === loginIdentity) publish({ message: retry + '。' + message });
        }
        return success && state.authenticated && (login || failures.every(({ kind }) => kind === 'homework'));
      } catch (error) {
        diagnosticError = error;
        if (current(version)) {
          if (newAccount) {
            const restored = await device.discardLogin().catch(error => {
              void logRuntime('cache-write', 'failed', error);
              failure += '。暂存账号清理失败，请重试';
              return device.load().catch(() => null);
            });
            if (restored && current(version)) {
              const snapshot = accountSnapshot(restored);
              publish({ ...snapshot, loggingIn: true, message: snapshot.message ? failure + '。' + snapshot.message : failure });
            } else if (current(version)) {
              reminderOwnerKnown = false;
              publish({ ...previous, ...settingsFrom(state), authenticated: false, loggingIn: true, refreshing: false,
                historyRefreshing: false, examRefreshing: false, message: failure });
            }
            return false;
          }
          const { code, loginStage } = (error as SchoolFailure) ?? {};
          const retry = authorized ? handleSessionFailure(sessionError ?? error, loginIdentity) : loginRetryMessage(error);
          if (!authorized || !retry) {
            const loginFailure = loginStage && Object.hasOwn(loginFailures, loginStage) ? loginFailures[loginStage] : undefined;
            publish({
              message: code === 'CANCELLED' ? '已取消学校登录' : loginFailure ?? retry ?? failure });
          }
        }
        return current(version) && login && authorized && !newAccount;
      } finally {
        if (current(version) || (login && identity === loginIdentity)) {
          if (login) {
            remindersClean = reminderOwnerKnown && await cleanReminderOwner(state.account?.lntId ?? null);
            if (!remindersClean || state.reminderCleanupFailed) {
              remindersClean = false;
              publish({ reminderCleanupFailed: true, message: state.message ? state.message + '。' + reminderCleanupFailure : reminderCleanupFailure });
            }
          }
          operation = null;
          publish({ loggingIn: false, loginProgress: null, refreshing: false });
        }
      }
    })().then(saved => saved && remindersClean);
    void active.task.then(saved => logRuntime('refresh', saved && !diagnosticError ? 'success' : 'failed', diagnosticError, Date.now() - started));
    operation = active;
    return active.task;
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
          const retry = handleSessionFailure(error, version);
          receipt = { result: 'failed', message: retry ?? '未收到有效回执，提交结果未知，请核实本人记录' };
        }
        void logRuntime('attendance', receipt.result, diagnosticError, Date.now() - started);
        if (identity !== version) return { result: 'failed', message: '登录状态已改变，请刷新核对签到结果' } as AttendanceReceipt;
        if (receipt.result !== 'failed') {
          if (active.dismissed) publish({ attendance: { ...state.attendance, [id]: receipt.result } });
          else publish({ pendingAttendance: { ...state.pendingAttendance, [id]: receipt.result } });
          rememberAttendance();
          if (active.dismissed && receipt.result === 'success') refreshAfterAttendance();
        }
        return receipt;
      })().finally(() => { if (submissions.get(id) === active) submissions.delete(id); });
      return active.task;
  }
  function refreshHistory(): Promise<boolean> {
    if (changingAccount) return Promise.resolve(false);
    if (operation) {
      const active = operation;
      const version = identity;
      return active.task.then(() => version === identity && (active.historySaved && state.authenticated ? true : refreshHistory()));
    }
    if (!state.ready) return restore().then(restored => restored ? refreshHistory() : false);
    if (historyOperation) return historyOperation;
    if (!state.authenticated) return Promise.resolve(false);
    const { account, courses, coursesAt } = state;
    if (!account || coursesAt === null) {
      publish({ historyMessage: '请先刷新个人资料和当前学期课程' });
      return Promise.resolve(false);
    }
    const version = generation;
    const sessionIdentity = identity;
    const started = Date.now();
    let diagnosticError: unknown;
    publish({ historyRefreshing: true, historyMessage: null });
    const task = (async () => {
      let failure = '历史签到读取失败，已保留原数据';
      try {
        const history = sortHistory(await readHistory(courses, account));
        if (!current(version)) return false;
        const historyAt = now();
        failure = '历史签到保存失败，已保留原数据';
        const saved = writing.then(async () => {
          if (!current(version)) return false;
          await saveLearning({ history, historyAt });
          if (identity !== sessionIdentity) return false;
          publish({ history, historyAt });
          return current(version);
        });
        writing = saved.then(() => {}, () => {});
        return await saved;
      } catch (error) {
        diagnosticError = error;
        if (current(version) && !handleSessionFailure(error, sessionIdentity)) publish({ historyMessage: failure });
        return false;
      } finally {
        if (current(version)) { historyOperation = null; publish({ historyRefreshing: false }); }
      }
    })();
    void task.then(saved => logRuntime('refresh-history', saved ? 'success' : 'failed', diagnosticError, Date.now() - started));
    historyOperation = task;
    return task;
  }
  function refreshExams(): Promise<boolean> {
    if (examOperation) return examOperation;
    const account = state.account;
    if (changingAccount || state.loggingIn || !account || !state.authenticated || !device.readExams || !device.saveExams) return Promise.resolve(false);
    const owner = identity;
    const valid = () => identity === owner && state.account?.lntId === account.lntId;
    const started = Date.now();
    publish({ examRefreshing: true, examMessage: null });
    const task = (async () => {
      try {
        const exams = await device.readExams!(account);
        if (!valid()) return false;
        const saved = writing.then(async () => {
          if (!valid()) return false;
          await device.saveExams!(account, exams);
          if (!valid()) return false;
          publish({ exams });
          return true;
        });
        writing = saved.then(() => {}, () => {});
        const success = await saved;
        void logRuntime('school-request', success ? 'success' : 'cancelled', undefined, Date.now() - started);
        return success;
      } catch (error) {
        if (valid()) {
          const { code, httpStatus, needsLogin } = (error as SchoolFailure) ?? {};
          const retry = needsLogin ? handleSessionFailure(error, owner) : loginRetryMessage(error);
          const reason = retry ?? (httpStatus ? 'HTTP ' + httpStatus : code === 'TIMEOUT' ? '连接超时' : '查询或保存失败');
          publish({ examMessage: '考试安排更新失败（' + reason + '），已保留原数据' });
        }
        void logRuntime('school-request', 'failed', error, Date.now() - started);
        return false;
      } finally {
        if (valid()) publish({ examRefreshing: false });
      }
    })().finally(() => { if (examOperation === task) examOperation = null; });
    return examOperation = task;
  }
  async function setSettings(change: Partial<GlobalSettings> | ((current: GlobalSettings) => Partial<GlobalSettings>)): Promise<boolean> {
    if (!await restore()) return false;
    const failure = '设置保存失败，请重试';
    const saved = writing.then(async () => {
      const patch = typeof change === 'function' ? change(state) : change;
      const keys = Object.keys(patch) as (keyof GlobalSettings)[];
      const settings = keys.every(key => state[key] === patch[key]) ? null : await device.saveSettings(patch);
      const clearError = state.message === failure;
      if (settings || clearError) publish({ ...settings, ...(clearError ? { message: null } : {}) });
      return true;
    }).catch(() => { publish({ message: failure }); return false; });
    writing = saved.then(() => {});
    return saved;
  }
  async function changeAccount(target: number | number[]): Promise<boolean> {
    const remove = Array.isArray(target);
    const ids = remove ? [...new Set(target)] : [target];
    if (changingAccount || state.loggingIn || !ids.length || ids.some(id => !state.accounts.some(account => account.lntId === id))) return false;
    if (!remove && state.account?.lntId === target) return true;
    const changingSelected = !remove || (state.account !== null && ids.includes(state.account.lntId));
    const started = Date.now();
    changingAccount = true;
    generation++; identity++; submissions.clear(); operation = null; historyOperation = null; examOperation = null; restoring = null;
    publish({ refreshing: false, historyRefreshing: false, examRefreshing: false, loggingIn: true });
    try {
      await writing;
      if (remove) await Promise.all(ids.map(stopReminders));
      if (changingSelected) await settleReminderAccount();
      const data = await (remove ? device.remove(ids) : device.select(target));
      await publishAccount(data, generation, data.selected && !data.account ? new Date(now()) : null);
      if (state.reminderCleanupFailed) {
        void logRuntime('account-switch', 'failed', Error('CLEANUP_FAILED'), Date.now() - started);
        return false;
      }
    } catch (error) {
      void logRuntime('account-switch', 'failed', error, Date.now() - started);
      publish({ loggingIn: false, message: '账号操作失败，请重试' });
      return false;
    } finally { changingAccount = false; }
    void logRuntime('account-switch', 'success', undefined, Date.now() - started);
    if (!remove) void update('normal');
    return true;
  }
  return {
    getSnapshot: () => state,
    async readHomeworkUpload(id: string, accountId: string | undefined, referenceId: number) {
      const account = state.account;
      const upload = todoDetail(state, id, accountId)?.detail?.uploads.find(item => item.reference_id === referenceId);
      if (!account || !state.authenticated || state.loggingIn || changingAccount || !upload || !downloadableHomeworkUpload(upload)) throw Error('INVALID_RESPONSE');
      const version = identity;
      let bytes: unknown;
      try { bytes = await device.read('homeworkUpload', { referenceId }, account); }
      catch (error) {
        handleSessionFailure(error, version);
        throw error;
      }
      if (identity !== version || !state.authenticated || state.account?.lntId !== account.lntId || !(bytes instanceof Uint8Array) || bytes.byteLength !== upload.size) throw Error('INVALID_RESPONSE');
      return bytes;
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    restore,
    refreshPendingRollcalls,
    canNotifyRollcall,
    login() {
      if (initialLogin) return initialLogin;
      if (!state.ready || restoring) {
        return initialLogin = restore().then(() => {
          initialLogin = null;
          return update('full');
        });
      }
      return update('full');
    },
    refresh: () => update('normal'),
    refreshHistory,
    refreshExams,
    setSettings,
    selectAccount: (id: number) => changeAccount(id),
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
      const dismissed = ids.filter(id => state.pendingAttendance[id]);
      const successful = dismissed.some(id => state.pendingAttendance[id] === 'success');
      if (dismissed.length) publish({ attendance, pendingAttendance });
      if (successful) refreshAfterAttendance();
    },
    async logout(ids?: number[]): Promise<boolean> {
      if (ids) return changeAccount(ids);
      if (changingAccount || state.loggingIn) return false;
      if (state.reminderCleanupFailed && !state.metadataRestoreFailed) return await restore(true) && !state.reminderCleanupFailed;
      if (state.account) return changeAccount([state.account.lntId]);
      if (!state.metadataRestoreFailed) return false;
      try {
        await settleReminderAccount(null);
        await device.clear();
        publish({ ...empty, ...defaultSettings(), accounts: [] });
        return true;
      } catch { publish({ message: '学校本机数据清理失败，请重试' }); return false; }
    },
  };
}
