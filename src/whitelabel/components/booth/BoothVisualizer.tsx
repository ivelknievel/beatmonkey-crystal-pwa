import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from '../../../engine/AudioEngine';
import { getServerUrl } from '../../../services/subsonic';
import type { SetInfo } from '../../../types';
import { BOOTH_SKIP_BACK_SEC, BOOTH_SKIP_FWD_SEC } from '../../lib/boothLogic';
import {
  describeIneligibleReason,
  hasWebAudioSupport,
  hasWebGL2Support,
  prefersReducedMotion,
  verifyAudioCorsContract,
  type VizIneligibleReason,
} from '../../lib/visualizerSafety';
import { AUTO_ROTATION_SECONDS, bassEnergy, createPresetRotation, parseRotationSeconds } from '../../lib/visualizerRotation';
import { formatDeckTime } from '../../lib/wlLogic';
import { IconBack, IconFwd, IconPause, IconPlay, IconX } from '../icons';

export type VizState =
  | 'checking'
  | 'reduced-motion'
  | 'unsupported'
  | 'suspended'
  | 'paused'
  | 'active'
  | 'silent'
  | 'error';

interface ButterchurnViz {
  connectAudio(node: AudioNode): void;
  disconnectAudio(node: AudioNode): void;
  loadPreset(preset: Record<string, unknown>, blendTime?: number): void;
  setRendererSize(width: number, height: number): void;
  render(): void;
  audio?: { timeByteArray?: Uint8Array };
}

interface ButterchurnModule {
  createVisualizer(ctx: AudioContext, canvas: HTMLCanvasElement, opts: Record<string, unknown>): ButterchurnViz;
}

interface Props {
  set: SetInfo;
  isPlaying: boolean;
  pos: number;
  duration: number;
  currentTrackLabel: string;
  onTogglePlay: () => void;
  onSeekDelta: (deltaSec: number) => void;
  onClose: () => void;
  onRetry?: () => void;
}

const SILENCE_GRACE_MS = 1200;
const CHROME_IDLE_MS = 4500;
const ROTATION_STORAGE_KEY = 'beatmonkey-viz-auto-cycle';

