import { getStreamUrl, getCoverUrl, savePlayQueue } from '../services/subsonic';
import type { AudioState, SetInfo } from '../types';

type StateChangeCallback = (state: Partial<AudioState>) => void;
const PLAYBACK_ERROR = 'Afspelen mislukt. Probeer opnieuw via Afspelen.';
const EXPLICIT_PLAY_GUIDANCE = 'Tik op Afspelen om deze set te starten.';

let audio: HTMLAudioElement | null = null;
let initialized = false;
let pendingStartTime: number | null = null;
let currentSongId: string | null = null;
let currentAlbumId: string | null = null;
let lastSaveTimestamp = 0;
// Timestamp (ms) of the last progress this device actually produced (play, seek, playback
// ticks). A deck that was only restored from the server has none: closing that window must
// not write its stale position back over a newer position from another device.
let localProgressAt = 0;
let generation = 0;
let accountGeneration = 0;
let playAttempt = 0;
let suppressEvents = false;
let playbackStatus: AudioState['status'] = 'idle';
type SaveSnapshot = { generation: number; accountGeneration: number; songId: string; albumId: string | null; position: number; key: string };
let pendingSave: SaveSnapshot | null = null;
let inFlightSave: SaveSnapshot | null = null;
let saveWorker: Promise<void> | null = null;
let lastSavedKey: string | null = null;
function clampTime(time: number, duration = audio && Number.isFinite(audio.duration) && audio.duration > 0
  ? audio.duration : currentSetMetadata?.duration): number {
  if (!Number.isFinite(time)) return 0;
  return Math.min(Math.max(0, time), duration && Number.isFinite(duration) && duration > 0 ? duration : Infinity);
}
let currentSetMetadata: Partial<SetInfo> | null = null;
const listeners = new Set<StateChangeCallback>();

interface RemotePlaybackLike extends EventTarget {
  readonly state: 'connecting' | 'connected' | 'disconnected';
  prompt(): Promise<void>;
  watchAvailability?(callback: (available: boolean) => void): Promise<number>;
  cancelWatchAvailability?(id?: number): Promise<void>;
}

interface CastRestoreSnapshot {
  songId: string;
  time: number;
  playing: boolean;
  albumId: string | null;
  metadata: Partial<SetInfo> | null;
}

let castRestore: CastRestoreSnapshot | null = null;
let castGeneration = 0;
let castRemoteTarget: RemotePlaybackLike | null = null;
let castStateChangeHandler: (() => void) | null = null;

export function canCast(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'remote' in HTMLMediaElement.prototype;
}

function getRemotePlayback(el: HTMLAudioElement | null): RemotePlaybackLike | null {
  if (!el || !('remote' in el)) return null;
  const remote = (el as HTMLAudioElement & { remote?: RemotePlaybackLike }).remote;
  return remote ?? null;
}

function detachCastListener(): void {
  if (castRemoteTarget && castStateChangeHandler) {
    castRemoteTarget.removeEventListener('statechange', castStateChangeHandler);
  }
  castRemoteTarget = null;
  castStateChangeHandler = null;
}

function clearCastMode(): void {
  castGeneration++;
  detachCastListener();
  castRestore = null;
}

function waitForLoadedMetadata(mediaEl: HTMLAudioElement, timeoutMs = 8000): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      mediaEl.removeEventListener('loadedmetadata', onLoaded);
      mediaEl.removeEventListener('error', onErr);
      if (timer !== null) clearTimeout(timer);
      resolve(ok);
    };
    const onLoaded = () => finish(true);
    const onErr = () => finish(false);
    mediaEl.addEventListener('loadedmetadata', onLoaded, { once: true });
    mediaEl.addEventListener('error', onErr, { once: true });
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

let audioContext: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let sourceNode: MediaElementAudioSourceNode | null = null;
let tapNode: GainNode | null = null;
let animFrameId: number | null = null;
let onVisualizationDataCallback: ((data: Uint8Array) => void) | null = null;

function connectSourceGraph(ctx: AudioContext, mediaEl: HTMLAudioElement, targetAnalyser: AnalyserNode): boolean {
  if (!sourceNode) {
    try {
      sourceNode = ctx.createMediaElementSource(mediaEl);
      // Connect media source directly to destination so speakers never depend on optional visualiser branches.
      sourceNode.connect(ctx.destination);
      sourceNode.connect(targetAnalyser);
    } catch (err) {
      console.warn('Failed to attach Web Audio media source:', err);
      return false;
    }
  }
  if (!tapNode && typeof ctx.createGain === 'function') {
    try {
      tapNode = ctx.createGain();
      tapNode.gain.value = 1;
      sourceNode.connect(tapNode);
    } catch {
      tapNode = null;
    }
  }
  return true;
}

