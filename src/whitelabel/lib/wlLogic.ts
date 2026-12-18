// Pure White Label helpers. No imports on purpose: unit tests load this file
// directly with Node's type stripping (tests/unit/wl-logic.test.mjs).
// Behaviour follows HANDOFF.md §3/§4 and the Android `whitelabel/*` sources.

export interface WlTrack {
  title: string;
  artist: string;
  timeSec: number;
}

export type SleeveStyle = 'photo' | 'print' | 'white';
export type SwipeAction = 'share' | 'spotify' | null;

/** Single swipe threshold for every tracklist context (vooronderzoek §5 voorstel 4). */
export const SWIPE_THRESHOLD_PX = 72;
export const SWIPE_MAX_PX = 112;
/** Horizontal swipe only when |dx| > 1.15·|dy| (Android axis lock). */
export const SWIPE_AXIS_RATIO = 1.15;
export const DECK_SKIP_BACK_SEC = 15;

/** H:MM:SS for sets over an hour, M:SS otherwise. Invalid input → 0:00. */
export function formatDeckTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "1h 52m" / "48m" — sleeve and row durations. */
export function formatDuration(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds / 60) : 0;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

/** Index of the latest valid track at/before `time`; -1 before the first track. */
export function resolveCurrentTrackIndex(tracks: readonly WlTrack[] | undefined, time: number): number {
  if (!tracks || !Number.isFinite(time)) return -1;
  let index = -1;
  let latest = -Infinity;
  tracks.forEach((track, i) => {
    if (Number.isFinite(track.timeSec) && track.timeSec >= 0 && track.timeSec <= time && track.timeSec >= latest) {
      latest = track.timeSec;
      index = i;
    }
  });
  return index;
}

/**
 * Start and end seconds of the track at `currentIndex` within the FULL tracklist.
 * End is the next strictly later valid cue in `tracks` (ignoring duplicates and filters),
 * or `setDuration` when on the last cue. Returns `null` when bounds are unknown/invalid.
 */
export function resolveTrackCueWindow(
  tracks: readonly Pick<WlTrack, 'timeSec'>[] | null | undefined,
  currentIndex: number,
  setDuration?: number,
): { start: number; end: number } | null {
  if (!tracks || !Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= tracks.length) return null;
  const start = tracks[currentIndex]?.timeSec;
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) return null;
  let nextCue = Infinity;
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]?.timeSec;
    if (typeof t === 'number' && Number.isFinite(t) && t > start && t < nextCue) {
      nextCue = t;
    }
  }
  const end = Number.isFinite(nextCue)
    ? nextCue
    : (typeof setDuration === 'number' && Number.isFinite(setDuration) && setDuration > start ? setDuration : null);
  if (end === null || !(end > start)) return null;
  return { start, end };
}

/**
 * Clamped [0, 1] playback progress within the current track's cue window.
 * Returns 0 safely when position, track start, or window end is unknown.
 */
export function resolveTrackCueProgress(
  tracks: readonly Pick<WlTrack, 'timeSec'>[] | null | undefined,
  currentIndex: number,
  position: number,
  setDuration?: number,
): number {
  if (typeof position !== 'number' || !Number.isFinite(position)) return 0;
  const win = resolveTrackCueWindow(tracks, currentIndex, setDuration);
  if (!win) return 0;
  return Math.min(1, Math.max(0, (position - win.start) / (win.end - win.start)));
}

/** A white label: unknown title or artist ("ID", "ID – ID", "?"). */
export function isIdTrack(track: Pick<WlTrack, 'title' | 'artist'> | null | undefined): boolean {
  if (!track) return false;
  const isId = (v: string) => /^\s*(id|\?+|unknown)\s*$/i.test(v || '');
  return isId(track.title) || /^\s*id\s*[-–]\s*id\s*$/i.test(track.title || '');
}

export function trackLabel(track: Pick<WlTrack, 'title' | 'artist'>): string {
  if (isIdTrack(track)) return 'ID – ID';
  return track.artist ? `${track.artist} – ${track.title}` : track.title;
}

/** MiniDeck line 1 (Android `resolveMiniDeckPrimaryText`): current track, else set title. */
export function resolveMiniDeckPrimaryText(setTitle: string, tracks: readonly WlTrack[] | undefined, time: number): string {
  const index = resolveCurrentTrackIndex(tracks, time);
  if (index < 0 || !tracks) return setTitle;
  const track = tracks[index];
  return isIdTrack(track) ? 'ID – ID · what is this?' : trackLabel(track);
}

/** "On the turntable" eligibility (HANDOFF §4.1): 30 s < position < duration − 60 s. */
export function isResumeEligible(position: number, duration: number): boolean {
  return Number.isFinite(position) && Number.isFinite(duration) && duration > 0 && position > 30 && position < duration - 60;
}

/** Below this the difference is save cadence, not another device's position. */
export const DECK_POSITION_TOLERANCE_SEC = 5;

/**
 * Should a stopped deck follow the server play queue? The Subsonic queue is last-write-wins
 * and shared by every device of one account, so the newer entry is the truth — except on a
 * device that produced progress after that entry was written (`localProgressAt` >
 * `serverChangedAt`), which has not been published yet. Timestamps are epoch ms; 0/undefined
 * means "unknown", in which case the server entry wins.
 */
