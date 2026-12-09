import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type Dispatch, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { demoReducer, initialState, type DemoEvent, type DemoState } from './demo-state';
import { TERM, courseFor, historyDate, periods, sessionsForWeek, weekDays, todoFixtures, type Todo } from './demo-data';
import { createLearning, todoView, type GlobalSettings, type LearningSnapshot } from './learning';
import { schoolLearning, schoolRemindersAvailable, setSchoolReminders, syncSchoolReminders, syncExamReminders, syncClassReminders } from './school-reminder-device';
import { demoCourseArrangements, schoolScheduleView } from './schedule';

type Demo = { state: DemoState; dispatch: Dispatch<DemoEvent>; refresh: () => void; refreshHistory: () => void; refreshExams: () => Promise<boolean>; refreshing: boolean; syncResult: 'success' | 'offline' | null; reducedMotion: boolean;
  timetable: ReturnType<typeof schoolScheduleView>; real: boolean; data: LearningSnapshot; todayDate: Date; todos: Todo[]; demoRollcall: DemoState['rollcalls'][number] | undefined;
  demoAttendance: DemoState['attendance']; demoPendingAttendance: DemoState['pendingAttendance']; login: () => Promise<boolean>; logout: (ids?: number[]) => Promise<boolean>;
  schoolRemindersAvailable: boolean; changeSchoolReminders: (enabled: boolean) => Promise<boolean>;
  changeExamReminders: (enabled: boolean) => Promise<boolean>;
  setSettings: ReturnType<typeof createLearning>['setSettings']; selectAccount: ReturnType<typeof createLearning>['selectAccount'];
  submitNumber: ReturnType<typeof createLearning>['submitNumber']; submitLocation: ReturnType<typeof createLearning>['submitLocation']; submitQr: ReturnType<typeof createLearning>['submitQr']; };
