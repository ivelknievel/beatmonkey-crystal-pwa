/**
 * Background poller for accepted Shelf import jobs (YouTube & SoundCloud).
 *
 * Persists in-flight jobs in localStorage (`wl.importJobs.v1`), polls them every
 * 10 s (up to 45 min per job, at most one in-flight request per job), stops on
 * terminal status or HTTP 404/403, and pushes local Dig bell notifications when
 * a set finishes or fails.
 */
import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';
import {
  buildImportPollUrl,
  parseJobResponse,
  type ImportProvider,
} from '../lib/wlImport';
import { pushNotification } from '../lib/wlNotifications';

export const WL_IMPORT_JOBS_KEY = 'wl.importJobs.v1';
export const WL_IMPORT_POLL_INTERVAL_MS = 10_000;
export const WL_IMPORT_JOB_MAX_AGE_MS = 45 * 60 * 1000;
export const WL_IMPORT_CATALOGUE_HREF = '/catalogue';

const MAX_NOTIFICATION_BODY_LEN = 160;

export interface TrackedImportJob {
  provider: ImportProvider;
  jobId: string;
  url: string;
  startedAt: number;
}

export interface TrackImportJobInput {
  provider: ImportProvider;
  jobId: string;
  url: string;
  startedAt?: number;
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollingEnabled = false;
const inFlight = new Set<string>();

function jobKey(provider: ImportProvider, jobId: string): string {
  return `${provider}:${jobId}`;
}

function readRaw(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(WL_IMPORT_JOBS_KEY);
  } catch {
    return null;
  }
}

function writeJobs(jobs: TrackedImportJob[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (jobs.length === 0) {
      localStorage.removeItem(WL_IMPORT_JOBS_KEY);
    } else {
      localStorage.setItem(WL_IMPORT_JOBS_KEY, JSON.stringify(jobs));
    }
  } catch {
    /* storage unavailable, blocked, or full */
  }
}

function sanitiseJob(value: unknown): TrackedImportJob | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const provider = record.provider;
  if (provider !== 'youtube' && provider !== 'soundcloud') return null;
  const jobId = typeof record.jobId === 'string' ? record.jobId.trim() : '';
  if (!jobId) return null;
  const url = typeof record.url === 'string' ? record.url.trim() : '';
  const startedAt = record.startedAt;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return null;
  return { provider, jobId, url, startedAt };
}