function ensureAudioContext(): boolean {
  if (typeof window === 'undefined' || !audio) return false;
  if (audioContext && analyser) {
    if (!connectSourceGraph(audioContext, audio, analyser)) return false;
    if (audioContext.state === 'suspended') {
      audioContext.resume().catch(() => {});
    }
    return true;
  }

  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return false;
    audioContext = new AudioCtx();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;

    if (!connectSourceGraph(audioContext, audio, analyser)) {
      try { audioContext.close(); } catch {}
      audioContext = null;
      analyser = null;
      return false;
    }
    if (audioContext.state === 'suspended') {
      audioContext.resume().catch(() => {});
    }
    return true;
  } catch (err) {
    console.warn('Failed to initialize Web Audio context/analyser:', err);
    return false;
  }
}

function startVisualization(): void {
  if (!audioContext) {
    // AudioContext nog niet gecreëerd — wacht op play
    return;
  }
  if (audioContext.state === 'suspended') {
    audioContext.resume().catch(() => {});
  }
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (!analyser || !onVisualizationDataCallback) return;

  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  const draw = () => {
    if (!analyser || !onVisualizationDataCallback) return;
    analyser.getByteFrequencyData(dataArray);
    onVisualizationDataCallback(new Uint8Array(dataArray));
    animFrameId = requestAnimationFrame(draw);
  };

  draw();
}

function stopVisualization(): void {
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
}

/** When this device last produced playback progress (0 = only restored, never played). */
export function lastLocalProgressAt(): number {
  return localProgressAt;
}

/**
 * True when everything this device played is already on the server. The cross-device
 * ordering check must then ignore local progress entirely: comparing a device clock with
 * the server clock would let skew block a real handover.
 */
export function localProgressPublished(): boolean {
  return localProgressAt > 0 && lastSaveTimestamp >= localProgressAt;
}

/** Below this a position is only published when the set itself is new on the queue. */
const MIN_PUBLISH_SEC = 10;
let lastSavedSongId: string | null = null;
let lastPublished: { at: number; ok: boolean; songId: string; position: number } | null = null;

/** Last position this device actually sent to the server (Studio → App diagnostics). */
export function lastPublishedSave(): { at: number; ok: boolean; songId: string; position: number } | null {
  return lastPublished;
}

export function savePlaybackPosition(): Promise<void> {
  if (!audio || !currentSongId || /^(https?:|blob:)/.test(currentSongId)) return Promise.resolve();
  // Nothing was played, seeked or advanced on this device since the source was loaded, so
  // there is no local progress to publish. Writing here would overwrite the position another
  // device saved in the meantime (Subsonic play queues are last-write-wins).
  if (!localProgressAt) return Promise.resolve();
  const pos = clampTime(audio.currentTime);
  // Never rewind a set this device already published, but a *different* set started and
  // stopped in the first seconds must still reach the other device (cross-device handover).
  if (pos < MIN_PUBLISH_SEC && currentSongId === lastSavedSongId) return Promise.resolve();
  if (pos <= 0) return Promise.resolve();
  const key = `${generation}:${currentSongId}:${pos}`;
  if (key === lastSavedKey || key === inFlightSave?.key || key === pendingSave?.key) return saveWorker || Promise.resolve();
  pendingSave = { generation, accountGeneration, songId: currentSongId, albumId: currentAlbumId, position: pos * 1000, key };
  if (!saveWorker) {
    // Defer one microtask so concurrent requests share a single serialized worker.
    saveWorker = Promise.resolve().then(async () => {
      try {
        while (pendingSave) {
          const snapshot = pendingSave;
          pendingSave = null;
          if (snapshot.accountGeneration !== accountGeneration) continue;
          inFlightSave = snapshot;
          try {
            const result = await savePlayQueue(snapshot.songId, snapshot.position, snapshot.albumId || undefined);
            if (snapshot.accountGeneration === accountGeneration) {
              lastPublished = { at: Date.now(), ok: result !== false, songId: snapshot.songId, position: Math.round(snapshot.position / 1000) };
            }
            if (result !== false && snapshot.generation === generation) {
              lastSaveTimestamp = Date.now();
              lastSavedKey = snapshot.key;
              lastSavedSongId = snapshot.songId;
            }
          } catch { /* Failed saves remain retryable; no unhandled event rejection. */ }
          finally { inFlightSave = null; }
        }
      } finally {
        // Clear synchronously with the final queue check (no .finally microtask gap).
        saveWorker = null;
      }
    });
  }
  return saveWorker;
}

