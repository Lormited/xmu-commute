import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { historyDate, type AttendanceResult, type Method } from './learning-model';
import { todoView, type GlobalSettings } from './learning';
import { schoolLearning, schoolRemindersAvailable, setSchoolReminders, syncSchoolReminders, syncExamReminders, syncClassReminders, refreshAttendanceNotices } from './school-reminder-device';
import { schoolScheduleView } from './schedule';

type SimulationOptions = { method: Method; outcome: AttendanceResult; code: string };
type Simulation = SimulationOptions & { id: string; owner: number | null };
const Context = createContext<ReturnType<typeof useLearningValue> | null>(null);
type SyncFeedback = { refreshing: boolean; result: 'success' | 'offline' | null };
const idleFeedback: SyncFeedback = { refreshing: false, result: null };
const pendingFeedback: SyncFeedback = { refreshing: true, result: null };

function useSyncFeedback(refreshing?: boolean, message?: string | null) {
  const [previous, setFeedback] = useState(idleFeedback);
  let feedback = previous;
  if (refreshing !== undefined && refreshing !== previous.refreshing) {
    feedback = refreshing ? pendingFeedback : { refreshing: false, result: message ? 'offline' : 'success' };
    setFeedback(feedback);
  }
  useEffect(() => {
    if (!feedback.result) return;
    const timer = setTimeout(() => setFeedback(current => current === feedback ? idleFeedback : current), 1000);
    return () => clearTimeout(timer);
  }, [feedback]);
  return [feedback, setFeedback] as const;
}

function useLearningValue() {
  const learning = schoolLearning;
  const data = useSyncExternalStore(learning.subscribe, learning.getSnapshot, learning.getSnapshot);
  const now = useMemo(() => data.homeRefreshAt ?? new Date(), [data.homeRefreshAt]);
  useEffect(() => {
    if (!schoolRemindersAvailable || !data.ready) return;
    void syncSchoolReminders().catch(() => {});
  }, [data.ready, data.account?.lntId, data.authenticated, data.loggingIn, data.schedule]);
  useEffect(() => {
    if (!data.ready) return;
    void syncExamReminders();
  }, [data.ready, data.account?.lntId, data.loggingIn, data.exams]);
  useEffect(() => {
    if (!data.ready) return;
    void syncClassReminders();
  }, [data.ready, data.account?.lntId, data.loggingIn, data.schedule]);
  useEffect(() => {
    if (!data.ready) return;
    const subscription = AppState.addEventListener('change', status => {
      if (status !== 'active') return;
      void refreshAttendanceNotices();
      void syncExamReminders();
      void syncClassReminders();
    });
    return () => subscription.remove();
  }, [data.ready]);
  async function changeSchoolReminders(enabled: boolean) {
    return setSchoolReminders(enabled).catch(() => false);
  }
  const setSettings: typeof learning.setSettings = async change => {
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
  const scheduleDay = historyDate(new Date());
  const [previousScheduleDay, setScheduleDay] = useState(scheduleDay);
  const syncScheduleDay = useCallback(() => setScheduleDay(historyDate(new Date())), []);
  if (previousScheduleDay !== scheduleDay) setScheduleDay(scheduleDay);
  const { courses, schedule } = data;
  const timetableDay = Date.parse(historyDate(now) + 'T00:00:00+08:00');
  const timetable = useMemo(() => schoolScheduleView({ courses, schedule }, new Date(timetableDay)), [courses, schedule, timetableDay]);
  const currentScheduleWeek = Math.max(timetable.minWeek, Math.min(timetable.weeks, timetable.weekFor(new Date(scheduleDay + 'T00:00:00+08:00'))));
  const schoolWeek = selectedWeek && selectedWeek.term === data.schedule?.jwTermCode ? selectedWeek.week : currentScheduleWeek;
  const week = Math.max(timetable.minWeek, Math.min(timetable.weeks, schoolWeek));
  function selectWeek(value: number) {
    const next = Math.max(timetable.minWeek, Math.min(timetable.weeks, value));
    if (schedule) setSelectedWeek(next === currentScheduleWeek ? null : { term: schedule.jwTermCode, week: next });
  }
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const sequence = useRef(0);
  const owner = data.account?.lntId ?? null;
  const activeSimulation = data.developerMode && simulation?.owner === owner ? simulation : null;
  if (simulation && !activeSimulation) setSimulation(null);
  function startSimulation(options: SimulationOptions) {
    if (data.developerMode) setSimulation({ ...options, owner, id: 'local-' + ++sequence.current });
  }
  function endSimulation(id: string) {
    setSimulation(current => current?.id === id ? null : current);
  }
  const [syncFeedback, setSyncFeedback] = useSyncFeedback(data.refreshing, data.message);
  const [historyFeedback, setHistoryFeedback] = useSyncFeedback();
  const historyTask = useRef<Promise<boolean> | null>(null);
  const clearHistoryResult = useCallback(() => {
    historyTask.current = null;
    setHistoryFeedback(idleFeedback);
  }, [setHistoryFeedback]);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    void learning.restore().then(learning.refresh);
  }, [learning]);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReducedMotion(value); }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => { alive = false; listener.remove(); };
  }, []);

  const refreshHistory = useCallback(() => {
    const accountId = learning.getSnapshot().account?.lntId;
    setHistoryFeedback(pendingFeedback);
    const task = learning.refreshHistory();
    historyTask.current = task;
    void task.then(success => {
      if (historyTask.current !== task) return;
      historyTask.current = null;
      const latest = learning.getSnapshot();
      setHistoryFeedback(success && latest.account?.lntId === accountId && latest.authenticated && !latest.loggingIn
        ? { refreshing: false, result: 'success' } : idleFeedback);
    });
  }, [learning, setHistoryFeedback]);

  function login() {
    clearHistoryResult();
    return learning.login();
  }
  function logout(ids?: number[]) {
    setSyncFeedback(idleFeedback);
    clearHistoryResult();
    setSelectedWeek(null);
    return learning.logout(ids);
  }
  async function selectAccount(id: number) {
    clearHistoryResult();
    setSelectedWeek(null);
    return learning.selectAccount(id);
  }

  const todos = useMemo(() => data.todos.map(item => todoView(item, now)), [data.todos, now]);
  return { data, refresh: learning.refresh, refreshHistory, refreshExams: learning.refreshExams, refreshing: syncFeedback.refreshing,
    syncResult: data.message ? 'offline' as const : syncFeedback.result, historyRefreshing: data.historyRefreshing || historyFeedback.refreshing,
    historySyncResult: historyFeedback.result, reducedMotion, timetable, week, selectWeek, currentScheduleWeek, scheduleDay, syncScheduleDay, todayDate: now, todos,
    login, logout, schoolRemindersAvailable, changeSchoolReminders, changeExamReminders, setSettings, selectAccount,
    submitNumber: learning.submitNumber, submitQr: learning.submitQr, submitLocation: learning.submitLocation, attendanceDismissed: learning.attendanceDismissed,
    simulation: activeSimulation, startSimulation, endSimulation };
}
export function LearningProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useLearningValue()}>{children}</Context.Provider>;
}
export function useLearning() {
  const context = useContext(Context);
  if (!context) throw new Error('LearningProvider is required');
  return context;
}
