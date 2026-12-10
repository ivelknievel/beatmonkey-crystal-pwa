export const BUG_REPORT_APP_VERSION = 'web-wl';
export const BUG_REPORT_DESCRIPTION_MAX = 2000;
export const BUG_REPORT_DEVICE_INFO_MAX = 512;
export const BUG_REPORT_DIAGNOSTICS_MAX = 50000;
export const BUG_REPORT_SUCCESS_MESSAGE = 'Thanks — your report is on its way.';

export interface BugReportInput {
  description: string;
  route: string;
  theme: string;
  standalone: boolean;
  userAgent?: string;
  screenWidth?: number;
  screenHeight?: number;
}

export interface BugReportPayload {
  app_version: typeof BUG_REPORT_APP_VERSION;
  device_info: string;
  user_description: string;
  diagnostics_json: string;
}

function capString(value: unknown, max: number): string {
  const s = typeof value === 'string' ? value.trim() : '';
  return s.length > max ? s.slice(0, max) : s;
}

function sanitizeRoute(route: unknown): string {
  const raw = typeof route === 'string' ? route.trim() : '';
  if (!raw) return '/';
  // Strip any query string or hash so accidental tokens/params are never sent.
  const withoutQuery = raw.split(/[?#]/, 1)[0] || '/';
  return capString(withoutQuery, 512);
}

function formatDeviceInfo(userAgent: unknown, screenWidth: unknown, screenHeight: unknown): string {
  const ua = typeof userAgent === 'string' ? userAgent.trim() : '';
  const hasScreen =
    typeof screenWidth === 'number' &&
    Number.isFinite(screenWidth) &&
    screenWidth > 0 &&
    typeof screenHeight === 'number' &&
    Number.isFinite(screenHeight) &&
    screenHeight > 0;
  const size = hasScreen ? `${Math.round(screenWidth)}x${Math.round(screenHeight)}` : '';
  if (!ua && !size) return '';
  if (!ua) return capString(size, BUG_REPORT_DEVICE_INFO_MAX);
  if (!size) return capString(ua, BUG_REPORT_DEVICE_INFO_MAX);
  const suffix = ` (${size})`;
  const maxUa = Math.max(0, BUG_REPORT_DEVICE_INFO_MAX - suffix.length);
  return `${ua.slice(0, maxUa)}${suffix}`;
}

/**
 * Builds the JSON payload for POST /api/bugreport.
 * Caps all string lengths and only includes non-sensitive client diagnostics
 * (route, theme, standalone). Never includes tokens, emails, or tracklists.
 */
export function buildBugReportPayload(input: BugReportInput): BugReportPayload {
  const diagnosticsObj = {
    route: sanitizeRoute(input.route),
    theme: capString(input.theme, 64),
    standalone: Boolean(input.standalone),
  };
  const diagnosticsJson = capString(JSON.stringify(diagnosticsObj), BUG_REPORT_DIAGNOSTICS_MAX);

  return {
    app_version: BUG_REPORT_APP_VERSION,
    device_info: formatDeviceInfo(input.userAgent, input.screenWidth, input.screenHeight),
    user_description: capString(input.description, BUG_REPORT_DESCRIPTION_MAX),
    diagnostics_json: diagnosticsJson,
  };
}

export function buildBugReportEndpoint(apiBase = ''): string {
  const base = String(apiBase ?? '').replace(/\/+$/, '');
  return `${base}/api/bugreport`;
}

export function collectBugReportEnv(): {
  userAgent: string;
  screenWidth: number | undefined;
  screenHeight: number | undefined;
  standalone: boolean;
} {
  const userAgent = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
    ? navigator.userAgent
    : '';
  const screenWidth = typeof window !== 'undefined' && typeof window.screen?.width === 'number'
    ? window.screen.width
    : undefined;
  const screenHeight = typeof window !== 'undefined' && typeof window.screen?.height === 'number'
    ? window.screen.height
    : undefined;
  let standalone = false;
  try {
    standalone = typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    standalone = false;
  }
  return { userAgent, screenWidth, screenHeight, standalone };
}