function emitState(partial: Partial<AudioState>) {
  if (partial.status) {
    playbackStatus = partial.status;
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = partial.status === 'playing' ? 'playing' : currentSongId ? 'paused' : 'none'; } catch { /* optional */ }
    }
  }
  listeners.forEach((cb) => {
    try {
      cb(partial);
    } catch (e) {
      console.error('Error in AudioEngine listener callback:', e);
    }
  });
}

function updatePositionState() {
  if ('mediaSession' in navigator && 'setPositionState' in navigator.mediaSession && audio) {
    const duration = audio.duration;
    if (duration && !isNaN(duration) && isFinite(duration) && duration > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: Math.max(0, duration),
          playbackRate: audio.playbackRate || 1,
          position: Math.min(Math.max(0, audio.currentTime), duration),
        });
      } catch (err) {
        console.warn('Failed to set mediaSession position state', err);
      }
    }
  }
}

function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;

  const register = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* unsupported action */ }
  };
  register('play', () => {
    AudioEngine.play();
  });

  register('pause', () => {
    AudioEngine.pause();
  });

  register('seekforward', (details) => {
    const offset = details.seekOffset || 15;
    AudioEngine.skipForward(offset);
  });

  register('seekbackward', (details) => {
    const offset = details.seekOffset || 15;
    AudioEngine.skipBack(offset);
  });

  register('seekto', (details) => {
    if (details.seekTime != null) {
      AudioEngine.seek(details.seekTime);
    }
  });
}

function updateMediaSessionMetadata(meta: Partial<SetInfo>) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  currentSetMetadata = { ...currentSetMetadata, ...meta };

  const artworkList: MediaImage[] = [];
  if (meta.coverArt) {
    const coverUrl = meta.coverArt.startsWith('http://') || meta.coverArt.startsWith('https://') || meta.coverArt.startsWith('/')
      ? meta.coverArt
      : getCoverUrl(meta.coverArt, 512);

    artworkList.push({
      src: coverUrl,
      sizes: '512x512',
      type: 'image/jpeg',
    });
  }

  navigator.mediaSession.metadata = new MediaMetadata({
    title: meta.title || 'BeatMonkey set',
    artist: meta.artist || 'BeatMonkey',
    album: meta.festival || 'BeatMonkey',
    artwork: artworkList,
  });
}

// Audio Event Handlers
function onPlay() {
  if (suppressEvents || !currentSongId || !audio || audio.paused) return;
  localProgressAt = Date.now();
  emitState({
    status: 'playing',
    error: null,
    isPlaying: true,
    currentTime: audio ? audio.currentTime : 0,
  });
  updatePositionState();
}

function onPause() {
  if (suppressEvents || !currentSongId || !audio?.paused) return;
  savePlaybackPosition();
  emitState({
    status: 'paused',
    isPlaying: false,
    currentTime: audio ? audio.currentTime : 0,
  });
  updatePositionState();
}

function onWaiting() {
  if (suppressEvents || !currentSongId || playbackStatus === 'blocked') return;
  emitState({
    status: 'loading',
  });
}

function onCanPlay() {
  if (suppressEvents || !currentSongId || playbackStatus === 'blocked') return;
  if (audio && audio.paused) {
    emitState({ status: 'paused' });
  } else if (audio && !audio.paused) {
    emitState({ status: 'playing', isPlaying: true });
  }
}

function onLoadedMetadata() {
  if (!audio) return;
  if (suppressEvents || !currentSongId) return;
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  if (pendingStartTime !== null) audio.currentTime = clampTime(pendingStartTime);
  pendingStartTime = null;
  emitState({
    duration,
    currentTime: audio.currentTime,
  });
  updatePositionState();
}

function onSeeked() {
  if (!audio || !currentSongId || suppressEvents) return;
  emitState({
    currentTime: audio.currentTime,
  });
  updatePositionState();
}

