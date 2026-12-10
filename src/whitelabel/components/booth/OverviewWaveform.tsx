import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  FINE_EXIT_PX, FINE_TRIGGER_PX, FINE_WINDOW_SEC, fineScrubWindow, synthesizeWaveform, waveformTimeAt, type TrackSpan,
} from '../../lib/boothLogic';
import { formatDeckTime } from '../../lib/wlLogic';

interface Props {
  seed: string;
  duration: number;
  spans: TrackSpan[];
  pos: number;
  /** Compact strip at the top of the tracklist sheet: display only. */
  mini?: boolean;
  onSeek?: (t: number) => void;
  describe?: (t: number) => string;
}

interface Drag { id: number; y0: number; t: number; fine: boolean; center: number; x: number }

/**
 * HANDOFF §5.3 overview waveform. The 3-band envelope is SYNTHESISED from the tracklist
 * (no real band data exists — HANDOFF §6 gap 1). Tap/drag shows a tooltip and a ghost line,
 * release seeks; dragging ≥ 28 px upward zooms into a 3-minute fine-scrub window.
 */
export function OverviewWaveform({ seed, duration, spans, pos, mini = false, onSeek, describe }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [width, setWidth] = useState(0);
  const wave = useMemo(() => synthesizeWaveform(seed, duration, spans, 360), [seed, duration, spans]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const view = drag?.fine ? fineScrubWindow(drag.center, duration) : ([0, duration] as [number, number]);

  useEffect(() => {
    const cv = canvasRef.current;
    const box = boxRef.current;
    if (!cv || !box || !width) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = width, H = box.clientHeight || (mini ? 42 : 64);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    if (!g) return;
    const css = getComputedStyle(cv);
    const col = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const low = col('--wl-wave-low', '#3A5BFF'), mid = col('--wl-wave-mid', '#FF3D7F'), high = col('--wl-wave-high', '#FFF0C8');
    const yellow = col('--wl-yellow', '#FFD23F');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [from, to] = view;
    const span = Math.max(1, to - from);
    const X = (t: number) => ((t - from) / span) * W;
    g.fillStyle = '#070707'; g.fillRect(0, 0, W, H);
    // hatched ID zones
    spans.forEach(s => {
      if (!s.isId) return;
      const a = X(s.start), b = X(s.end);
      if (b < 0 || a > W) return;
      g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(a, 0, b - a, H);
      g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1;
      for (let k = a - H; k < b; k += 6) { g.beginPath(); g.moveTo(Math.max(a, k), H - Math.max(0, a - k)); g.lineTo(Math.min(b, k + H), Math.max(0, k + H - b)); g.stroke(); }
    });
    const mid0 = (H - (mini ? 0 : 5)) / 2, amp = mid0 - 1;
    const n = wave.low.length;
    for (let x = 0; x < W; x++) {
      const t = from + ((x + 0.5) / W) * span;
      if (t < 0 || t > duration) continue;
      const b = Math.min(n - 1, Math.floor((t / duration) * n));
      g.globalAlpha = t <= pos ? 1 : 0.38;
      let h = Math.max(wave.low[b], wave.mid[b] * 0.8) * amp; g.fillStyle = low; g.fillRect(x, mid0 - h, 1, h * 2);
      h = wave.mid[b] * amp * 0.62; g.fillStyle = mid; g.fillRect(x, mid0 - h, 1, h * 2);
      h = wave.high[b] * amp * 0.3; g.fillStyle = high; g.globalAlpha *= 0.95; g.fillRect(x, mid0 - h, 1, h * 2);
    }
    g.globalAlpha = 1;
    // mix zones (bottom, yellow) and track borders (white ticks)
    spans.forEach(s => {
      const a = X(s.start);
      if (a < -2 || a > W + 2) return;
      if (s.mix && !mini) { const m = X(s.start - s.mix); g.globalAlpha = 0.55; g.fillStyle = yellow; g.fillRect(m, H - 4, a - m, 3); g.globalAlpha = 1; }
      g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(Math.round(a), 0, 1, mini ? H : 5);
    });
    // playhead
    const hx = X(pos);
    g.fillStyle = '#fff'; g.fillRect(hx - 1, 0, 2, H);
    g.beginPath(); g.moveTo(hx - 5, 0); g.lineTo(hx + 5, 0); g.lineTo(hx, 6); g.fill();
    if (drag) { g.fillStyle = yellow; g.fillRect(X(drag.t) - 1, 0, 2, H); }
  }, [wave, spans, pos, duration, width, mini, drag, view[0], view[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  const timeAt = (clientX: number, d: Drag | null) => {
    const r = boxRef.current!.getBoundingClientRect();
    const [from, to] = d?.fine ? fineScrubWindow(d.center, duration) : [0, duration];
    return waveformTimeAt(clientX - r.left, r.width, from, to);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (mini || !onSeek) return;
    const t = timeAt(e.clientX, null);
    setDrag({ id: e.pointerId, y0: e.clientY, t, fine: false, center: t, x: e.clientX - boxRef.current!.getBoundingClientRect().left });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || drag.id !== e.pointerId) return;
    let { fine, center } = drag;
    const up = drag.y0 - e.clientY;
    if (!fine && up > FINE_TRIGGER_PX) { fine = true; center = drag.t; navigator.vibrate?.(12); }
    else if (fine && up < FINE_EXIT_PX) fine = false;
    const next = { ...drag, fine, center };
    next.t = timeAt(e.clientX, next);
    next.x = e.clientX - boxRef.current!.getBoundingClientRect().left;
    setDrag(next);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!drag || drag.id !== e.pointerId) return;
    const t = drag.t;
    setDrag(null);
    if (!cancelled) onSeek?.(t);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    const step: Record<string, number> = { ArrowLeft: -10, ArrowRight: 10, ArrowDown: -10, ArrowUp: 10, PageDown: -60, PageUp: 60 };
    if (e.key in step) { e.preventDefault(); onSeek(pos + step[e.key]); }
    else if (e.key === 'Home') { e.preventDefault(); onSeek(0); }
    else if (e.key === 'End') { e.preventDefault(); onSeek(duration - 1); }
  };

  const tipX = drag ? (drag.fine ? drag.x : (drag.t / Math.max(1, duration)) * width) : 0;
  const describeT = (t: number) => describe?.(t) ?? '';
  if (mini) {
    return <div className="mw" ref={boxRef} aria-hidden="true"><canvas ref={canvasRef} /></div>;
  }
  return (
    <div className="ovw" ref={boxRef} data-testid="wl-overview"
      role="slider" tabIndex={0} aria-label="Set position (synthesised overview waveform)"
      aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(pos)}
      aria-valuetext={`${formatDeckTime(pos)} of ${formatDeckTime(duration)}${describeT(pos) ? ` · ${describeT(pos)}` : ''}`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={e => onPointerUp(e, false)} onPointerCancel={e => onPointerUp(e, true)} onKeyDown={onKeyDown}>
      <canvas ref={canvasRef} />
      <div className={`tip ${drag ? 'on' : ''}`} data-testid="wl-overview-tip" style={{ left: Math.max(60, Math.min(width - 60, tipX)) }}>
        {drag && `${drag.fine ? 'FINE · ' : ''}${formatDeckTime(drag.t)}${describeT(drag.t) ? ` · ${describeT(drag.t)}` : ''}`}
      </div>
      <span className="synth" aria-hidden="true" title={`Envelope synthesised from the tracklist; fine scrub window ${FINE_WINDOW_SEC / 60} min`}>SYNTH</span>
    </div>
  );
}
