import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examTermCode, examsFrom } from '../src/exams.ts';

test('exam term follows active academic term beyond teaching weeks', () => {
  assert.equal(examTermCode('2026-2027第1学期'), '2026-2027-1');
  assert.equal(examTermCode('2026-2027第2学期'), '2026-2027-2');
  assert.throws(() => examTermCode('未知学期'));
});

test('scheduled exam rows preserve the school date and time; valid empty differs from failure', () => {
  const term = '2026-2027-1';
  const row = { KSRWID: '1', XH: 'synthetic', XNXQDM: term, SFAPSJ: '1', KCM: '合成考试', KSRQ: '2027-01-05', KSSJMS: '08:00-10:00', JASMC: '教学楼', ZWH: '10' };
  const response = rows => ({ code: '0', datas: { cxxsksap: { rows, totalSize: rows.length } } });
  assert.deepEqual(examsFrom(response([row]), term, 'synthetic'), [{ id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt: Date.parse('2027-01-05T08:00:00+08:00') }]);
  assert.deepEqual(examsFrom(response([]), term, 'synthetic'), []);
  assert.throws(() => examsFrom(response([{ ...row, XH: 'different' }]), term, 'synthetic'));
  assert.throws(() => examsFrom(response([{ ...row, KSRQ: '2027-02-31' }]), term, 'synthetic'));
  assert.throws(() => examsFrom({ code: '403' }, term, 'synthetic'));
});
import { defaultExamOffsets, examReminderPlan } from '../src/exams.ts';

test('only future selected reminders are planned in China time for the current account', () => {
  const startAt = Date.parse('2027-01-05T08:00:00+08:00');
  const exam = { id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt };
  assert.deepEqual(defaultExamOffsets, [60, 1440]);
  const plan = examReminderPlan(42, [exam], [15, 30, 60, 1440], startAt - 45 * 60000);
  assert.deepEqual(plan.map(item => [item.identifier, item.at]), [
    ['school-exam:42:1:30', startAt - 30 * 60000],
    ['school-exam:42:1:15', startAt - 15 * 60000],
  ]);
  assert.deepEqual(examReminderPlan(null, [exam], [15], startAt - 3600000), []);
  assert.deepEqual(examReminderPlan(42, [exam], [], startAt - 3600000), []);
});

import { createLearning, defaultSettings } from '../src/learning.ts';

test('exam refresh is independent, persists the selected account and retains cache on failure', async () => {
  const account = { lntId: 42, studentNumber: 'synthetic', name: '合成用户' };
  const exam = { id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt: Date.parse('2027-01-05T08:00:00+08:00') };
  let cached = null, fail = false;
  const device = {
    load: async () => ({ learning: null, account, selected: account, accounts: [account], settings: defaultSettings(), exams: cached }),
    readExams: async owner => { assert.equal(owner.lntId, 42); if (fail) throw Error('NETWORK'); return { term: '2026-2027-1', rows: [exam] }; },
    saveExams: async (owner, value) => { assert.equal(owner.lntId, 42); cached = value; },
  };
  const learning = createLearning(device, () => 2000);
  await learning.restore();
  assert.equal(await learning.refreshExams(), true);
  assert.deepEqual(learning.getSnapshot().exams.rows, [exam]);
  fail = true;
  assert.equal(await learning.refreshExams(), false);
  assert.ok(learning.getSnapshot().examMessage);
  assert.deepEqual(learning.getSnapshot().exams.rows, [exam]);
  const reopened = createLearning(device);
  await reopened.restore();
  assert.deepEqual(reopened.getSnapshot().exams.rows, [exam]);
});

import { reconcileExamSchedules } from '../src/exams.ts';

test('reconciliation cancels changed and foreign-account schedules without affecting attendance', async () => {
  const calls = [];
  const startAt = Date.parse('2027-01-05T08:00:00+08:00');
  const exam = { id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt };
  const plan = examReminderPlan(42, [exam], [60], startAt - 7200000);
  await reconcileExamSchedules(plan, [
    { identifier: 'school-exam:41:1:60', at: plan[0].at },
    { identifier: plan[0].identifier, at: plan[0].at - 60000 },
    { identifier: 'school-attendance:42:1', at: plan[0].at },
  ], async id => calls.push(['cancel', id]), async item => calls.push(['schedule', item.identifier]));
  assert.deepEqual(calls, [['cancel', 'school-exam:41:1:60'], ['cancel', 'school-exam:42:1:60'], ['schedule', 'school-exam:42:1:60']]);
});
