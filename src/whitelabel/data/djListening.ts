import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AudioEngine } from '../../engine/AudioEngine';
import { useAuthStore } from '../../stores/useAuthStore';
import { usePlayerStore } from '../../stores/playerStore';
import { addDjListen, createListenMeter, decodeDjHistory, djStorageKey, type DjListen } from '../lib/djListening';

const EMPTY: readonly DjListen[] = [];
const snapshots = new Map<string, readonly DjListen[]>();
const changed = new Set<(scope: string) => void>();

function historyFor(scope: string | null): readonly DjListen[] {
  if (scope === null) return EMPTY;
  const cached = snapshots.get(scope);
  if (cached) return cached;
  let history = EMPTY;
  try { history = decodeDjHistory(localStorage.getItem(djStorageKey(scope))); } catch { /* Optional storage. */ }
  snapshots.set(scope, history);
  return history;
}

function record(scope: string, artist: string, seconds: number) {
  if (useAuthStore.getState().accountScope !== scope) return;
  let history = historyFor(scope);
  // Merge against the latest snapshot on disk when another tab has updated it.
  try { const raw = localStorage.getItem(djStorageKey(scope)); if (raw !== null) history = decodeDjHistory(raw); } catch { /* Retain memory fallback. */ }
  const next = addDjListen(history, artist, seconds, Date.now());
  if (!next) return;
  snapshots.set(scope, next);
  try { localStorage.setItem(djStorageKey(scope), JSON.stringify(next)); } catch { /* Retain memory fallback. */ }
  changed.forEach(fn => fn(scope));
}

export function useListenedDjs(): readonly DjListen[] {
  const scope = useAuthStore(s => s.accountScope);
  const subscribe = useCallback((notify: () => void) => {
    if (scope === null) return () => {};
    const onChanged = (updatedScope: string) => { if (updatedScope === scope) notify(); };
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== djStorageKey(scope) && event.key !== null)) return;
      snapshots.delete(scope);
      notify();
    };
    changed.add(onChanged);
    window.addEventListener('storage', onStorage);
    return () => { changed.delete(onChanged); window.removeEventListener('storage', onStorage); };
  }, [scope]);
  const snapshot = useCallback(() => historyFor(scope), [scope]);
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

/** Run once in the PWA shell, even when Dig is not the active view. */
export function useDjListeningRecorder(scope: string | null) {
  useEffect(() => {
    if (scope === null) return;
    const meter = createListenMeter();
    let media: HTMLAudioElement | null = null;
    const onDiscontinuity = () => meter.reanchor();
    const boundaries = ['seeking', 'seeked', 'pause', 'waiting', 'ratechange', 'emptied', 'ended', 'volumechange'];
    const watchMedia = (next: HTMLAudioElement | null) => {
      if (media === next) return;
      boundaries.forEach(type => media?.removeEventListener(type, onDiscontinuity));
      media = next;
      onDiscontinuity();
      boundaries.forEach(type => media?.addEventListener(type, onDiscontinuity));
    };
    const observe = (state: ReturnType<typeof usePlayerStore.getState>) => {
      if (useAuthStore.getState().accountScope !== scope) return;
      const { currentSet, currentSetId, currentSongId, isPlaying, status } = state;
      const track = currentSet && currentSet.id === currentSetId && currentSongId ? currentSongId : null;
      const audio = AudioEngine.getAudioElement();
      watchMedia(audio);
      const localPlayback = track && AudioEngine.getCurrentSongId() === track && audio
        && isPlaying && status === 'playing' && !audio.paused && !audio.seeking && !audio.ended
        && !audio.muted && state.volume > 0 && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
        && audio.remote?.state !== 'connected';
      const gained = meter.sample(track, localPlayback && audio
        ? { position: audio.currentTime, now: performance.now(), rate: audio.playbackRate } : null);
      if (gained && currentSet) record(scope, currentSet.artist, gained);
    };
    observe(usePlayerStore.getState());
    const unsubscribe = usePlayerStore.subscribe(observe);
    return () => { unsubscribe(); watchMedia(null); };
  }, [scope]);
}
