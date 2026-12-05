// Pure helpers for the White Label booth (full player). No imports on purpose:
// tests/unit/wl-booth-logic.test.mjs loads this file directly with Node type stripping.
// Behaviour follows HANDOFF.md §4.4 / §5.2 / §5.3 and the Android reference
// (`BoothPlayerScreen.kt`, `TurntablePlatter.kt`, `OverviewWaveform.kt`).

/** 1 platter revolution ≈ 16 bars @ 126 BPM (HANDOFF §5.2). */
export const JOG_SECONDS_PER_REV = 30.5;
/** 33⅓ rpm look: 200°/s while playing, paused in place. */
export const RECORD_DEG_PER_SEC = 200;
/** Undo pill lifetime after any jump (HANDOFF §4.4). */
export const UNDO_VISIBLE_MS = 8000;
/** Jumps smaller than this do not offer an undo (Android: ≥ 2000 ms). */
export const UNDO_MIN_JUMP_SEC = 2;
/** Fixed mix-zone length before each track start (HANDOFF §6 gap 2; Android `WL.DEFAULT_MIX_SEC`). */
export const DEFAULT_MIX_SEC = 45;
/** Fine scrub: 3-minute window, entered by dragging ≥ 28 px upward (HANDOFF §5.3). */
export const FINE_WINDOW_SEC = 180;
export const FINE_TRIGGER_PX = 28;
export const FINE_EXIT_PX = 10;
export const BOOTH_SKIP_BACK_SEC = 15;
export const BOOTH_SKIP_FWD_SEC = 30;
/** "Previous" restarts the current track when more than this far into it. */
export const PREV_RESTART_THRESHOLD_SEC = 5;
/** Double-tap window on the platter. */
export const DOUBLE_TAP_MS = 300;
/** Platter centre label radius as a fraction of the record radius (single tap = play/pause). */
export const LABEL_TAP_RADIUS = 0.38;

export interface BoothTrackInput { title: string; artist: string; timeSec: number }

/** One playable track segment on the set timeline. `index` points into the ORIGINAL tracklist. */
export interface TrackSpan {
  index: number;
  /** 1-based position in the original tracklist. */
  n: number;
  start: number;
  end: number;
  /** Mix zone length before `start` (0 for the first track). */
  mix: number;
  isId: boolean;
}

export type SheetState = 'closed' | 'half' | 'full';

function isIdLike(track: Pick<BoothTrackInput, 'title' | 'artist'>): boolean {
  const isId = (v: string) => /^\s*(id|\?+|unknown)\s*$/i.test(v || '');
  return isId(track.title) || /^\s*id\s*[-–]\s*id\s*$/i.test(track.title || '');
}

const validTime = (t: unknown): t is number => typeof t === 'number' && Number.isFinite(t) && t >= 0;

/**
 * Timeline length. Uses the known duration when available; otherwise derives a lower bound
 * from the last valid track start (+240 s) so tracks are never collapsed (Android
 * `resolveEffectiveWaveformDurationSec`). Never below 60 s.
 */
export function effectiveDuration(duration: number, tracks?: readonly BoothTrackInput[] | null): number {
  if (Number.isFinite(duration) && duration > 0) return Math.max(60, duration);
  const last = (tracks ?? []).reduce((m, t) => (validTime(t.timeSec) ? Math.max(m, t.timeSec) : m), 0);
  return Math.max(60, last > 0 ? last + 240 : 0);
}

/**
 * Spans for every track with a valid timestamp, in tracklist order, made monotonic.
 * Tracks without a timestamp are left out of navigation instead of being given invented
 * positions. Mix zone = min(45 s, 45% of the previous track).
 */
