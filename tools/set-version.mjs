import { readFileSync, writeFileSync } from 'node:fs';
import { versionCode } from '../src/version-updates.ts';

const version = process.argv[2];
if (process.argv.length !== 3 || !version || versionCode(version) === null) {
  console.error('Usage: pnpm version:set <major.minor.patch>');
  process.exitCode = 1;
} else {
  const path = new URL('../package.json', import.meta.url);
  const packageJson = JSON.parse(readFileSync(path, 'utf8'));
  packageJson.version = version;
  writeFileSync(path, `${JSON.stringify(packageJson, null, 2)}\n`);
  console.log(`Version set to ${version} (${versionCode(version)}).`);
}