export function listTrackedImportJobs(): TrackedImportJob[] {
  const raw = readRaw();
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: TrackedImportJob[] = [];
    for (const item of parsed) {
      const clean = sanitiseJob(item);
      if (!clean) continue;
      const key = jobKey(clean.provider, clean.jobId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

function removeTrackedImportJob(provider: ImportProvider, jobId: string): void {
  const target = jobKey(provider, jobId);
  const current = listTrackedImportJobs();
  const next = current.filter(job => jobKey(job.provider, job.jobId) !== target);
  if (next.length !== current.length) {
    writeJobs(next);
  }
}

function clipText(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_NOTIFICATION_BODY_LEN) return collapsed;
  return `${collapsed.slice(0, MAX_NOTIFICATION_BODY_LEN - 1).trimEnd()}…`;
}

function lastNonEmptyLine(raw: string): string | null {
  const lines = raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines[lines.length - 1] : null;
}

function readObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readStringField(obj: Record<string, unknown> | null, key: string): string | null {
  if (!obj) return null;
  const val = obj[key];
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed : null;
}

function extractSuccessLabel(body: unknown, fallbackUrl: string): string {
  const top = readObject(body);
  const nested = top ? readObject(top.job) : null;

  const stdout = readStringField(top, 'stdout') ?? readStringField(nested, 'stdout');
  if (stdout) {
    const line = lastNonEmptyLine(stdout);
    if (line) return clipText(line);
  }

  const title = readStringField(top, 'title') ?? readStringField(nested, 'title');
  if (title) return clipText(title);

  const message = readStringField(top, 'message') ?? readStringField(nested, 'message');
  if (message) return clipText(message);

  const url = fallbackUrl.trim();
  return url ? clipText(url) : 'Your set is ready in the shelf.';
}

function extractFailureReason(parsedError: string | null): string {
  if (parsedError) {
    const line = lastNonEmptyLine(parsedError);
    if (line) return clipText(line);
  }
  return 'Could not import this set.';
}

function hasExplicitNotOk(body: unknown): boolean {
  const top = readObject(body);
  if (top && (top.ok === 0 || top.ok === false)) return true;
  const nested = top ? readObject(top.job) : null;
  if (nested && (nested.ok === 0 || nested.ok === false)) return true;
  return false;
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function notifyImportSuccess(
  provider: ImportProvider,
  jobId: string,
  url: string,
  body: unknown,
): void {
  pushNotification({
    id: `import:${provider}:${jobId}`,
    kind: 'import',
    title: 'Set imported',
    body: extractSuccessLabel(body, url),
    href: WL_IMPORT_CATALOGUE_HREF,
  });
}

export function notifyImportFailure(
  provider: ImportProvider,
  jobId: string,
  reason: string,
): void {
  pushNotification({
    id: `import:${provider}:${jobId}`,
    kind: 'import',
    title: 'Import failed',
    body: extractFailureReason(reason),
  });
}

async function pollSingleJob(job: TrackedImportJob, now: number): Promise<void> {
  const key = jobKey(job.provider, job.jobId);
  if (inFlight.has(key)) return;

  if (now - job.startedAt >= WL_IMPORT_JOB_MAX_AGE_MS) {
    removeTrackedImportJob(job.provider, job.jobId);
    notifyImportFailure(job.provider, job.jobId, 'Timed out waiting for import.');
    return;
  }

  const pollUrl = buildImportPollUrl(job.provider, job.jobId, API_BASE);
  if (!pollUrl) {
    removeTrackedImportJob(job.provider, job.jobId);
    return;
  }

  inFlight.add(key);
  try {
    const res = await authenticatedFetch(pollUrl, { method: 'GET' });
    if (res.status === 404 || res.status === 403) {
      removeTrackedImportJob(job.provider, job.jobId);
      return;
    }
    if (!res.ok) {
      return;
    }

    const body = await readJsonSafe(res);
    const parsed = parseJobResponse(body);

    if (parsed.outcome === 'error' || (parsed.outcome === 'success' && hasExplicitNotOk(body))) {
      removeTrackedImportJob(job.provider, job.jobId);
      notifyImportFailure(job.provider, job.jobId, parsed.error ?? 'Could not import this set.');
      return;
    }

    if (parsed.outcome === 'success') {
      removeTrackedImportJob(job.provider, job.jobId);
      notifyImportSuccess(job.provider, job.jobId, job.url, body);
      return;
    }
  } catch {
    /* transient network failure — keep job for the next poll */
  } finally {
    inFlight.delete(key);
  }
}

export async function pollTrackedImportJobs(now = Date.now()): Promise<void> {
  const jobs = listTrackedImportJobs();
  if (jobs.length === 0) return;
  await Promise.all(jobs.map(job => pollSingleJob(job, now)));
}

function scheduleNextPoll(): void {
  if (!pollingEnabled || pollTimer !== null) return;
  if (listTrackedImportJobs().length === 0) return;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    if (!pollingEnabled) return;
    void pollTrackedImportJobs().finally(() => {
      scheduleNextPoll();
    });
  }, WL_IMPORT_POLL_INTERVAL_MS);
}

/** Records an accepted import job in localStorage and ensures background polling is scheduled. */
export function trackImportJob(input: TrackImportJobInput): TrackedImportJob | null {
  const provider = input.provider;
  if (provider !== 'youtube' && provider !== 'soundcloud') return null;
  const jobId = typeof input.jobId === 'string' ? input.jobId.trim() : '';
  if (!jobId) return null;
  const url = typeof input.url === 'string' ? input.url.trim() : '';
  const startedAt =
    typeof input.startedAt === 'number' && Number.isFinite(input.startedAt)
      ? input.startedAt
      : Date.now();

  const entry: TrackedImportJob = { provider, jobId, url, startedAt };
  const target = jobKey(provider, jobId);
  const current = listTrackedImportJobs().filter(
    job => jobKey(job.provider, job.jobId) !== target,
  );
  writeJobs([...current, entry]);

  pollingEnabled = true;
  scheduleNextPoll();
  return entry;
}

/** Resumes polling for any stored import jobs (e.g. on app start or after login). */
export function resumeImportJobs(): void {
  pollingEnabled = true;
  if (listTrackedImportJobs().length === 0) return;
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  void pollTrackedImportJobs().finally(() => {
    scheduleNextPoll();
  });
}

/** Stops background polling without clearing persisted jobs. */
export function stopImportJobPolling(): void {
  pollingEnabled = false;
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}