function rendererSize(canvas: HTMLCanvasElement): [number, number] {
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  // Cap the long edge to keep the feedback textures manageable on HiDPI/4K displays.
  const scale = Math.min(2, window.devicePixelRatio || 1, 1920 / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

// UMD bundles may arrive under .default or .default.default depending on Vite/CJS interop.
function unwrapModule<T>(mod: unknown, key: string): T {
  let cur = mod as Record<string, unknown> | undefined;
  for (let i = 0; i < 3 && cur && !(key in cur); i++) {
    cur = cur.default as Record<string, unknown> | undefined;
  }
  if (!cur || !(key in cur)) {
    throw new Error(`Butterchurn module shape not recognised (${key})`);
  }
  return cur as T;
}

/**
 * Lazy-loaded Butterchurn 2.6.7 (MIT, MilkDrop-in-WebGL2) audio-reactive visualiser
 * for the White Label booth.
 *
 * - Reuses AudioEngine's single AudioContext + MediaElementAudioSourceNode + GainNode tap.
 * - Never creates its own AudioContext or calls createMediaElementSource.
 * - Loads precompiled local presets from `butterchurn-presets@2.4.7` (MIT, zero CDN, zero runtime `new Function`).
 * - Verifies reduced-motion, WebGL2, WebAudio, same-origin whitelist, and redirect/CORS
 *   eligibility BEFORE attaching MediaElementAudioSourceNode so CORS-ineligible audio is never muted.
 */
export default function BoothVisualizer({
  set,
  isPlaying,
  pos,
  duration,
  currentTrackLabel,
  onTogglePlay,
  onSeekDelta,
  onClose,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const fullscreenRef = useRef<HTMLButtonElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const chromeTimer = useRef<number | undefined>(undefined);
  const chromeFocusFrame = useRef<number | undefined>(undefined);

  const [vizState, setVizState] = useState<VizState>(() => (prefersReducedMotion() ? 'reduced-motion' : 'checking'));
  const [ineligibleReason, setIneligibleReason] = useState<VizIneligibleReason | null>(() =>
    prefersReducedMotion() ? 'reduced-motion' : null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [screenMode, setScreenMode] = useState<'normal' | 'native' | 'viewport'>('normal');
  const [chromeVisible, setChromeVisible] = useState(false);
  const [rotationSeconds, setRotationSeconds] = useState(() => {
    try { return parseRotationSeconds(localStorage.getItem(ROTATION_STORAGE_KEY)); }
    catch { return 0 as const; }
  });
  const [visualOn, setVisualOn] = useState(true);
  const [presetIndex, setPresetIndex] = useState(0);
  const [presetNames, setPresetNames] = useState<readonly string[]>([]);
  const [telemetry, setTelemetry] = useState({ rms: 0, vizLevel: 0, frames: 0 });
  const [retryTick, setRetryTick] = useState(0);

  const vizRef = useRef<ButterchurnViz | null>(null);
  const presetsRef = useRef<Readonly<Record<string, Record<string, unknown>>>>({});
  const presetNamesRef = useRef<readonly string[]>([]);
  const tapRef = useRef<AudioNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const beatAudioRef = useRef<{ node: AnalyserNode; spectrum: Float32Array<ArrayBuffer>; binHz: number } | null>(null);
  const presetIndexRef = useRef(0);
  const rotation = useRef(createPresetRotation()).current;
  const rotationSecondsRef = useRef(rotationSeconds);
  const lastBeatSample = useRef(-Infinity);
  const rafRef = useRef<number>(0);
  const framesRef = useRef(0);
  const rmsRef = useRef(0);
  const vizLevelRef = useRef(0);
  const silentSinceRef = useRef<number | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const visualOnRef = useRef(visualOn);
  const vizStateRef = useRef<VizState>(vizState);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (!isPlaying) rotation.suspend();
  }, [isPlaying, rotation]);
  useEffect(() => {
    visualOnRef.current = visualOn;
    if (!visualOn) rotation.suspend();
  }, [visualOn, rotation]);
  useEffect(() => {
    rotationSecondsRef.current = rotationSeconds;
    rotation.reset();
    try { localStorage.setItem(ROTATION_STORAGE_KEY, String(rotationSeconds)); } catch { /* Optional preference. */ }
  }, [rotationSeconds, rotation]);
  useEffect(() => { vizStateRef.current = vizState; }, [vizState]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    const syncFullscreen = () => {
      if (document.fullscreenElement === root) setScreenMode('native');
      else setScreenMode(mode => mode === 'native' ? 'normal' : mode);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const armChromeTimer = useCallback(() => {
    window.clearTimeout(chromeTimer.current);
    const hide = () => {
      const focused = document.activeElement;
      const root = rootRef.current;
      // Do not hide a focused keyboard control or an open native picker.
      if (focused && root?.contains(focused) && focused !== surfaceRef.current
          && (focused.matches(':focus-visible') || focused.tagName === 'SELECT')) {
        chromeTimer.current = window.setTimeout(hide, CHROME_IDLE_MS);
        return;
      }
      if (focused && root?.contains(focused)) surfaceRef.current?.focus({ preventScroll: true });
      setChromeVisible(false);
    };
    chromeTimer.current = window.setTimeout(hide, CHROME_IDLE_MS);
  }, []);

  useEffect(() => {
    setChromeVisible(false);
    if (screenMode !== 'normal') surfaceRef.current?.focus({ preventScroll: true });
    else if (document.activeElement === document.body) fullscreenRef.current?.focus({ preventScroll: true });
    return () => {
      window.clearTimeout(chromeTimer.current);
      if (chromeFocusFrame.current !== undefined) cancelAnimationFrame(chromeFocusFrame.current);
    };
  }, [screenMode]);

  const toggleFullscreen = async () => {
    const root = rootRef.current;
    if (!root) return;
    if (document.fullscreenElement === root) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (screenMode === 'viewport') {
      setScreenMode('normal');
      return;
    }
    if (document.fullscreenEnabled && root.requestFullscreen) {
      try {
        await root.requestFullscreen();
        return;
      } catch {
        // Embedded browsers and some mobile browsers disallow element fullscreen.
      }
    }
    if (root.isConnected) setScreenMode('viewport');
  };

  const syncDomTelemetry = useCallback((frames: number, rms: number, vizLevel: number) => {
    const el = rootRef.current;
    if (!el) return;
    el.dataset.frames = String(frames);
    el.dataset.rms = rms.toFixed(4);
    el.dataset.vizLevel = vizLevel.toFixed(2);
  }, []);

  const detachRenderer = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const viz = vizRef.current;
    const tap = tapRef.current;
    vizRef.current = null;
    tapRef.current = null;
    analyserRef.current = null;
    const beatAudio = beatAudioRef.current;
    beatAudioRef.current = null;
    if (beatAudio && tap) {
      try { tap.disconnect(beatAudio.node); } catch { /* Already detached. */ }
    }
    rotation.reset();
    lastBeatSample.current = -Infinity;
    if (viz && tap) {
      try {
        viz.disconnectAudio(tap);
      } catch {
        // Disconnect only the visualiser tap; source -> destination stays untouched.
      }
    }
  }, [rotation]);

  const selectPreset = useCallback((nextIdx: number, blendSec = 1.2) => {
    const names = presetNamesRef.current;
    const viz = vizRef.current;
    if (!viz || !names.length) return;
    const wrapped = ((nextIdx % names.length) + names.length) % names.length;
    const name = names[wrapped];
    const preset = presetsRef.current[name];
    if (!preset) return;
    try {
      viz.loadPreset(preset, blendSec);
      presetIndexRef.current = wrapped;
      setPresetIndex(wrapped);
      rotation.reset();
    } catch {
      detachRenderer();
      setErrorMessage('Could not load visualiser preset. Audio playback is unaffected.');
      setVizState('error');
    }
  }, [detachRenderer, rotation]);

  const stepFrame = useCallback(function loop() {
    rafRef.current = 0;
    const viz = vizRef.current;
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!viz || !canvas || !analyser || !visualOnRef.current) return;

    const ctxState = AudioEngine.getAudioContextState();
    if (ctxState === 'suspended') {
      rotation.suspend();
      if (vizStateRef.current !== 'suspended') setVizState('suspended');
      rafRef.current = requestAnimationFrame(loop);
      return;
    }

    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      sumSq += buf[i] * buf[i];
    }
    const rms = Math.sqrt(sumSq / buf.length);

    const [w, h] = rendererSize(canvas);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      try {
        viz.setRendererSize(w, h);
      } catch {
        // Handled below if render fails
      }
    }

    try {
      viz.render();
    } catch {
      detachRenderer();
      setErrorMessage('WebGL2 renderer stopped unexpectedly. Audio playback is unaffected.');
      setVizState('error');
      return;
    }

    framesRef.current += 1;
    let vizLevel = 0;
    const tb = viz.audio?.timeByteArray;
    if (tb?.length) {
      let dev = 0;
      for (let i = 0; i < tb.length; i++) dev += Math.abs(tb[i] - 128);
      vizLevel = dev / tb.length;
    }
    rmsRef.current = rms;
    vizLevelRef.current = vizLevel;
    syncDomTelemetry(framesRef.current, rms, vizLevel);

    const now = performance.now();
    if (!isPlayingRef.current) {
      silentSinceRef.current = null;
      if (vizStateRef.current !== 'paused') setVizState('paused');
    } else if (rms > 0.002 || vizLevel > 0.5) {
      silentSinceRef.current = null;
      if (vizStateRef.current !== 'active') setVizState('active');
    } else {
      if (silentSinceRef.current === null) silentSinceRef.current = now;
      if (now - silentSinceRef.current >= SILENCE_GRACE_MS && vizStateRef.current !== 'silent') {
        setVizState('silent');
      }
    }

    const beatAudio = beatAudioRef.current;
    const interval = rotationSecondsRef.current;
    if (!interval || !isPlayingRef.current || rms <= 0.002 || document.hidden) {
      rotation.suspend();
    } else if (beatAudio && now - lastBeatSample.current >= 28) {
      lastBeatSample.current = now;
      beatAudio.node.getFloatFrequencyData(beatAudio.spectrum);
      const trigger = rotation.sample(now, bassEnergy(beatAudio.spectrum, beatAudio.binHz), interval);
      if (trigger) {
        selectPreset(presetIndexRef.current + 1, trigger === 'beat' ? 0.35 : 1.2);
        // Keep this separate from timing/state so integration tests can verify the actual trigger.
        if (rootRef.current) rootRef.current.dataset.rotationTrigger = trigger;
        if (!vizRef.current) return;
      }
    }

    if (framesRef.current === 1 || framesRef.current % 6 === 0) {
      setTelemetry({ rms, vizLevel, frames: framesRef.current });
    }

    rafRef.current = requestAnimationFrame(loop);
  }, [detachRenderer, rotation, selectPreset, syncDomTelemetry]);

  // Start / stop render loop when visualOn toggles without touching the audio graph.
  useEffect(() => {
    if (!vizRef.current) return;
    if (visualOn && !rafRef.current) {
      rafRef.current = requestAnimationFrame(stepFrame);
    } else if (!visualOn && rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, [visualOn, stepFrame]);

  // Main lifecycle: verify eligibility BEFORE calling AudioEngine.ensureAudioContext().
  useEffect(() => {
    const ac = new AbortController();
    let alive = true;
    const canvas = canvasRef.current;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      if (!alive) return;
      detachRenderer();
      setErrorMessage('Graphics context lost. Audio playback is unaffected.');
      setVizState('error');
    };
    canvas?.addEventListener('webglcontextlost', onContextLost);

    async function init() {
      setErrorMessage(null);
      setIneligibleReason(null);
      framesRef.current = 0;
      rmsRef.current = 0;
      vizLevelRef.current = 0;
      silentSinceRef.current = null;
      syncDomTelemetry(0, 0, 0);

      // Gate 1: Reduced motion — never attach WebAudio or WebGL2.
      if (prefersReducedMotion()) {
        setIneligibleReason('reduced-motion');
        setVizState('reduced-motion');
        return;
      }

      // Gate 2: WebAudio + WebGL2 capability checks BEFORE attaching MediaElementAudioSourceNode.
      if (!hasWebAudioSupport()) {
        setIneligibleReason('no-webaudio');
        setVizState('unsupported');
        return;
      }
      if (!hasWebGL2Support()) {
        setIneligibleReason('no-webgl2');
        setVizState('unsupported');
        return;
      }

      // Gate 3: Confirm active audio element & same-origin / verified redirect / CORS contract
      // BEFORE createMediaElementSource can ever hijack the <audio> element.
      const audio = AudioEngine.getAudioElement();
      const mediaUrl = audio?.currentSrc || audio?.src || '';
      if (!audio || !mediaUrl) {
        setIneligibleReason('no-audio');
        setVizState('unsupported');
        return;
      }

      setVizState('checking');
      const cors = await verifyAudioCorsContract({
        mediaUrl,
        serverBaseUrl: getServerUrl(),
        pageOrigin: window.location.origin,
        crossOriginAttr: audio.crossOrigin,
        signal: ac.signal,
      });
      if (!alive || ac.signal.aborted) return;
      if (!cors.eligible) {
        setIneligibleReason(cors.reason ?? 'cors-blocked');
        setVizState('unsupported');
        return;
      }

      // Gate 4: Lazy-load pinned local Butterchurn + precompiled presets (zero CDN, zero runtime eval)
      // BEFORE attaching MediaElementAudioSourceNode so a chunk load failure never touches audio.
      let bcMod: unknown;
      let presetPack: { PRESET_NAMES: readonly string[]; PRESETS: Readonly<Record<string, Record<string, unknown>>> };
      try {
        [bcMod, presetPack] = await Promise.all([
          import('butterchurn'),
          import('virtual:wl-butterchurn-presets'),
        ]);
      } catch {
        if (!alive) return;
        setErrorMessage('Could not load the Butterchurn visualiser module. Audio playback is unaffected.');
        setVizState('error');
        return;
      }
      if (!alive || ac.signal.aborted) return;

      const currentCanvas = canvasRef.current;
      if (!currentCanvas) return;

      // Gate 5: Attach or reuse AudioEngine's single graph (never creates a second AudioContext/source).
      if (!AudioEngine.ensureAudioContext()) {
        setIneligibleReason('no-webaudio');
        setVizState('unsupported');
        return;
      }
      const graph = AudioEngine.getVisualizationGraph();
      if (!graph) {
        setIneligibleReason('no-webaudio');
        setVizState('unsupported');
        return;
      }

      const ctxState = await AudioEngine.resumeAudioContext();
      if (!alive || ac.signal.aborted) return;

      try {
        const butterchurn = unwrapModule<ButterchurnModule>(bcMod, 'createVisualizer');
        const names = presetPack.PRESET_NAMES;
        const presets = presetPack.PRESETS;
        if (!names.length) throw new Error('No Butterchurn presets available');

        const [w, h] = rendererSize(currentCanvas);
        currentCanvas.width = w;
        currentCanvas.height = h;

        const viz = butterchurn.createVisualizer(graph.context, currentCanvas, {
          width: w,
          height: h,
          pixelRatio: 1,
          textureRatio: 1,
        });
        viz.connectAudio(graph.tap);
        viz.loadPreset(presets[names[0]], 0.0);

        vizRef.current = viz;
        tapRef.current = graph.tap;
        analyserRef.current = graph.analyser;
        const beatNode = graph.context.createAnalyser();
        beatNode.fftSize = 2048;
        beatNode.smoothingTimeConstant = 0.18;
        // A read-only side tap. Never route it to speakers or disconnect the playback graph.
        graph.tap.connect(beatNode);
        beatAudioRef.current = {
          node: beatNode,
          spectrum: new Float32Array(beatNode.frequencyBinCount),
          binHz: graph.context.sampleRate / beatNode.fftSize,
        };
        presetsRef.current = presets;
        presetNamesRef.current = names;
        setPresetNames(names);
        presetIndexRef.current = 0;
        setPresetIndex(0);
        silentSinceRef.current = performance.now();

        if (ctxState === 'suspended') {
          setVizState('suspended');
        } else {
          setVizState(isPlayingRef.current ? 'silent' : 'paused');
        }

        if (visualOnRef.current) {
          rafRef.current = requestAnimationFrame(stepFrame);
        }
      } catch {
        if (!alive) return;
        detachRenderer();
        setErrorMessage('Could not initialise Butterchurn WebGL2 renderer. Audio playback is unaffected.');
        setVizState('error');
      }
    }

    void init();

    return () => {
      alive = false;
      ac.abort();
      canvas?.removeEventListener('webglcontextlost', onContextLost);
      detachRenderer();
      if (canvas) {
        try {
          const gl = canvas.getContext('webgl2');
          gl?.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // Optional WebGL context teardown
        }
      }
    };
  }, [retryTick, detachRenderer, stepFrame, syncDomTelemetry]);

  // If the user opened the visualiser before a set had loaded an audio src, re-check once a set plays.
  useEffect(() => {
    if (vizState === 'unsupported' && ineligibleReason === 'no-audio' && isPlaying) {
      setRetryTick(n => n + 1);
    }
  }, [vizState, ineligibleReason, isPlaying, set.id, set.songId]);

  const handleResumeContext = useCallback(async () => {
    const next = await AudioEngine.resumeAudioContext();
    if (next === 'running') {
      setVizState(isPlayingRef.current ? 'silent' : 'paused');
      if (vizRef.current && visualOnRef.current && !rafRef.current) {
        rafRef.current = requestAnimationFrame(stepFrame);
      }
    }
  }, [stepFrame]);

  const activePreset = presetNames[presetIndex] ?? '';
  const hasActiveRenderer = Boolean(presetNames.length && vizState !== 'unsupported' && vizState !== 'reduced-motion' && vizState !== 'error');

  const noticeText =
    vizState === 'reduced-motion'
      ? describeIneligibleReason('reduced-motion')
      : vizState === 'unsupported'
        ? describeIneligibleReason(ineligibleReason ?? 'cors-blocked')
        : vizState === 'suspended'
          ? 'Browser suspended Web Audio — tap Resume visualiser to activate audio output and visuals.'
          : vizState === 'error'
            ? (errorMessage || 'Visualiser unavailable. Audio playback is unaffected.')
            : null;

  const isFullscreen = screenMode !== 'normal';
  const showChrome = !isFullscreen || chromeVisible || !visualOn || Boolean(noticeText);
  const statusText = (() => {
    if (!visualOn && hasActiveRenderer) return 'VISUAL OFF · AUDIO PLAYING';
    switch (vizState) {
      case 'checking':
        return 'VERIFYING STREAM & LOADING BUTTERCHURN…';
      case 'reduced-motion':
        return 'REDUCED MOTION · VISUALISER PAUSED';
      case 'unsupported':
        return 'VISUALISER UNAVAILABLE · DIRECT AUDIO ACTIVE';
      case 'suspended':
        return 'WEB AUDIO SUSPENDED · TAP RESUME';
      case 'paused':
        return 'PAUSED · SILENT';
      case 'active':
        return `LIVE AUDIO · RMS ${telemetry.rms.toFixed(3)} · VIZ ${telemetry.vizLevel.toFixed(1)}`;
      case 'silent':
        return 'NO SIGNAL · SILENT OR PLATFORM-RESTRICTED';
      case 'error':
        return 'RENDERER ERROR · AUDIO UNAFFECTED';
    }
  })();

  return (
    <div
      ref={rootRef}
      className="viz-overlay"
      data-screen-mode={screenMode}
      data-controls={showChrome ? 'visible' : 'hidden'}
      onFocus={event => {
        if (isFullscreen && event.target !== (surfaceRef.current as HTMLElement | null)) armChromeTimer();
      }}
      onClick={event => {
        if (isFullscreen && event.target !== (surfaceRef.current as HTMLElement | null)) armChromeTimer();
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && screenMode !== 'normal') {
          // Don't also close the Booth's visualiser when leaving fullscreen.
          event.stopPropagation();
          if (screenMode === 'viewport') setScreenMode('normal');
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Butterchurn visualiser: ${set.artist}`}
      data-testid="wl-booth-viz"
      data-renderer="butterchurn"
      data-state={vizState}
      data-preset={activePreset}
      data-visual-on={String(visualOn)}
      data-ineligible-reason={ineligibleReason ?? ''}
      data-frames={String(telemetry.frames)}
      data-rms={telemetry.rms.toFixed(4)}
      data-viz-level={telemetry.vizLevel.toFixed(2)}
    >
      <div className="viz-head">
        <div className="viz-meta">
          <div className="k">
            {activePreset ? `BUTTERCHURN · PRESET ${presetIndex + 1}/${presetNames.length}` : 'BUTTERCHURN · WEBGL2'}
          </div>
          <div className="v">{activePreset || currentTrackLabel || `${set.artist} – ${set.title}`}</div>
        </div>
        {(hasActiveRenderer || screenMode !== 'normal') && (
          <button type="button" ref={fullscreenRef} className="viz-chip viz-fullscreen" onClick={() => void toggleFullscreen()}>
            {screenMode === 'normal' ? 'Fullscreen' : 'Exit fullscreen'}
          </button>
        )}
        <button type="button" ref={closeRef} className="iconbtn" aria-label="Close visualiser" onClick={onClose}>
          <IconX />
        </button>
      </div>

      {hasActiveRenderer && (
        <div className="viz-bar">
          <button
            type="button"
            className="viz-chip"
            aria-label="Previous preset"
            onClick={() => selectPreset(presetIndex - 1)}
          >
            <IconBack width={14} height={14} /> Prev
          </button>
          <button
            type="button"
            className="viz-chip"
            aria-label="Next preset"
            onClick={() => selectPreset(presetIndex + 1)}
          >
            Next <IconFwd width={14} height={14} />
          </button>
          <button
            type="button"
            className={`viz-chip ${visualOn ? 'on' : ''}`}
            aria-label={visualOn ? 'Turn visualisation off' : 'Turn visualisation on'}
            aria-pressed={visualOn}
            onClick={() => setVisualOn(v => !v)}
          >
            {visualOn ? 'Visual off' : 'Visual on'}
          </button>
          <select className="viz-chip viz-preset-select" aria-label="Visualisation preset" value={presetIndex}
            onChange={event => selectPreset(Number(event.target.value))}>
            {presetNames.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
          <select className="viz-chip viz-rotation-select" aria-label="Auto-switch visuals" value={rotationSeconds}
            title="Wait for a beat after the selected interval"
            onChange={event => {
              setRotationSeconds(parseRotationSeconds(event.target.value));
              if (!event.target.matches(':focus-visible')) event.target.blur();
            }}>
            <option value="0">Auto: off</option>
            {AUTO_ROTATION_SECONDS.map(seconds => <option key={seconds} value={seconds}>Auto: {seconds} s</option>)}
          </select>
        </div>
      )}

      <div className="viz-stage">
        <canvas
          ref={canvasRef}
          className="viz-canvas"
          data-testid="wl-viz-canvas"
          style={{ visibility: visualOn && hasActiveRenderer ? 'visible' : 'hidden' }}
          aria-hidden="true"
        />
        {isFullscreen && !noticeText && visualOn && (
          <button type="button" ref={surfaceRef} className="viz-surface"
            aria-label={showChrome ? 'Hide visualiser controls' : 'Show visualiser controls'}
            aria-expanded={showChrome}
            onClick={event => {
              if (chromeVisible) {
                window.clearTimeout(chromeTimer.current);
                setChromeVisible(false);
                return;
              }
              setChromeVisible(true);
              armChromeTimer();
              if (event.detail === 0) {
                chromeFocusFrame.current = requestAnimationFrame(() => fullscreenRef.current?.focus());
              }
            }}
          />
        )}
        {noticeText && (
          <div className="viz-notice" role={vizState === 'error' ? 'alert' : 'status'} data-testid="wl-viz-notice">
            <p>{noticeText}</p>
            {vizState === 'suspended' && (
              <button type="button" className="btn-ink" onClick={() => void handleResumeContext()}>
                Resume visualiser
              </button>
            )}
            {vizState === 'error' && (
              <button type="button" className="btn-ink" onClick={() => setRetryTick(n => n + 1)}>
                Retry visualiser
              </button>
            )}
          </div>
        )}
      </div>

      <div className="viz-status" role="status" aria-live="polite" data-testid="wl-viz-status">
        <span>{statusText}</span>
        <span className="viz-time">{formatDeckTime(pos)} / {formatDeckTime(duration)}</span>
      </div>

      <div className="viz-controls">
        <button
          type="button"
          className="sk"
          aria-label={`Back ${BOOTH_SKIP_BACK_SEC} seconds`}
          onClick={() => onSeekDelta(-BOOTH_SKIP_BACK_SEC)}
        >
          −{BOOTH_SKIP_BACK_SEC}
        </button>
        <button
          type="button"
          className="pp"
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={onTogglePlay}
        >
          {isPlaying ? <IconPause /> : <IconPlay />}
        </button>
        <button
          type="button"
          className="sk"
          aria-label={`Forward ${BOOTH_SKIP_FWD_SEC} seconds`}
          onClick={() => onSeekDelta(BOOTH_SKIP_FWD_SEC)}
        >
          +{BOOTH_SKIP_FWD_SEC}
        </button>
      </div>
    </div>
  );
}
