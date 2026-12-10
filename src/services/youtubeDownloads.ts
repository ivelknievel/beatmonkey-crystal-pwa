import { authenticatedFetch } from './authService';

export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'uncertain';

export const KNOWN_STATUSES: Set<string> = new Set([
  'pending',
  'running',
  'completed',
  'failed',
  'uncertain',
]);

export interface YoutubeJob {
  id: string;
  status: JobStatus;
  url: string;
  owner?: string;
  created_at?: string;
  error?: string | null;
  [key: string]: any;
}

const VALID_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function extractCanonicalVideoId(url: string): string {
  if (!url || typeof url !== 'string') {
    throw new Error('URL must be a string');
  }
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error('URL must not be empty');
  }

  const parsed = new URL(trimmed);

  if (parsed.protocol !== 'https:') {
    throw new Error('Scheme must be https');
  }

  if (parsed.port !== '') {
    throw new Error('Explicit ports not allowed');
  }

  if (parsed.username || parsed.password) {
    throw new Error('User credentials not allowed');
  }

  if (parsed.hash) {
    throw new Error('URL fragments not allowed');
  }

  const host = parsed.hostname.toLowerCase();
  if (!VALID_HOSTS.has(host)) {
    throw new Error('Invalid host');
  }

  let videoId: string | null = null;

  if (host === 'youtu.be') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length === 1) {
      videoId = parts[0];
    } else {
      throw new Error('Invalid youtu.be path');
    }
  } else {
    const path = parsed.pathname;
    if (path === '/watch') {
      const v = parsed.searchParams.get('v');
      if (v) {
        videoId = v;
      } else {
        throw new Error("Missing 'v' parameter in /watch");
      }
    } else if (path.startsWith('/shorts/')) {
      const parts = path.split('/').filter(Boolean);
      if (parts.length === 2 && parts[0] === 'shorts') {
        videoId = parts[1];
      } else {
        throw new Error('Invalid /shorts/ path');
      }
    } else if (path.startsWith('/embed/')) {
      const parts = path.split('/').filter(Boolean);
      if (parts.length === 2 && parts[0] === 'embed') {
        videoId = parts[1];
      } else {
        throw new Error('Invalid /embed/ path');
      }
    } else if (path.startsWith('/live/')) {
      const parts = path.split('/').filter(Boolean);
      if (parts.length === 2 && parts[0] === 'live') {
        videoId = parts[1];
      } else {
        throw new Error('Invalid /live/ path');
      }
    } else {
      throw new Error('Unsupported path');
    }
  }

  if (!videoId || !VIDEO_ID_REGEX.test(videoId)) {
    throw new Error('Invalid YouTube video ID');
  }

  return videoId;
}

export function validateYoutubeUrl(url: string): boolean {
  try {
    extractCanonicalVideoId(url);
    return true;
  } catch {
    return false;
  }
}

export function canonicalizeYoutubeUrl(url: string): string {
  const videoId = extractCanonicalVideoId(url);
  return `https://www.youtube.com/watch?v=${videoId}`;
}

// Queue timestamps are epoch seconds; fixtures may use UTC ISO timestamps.
// Bound both representations to 2000-01-01 through 2100-01-01 UTC.
function normalizeTimestamp(value: unknown): string | undefined {
  const min = 946684800000;
  const max = 4102444800000;
  if (typeof value === 'number') {
    const time = value * 1000;
    return Number.isFinite(time) && time >= min && time <= max ? new Date(time).toISOString() : undefined;
  }
  if (typeof value !== 'string' || value.length > 24 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return undefined;
  const canonical = value.length === 20 ? `${value.slice(0, -1)}.000Z` : value;
  const time = Date.parse(canonical);
  return Number.isFinite(time) && time >= min && time <= max && new Date(time).toISOString() === canonical ? canonical : undefined;
}

export function normalizeJob(raw: any, fallbackUrl?: string): YoutubeJob {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid job payload');
  }
  const id = String(raw.id || raw.job_id || '');
  if (!id) {
    throw new Error('Missing job ID');
  }

  const rawStatus = raw.status;
  const status: JobStatus = KNOWN_STATUSES.has(rawStatus)
    ? (rawStatus as JobStatus)
    : 'uncertain';

  let rawUrl = raw.url;
  if (!rawUrl && raw.video_id) {
    rawUrl = `https://www.youtube.com/watch?v=${raw.video_id}`;
  }
  if (!rawUrl && fallbackUrl) {
    rawUrl = fallbackUrl;
  }

  let canonicalUrl = '';
  try {
    if (rawUrl) {
      canonicalUrl = canonicalizeYoutubeUrl(rawUrl);
    }
  } catch {
    // Never retain an unsupported raw URL.
  }

  const error = status === 'failed' ? 'YouTube-download mislukt. Probeer het later opnieuw.' : null;

  return {
    id,
    url: canonicalUrl,
    status,
    error,
    created_at: normalizeTimestamp(raw.created_at),
  };
}

