import { useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '../../../stores/playerStore';
import { AudioEngine } from '../../../engine/AudioEngine';

/**
 * Current position of the shared player. Reads the live media element when it belongs to the
 * selection the store expects (smooth, frame-accurate) and falls back to the store's
 * `currentTime` otherwise (restored-but-not-yet-loaded state, pending seeks, loading).
 * There is no separate WL playback path: this only reads the production engine/store.
 */
export function readPlayhead(): number {
  const s = usePlayerStore.getState();
  const audio = AudioEngine.getAudioElement();
  if (audio && s.currentSongId && AudioEngine.getCurrentSongId() === s.currentSongId && audio.readyState >= 1 && !audio.seeking) {
    return audio.currentTime;
  }
  return s.currentTime;
}

/** Duration: media element → store → set metadata. 0 when unknown. */
export function readDuration(): number {
  const s = usePlayerStore.getState();
  return AudioEngine.getDuration() || s.duration || s.currentSet?.duration || 0;
}

/** Re-renders at ~4 Hz (or on ≥ 0.25 s jumps) with the playhead; canvases redraw from it. */
export function usePlayhead(active: boolean): { pos: number; duration: number } {
  const [state, setState] = useState(() => ({ pos: readPlayhead(), duration: readDuration() }));
  const last = useRef({ ...state, at: 0 });
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const tick = (now: number) => {
      const pos = readPlayhead();
      const duration = readDuration();
      const prev = last.current;
      const changed = prev.pos !== pos || prev.duration !== duration;
      const jumped = Math.abs(prev.pos - pos) >= 0.25 || prev.duration !== duration;
      if (changed && (jumped || now - prev.at >= 250)) {
        last.current = { pos, duration, at: now };
        setState({ pos, duration });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return state;
}
