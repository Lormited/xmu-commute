import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attendanceCodeQueryErrorText, queryAttendanceCodeTest } from '../src/attendance-code.ts';
import { configureRuntimeLogger } from '../src/runtime-logger.ts';

const originalFetch = globalThis.fetch;

async function withFetch(fetchImplementation, work) {
  globalThis.fetch = fetchImplementation;
  try {
    await work();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('the debug query returns the stored code', async () => {
  await withFetch(async url => {
    assert.equal(new URL(String(url)).pathname, '/attendances/demo-record');
    return Response.json({ code: '0421' });
  }, async () => {
    assert.equal(await queryAttendanceCodeTest('demo-record'), '0421');
  });
});

test('the debug query distinguishes HTTP, response and network failures', async () => {
  const cases = [
    { fetch: async () => new Response('service failure', { status: 503 }), code: 'HTTP_ERROR', httpStatus: 503 },
    { fetch: async () => Response.json({ code: 1234 }), code: 'INVALID_TEST_CODE', httpStatus: 200 },
    { fetch: async () => Response.json({ name: 'demo' }), code: 'INVALID_TEST_CODE', httpStatus: 200 },
    { fetch: async () => { throw new Error('offline'); }, code: 'NETWORK', httpStatus: null },
  ];
  for (const item of cases) {
    await withFetch(item.fetch, async () => {
      await assert.rejects(queryAttendanceCodeTest('demo-record'), error => {
        const failure = error;
        assert.equal(failure.code, item.code);
        assert.equal(failure.httpStatus, item.httpStatus);
        return true;
      });
    });
  }
});

test('the debug query records only fixed diagnostic fields', async () => {
  const logs = [];
  configureRuntimeLogger((...fields) => logs.push(fields));
  try {
    await withFetch(async () => Response.json({ code: '0000' }), async () => {
      await queryAttendanceCodeTest('private-demo-record');
    });
  } finally {
    configureRuntimeLogger(() => {});
  }
  assert.deepEqual(logs.map(([operation, result, duration, status, code]) => [
    operation, result, typeof duration, status, code,
  ]), [
    ['attendance-code', 'success', 'number', 200, null],
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /private-demo-record/);

  logs.length = 0;
  configureRuntimeLogger((...fields) => logs.push(fields));
  try {
    await withFetch(async () => new Response('service failure', { status: 503 }), async () => {
      await assert.rejects(queryAttendanceCodeTest('private-demo-record'));
    });
  } finally {
    configureRuntimeLogger(() => {});
  }
  assert.deepEqual(logs.map(([operation, result, duration, status, code]) => [
    operation, result, typeof duration, status, code,
  ]), [
    ['attendance-code', 'failed', 'number', 503, null],
  ]);
});

test('the query maps missing, service and network failures to distinct messages', () => {
  assert.equal(attendanceCodeQueryErrorText({ code: 'HTTP_ERROR', httpStatus: 404 }), '没有找到对应的测试记录');
  assert.equal(attendanceCodeQueryErrorText({ code: 'HTTP_ERROR', httpStatus: 503 }), '签到码服务异常，请稍后重试');
  assert.equal(attendanceCodeQueryErrorText({ code: 'INVALID_TEST_CODE', httpStatus: 200 }), '签到码服务异常，请稍后重试');
  assert.equal(attendanceCodeQueryErrorText({ code: 'NETWORK', httpStatus: null }), '网络连接失败，请检查网络后重试');
});
