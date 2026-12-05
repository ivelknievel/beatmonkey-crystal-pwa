/**
 * SYNTHETIC DEMO ONLY — Butterchurn (MilkDrop-in-WebGL) visualiser proof.
 *
 * Imported exclusively by vite.wl-demo.config.ts (it prepends the import to
 * whitelabel/main.tsx and rewires the booth "Visualiser" placeholder to dispatch
 * `wl-demo-visualizer`). Neither the production PWA nor the /wl-dev/ build imports this.
 *
 * Audio path: the shared player's own <audio> element (AudioEngine) → one
 * MediaElementAudioSourceNode → {destination (still audible), analyser (signal
 * proof), Butterchurn}. Butterchurn and its presets are lazy-loaded on first open.
 */
import { AudioEngine } from '../../engine/AudioEngine';

const PRESET_NAMES = [
  'Geiss - Thumb Drum',
  'Flexi - mindblob mix',
  'martin - angel flight',
  'Eo.S. + Phat - cubetrace - v2',
  '_Geiss - Desert Rose 2',
];

type Viz = { connectAudio(n: AudioNode): void; loadPreset(p: unknown, blend: number): void; setRendererSize(w: number, h: number): void; render(): void; audio?: { timeByteArray?: Uint8Array } };
export type WlVizStatus = { open: boolean; running: boolean; preset: string; presets: string[]; frames: number; rms: number; peak: number; vizLevel: number; error: string | null };

const status: WlVizStatus = { open: false, running: false, preset: '', presets: [], frames: 0, rms: 0, peak: 0, vizLevel: 0, error: null };
(window as unknown as { __wlViz: WlVizStatus }).__wlViz = status;

let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let viz: Viz | null = null;
let presets: Record<string, unknown> = {};
let index = 0;
let raf = 0;
let root: HTMLDivElement | null = null;
let canvas: HTMLCanvasElement | null = null;
let meter: HTMLSpanElement | null = null;
let label: HTMLSpanElement | null = null;
let toggle: HTMLButtonElement | null = null;
let lastFocus: Element | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag); n.style.cssText = css; if (text) n.textContent = text; return n;
}

function button(text: string, aria: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'background:#222;color:#fff;border:1px solid #555;border-radius:8px;padding:8px 10px;font:600 12px sans-serif;min-height:40px', text);
  b.type = 'button'; b.setAttribute('aria-label', aria); b.addEventListener('click', onClick); return b;
}

function build(): void {
  root = el('div', 'position:fixed;inset:0;z-index:2147483600;background:#000;display:flex;flex-direction:column;color:#fff;font:12px sans-serif');
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Butterchurn visualiser (synthetic demo)');
  root.dataset.testid = 'wl-demo-viz';
  const head = el('div', 'display:flex;gap:8px;align-items:center;padding:8px;flex-wrap:wrap;background:#111');
  label = el('span', 'flex:1 1 160px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700');
  label.setAttribute('aria-live', 'polite');
  meter = el('span', 'font:11px monospace;color:#9f9');
  meter.dataset.testid = 'wl-demo-viz-signal';
  toggle = button('Visual off', 'Turn visualisation off', () => setRunning(!status.running));
  head.append(label, meter,
    button('◀', 'Previous preset', () => loadPreset(index - 1)),
    button('▶', 'Next preset', () => loadPreset(index + 1)),
    button('Play/Pause', 'Play or pause audio', () => AudioEngine.togglePlay()),
    toggle,
    button('✕', 'Close visualiser', close));
  canvas = el('canvas', 'flex:1;width:100%;min-height:0;display:block');
  const note = el('p', 'margin:0;padding:6px 8px 20px;background:#ffdf00;color:#111;font:bold 10px sans-serif',
    'BUTTERCHURN PROOF · synthetic test audio · Chromium-verified only · not projectM, not tested on a real Android/iPhone device');
  root.append(head, canvas, note);
  root.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  document.body.append(root);
}

function size(): void {
  if (!canvas || !viz) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; viz.setRendererSize(w, h); }
}

function loadPreset(i: number): void {
  if (!viz || !status.presets.length) return;
  index = (i + status.presets.length) % status.presets.length;
  status.preset = status.presets[index];
  viz.loadPreset(presets[status.preset], 1.5);
  if (label) label.textContent = `Preset ${index + 1}/${status.presets.length}: ${status.preset}`;
}

