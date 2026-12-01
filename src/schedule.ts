import { courses as courseColors, periods as defaultPeriods, schoolClock, sessionTime, type Course, type Session } from './demo-data.ts';
import type { LearningSnapshot, SchoolDevice } from './learning.ts';

export function currentCourseIndex(sessions: Session[], now = new Date()) {
  const time = schoolClock(now).toISOString().slice(11, 16);
  return sessions.findIndex(session => sessionTime(session).slice(-5) > time);
}

export function schoolWeekday(date: Date) {
  return (schoolClock(date).getUTCDay() + 6) % 7;
}

function schoolCalendarDate(date: Date) {
  const clock = schoolClock(date);
  return new Date(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate(), 12);
}

export type SchoolScheduleRow = { WID: string; BJDM: string; KCMC: string; JASMC: string; JSXM: string;
  XQ: number; KSJCDM: number; JSJCDM: number; KSSJ: string; JSSJ: string; ZCMC: string; JCFADM: string };
export type SchoolSchedule = { jwTermCode: string; name: string; currentWeek: number; weeks: number[]; weekAt: number; rows: SchoolScheduleRow[] };
function number(value: unknown) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(parsed) || (parsed as number) < 1) throw Error('INVALID_SCHEDULE');
  return parsed as number;
}
function text(value: unknown) {
  if (typeof value !== 'string') throw Error('INVALID_SCHEDULE');
  return value;
}
function time(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number' || value === '') throw Error('INVALID_SCHEDULE');
  const raw = String(value).replace(':', '').padStart(4, '0');
  if (!/^([01]\d|2[0-3])[0-5]\d$/.test(raw)) throw Error('INVALID_SCHEDULE');
  return raw.slice(0, 2) + ':' + raw.slice(2);
}
export function scheduleRowsFrom(rowsValue: unknown): SchoolScheduleRow[] {
  const response = rowsValue as { success?: boolean; pkjgList?: unknown } | null;
  if (response?.success !== true || !Array.isArray(response.pkjgList)) throw Error('INVALID_SCHEDULE');
  const rows = response.pkjgList.map(row => ({ WID: text(row?.WID), BJDM: text(row?.BJDM), KCMC: text(row?.KCMC),
    JASMC: row?.JASMC == null ? '' : text(row.JASMC), JSXM: row?.JSXM == null ? '' : text(row.JSXM),
    XQ: number(row?.XQ), KSJCDM: number(row?.KSJCDM), JSJCDM: number(row?.JSJCDM),
    KSSJ: time(row?.KSSJ), JSSJ: time(row?.JSSJ), ZCMC: text(row?.ZCMC), JCFADM: text(row?.JCFADM) }));
  rows.forEach(row => teachingWeeks(row.ZCMC));
  if (rows.some(row => row.XQ > 7 || row.KSJCDM > row.JSJCDM || row.JSJCDM > 100 || row.KSSJ >= row.JSSJ)) throw Error('INVALID_SCHEDULE');
  return rows;
}
function termsFrom(value: unknown): Pick<SchoolSchedule, 'jwTermCode' | 'name'>[] {
  const response = value as { success?: boolean; datas?: { kfdxnxqcx?: { rows?: unknown } } } | null;
  const rows = response?.datas?.kfdxnxqcx?.rows;
  if (response?.success === false || !Array.isArray(rows)) throw Error('INVALID_TERMS');
  return rows.map(row => {
    const code = row?.XNXQDM ?? row?.DM, name = row?.XNXQDM_DISPLAY ?? row?.MC;
    if (typeof code !== 'string' || !/^\d{4}[123]$/.test(code) || typeof name !== 'string') throw Error('INVALID_TERMS');
    return { jwTermCode: code, name };
  }).sort((a, b) => b.jwTermCode.localeCompare(a.jwTermCode));
}
function weekNumber(value: unknown): number {
  const number = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number)) throw Error('INVALID_WEEKS');
  return number as number;
}
function weeksFrom(value: unknown): Pick<SchoolSchedule, 'currentWeek' | 'weeks'> {
  const response = value as { success?: boolean; currentZc?: unknown; zcList?: { ZC?: unknown }[] } | null;
  if (response?.success !== true || !Array.isArray(response.zcList) || !Object.hasOwn(response, 'currentZc')) throw Error('INVALID_WEEKS');
  const weeks = [...new Set(response.zcList.map(row => weekNumber(row?.ZC)))].sort((a, b) => a - b);
  if (weeks.some(week => week < 1)) throw Error('INVALID_WEEKS');
  return { currentWeek: response.currentZc == null || response.currentZc === '' ? 0 : weekNumber(response.currentZc), weeks };
}
export async function readSchedule(device: SchoolDevice, studentNumber: string, now = Date.now, cached: SchoolSchedule | null = null, account?: import('./learning.ts').Account): Promise<SchoolSchedule> {
  const elapsedWeeks = cached ? weeksSince(schoolCalendarDate(new Date(now())), monday(schoolCalendarDate(new Date(cached.weekAt)))) : 0;
  if (cached && cached.weeks.includes(cached.currentWeek + elapsedWeeks)) {
    const rows = await device.read('jwSchedule', { jwTermCode: cached.jwTermCode, studentNumber }, account);
    return { ...cached, rows: scheduleRowsFrom(rows) };
  }
  for (const candidate of termsFrom(await device.read('jwTerms', undefined, account))) {
    const week = weeksFrom(await device.read('jwWeek', { jwTermCode: candidate.jwTermCode }, account));
    if (!week.weeks.includes(week.currentWeek)) continue;
    const weekAt = now();
    const rows = await device.read('jwSchedule', { jwTermCode: candidate.jwTermCode, studentNumber }, account);
    return { ...candidate, ...week, weekAt, rows: scheduleRowsFrom(rows) };
  }
  throw Error('NO_CURRENT_TERM');
}

