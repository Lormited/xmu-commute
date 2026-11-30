import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureRuntimeLogger, createRuntimeLogger, trackRuntime } from '../src/runtime-logger.ts';

test('only approved diagnostic values reach the store', () => {
  const records = [];
  const log = createRuntimeLogger((...fields) => records.push(fields));
  log('refresh', 'failed', { code: 'HTTP_ERROR', httpStatus: 503, account: 'private', cookie: 'private', message: 'private' }, 123);
  log('login', 'failed', { code: 'private', httpStatus: 123456, message: 'private' });
  log('private', 'success');
  log('login', 'private');
  assert.deepEqual(records, [
    ['refresh', 'failed', 123, 503, 'HTTP_ERROR'],
    ['login', 'failed', null, null, null],
  ]);
  assert.ok(!JSON.stringify(records).includes('private'));
});

test('logging failures never interrupt callers', async () => {
  const sync = createRuntimeLogger(() => { throw Error('disk failure'); });
  const async = createRuntimeLogger(() => Promise.reject(Error('disk failure')));
  assert.doesNotThrow(() => sync('cache-read', 'success'));
  await async('cache-write', 'failed');
});

test('a tracked operation returns the original result or failure without leaking its contents', async () => {
  const records = [];
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    assert.deepEqual(await trackRuntime('cache-read', async () => ({ studentNumber: 'private-student' })), { studentNumber: 'private-student' });
    const failure = Object.assign(Error('private-cookie'), { code: 'NETWORK', httpStatus: 503 });
    await assert.rejects(trackRuntime('renewal', async () => { throw failure; }), error => error === failure);
    assert.deepEqual(records.map(([operation, result, , status, code]) => [operation, result, status, code]), [
      ['cache-read', 'success', null, null], ['renewal', 'failed', 503, 'NETWORK'],
    ]);
    assert.doesNotMatch(JSON.stringify(records), /private-/);
  } finally { configureRuntimeLogger(() => {}); }
});