function onTimeUpdate() {
  if (!audio || !currentSongId || suppressEvents) return;
  if (!audio.paused) localProgressAt = Date.now();
  const now = Date.now();
  if (now - lastSaveTimestamp >= 30000) {
    savePlaybackPosition();
  }
  emitState({
    currentTime: audio.currentTime,
  });
  updatePositionState();
}

function onEnded() {
  if (!currentSongId || suppressEvents) return;
  savePlaybackPosition();
  emitState({
    status: 'paused',
    isPlaying: false,
    currentTime: audio ? audio.duration || 0 : 0,
  });
  updatePositionState();
}

function onError() {
  if (!currentSongId || suppressEvents) return;
  emitState({
    status: 'error',
    isPlaying: false,
    error: PLAYBACK_ERROR,
  });
}

// Invalidate playback independently of account-scoped save cancellation.
// An unresolved selection must not leave the previous source available to play.
function clearSource() {
  clearCastMode();
  generation++;
  playAttempt++;
  lastSavedKey = null;
  lastSaveTimestamp = 0;
  localProgressAt = 0;
  currentSongId = null;
  currentAlbumId = null;
  currentSetMetadata = null;
  pendingStartTime = null;
  stopVisualization();
  suppressEvents = true;
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  suppressEvents = false;
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.metadata = null; navigator.mediaSession.setPositionState?.(); } catch { /* optional */ }
  }
  emitState({ status: 'idle', currentSetId: null, currentSongId: null, currentTime: 0, duration: 0, isPlaying: false, error: null });
}