const BASE = '';

async function parseResponse(response: Response, message: string, submit = false): Promise<any> {
  try {
    return await response.json();
  } catch (err: any) {
    if (err?.name === 'AbortError' || (submit && err?.name === 'TimeoutError')) {
      const error: any = new Error(submit ? 'Verzoek time-out' : 'Verzoek afgebroken');
      if (submit) error.status = 'uncertain';
      else error.name = 'AbortError';
      throw error;
    }
    throw new Error(message);
  }
}

export async function submitYoutubeJob(
  url: string,
  options?: { fmt?: string; quality?: string; signal?: AbortSignal }
): Promise<YoutubeJob> {
  const canonicalUrl = canonicalizeYoutubeUrl(url);
  const signal = options?.signal;
  let response: Response;
  try {
    response = await authenticatedFetch(`${BASE}/api/youtube/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: canonicalUrl,
        ...(options?.fmt ? { fmt: options.fmt } : {}),
        ...(options?.quality ? { quality: options.quality } : {}),
      }),
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      const error: any = new Error('Verzoek time-out');
      error.status = 'uncertain';
      throw error;
    }
    throw new Error('Fout bij indienen van download');
  }

  if (response.status === 401) {
    throw new Error('Sessie verlopen. Log opnieuw in om door te gaan.');
  }

  if (response.status === 202) {
    const data = await parseResponse(response, 'Fout bij indienen van download', true);
    return normalizeJob(data, canonicalUrl);
  }

  throw new Error(`Fout bij indienen van download (${response.status})`);
}

export async function listYoutubeJobs(signal?: AbortSignal): Promise<YoutubeJob[]> {
  let response: Response;
  try {
    response = await authenticatedFetch(`${BASE}/api/youtube/jobs`, { method: 'GET', signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') { const abort = new Error('Verzoek afgebroken'); abort.name = 'AbortError'; throw abort; }
    throw new Error('Fout bij ophalen van downloads');
  }

  if (response.status === 401) {
    throw new Error('Sessie verlopen. Log opnieuw in om door te gaan.');
  }

  if (!response.ok) {
    throw new Error(`Fout bij ophalen van downloads (${response.status})`);
  }

  const data = await parseResponse(response, 'Fout bij ophalen van downloads');
  const list = Array.isArray(data) ? data : (data?.jobs && Array.isArray(data.jobs) ? data.jobs : []);
  return list.map((item: any) => normalizeJob(item));
}

export async function getYoutubeJob(jobId: string, signal?: AbortSignal): Promise<YoutubeJob> {
  let response: Response;
  try {
    response = await authenticatedFetch(`${BASE}/api/youtube/jobs/${encodeURIComponent(jobId)}`, { method: 'GET', signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') { const abort = new Error('Verzoek afgebroken'); abort.name = 'AbortError'; throw abort; }
    throw new Error('Fout bij ophalen van download');
  }

  if (response.status === 401) {
    throw new Error('Sessie verlopen. Log opnieuw in om door te gaan.');
  }

  if (!response.ok) {
    throw new Error(`Fout bij ophalen van download (${response.status})`);
  }

  const data = await parseResponse(response, 'Fout bij ophalen van download');
  return normalizeJob(data);
}
