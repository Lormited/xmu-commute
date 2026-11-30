import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkLatestRelease, createVersionUpdateChecks, versionCode } from '../src/version-updates.ts';

const latest = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets: [{ name: 'xmuc-v1.apk' }] };
const { expo } = JSON.parse(readFileSync(new URL('../app.json', import.meta.url)));
assert.equal(expo.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
assert.equal(expo.android.package, 'dev.lormited.xmuc');
assert.equal(expo.android.versionCode, versionCode(expo.version));
const response = data => async (url, options) => {
  assert.equal(url, 'https://api.github.com/repos/Lormited/xmu-commute/releases/latest');
  assert.equal(options.headers.Accept, 'application/vnd.github+json');
  return new Response(JSON.stringify(data), { status: 200 });
};

assert.equal(versionCode('0.10.0'), 10000);
assert.equal(versionCode('0.9.99'), 9099);
assert.equal(versionCode('2.0.0'), 2000000);
for (const invalid of ['0.1', 'v0.1.0', '0.1.0-beta', '0.1000.0', '01.0.0', '2100.0.1']) assert.equal(versionCode(invalid), null);
assert.deepEqual(await checkLatestRelease('0.9.99', response(latest)), {
  version: '0.10.0', url: 'https://github.com/Lormited/xmu-commute/releases/tag/v0.10.0',
});
assert.equal(await checkLatestRelease('0.10.0', response(latest)), null);
assert.equal(await checkLatestRelease('1.0.0', response(latest)), null);
for (const invalid of [{ ...latest, draft: true }, { ...latest, prerelease: true }, { ...latest, tag_name: 'v0.10.0-beta' }, { ...latest, assets: [] }]) {
  await assert.rejects(checkLatestRelease('0.1.0', response(invalid)));
}
await assert.rejects(checkLatestRelease('0.1.0', async () => new Response(null, { status: 403 })));
assert.equal(await checkLatestRelease('0.1.0', async () => new Response(null, { status: 404 })), null);
await assert.rejects(checkLatestRelease('invalid', response(latest)));
for (const enabled of [true, false]) {
  const calls = [];
  const checks = createVersionUpdateChecks(async manual => {
    calls.push(manual);
    assert.equal((await checkLatestRelease('0.9.99', response(latest))).version, '0.10.0');
  });
  await checks.startup(undefined);
  assert.deepEqual(calls, []);
  await checks.startup(enabled);
  await checks.startup(true);
  assert.deepEqual(calls, enabled ? [false] : []);
  await checks.manual();
  assert.deepEqual(calls, enabled ? [false, true] : [true]);
}
console.log('Version update self-check passed');
