import { create } from 'zustand';
import { usePlayerStore } from '../../stores/playerStore';
import { pushNotification } from '../lib/wlNotifications';

/**
 * Service-worker update lifecycle for the installable White Label build.
 *
 * The generated `sw.js` never calls `skipWaiting()` on its own: a new worker stays in
 * `waiting` until the user accepts the update. Playback is checked first — a deploy must
 * never cut audio mid-set — so a deferred update activates as soon as the deck stops.
 */
interface WlUpdateState {
  /** An update is installed and waiting for consent. */
  ready: boolean;
  /** Activation requested; the page is about to reload. */
  applying: boolean;
  /** Consented, but postponed because the deck is playing. */
  deferred: boolean;
}

export const useWlUpdateStore = create<WlUpdateState>(() => ({ ready: false, applying: false, deferred: false }));

let waiting: ServiceWorker | null = null;
let reloading = false;
let deferredWatch: (() => void) | null = null;

/** Called by the registration code; a first install (no controller) is not an update. */
export function offerWlUpdate(worker: ServiceWorker | null, version?: string): void {
  if (!worker) return;
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  const isNewWorker = waiting !== worker;
  waiting = worker;
  useWlUpdateStore.setState({ ready: true });
  if (isNewWorker) {
    const tag = version?.trim() || worker.scriptURL || 'waiting';
    pushNotification({
      id: `update:${tag}`,
      kind: 'update',
      title: 'New version ready',
      body: 'Reload the app to switch to the latest version.',
    });
  }
}

function activate(): void {
  if (!waiting || reloading) return;
  useWlUpdateStore.setState({ applying: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  waiting.postMessage({ type: 'WL_SKIP_WAITING' });
}

/** Applies a waiting update now, or as soon as playback stops. */
export function applyWlUpdate(): 'reloading' | 'deferred' | 'none' {
  if (reloading) return 'reloading';
  if (!waiting) return 'none';
  if (!usePlayerStore.getState().isPlaying) {
    activate();
    return 'reloading';
  }
  useWlUpdateStore.setState({ deferred: true });
  if (!deferredWatch) {
    deferredWatch = usePlayerStore.subscribe(state => {
      if (state.isPlaying) return;
      const off = deferredWatch;
      deferredWatch = null;
      off?.();
      if (waiting) activate();
    });
  }
  return 'deferred';
}

/** Postpones the update until the next reload; the waiting worker is kept. */
export function dismissWlUpdate(): void {
  if (deferredWatch) { deferredWatch(); deferredWatch = null; }
  useWlUpdateStore.setState({ ready: false, deferred: false });
}
