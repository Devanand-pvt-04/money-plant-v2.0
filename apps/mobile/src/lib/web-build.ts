/** A build id written by scripts/web-precache.mjs: 12 hex digits. A development page has the placeholder instead. */
export function isBuildId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{12}$/.test(value);
}

/** The newest build from the server's version.json, if it is a different build from the one running. */
export function newerBuild(running: unknown, versionFile: unknown): string | null {
  if (!isBuildId(running) || typeof versionFile !== 'object' || versionFile === null) return null;
  const latest = (versionFile as { build?: unknown }).build;
  return isBuildId(latest) && latest !== running ? latest : null;
}