export function buildTrackSpans(tracks: readonly BoothTrackInput[] | null | undefined, duration: number, mixSec = DEFAULT_MIX_SEC): TrackSpan[] {
  if (!tracks || !tracks.length) return [];
  const dur = effectiveDuration(duration, tracks);
  const picked: { index: number; start: number; isId: boolean }[] = [];
  let last = 0;
  tracks.forEach((t, index) => {
    if (!validTime(t.timeSec)) return;
    const start = Math.max(last, Math.min(t.timeSec, dur));
    last = start;
    picked.push({ index, start, isId: isIdLike(t) });
  });
  return picked.map((p, i) => {
    const next = picked[i + 1];
    const end = Math.max(p.start + 1, Math.min(next ? next.start : dur, dur));
    const prevLen = i > 0 ? Math.max(0, p.start - picked[i - 1].start) : 0;
    const mix = i === 0 || p.start <= 0 ? 0 : Math.max(0, Math.min(mixSec, prevLen * 0.45));
    return { index: p.index, n: p.index + 1, start: p.start, end, mix, isId: p.isId };
  });
}

/** Index into `spans` of the track playing at `pos`; -1 before the first track or without spans. */
export function spanIndexAt(spans: readonly TrackSpan[], pos: number): number {
  if (!Number.isFinite(pos)) return -1;
  let found = -1;
  for (let i = 0; i < spans.length; i++) { if (spans[i].start <= pos + 1e-6) found = i; else break; }
  return found;
}

/**
 * Previous (-1) / next (+1) track start within the CURRENT set only (HANDOFF §4.4: never
 * another set). Previous restarts the current track when > 5 s into it. Without spans
 * previous rewinds to 0 and next is unavailable (null), as in the Android reference.
 */
export function adjacentTrackStart(spans: readonly TrackSpan[], pos: number, direction: -1 | 1): number | null {
  if (!spans.length) return direction < 0 ? 0 : null;
  const i = spanIndexAt(spans, pos);
  if (direction < 0) {
    if (i < 0) return 0;
    if (pos - spans[i].start > PREV_RESTART_THRESHOLD_SEC) return spans[i].start;
    return i > 0 ? spans[i - 1].start : 0;
  }
  const next = spans[i + 1];
  return next ? next.start : null;
}

/** True inside the mix zone before a track start. */
export function isInMixZone(spans: readonly TrackSpan[], pos: number): boolean {
  return spans.some(s => s.mix > 0 && pos >= s.start - s.mix && pos < s.start);
}

/** Peek line state: next track and whether its transition is happening now. */
export function upNext(spans: readonly TrackSpan[], pos: number): { span: TrackSpan; inMix: boolean; inSec: number } | null {
  const i = spanIndexAt(spans, pos);
  const next = spans[i + 1];
  if (!next) return null;
  const mixStart = next.start - next.mix;
  return { span: next, inMix: pos >= mixStart, inSec: Math.max(0, mixStart - pos) };
}

/** Tone arm angle: 7° + 22° × progress (HANDOFF §5.2). */
export function tonearmAngle(pos: number, duration: number): number {
  const d = Math.max(1, Number.isFinite(duration) ? duration : 1);
  const f = Math.min(1, Math.max(0, (Number.isFinite(pos) ? pos : 0) / d));
  return 7 + 22 * f;
}

/** Wrap an angle delta into (-180, 180]. */
export function normalizeAngleDelta(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** Jog target: start + angle/360 × 30.5 s, clamped into [0, duration − 1]. */
export function jogTarget(startPos: number, angleDeg: number, duration: number): number {
  const d = Math.max(1, duration);
  return Math.min(Math.max(0, d - 1), Math.max(0, startPos + (angleDeg / 360) * JOG_SECONDS_PER_REV));
}

/** Groove radius for time t: rOut at 0, rIn at the end (HANDOFF §5.2). */
export function grooveRadius(t: number, duration: number, rOut: number, rIn: number): number {
  const f = Math.min(1, Math.max(0, t / Math.max(1, duration)));
  return rOut - f * (rOut - rIn);
}

/** Every jump of ≥ 2 s offers an undo. */
export function shouldOfferUndo(from: number, to: number): boolean {
  return Number.isFinite(from) && Number.isFinite(to) && Math.abs(to - from) >= UNDO_MIN_JUMP_SEC;
}

/** Clamp a seek target into the playable range. */
export function clampSeek(t: number, duration: number): number {
  const max = Number.isFinite(duration) && duration > 1 ? duration - 1 : Infinity;
  return Math.min(max, Math.max(0, Number.isFinite(t) ? t : 0));
}

/** Fine-scrub window of 3 minutes centred on `anchor`, clamped into the set. */
export function fineScrubWindow(anchor: number, duration: number, windowSec = FINE_WINDOW_SEC): [number, number] {
  const d = Math.max(60, duration);
  const w = Math.min(windowSec, d);
  let start = Math.max(0, anchor - w / 2);
  let end = start + w;
  if (end > d) { end = d; start = Math.max(0, d - w); }
  return [start, end];
}

/** Map an x coordinate on the waveform to a time within [from, to]. */
export function waveformTimeAt(x: number, width: number, from: number, to: number): number {
  if (!(width > 0)) return from;
  const f = Math.min(1, Math.max(0, x / width));
  return from + f * Math.max(0, to - from);
}

export function nextSheetState(current: SheetState, gesture: 'tap' | 'up' | 'down'): SheetState {
  if (gesture === 'tap') return current === 'closed' ? 'half' : current === 'half' ? 'full' : 'half';
  if (gesture === 'up') return current === 'closed' ? 'half' : 'full';
  return current === 'full' ? 'half' : 'closed';
}

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) & 0x7fffffff;
}

