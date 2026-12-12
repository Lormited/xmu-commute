import packageJson from './package.json' with { type: 'json' };
import { versionCode } from './src/version-updates.ts';

export default ({ config }: { config: Record<string, any> }) => {
  const variant = process.env.XMUC_VARIANT ?? 'dev';
  if (variant !== 'dev' && variant !== 'release') throw Error(`Invalid XMUC_VARIANT: ${variant}`);
  const version = packageJson.version ?? '';
  const code = versionCode(version);
  if (code === null) throw Error(`Invalid package version: ${version}`);
  const formal = variant === 'release';
  return {
    ...config,
    name: formal ? '厦课' : '厦课 Dev',
    version,
    extra: { ...config.extra, xmucVariant: variant },
    android: {
      ...config.android,
      package: formal ? 'lormited.xmuc' : 'lormited.xmuc.dev',
      versionCode: code,
    },
  };
};