function teachingWeeks(value: string) {
  const parts = value.replace(/[（）()第\s]/g, '').replace(/[，、；;]/g, ',').replace(/[–—－~～]/g, '-').split(',');
  const standalone = parts.filter(part => /^(单|双)周?$/.test(part));
  if (standalone.length > 1 || parts.length === standalone.length) throw Error('INVALID_SCHEDULE_WEEKS');
  const globalParity = standalone.length === 1 ? standalone[0][0] : undefined;
  return parts.filter(part => !standalone.includes(part)).map(part => {
    const match = /^(\d+)(?:-(\d+))?周?(单双|单|双)?周?$/.exec(part);
    const start = Number(match?.[1]), end = Number(match?.[2] ?? match?.[1]);
    if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) throw Error('INVALID_SCHEDULE_WEEKS');
    return { start, end, parity: match[3] ?? globalParity };
  });
}
function matchesTeachingWeek(ranges: ReturnType<typeof teachingWeeks>, week: number) {
  return ranges.some(range => week >= range.start && week <= range.end
    && (range.parity === '单' ? week % 2 === 1 : range.parity === '双' ? week % 2 === 0 : true));
}
function monday(date: Date) {
  const result = new Date(date); result.setHours(12, 0, 0, 0);
  result.setDate(result.getDate() - (result.getDay() + 6) % 7);
  return result;
}
function weeksSince(date: Date, anchor: Date) {
  return Math.round((monday(date).getTime() - anchor.getTime()) / 604800000);
}
export function nextReminderWindow(schedule: SchoolSchedule | null, now: number) {
  if (!schedule) return null;
  const anchor = monday(new Date(schedule.weekAt));
  const firstWeek = schedule.currentWeek + weeksSince(new Date(now), anchor) - 1;
  const weeks = schedule.weeks.filter(week => week >= firstWeek);
  let next: { start: number; end: number } | null = null;
  for (const row of schedule.rows) {
    const ranges = teachingWeeks(row.ZCMC);
    const [startHour, startMinute] = row.KSSJ.split(':').map(Number);
    const [endHour, endMinute] = row.JSSJ.split(':').map(Number);
    for (const week of weeks) {
      if (!matchesTeachingWeek(ranges, week)) continue;
      const date = new Date(anchor);
      date.setDate(date.getDate() + (week - schedule.currentWeek) * 7 + row.XQ - 1);
      const start = date.setHours(startHour, startMinute, 0, 0) - 600000;
      const end = date.setHours(endHour, endMinute, 0, 0) + 600000;
      if (end <= now) continue;
      if (!next || start < next.start || start === next.start && end < next.end) next = { start, end };
    }
  }
  return next;
}
export function schoolScheduleView(data: Pick<LearningSnapshot, 'courses' | 'schedule'>, now = new Date()) {
  const schedule = data.schedule;
  const grouped = new Map<string, SchoolScheduleRow[]>();
  for (const row of schedule?.rows ?? []) {
    const ranges = teachingWeeks(row.ZCMC);
    const weeks = schedule!.weeks.filter(week => matchesTeachingWeek(ranges, week));
    const key = JSON.stringify([row.BJDM, weeks, row.XQ, row.KSSJ, row.JSSJ, row.KSJCDM, row.JSJCDM, row.JCFADM]);
    const group = grouped.get(key);
    if (group) group.push(row); else grouped.set(key, [row]);
  }
  const rows = [...grouped.values()].map(group => ({ ...group[0],
    JASMC: [...new Set(group.map(row => row.JASMC).filter(Boolean))].join('、'),
    JSXM: [...new Set(group.map(row => row.JSXM).filter(Boolean))].join('、'),
  }));
  const schoolDay = schoolCalendarDate(now);
  const anchor = monday(schoolCalendarDate(new Date(schedule?.weekAt ?? now.getTime())));
  const weekFor = (date: Date) => (schedule?.currentWeek ?? 1) + weeksSince(schoolCalendarDate(date), anchor);
  const courseId = (row: SchoolScheduleRow) => {
    const matches = data.courses.filter(course => course.course_code === row.BJDM);
    return matches.length === 1 ? String(matches[0].id) : 'jw:' + row.BJDM;
  };
  const periods = Array.from({ length: rows.reduce((length, row) => Math.max(length, row.JSJCDM), defaultPeriods.length) },
    (_, index) => defaultPeriods[index] ?? ['', '']);
  const sessions: Session[] = rows.map((row, index) => ({
    id: row.WID + ':' + index, courseId: courseId(row), day: row.XQ - 1, start: row.KSJCDM - 1,
    length: row.JSJCDM - row.KSJCDM + 1, room: row.JASMC, teacher: row.JSXM,
    time: row.KSSJ + ' — ' + row.JSSJ, planId: row.JCFADM, weeks: row.ZCMC,
  }));
  const courseIds = [...new Set([...data.courses.map(course => String(course.id)), ...sessions.map(session => session.courseId)])];
  return {
    sessions, periods,
    name: schedule?.name ?? '当前学期', currentWeek: weekFor(now), weekFor, minWeek: schedule?.weeks[0] ?? 1, weeks: schedule?.weeks.at(-1) ?? 1,
    sessionsForWeek(week: number): Session[] {
      if (!schedule?.weeks.includes(week)) return [];
      return sessions.filter(session => matchesTeachingWeek(teachingWeeks(session.weeks!), week));
    },
    courseFor(id: string, session?: Session): Course | undefined {
      const row = session ? rows.find((row, index) => row.WID + ':' + index === session.id && courseId(row) === id) : rows.find(row => courseId(row) === id);
      const course = data.courses.find(course => String(course.id) === id);
      if (!row && !course) return;
      const appearance = courseColors[courseIds.indexOf(id) % courseColors.length];
      return { id, title: row?.KCMC ?? course!.name, teacher: row?.JSXM ?? '', room: row?.JASMC ?? '', color: appearance.color, tint: appearance.tint };
    },
    weekDays(week: number) {
      return Array.from({ length: 7 }, (_, day) => {
        const date = new Date(anchor); date.setDate(date.getDate() + (week - (schedule?.currentWeek ?? 1)) * 7 + day);
        return { label: ['一', '二', '三', '四', '五', '六', '日'][day], date: date.getDate(), month: date.getMonth() + 1, today: date.toDateString() === schoolDay.toDateString() };
      });
    },
  };
}