export interface Waveform { low: Float32Array; mid: Float32Array; high: Float32Array }

/**
 * Deterministic 3-band envelope SYNTHESISED from the tracklist (HANDOFF §6 gap 1:
 * real band data does not exist). Port of Android `synthesizeThreeBandWaveform`:
 * intro, breakdown at ~42–52%, drop, outro, dips in mix zones. Not audio analysis.
 */
export function synthesizeWaveform(seed: string, duration: number, spans: readonly TrackSpan[], buckets = 360): Waveform {
  const count = Math.max(32, Math.floor(buckets));
  const dur = Math.max(60, duration);
  const list: TrackSpan[] = spans.length ? [...spans] : [{ index: 0, n: 1, start: 0, end: dur, mix: 0, isId: false }];
  const low = new Float32Array(count), mid = new Float32Array(count), high = new Float32Array(count);
  let state = Math.max(1, hash(`${seed}w`));
  const rnd = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  for (let b = 0; b < count; b++) {
    const t = ((b + 0.5) / count) * dur;
    let L = 0, M = 0, H = 0;
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      const st = Math.max(0, tr.start - tr.mix);
      if (t < st || t > tr.end) continue;
      const len = Math.max(1, tr.end - tr.start);
      const f = Math.min(1, Math.max(0, (t - tr.start) / len));
      const sd = (hash(`${seed}${i}`) % 100) / 100;
      let l: number, m: number, h: number;
      if (t < tr.start) {
        const k = Math.min(1, Math.max(0, (t - st) / Math.max(1, tr.mix)));
        l = k > 0.5 ? (k - 0.5) * 1.4 : 0; m = 0.35 * k; h = 0.55 * k;
      } else {
        const bd0 = 0.42 + sd * 0.1, bd1 = bd0 + 0.12;
        if (f < 0.1) { l = 0.35 + f * 4; m = 0.3; h = 0.35; }
        else if (f >= bd0 && f < bd1) { l = 0.04; m = 0.85; h = 0.35 + ((f - bd0) / (bd1 - bd0)) * 0.6; }
        else if (f >= bd1 && f < bd1 + 0.04) { l = 1; m = 0.9; h = 1; }
        else if (f > 0.9) { l = 0.6; m = 0.35; h = 0.4; }
        else { l = 1; m = 0.55; h = 0.5; }
      }
      const next = list[i + 1];
      if (next && next.mix > 0 && t > next.start - next.mix) {
        const k = Math.min(1, Math.max(0, 1 - (t - (next.start - next.mix)) / next.mix));
        l *= k > 0.5 ? 1 : k * 1.3;
      }
      if (tr.isId) { m *= 1.15; h *= 1.1; }
      L = Math.max(L, l); M = Math.min(1, M + m * 0.8); H = Math.max(H, h);
    }
    low[b] = Math.min(1, Math.max(0, L * (0.9 + rnd() * 0.14)));
    mid[b] = Math.min(1, Math.max(0, M * (0.9 + rnd() * 0.14) * 0.85));
    high[b] = Math.min(1, Math.max(0, H * (0.9 + rnd() * 0.14) * 0.8));
  }
  return { low, mid, high };
}
