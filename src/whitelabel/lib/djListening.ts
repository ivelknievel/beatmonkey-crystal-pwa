export const FIRST_LISTEN_SECONDS = 30;
const RECORD_EVERY_SECONDS = 15;
const MAX_SAMPLE_GAP_SECONDS = 8;
const MAX_DJS = 80;
export const DJ_HISTORY_PREFIX = 'wl-dj-listening-v1:';

export interface DjListen {
  name: string;
  seconds: number;
  lastAt: number;
}

export const djKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
export const djStorageKey = (scope: string) => DJ_HISTORY_PREFIX + encodeURIComponent(scope);
const knownArtist = (name: string) => !!name && name.length <= 160 && !/^(?:unknown(?: artist| dj)?|various artists|n\/a)$/i.test(name);
const rank = (a: DjListen, b: DjListen) => b.seconds - a.seconds || b.lastAt - a.lastAt;

export function decodeDjHistory(raw: string | null): DjListen[] {
  try {
    const data: unknown = JSON.parse(raw ?? 'null');
    if (!Array.isArray(data)) return [];
    return data.filter((entry): entry is DjListen => !!entry && typeof entry.name === 'string'
      && knownArtist(djKey(entry.name)) && Number.isFinite(entry.seconds) && entry.seconds >= FIRST_LISTEN_SECONDS
      && Number.isFinite(entry.lastAt) && entry.lastAt >= 0).sort(rank).slice(0, MAX_DJS);
  } catch {
    return [];
  }
}

export function addDjListen(history: readonly DjListen[], artist: string, seconds: number, lastAt: number): DjListen[] | null {
  const name = artist.trim().replace(/\s+/gu, ' ');
  const key = djKey(name);
  if (!knownArtist(key) || !Number.isFinite(seconds) || seconds <= 0) return null;
  const previous = history.find(row => djKey(row.name) === key);
  const total = (previous?.seconds ?? 0) + seconds;
  if (total < FIRST_LISTEN_SECONDS) return null;
  return [...history.filter(row => djKey(row.name) !== key), { name: previous?.name ?? name, seconds: total, lastAt }]
    .sort(rank).slice(0, MAX_DJS);
}

interface PlaybackSample { position: number; now: number; rate: number }

/** Measure verified elapsed playback, not saved positions or forward seek distances. */
export function createListenMeter() {
  let track: string | null = null;
  let previous: PlaybackSample | null = null;
  let seconds = 0;
  let reported = 0;
  return {
    reanchor() { previous = null; },
    sample(trackId: string | null, sample: PlaybackSample | null): number {
      if (trackId !== track) {
        track = trackId;
        previous = null;
        seconds = reported = 0;
      }
      if (!track || !sample || !Number.isFinite(sample.position) || !Number.isFinite(sample.now)
        || !Number.isFinite(sample.rate) || sample.rate <= 0) {
        previous = null;
        return 0;
      }
      const last = previous;
      // The store may publish unchanged time more than once for the same event.
      if (last && sample.position === last.position && sample.now - last.now < MAX_SAMPLE_GAP_SECONDS * 1000) return 0;
      previous = sample;
      if (!last || sample.rate !== last.rate) return 0;
      const elapsed = (sample.now - last.now) / 1000;
      const played = (sample.position - last.position) / sample.rate;
      if (elapsed <= 0 || elapsed > MAX_SAMPLE_GAP_SECONDS || played <= 0 || played > elapsed * 1.35 + 0.075) return 0;
      seconds += Math.min(played, elapsed);
      if (seconds < FIRST_LISTEN_SECONDS || (reported && seconds - reported < RECORD_EVERY_SECONDS)) return 0;
      const gained = Math.floor(seconds - reported);
      reported += gained;
      return gained;
    },
  };
}