const Context = createContext<Demo | null>(null);
export function DemoProvider({ children }: { children: ReactNode }) {
  const [preview, previewDispatch] = useReducer(demoReducer, undefined, initialState);
  const demoAttendanceClosing = useRef(false);
  const real = Platform.OS === 'android' && (!__DEV__ || process.env.EXPO_PUBLIC_PREVIEW !== '1');
  const learning = schoolLearning;
  const schoolData = useSyncExternalStore(learning.subscribe, learning.getSnapshot, learning.getSnapshot);
  const { examReminders, examOffsets, classReminders, classReminderMinutes, autoCheckUpdates } = preview;
  const data = real ? schoolData : { ...schoolData, examReminders, examOffsets, classReminders, classReminderMinutes, autoCheckUpdates };
  const now = useMemo(() => data.homeRefreshAt ?? new Date(), [data.homeRefreshAt]);
  useEffect(() => {
    if (!real || !schoolRemindersAvailable || !data.ready) return;
    void syncSchoolReminders().catch(() => {});
  }, [real, data.ready, data.account?.lntId, data.authenticated, data.loggingIn, data.schedule]);
  useEffect(() => {
    if (!real || !data.ready) return;
    void syncExamReminders();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') void syncExamReminders(); });
    return () => subscription.remove();
  }, [real, data.ready, data.account?.lntId, data.loggingIn, data.exams]);
  useEffect(() => {
    if (!real || !data.ready) return;
    void syncClassReminders();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') void syncClassReminders(); });
    return () => subscription.remove();
  }, [real, data.ready, data.account?.lntId, data.loggingIn, data.schedule]);
  async function changeSchoolReminders(enabled: boolean) {
    return setSchoolReminders(enabled).catch(() => false);
  }
  const setSettings: Demo['setSettings'] = async change => {
    if (!real) {
      previewDispatch({ type: 'settings', change });
      return true;
    }
    let patch: Partial<GlobalSettings> = {};
    const saved = await learning.setSettings(current => {
      patch = typeof change === 'function' ? change(current) : change;
      return patch;
    });
    if (!saved) return false;
    const examSynced = !('examReminders' in patch || 'examOffsets' in patch) || await syncExamReminders(patch.examReminders === true);
    const classSynced = !('classReminders' in patch || 'classReminderMinutes' in patch) || await syncClassReminders(patch.classReminders === true);
    return examSynced && classSynced;
  };
  const changeExamReminders = (enabled: boolean) => setSettings({ examReminders: enabled });
  const [selectedWeek, setSelectedWeek] = useState<{ term: string; week: number } | null>(null);
  const { courses, schedule } = data;
  const timetableDay = Date.parse(historyDate(now) + 'T00:00:00+08:00');
  const timetable = useMemo<ReturnType<typeof schoolScheduleView>>(() => real ? schoolScheduleView({ courses, schedule }, new Date(timetableDay)) : {
    ...TERM, sessions: preview.load === 'empty' ? [] : sessionsForWeek(TERM.currentWeek), minWeek: 1, periods: periods.map(period => [period[0], period[1]]),
    weekFor: () => TERM.currentWeek,
    sessionsForWeek: week => preview.load === 'empty' ? [] : sessionsForWeek(week),
    courseFor: id => courseFor(id, preview.longText), weekDays,
    courseArrangements: id => preview.load === 'empty' ? [] : demoCourseArrangements(id, preview.longText),
  }, [real, courses, schedule, timetableDay, preview.load, preview.longText]);
  const schoolWeek = selectedWeek && selectedWeek.term === data.schedule?.jwTermCode ? selectedWeek.week : timetable.currentWeek;
  const state: DemoState = real ? { ...preview, week: Math.max(timetable.minWeek, Math.min(timetable.weeks, schoolWeek)), loggedIn: data.authenticated || !!data.account, load: data.todos.length || data.rollcalls.length ? 'ready' : 'empty', history: [], refreshSchedule: data.refreshSchedule, reminders: data.reminders, examReminders: data.examReminders, examOffsets: data.examOffsets, classReminders: data.classReminders, classReminderMinutes: data.classReminderMinutes, autoCheckUpdates: data.autoCheckUpdates, showWeekends: data.showWeekends, listStyle: data.listStyle, courseStyle: data.courseStyle, accountCardStyle: data.accountCardStyle, conflictStyle: data.conflictStyle, rollcalls: data.rollcalls, attendance: data.attendance, pendingAttendance: data.pendingAttendance } : preview;
  const dispatch = useCallback<Dispatch<DemoEvent>>(event => {
    if (real && event.type === 'week') {
      if (data.schedule) setSelectedWeek({ term: data.schedule.jwTermCode, week: Math.max(timetable.minWeek, Math.min(timetable.weeks, event.week)) });
      return;
    }
    if (real && event.type === 'refresh-schedule') { void learning.setSettings({ refreshSchedule: event.enabled }); return; }
    if (real && event.type === 'weekends') { void learning.setSettings({ showWeekends: event.enabled }); return; }
    if (real && event.type === 'list-style') { void learning.setSettings({ listStyle: event.value }); return; }
    if (real && event.type === 'course-style') { void learning.setSettings({ courseStyle: event.value }); return; }
    if (real && event.type === 'account-card-style') { void learning.setSettings({ accountCardStyle: event.value }); return; }
    if (real && event.type === 'conflict-style') { void learning.setSettings({ conflictStyle: event.value }); return; }
    if (real && (event.type === 'start-rollcall' || event.type === 'reset')) { previewDispatch(event); return; }
    if (real && event.type === 'demo-attendance-closing') { demoAttendanceClosing.current = true; return; }
    if (real && event.type === 'attendance-dismissed') {
      if (demoAttendanceClosing.current) demoAttendanceClosing.current = false;
      else learning.attendanceDismissed(event);
      return;
    }
    if (real && ['scenario', 'reset', 'login', 'logout', 'refresh', 'start-rollcall', 'attendance', 'attendance-result', 'attendance-dismissed', 'permission', 'reminders'].includes(event.type)) return;
    previewDispatch(event);
  }, [real, learning, data.schedule, timetable.minWeek, timetable.weeks]);
  const [refreshing, setRefreshing] = useState(false);
  const [syncResult, setSyncResult] = useState<Demo['syncResult']>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasRefreshing = useRef(false);
  useEffect(() => {
    if (!real) return;
    if (data.refreshing) {
      if (resultTimer.current) clearTimeout(resultTimer.current);
      setSyncResult(null);
    } else if (wasRefreshing.current) {
      setSyncResult(data.message ? 'offline' : 'success');
      resultTimer.current = setTimeout(() => { setSyncResult(null); resultTimer.current = null; }, 1000);
    }
    wasRefreshing.current = data.refreshing;
  }, [real, data.refreshing, data.message]);
  useEffect(() => {
    if (real) void learning.restore().then(learning.refresh);
  }, [learning, real]);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReducedMotion(value); }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => { alive = false; listener.remove(); if (timer.current) clearTimeout(timer.current); if (resultTimer.current) clearTimeout(resultTimer.current); };
  }, []);
  function refresh() {
    if (real) {
      void learning.refresh();
      return;
    }
    if (timer.current || !state.loggedIn) return;
    if (resultTimer.current) clearTimeout(resultTimer.current);
    setSyncResult(null);
    setRefreshing(true);
    timer.current = setTimeout(() => {
      dispatch({ type: 'refresh' });
      setSyncResult(state.scenario === 'offline' ? 'offline' : 'success');
      setRefreshing(false); timer.current = null;
      resultTimer.current = setTimeout(() => { setSyncResult(null); resultTimer.current = null; }, 1000);
    }, 850);
  }
  const refreshHistory = useCallback(() => { void learning.refreshHistory(); }, [learning]);
  async function login() {
    if (real) {
      return learning.login();
    }
    previewDispatch({ type: 'login' });
    return true;
  }
  async function logout(ids?: number[]) {
    setSyncResult(null);
    setSelectedWeek(null);
    if (real) return learning.logout(ids);
    if (ids && !ids.length) return false;
    previewDispatch({ type: 'logout' });
    return true;
  }
  async function selectAccount(id: number) {
    setSelectedWeek(null);
    return learning.selectAccount(id);
  }
  const todos = useMemo(() => real ? data.todos.map(item => todoView(item, now)) : todoFixtures(preview.longText), [real, data.todos, preview.longText, now]);
  return <Context.Provider value={{ state, dispatch, refresh, refreshHistory, refreshExams: learning.refreshExams, refreshing: real ? data.refreshing : refreshing,
    syncResult: real && data.message ? 'offline' : syncResult, reducedMotion, timetable, real, data, todayDate: now, todos,
    demoRollcall: preview.rollcalls.at(-1), demoAttendance: preview.attendance, demoPendingAttendance: preview.pendingAttendance, login, logout,
    schoolRemindersAvailable, changeSchoolReminders, changeExamReminders, setSettings, selectAccount, submitNumber: learning.submitNumber,
    submitQr: learning.submitQr, submitLocation: learning.submitLocation }}>{children}</Context.Provider>;
}
export function useDemo() {
  const demo = useContext(Context);
  if (!demo) throw new Error('DemoProvider is required');
  return demo;
}
