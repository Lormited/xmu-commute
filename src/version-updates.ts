const repository = 'Lormited/xmu-commute';
const releaseApi = `https://api.github.com/repos/${repository}/releases/latest`;

export function versionCode(version: string): number | null {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.test(version)) return null;
  const [major, minor, patch] = version.split('.').map(Number);
  const code = major * 1_000_000 + minor * 1_000 + patch;
  return code > 0 && code <= 2_100_000_000 ? code : null;
}

export type AvailableUpdate = { version: string; url: string };

export async function checkLatestRelease(installed: string, request: typeof fetch = fetch): Promise<AvailableUpdate | null> {
  const current = versionCode(installed);
  if (current === null) throw Error('Invalid installed version');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('Release check timed out'));
      controller.abort();
    }, 15_000);
  });
  const task = (async () => {
    const response = await request(releaseApi, { headers: { Accept: 'application/vnd.github+json' }, signal: controller.signal });
    if (response.status === 404) return null;
    if (!response.ok) throw Error(`Release check failed: ${response.status}`);
    const data = await response.json();
    const version = typeof data?.tag_name === 'string' && data.tag_name.startsWith('v') ? data.tag_name.slice(1) : '';
    const latest = versionCode(version);
    if (latest === null || data.draft !== false || data.prerelease !== false || !Array.isArray(data.assets)
      || !data.assets.some((asset: { name?: string } | null) => asset?.name === 'xmuc-v1.apk')) throw Error('Invalid formal release');
    return latest > current ? { version, url: `https://github.com/${repository}/releases/tag/v${version}` } : null;
  })();
  try { return await Promise.race([task, timeout]); } finally { clearTimeout(timer); }
}

export function createVersionUpdateChecks(
  check: () => Promise<AvailableUpdate | null>,
  report: (release: AvailableUpdate | null, manual: boolean) => void,
  failed: (manual: boolean) => void,
) {
  let started = false;
  let checking: Promise<void> | undefined;
  let manualRequested = false;
  function run(manual: boolean) {
    if (checking) {
      manualRequested ||= manual;
      return checking;
    }
    manualRequested = manual;
    checking = check().then(
      release => report(release, manualRequested),
      () => failed(manualRequested),
    ).finally(() => { checking = undefined; });
    return checking;
  }
  return {
    async startup(automatic: boolean | undefined) {
      if (automatic === undefined || started) return;
      started = true;
      if (automatic) await run(false);
    },
    manual: () => run(true),
  };
}
