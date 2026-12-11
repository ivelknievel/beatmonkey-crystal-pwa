/**
 * Build identity of the running bundle. `__WL_BUILD_INFO__` is injected by
 * vite.wl.config.ts at build time; in unit tests (raw TS, no bundler) it is absent and
 * the fallback keeps the panel honest instead of crashing.
 */
export interface WlBuildInfo {
  version: string;
  commit: string;
  builtAt: string;
  base: string;
}

declare const __WL_BUILD_INFO__: WlBuildInfo | undefined;

const FALLBACK: WlBuildInfo = { version: 'dev', commit: 'dev', builtAt: '', base: '' };

export const buildInfo: WlBuildInfo =
  typeof __WL_BUILD_INFO__ !== 'undefined' && __WL_BUILD_INFO__ ? __WL_BUILD_INFO__ : FALLBACK;

/** "1.1.0 · d64e2dc · 11 dec 10:18" — what Studio → App prints. */
export function buildInfoLabel(info: WlBuildInfo = buildInfo): string {
  const parts = [info.version, info.commit];
  if (info.builtAt) {
    const at = new Date(info.builtAt);
    if (Number.isFinite(at.getTime())) {
      const day = at.getDate();
      const month = at.toLocaleString('nl-NL', { month: 'short' }).replace('.', '');
      const hh = String(at.getHours()).padStart(2, '0');
      const mm = String(at.getMinutes()).padStart(2, '0');
      parts.push(`${day} ${month} ${hh}:${mm}`);
    }
  }
  return parts.join(' · ');
}