const buf = new Float32Array(1024);
function frame(): void {
  raf = 0;
  if (!status.running || !viz || !analyser) return;
  analyser.getFloatTimeDomainData(buf);
  let sum = 0, peak = 0;
  for (const v of buf) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
  status.rms = Math.sqrt(sum / buf.length); status.peak = peak;
  size(); viz.render(); status.frames++;
  // Butterchurn's own sampled waveform (what the presets actually consume): mean |deviation| from silence (128).
  const tb = viz.audio?.timeByteArray;
  if (tb?.length) { let d = 0; for (const v of tb) d += Math.abs(v - 128); status.vizLevel = d / tb.length; }
  if (meter && status.frames % 6 === 0) meter.textContent = `signal rms ${status.rms.toFixed(3)} · peak ${peak.toFixed(2)} · viz ${status.vizLevel.toFixed(1)} · ${status.rms > 0.005 ? 'AUDIO IN' : 'SILENT'}`;
  raf = requestAnimationFrame(frame);
}

function setRunning(on: boolean): void {
  status.running = on && status.open && !!viz;
  if (toggle) { toggle.textContent = status.running ? 'Visual off' : 'Visual on'; toggle.setAttribute('aria-label', status.running ? 'Turn visualisation off' : 'Turn visualisation on'); toggle.setAttribute('aria-pressed', String(status.running)); }
  if (canvas) canvas.style.visibility = status.running ? 'visible' : 'hidden';
  if (status.running && !raf) raf = requestAnimationFrame(frame);
  if (!status.running) { if (raf) cancelAnimationFrame(raf); raf = 0; if (meter) meter.textContent = 'visual off'; }
}

// The UMD bundles may arrive as module.default or module.default.default depending on interop.
function unwrap<T>(m: unknown, key: string): T {
  let x = m as Record<string, unknown> | undefined;
  for (let i = 0; i < 3 && x && !(key in x); i++) x = x.default as Record<string, unknown> | undefined;
  if (!x || !(key in x)) throw Error(`Butterchurn module shape not recognised (${key})`);
  return x as T;
}

let source: MediaElementAudioSourceNode | null = null;
async function ensureGraph(): Promise<void> {
  if (!ctx) {
    const audio = AudioEngine.getAudioElement();
    if (!audio) throw Error('Start a set first: no player audio element yet');
    ctx = new AudioContext();
    // A media element can only be captured once per page; the WL booth never opts into AudioEngine's own analyser.
    source = ctx.createMediaElementSource(audio);
    analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
    source.connect(ctx.destination); source.connect(analyser);
  }
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  if (viz) return;
  const [bcMod, packMod] = await Promise.all([import('butterchurn'), import('butterchurn-presets')]);
  const butterchurn = unwrap<{ createVisualizer(c: AudioContext, el: HTMLCanvasElement, o: object): Viz }>(bcMod, 'createVisualizer');
  const pack = unwrap<{ getPresets(): Record<string, unknown> }>(packMod, 'getPresets');
  presets = pack.getPresets();
  status.presets = PRESET_NAMES.filter(n => n in presets);
  if (status.presets.length < 3) status.presets = Object.keys(presets).slice(0, 5);
  viz = butterchurn.createVisualizer(ctx, canvas!, { width: 300, height: 300, pixelRatio: 1, textureRatio: 1 });
  viz.connectAudio(source!);
}

async function open(): Promise<void> {
  if (status.open) return;
  lastFocus = document.activeElement;
  status.open = true; status.error = null;
  if (!root) build();
  root!.style.display = 'flex';
  (root!.querySelector('button[aria-label="Close visualiser"]') as HTMLButtonElement).focus();
  try {
    await ensureGraph();
    if (!status.preset) loadPreset(0);
    setRunning(true);
  } catch (e) {
    status.error = e instanceof Error ? e.message : 'Visualiser unavailable';
    if (label) label.textContent = `Visualiser unavailable: ${status.error}`;
  }
}

function close(): void {
  setRunning(false);
  status.open = false; status.running = false;
  if (root) root.style.display = 'none';
  if (lastFocus instanceof HTMLElement) lastFocus.focus();
}

window.addEventListener('wl-demo-visualizer', () => { void open(); });