export const AudioEngine = {
  get onVisualizationData(): ((data: Uint8Array) => void) | null {
    return onVisualizationDataCallback;
  },

  set onVisualizationData(cb: ((data: Uint8Array) => void) | null) {
    onVisualizationDataCallback = cb;
  },

  ensureAudioContext(): boolean {
    return ensureAudioContext();
  },

  hasAudioGraph(): boolean {
    return Boolean(audioContext && sourceNode && analyser);
  },

  getVisualizationGraph(): {
    context: AudioContext;
    source: MediaElementAudioSourceNode;
    tap: AudioNode;
    analyser: AnalyserNode;
  } | null {
    if (!audioContext || !sourceNode || !analyser) return null;
    return {
      context: audioContext,
      source: sourceNode,
      tap: tapNode ?? sourceNode,
      analyser,
    };
  },

  async resumeAudioContext(): Promise<AudioContextState | 'unavailable'> {
    if (!audioContext) return 'unavailable';
    if (audioContext.state === 'suspended') {
      try {
        await audioContext.resume();
      } catch {
        // Caller inspects returned state.
      }
    }
    return audioContext.state;
  },

  getAnalyser(): AnalyserNode | null {
    return analyser;
  },

  getAudioContextState(): AudioContextState | 'unavailable' {
    return audioContext ? audioContext.state : 'unavailable';
  },

  startVisualization(): void {
    startVisualization();
  },

  stopVisualization(): void {
    stopVisualization();
  },

  init() {
    if (initialized && audio) return;

    audio = new Audio();
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('seeked', onSeeked);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', savePlaybackPosition);
      window.addEventListener('pagehide', savePlaybackPosition);
    }

    setupMediaSession();
    initialized = true;
  },

  loadSet(idOrUrl: string, startTime = 0, metadata?: Partial<SetInfo>, autoplay = true, saveOutgoing = true) {
    if (!audio) AudioEngine.init();
    if (!audio) return Promise.resolve();
    if (castRestore) clearCastMode();
    // Adopting another device's deck must not flush this device's outgoing set over it.
    if (saveOutgoing && currentSongId && currentSongId !== idOrUrl) void savePlaybackPosition();
    generation++;
    playAttempt++;
    suppressEvents = true;
    audio.pause();
    suppressEvents = false;
    currentSongId = idOrUrl;
    currentAlbumId = metadata?.id || null;
    currentSetMetadata = metadata || null;
    lastSaveTimestamp = Date.now();
    lastSavedKey = null;
    pendingStartTime = clampTime(startTime, metadata?.duration || 0);
    // A freshly loaded (possibly restored) source has no local progress of its own yet.
    localProgressAt = 0;
    // blob: sources come from the White Label offline cache; never rewrite them to a stream URL.
    audio.src = /^(https?:|blob:)/.test(idOrUrl) ? idOrUrl : getStreamUrl(idOrUrl);
    audio.load();
    if (metadata) updateMediaSessionMetadata(metadata);
    emitState({ status: autoplay ? 'loading' : 'paused', isPlaying: false,
      currentSetId: currentAlbumId, currentSongId, currentTime: pendingStartTime, error: null });
    return autoplay ? AudioEngine.play() : Promise.resolve();
  },

  async play() {
    if (!audio || !currentSongId) return;
    const selected = generation;
    const attempt = ++playAttempt;
    // HTML media is the baseline. Only an explicit analyser request opts in to Web Audio.
    if (audioContext?.state === 'suspended') void audioContext.resume().catch(() => {});
    try {
      await audio.play();
      if (selected !== generation || attempt !== playAttempt) return;
      emitState({ status: 'playing', isPlaying: true, error: null });
      startVisualization();
    } catch (err) {
      if (selected !== generation || attempt !== playAttempt) return;
      // DOMException may originate in another realm; never surface browser exception text.
      const blocked = typeof err === 'object' && err !== null && 'name' in err && err.name === 'NotAllowedError';
      emitState({ status: blocked ? 'blocked' : 'error', isPlaying: false,
        error: blocked ? EXPLICIT_PLAY_GUIDANCE : PLAYBACK_ERROR });
    }
  },

  pause() {
    playAttempt++;
    stopVisualization();
    if (!audio) return;
    audio.pause();
  },

  togglePlay() {
    if (!audio) return;
    if (audio.paused) {
      AudioEngine.play();
    } else {
      AudioEngine.pause();
    }
  },

  seek(time: number) {
    AudioEngine.seekTo(time);
  },

  /** `markLocal: false` applies a position that came from the server, not from this device. */
  seekFromServer(time: number) {
    AudioEngine.seekTo(time, false);
  },

  seekTo(time: number, markLocal = true) {
    if (!audio || !currentSongId) return;
    if (markLocal) localProgressAt = Date.now();
    const targetTime = clampTime(time);
    pendingStartTime = targetTime;
    if (audio.readyState >= 1) {
      audio.currentTime = targetTime;
      pendingStartTime = null;
    }
    emitState({ currentTime: targetTime });
    updatePositionState();
  },


  skipForward(seconds = 15) {
    if (!audio) return;
    const target = Math.min((audio.currentTime || 0) + seconds, audio.duration || Infinity);
    AudioEngine.seek(target);
  },

  skipBack(seconds = 15) {
    if (!audio) return;
    const target = Math.max((audio.currentTime || 0) - seconds, 0);
    AudioEngine.seek(target);
  },

  setVolume(volume: number) {
    if (!audio) return;
    const clamped = Math.max(0, Math.min(volume, 1));
    audio.volume = clamped;
    emitState({ volume: clamped });
  },

  updateMediaMetadata(meta: Partial<SetInfo>) {
    updateMediaSessionMetadata(meta);
  },

  getAudioElement(): HTMLAudioElement | null {
    return audio;
  },

  /**
   * Opens the browser's remote-playback device picker.
   * MUST be called synchronously from the click handler: Chrome/Android burns the transient
   * user activation on the first media call (play()), after which prompt() rejects with
   * NotAllowedError and the picker never appears.
   */
  async promptCast(): Promise<void> {
    const remote = getRemotePlayback(audio);
    if (!remote || typeof remote.prompt !== 'function') throw new Error('CAST_UNSUPPORTED');
    await remote.prompt();
  },

  /**
   * Starts watching whether a remote-playback device is reachable.
   * Returns a stop function; `onChange` is called with the current availability.
   * Browsers without watchAvailability() never call back.
   */
  watchCastAvailability(onChange: (available: boolean) => void): () => void {
    const remote = getRemotePlayback(audio);
    if (!remote || typeof remote.watchAvailability !== 'function') return () => undefined;
    let stopped = false;
    let watchId: number | null = null;
    void remote
      .watchAvailability((available) => {
        if (!stopped) onChange(available);
      })
      .then((id) => {
        watchId = id;
        if (stopped) void remote.cancelWatchAvailability?.(id);
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
      if (watchId !== null) void remote.cancelWatchAvailability?.(watchId);
    };
  },

  getCurrentTime(): number {
    return audio ? audio.currentTime : 0;
  },

  getCurrentPosition(): number {
    return audio ? audio.currentTime : 0;
  },

  getDuration(): number {
    return audio && !isNaN(audio.duration) ? audio.duration : 0;
  },

  onStateChange(cb: StateChangeCallback): () => void {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  },

  savePlaybackPosition() {
    return savePlaybackPosition();
  },

  getCurrentSongId(): string | null {
    return currentSongId;
  },

  getCurrentAlbumId(): string | null {
    return currentAlbumId;
  },

  async castCurrent(signedUrl: string): Promise<void> {
    if (!audio || !currentSongId || !signedUrl) return;
    // Cancel any pending cast restore and detach any previous statechange listener first.
    clearCastMode();

    const snapshot: CastRestoreSnapshot = {
      songId: currentSongId,
      time: clampTime(audio.currentTime),
      playing: !audio.paused,
      albumId: currentAlbumId,
      metadata: currentSetMetadata,
    };
    castRestore = snapshot;
    const myCastGen = castGeneration;
    const myGen = generation;

    const remote = getRemotePlayback(audio);
    if (remote) {
      const onRemoteStateChange = () => {
        if (remote.state === 'disconnected' && castRestore && castGeneration === myCastGen) {
          void AudioEngine.endCastMode();
        }
      };
      castRemoteTarget = remote;
      castStateChangeHandler = onRemoteStateChange;
      remote.addEventListener('statechange', onRemoteStateChange);
    }

    const mediaEl = audio;
    const loaded = waitForLoadedMetadata(mediaEl);
    suppressEvents = true;
    mediaEl.pause();
    pendingStartTime = snapshot.time;
    mediaEl.src = signedUrl;
    mediaEl.load();
    suppressEvents = false;

    await loaded;
    if (myCastGen !== castGeneration || myGen !== generation || audio !== mediaEl) return;

    mediaEl.currentTime = clampTime(snapshot.time);
    pendingStartTime = null;
    if (snapshot.playing) {
      await AudioEngine.play();
    }
  },

  async endCastMode(): Promise<void> {
    if (!castRestore) return;
    const snapshot = castRestore;
    clearCastMode();
    if (!audio || currentSongId !== snapshot.songId) return;

    const myCastGen = castGeneration;
    const myGen = generation;
    const mediaEl = audio;
    const resumeTime = clampTime(mediaEl.readyState >= 1 ? mediaEl.currentTime : snapshot.time);
    const shouldPlay = !mediaEl.paused;

    const loaded = waitForLoadedMetadata(mediaEl);
    suppressEvents = true;
    mediaEl.pause();
    pendingStartTime = resumeTime;
    mediaEl.src = /^(https?:|blob:)/.test(snapshot.songId)
      ? snapshot.songId
      : getStreamUrl(snapshot.songId);
    mediaEl.load();
    suppressEvents = false;

    await loaded;
    if (myCastGen !== castGeneration || myGen !== generation || audio !== mediaEl) return;

    mediaEl.currentTime = clampTime(resumeTime);
    pendingStartTime = null;
    if (shouldPlay) {
      await AudioEngine.play();
    }
  },

  unloadSet() {
    void savePlaybackPosition();
    clearSource();
  },

  reset() {
    accountGeneration++;
    pendingSave = null;
    // A different account has its own play queue: never carry a published song across.
    lastSavedSongId = null;
    lastPublished = null;
    clearSource();
  },

  destroy() {
    AudioEngine.reset();
    stopVisualization();
    onVisualizationDataCallback = null;
    if (tapNode) {
      try {
        tapNode.disconnect();
      } catch {}
      tapNode = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {}
      sourceNode = null;
    }
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {}
      analyser = null;
    }
    if (audioContext && audioContext.state !== 'closed') {
      try {
        audioContext.close();
      } catch {}
      audioContext = null;
    }
    if (!audio) return;
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', savePlaybackPosition);
      window.removeEventListener('pagehide', savePlaybackPosition);
    }
    audio.pause();
    audio.removeEventListener('play', onPlay);
    audio.removeEventListener('pause', onPause);
    audio.removeEventListener('waiting', onWaiting);
    audio.removeEventListener('canplay', onCanPlay);
    audio.removeEventListener('loadedmetadata', onLoadedMetadata);
    audio.removeEventListener('seeked', onSeeked);
    audio.removeEventListener('timeupdate', onTimeUpdate);
    audio.removeEventListener('ended', onEnded);
    audio.removeEventListener('error', onError);
    audio.src = '';
    audio = null;
    currentSongId = null;
    currentAlbumId = null;
    initialized = false;
    listeners.clear();
  },
};

export type AudioEngine = typeof AudioEngine;
