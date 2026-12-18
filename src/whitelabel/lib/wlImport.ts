import { isValidHttpUrl } from './wlPayloads.mjs';

export type ImportProvider = 'youtube' | 'soundcloud';

export const IMPORT_URL_MAX_LENGTH = 2048;
export const IMPORT_POLL_INTERVAL_MS = 3000;
export const IMPORT_POLL_MAX_DURATION_MS = 10 * 60 * 1000;
export const IMPORT_PROVIDER_PROMPT = 'Paste a YouTube or SoundCloud link';

export interface ImportRequestBody {
  url: string;
  fmt: 'mp3';
  quality: '192k';
  async?: boolean;
}

export interface ImportRequestSpec {
  provider: ImportProvider;
  endpoint: string;
  body: ImportRequestBody;
}

export type JobOutcome = 'active' | 'success' | 'error' | 'unknown';

export interface ParsedJobResponse {
  jobId: string | null;
  status: string | null;
  error: string | null;
  terminal: boolean;
  outcome: JobOutcome;
}

const SUCCESS_STATUSES = new Set([
  'completed',
  'complete',
  'done',
  'finished',
  'succeeded',
  'success',
  'ready',
]);

const FAILURE_STATUSES = new Set([
  'failed',
  'error',
  'errored',
  'cancelled',
  'canceled',
  'aborted',
  'rejected',
]);

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '');
}

/**
 * Recognises YouTube (youtube.com / *.youtube.com / youtu.be) and
 * SoundCloud (soundcloud.com / *.soundcloud.com) http(s) URLs.
 */
export function detectProvider(rawUrl: string): ImportProvider | null {
  if (!isValidHttpUrl(rawUrl)) return null;
  try {
    const host = normalizeHost(new URL(rawUrl.trim()).hostname);
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be' || host.endsWith('.youtu.be')) {
      return 'youtube';
    }
    if (host === 'soundcloud.com' || host.endsWith('.soundcloud.com')) {
      return 'soundcloud';
    }
    return null;
  } catch {
    return null;
  }
}

export function providerLabel(provider: ImportProvider): string {
  return provider === 'youtube' ? 'YouTube' : 'SoundCloud';
}

export function formatProviderHint(rawUrl: string): string {
  const provider = detectProvider(rawUrl);
  if (!provider) return IMPORT_PROVIDER_PROMPT;
  return `Recognised: ${providerLabel(provider)}`;
}

/**
 * Builds the POST endpoint and JSON payload for a recognised YouTube or SoundCloud URL.
 * Always sends `{ url, fmt: 'mp3', quality: '192k' }` and opts into `async: true` for YouTube.
 */
export function buildImportRequest(rawUrl: string, apiBase = ''): ImportRequestSpec | null {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const provider = detectProvider(trimmed);
  if (!provider) return null;
  const base = String(apiBase ?? '').replace(/\/+$/, '');
  const path = provider === 'youtube' ? '/api/youtube/download' : '/api/soundcloud/jobs';
  const body: ImportRequestBody = provider === 'youtube'
    ? { url: trimmed, fmt: 'mp3', quality: '192k', async: true }
    : { url: trimmed, fmt: 'mp3', quality: '192k' };
  return {
    provider,
    endpoint: `${base}${path}`,
    body,
  };
}

/**
 * Builds the GET polling URL for a given provider and non-empty job id.
 * Returns null if jobId is missing/empty so polling never runs without an id.
 */
export function buildImportPollUrl(provider: ImportProvider, jobId: string | null | undefined, apiBase = ''): string | null {
  const cleanId = typeof jobId === 'string' ? jobId.trim() : '';
  if (!cleanId) return null;
  const base = String(apiBase ?? '').replace(/\/+$/, '');
  const encoded = encodeURIComponent(cleanId);
  return provider === 'youtube'
    ? `${base}/api/youtube/download/job/${encoded}`
    : `${base}/api/soundcloud/jobs/${encoded}`;
}

function readIdField(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return null;
}

function readStringField(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (typeof val === 'string' && val.trim()) return val.trim();
  return null;
}

/**
 * Defensively parses a YouTube or SoundCloud job response.
 * Reads `job_id` or `id` (including inside a nested `job` object) and tolerates a missing job id.
 * Never invents fields; preserves the raw status word from the server.
 */
export function parseJobResponse(raw: unknown): ParsedJobResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { jobId: null, status: null, error: null, terminal: false, outcome: 'unknown' };
  }
  const top = raw as Record<string, unknown>;
  const nested =
    top.job && typeof top.job === 'object' && !Array.isArray(top.job)
      ? (top.job as Record<string, unknown>)
      : null;

  const jobId =
    readIdField(top, 'job_id') ??
    readIdField(top, 'id') ??
    (nested ? readIdField(nested, 'job_id') ?? readIdField(nested, 'id') : null);

  const status =
    readStringField(top, 'status') ??
    (nested ? readStringField(nested, 'status') : null);

  const error =
    readStringField(top, 'error') ??
    readStringField(top, 'detail') ??
    readStringField(top, 'message') ??
    (nested
      ? readStringField(nested, 'error') ?? readStringField(nested, 'detail') ?? readStringField(nested, 'message')
      : null);

  const normalized = status ? status.toLowerCase() : '';
  if (normalized && SUCCESS_STATUSES.has(normalized)) {
    return { jobId, status, error, terminal: true, outcome: 'success' };
  }
  if (normalized && FAILURE_STATUSES.has(normalized)) {
    return { jobId, status, error, terminal: true, outcome: 'error' };
  }
  if (status) {
    return { jobId, status, error, terminal: false, outcome: 'active' };
  }
  return { jobId, status: null, error, terminal: false, outcome: 'unknown' };
}

export function formatJobStatusMessage(parsed: ParsedJobResponse, phase: 'accepted' | 'polled'): string {
  if (parsed.outcome === 'success') {
    return `Import finished · ${parsed.status}`;
  }
  if (parsed.outcome === 'error') {
    return parsed.error && parsed.error !== parsed.status
      ? `Import failed · ${parsed.status}: ${parsed.error}`
      : `Import failed · ${parsed.status}`;
  }
  if (phase === 'accepted') {
    if (!parsed.jobId) {
      return parsed.status
        ? `Import accepted · ${parsed.status} (no job ID returned; cannot track progress)`
        : 'Import accepted (no job ID returned; cannot track progress)';
    }
    return parsed.status ? `Import accepted · ${parsed.status}` : 'Import accepted';
  }
  return parsed.status ? `Import status · ${parsed.status}` : 'Checking import status…';
}