export function shouldFollowServerDeck(input: {
  sameSong: boolean;
  localPosition: number;
  serverPosition: number;
  localProgressAt?: number;
  serverChangedAt?: number;
  toleranceSec?: number;
}): { adoptDeck: boolean; adoptPosition: boolean } {
  const tolerance = input.toleranceSec ?? DECK_POSITION_TOLERANCE_SEC;
  const local = Number.isFinite(input.localProgressAt) && input.localProgressAt! > 0 ? input.localProgressAt! : 0;
  const server = Number.isFinite(input.serverChangedAt) && input.serverChangedAt! > 0 ? input.serverChangedAt! : 0;
  if (local > 0 && server > 0 && server < local) return { adoptDeck: false, adoptPosition: false };
  if (!input.sameSong) return { adoptDeck: true, adoptPosition: false };
  const delta = Math.abs((input.serverPosition || 0) - (input.localPosition || 0));
  if (!(delta > tolerance)) return { adoptDeck: false, adoptPosition: false };
  return { adoptDeck: false, adoptPosition: true };
}

export function minutesLeft(position: number, duration: number): number {
  return Math.max(0, Math.round((duration - position) / 60));
}

/** Cosmetic catalogue number (HANDOFF §6.5): newest = highest number. */
export function catalogueNumber(index: number, total: number): string {
  const n = Math.max(1, total - index);
  return `BM-${String(n).padStart(4, '0')}`;
}

/**
 * Festival detection from free text. Returns the matching known festival name
 * (case-insensitive, word-boundary) or null → the set belongs in Unsorted.
 */
export function extractFestivalName(text: string, known: readonly string[]): string | null {
  const haystack = (text || '').toLowerCase();
  const sorted = [...known].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const name of sorted) {
    const escaped = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack)) return name;
  }
  return null;
}

/** HANDOFF §3 Sleeve: white if no festival and no artwork; photo if artwork; else print. */
export function sleeveStyle(hasArtwork: boolean, festival: string | null): SleeveStyle {
  if (hasArtwork) return 'photo';
  return festival ? 'print' : 'white';
}

/** Decide a swipe outcome. Left (dx < 0) = share, right (dx > 0) = Spotify; Spotify is disabled for IDs. */
export function resolveSwipeAction(dx: number, dy: number, isId: boolean, threshold = SWIPE_THRESHOLD_PX): SwipeAction {
  if (!Number.isFinite(dx) || Math.abs(dx) < threshold) return null;
  if (Math.abs(dx) <= SWIPE_AXIS_RATIO * Math.abs(dy)) return null;
  if (dx < 0) return 'share';
  return isId ? null : 'spotify';
}

/** Rubber-band clamp of the row offset while dragging. */
export function clampSwipeOffset(dx: number, isId: boolean): number {
  const limited = Math.max(-SWIPE_MAX_PX, Math.min(SWIPE_MAX_PX, dx));
  return isId && limited > 0 ? Math.min(limited, 24) : limited;
}

export function buildSpotifySearchUrl(track: Pick<WlTrack, 'title' | 'artist'>): string | null {
  if (isIdTrack(track)) return null;
  const query = [track.artist, track.title].filter(Boolean).join(' ').trim();
  return query ? `https://open.spotify.com/search/${encodeURIComponent(query)}` : null;
}

export function buildTrackShareText(track: WlTrack, setArtist: string, setTitle: string): string {
  const what = isIdTrack(track) ? 'An unreleased ID' : trackLabel(track);
  return `${what} · at ${formatDeckTime(track.timeSec)} in ${setArtist} – ${setTitle}`;
}

/**
 * Start position (seconds) for "Hear the transition": `mix + 10` s before the track start,
 * clamped to >= 0. Returns `null` when the span has no mix zone (`mix <= 0`).
 */
export function transitionStartSeconds(span: { start: number; mix: number } | null | undefined): number | null {
  if (!span || !Number.isFinite(span.start) || !Number.isFinite(span.mix) || span.mix <= 0) return null;
  return Math.max(0, span.start - (span.mix + 10));
}

/** Deterministic pseudo-random [0,1) from a string (sleeve print colours, crate edges). */
export function seededUnit(seed: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Crate sleeve transform (HANDOFF §5.1) for distance d = index − position. */
export function crateSleeveTransform(d: number): { transform: string; opacity: number; zIndex: number; brightness: number } {
  const zIndex = 100 - Math.round(d * 10);
  if (d < 0) {
    const k = Math.min(1, -d);
    return {
      transform: `translateY(${k * 30}px) translateZ(${k * 40}px) rotateX(${-4 - k * 90}deg)`,
      opacity: Math.max(0, 1 - Math.max(0, -d - 1)),
      zIndex,
      brightness: 1,
    };
  }
  return {
    transform: `translateY(${-d * 12}px) translateZ(${-d * 26}px) rotateX(-4deg)`,
    opacity: d > 6 ? Math.max(0, 7 - d) : 1,
    zIndex,
    brightness: d > 0.5 ? 1 - Math.min(0.5, d * 0.08) : 1,
  };
}
