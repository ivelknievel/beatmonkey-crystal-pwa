import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  BOOTH_SKIP_BACK_SEC, BOOTH_SKIP_FWD_SEC, DOUBLE_TAP_MS, LABEL_TAP_RADIUS, RECORD_DEG_PER_SEC,
  grooveRadius, jogTarget, normalizeAngleDelta, spanIndexAt, tonearmAngle, type TrackSpan,
} from '../../lib/boothLogic';
import { formatDeckTime } from '../../lib/wlLogic';
import { resolveVinylPlate } from '../../lib/vinylPlateAssets';
import { getBrowserVinylPlateCache } from '../../lib/vinylPlateCache';

const DESIGN = 300; // the rig is drawn at 300 px and scaled to the available square

interface Props {
  duration: number;
  pos: number;
  isPlaying: boolean;
  spans: TrackSpan[];
  labelBackground: string;
  catNo: string;
  setId: string;
  vinylColor: string;
  readPos: () => number;
  onJogPreview: (t: number | null) => void;
  onJogEnd: (target: number, from: number) => void;
  onSkip: (deltaSec: number) => void;
  onTogglePlay: () => void;
}

/** HANDOFF §5.2 turntable: track rings, current-track band, tone arm, jog wheel, double-tap skips. */
export function TurntablePlatter({ duration, pos, isPlaying, spans, labelBackground, catNo, setId, vinylColor, readPos, onJogPreview, onJogEnd, onSkip, onTogglePlay }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const angle = useRef(0);
  const jog = useRef<{ id: number; cx: number; cy: number; a0: number; acc: number; pos0: number; moved: boolean; side: 'l' | 'r'; dist: number; lastN: number } | null>(null);
  const tap = useRef<{ last: number; timer?: number }>({ last: 0 });
  const [size, setSize] = useState(240);
  const [jogView, setJogView] = useState<{ delta: number; t: number; n: number | null } | null>(null);
  const [flash, setFlash] = useState<{ side: 'l' | 'r'; text: string; key: number } | null>(null);
  const [plateReadyUrl, setPlateReadyUrl] = useState<string | null>(null);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;
  const plate = resolveVinylPlate(setId);
  const activePlateRef = useRef<{ setId: string; url: string | null }>({ setId, url: plate.url });
  activePlateRef.current = { setId, url: plate.url };

  // Android bounds the platter by the available square and 360dp; leave room for the outer rim.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setSize(Math.max(0, Math.min(el.clientHeight - 24, el.clientWidth - 36, 336)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 200°/s while playing; paused in place; follows the finger while jogging.
  useEffect(() => {
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playingRef.current && !jog.current?.moved) angle.current = (angle.current + dt * RECORD_DEG_PER_SEC) % 360;
      const rot = angle.current + (jog.current?.moved ? jog.current.acc : 0);
      if (recRef.current) recRef.current.style.transform = `rotate(${rot}deg)`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const shownPos = jogView ? jogView.t : pos;
  const currentIdx = spanIndexAt(spans, shownPos);

  // Record canvas (HANDOFF §5.2 / mockup drawRecord): plate texture (or solid fallback), grooves, current-track band, track rings, rim.
  useEffect(() => {
    const canvas = canvasRef.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    const W = 600, R = 300, rOut = R * 0.975, rIn = R * 0.36;
    const rad = (t: number) => grooveRadius(t, duration, rOut, rIn);
    const pink = getComputedStyle(canvas).getPropertyValue('--wl-pink').trim() || '#FF3D7F';

    const paint = (img: HTMLImageElement | null) => {
      g.clearRect(0, 0, W, W);
      g.save();
      g.beginPath();
      g.arc(R, R, R, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = vinylColor;
      g.fillRect(0, 0, W, W);
      if (img && img.complete && img.naturalWidth > 0) {
        g.drawImage(img, 0, 0, W, W);
      }
      g.restore();

      for (let r = rIn, k = 0; r < rOut; r += 4.5, k++) {
        g.strokeStyle = `rgba(255,255,255,${0.12 + (k % 3) * 0.025})`; g.lineWidth = 1.2;
        g.beginPath(); g.arc(R, R, r, 0, Math.PI * 2); g.stroke();
      }
      const cur = spans[currentIdx];
      if (cur) {
        g.save(); g.globalAlpha = 0.16; g.fillStyle = pink;
        g.beginPath(); g.arc(R, R, rad(cur.start), 0, Math.PI * 2); g.arc(R, R, rad(cur.end), 0, Math.PI * 2, true); g.fill();
        g.restore();
      }
      spans.forEach((s, i) => {
        if (i === 0) return;
        g.strokeStyle = s.isId ? 'rgba(255,233,168,.55)' : 'rgba(255,255,255,.28)';
        g.lineWidth = s.isId ? 3 : 2.2;
        g.beginPath(); g.arc(R, R, rad(s.start), 0, Math.PI * 2); g.stroke();
      });
      g.strokeStyle = '#000'; g.lineWidth = 6; g.beginPath(); g.arc(R, R, rOut, 0, Math.PI * 2); g.stroke();
    };

    const url = plate.url;
    if (!url) {
      setPlateReadyUrl(null);
      paint(null);
      return;
    }

    const cache = getBrowserVinylPlateCache();
    const ready = cache.getReady(url);
    if (ready) {
      setPlateReadyUrl(url);
      paint(ready);
      return;
    }

    setPlateReadyUrl(null);
    paint(null);
    let alive = true;
    const cancel = cache.request(url, (img) => {
      if (!alive || activePlateRef.current.setId !== setId || activePlateRef.current.url !== url) return;
      setPlateReadyUrl(url);
      paint(img);
    });
    return () => {
      alive = false;
      cancel();
    };
  }, [spans, currentIdx, duration, vinylColor, setId, plate.url]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const p0 = readPos();
    jog.current = {
      id: e.pointerId, cx, cy, a0: Math.atan2(e.clientY - cy, e.clientX - cx), acc: 0, pos0: p0, moved: false,
      side: e.clientX < cx ? 'l' : 'r', dist: Math.hypot(e.clientX - cx, e.clientY - cy) / (r.width / 2),
      lastN: spanIndexAt(spans, p0),
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const j = jog.current;
    if (!j || j.id !== e.pointerId) return;
    const a = Math.atan2(e.clientY - j.cy, e.clientX - j.cx);
    j.acc += normalizeAngleDelta(((a - j.a0) * 180) / Math.PI);
    j.a0 = a;
    if (Math.abs(j.acc) > 4) j.moved = true;
    if (!j.moved) return;
    const t = jogTarget(j.pos0, j.acc, duration);
    const idx = spanIndexAt(spans, t);
    if (idx !== j.lastN) { j.lastN = idx; navigator.vibrate?.(8); }
    setJogView({ delta: t - j.pos0, t, n: spans[idx]?.n ?? null });
    onJogPreview(t);
  };
  const finish = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const j = jog.current;
    if (!j || j.id !== e.pointerId) return;
    jog.current = null;
    if (j.moved) {
      angle.current = (angle.current + j.acc) % 360;
      setJogView(null);
      onJogPreview(null);
      if (!cancelled) onJogEnd(jogTarget(j.pos0, j.acc, duration), j.pos0);
      return;
    }
    if (cancelled) return;
    const now = performance.now();
    if (now - tap.current.last < DOUBLE_TAP_MS) {
      window.clearTimeout(tap.current.timer);
      tap.current.last = 0;
      const delta = j.side === 'l' ? -BOOTH_SKIP_BACK_SEC : BOOTH_SKIP_FWD_SEC;
      onSkip(delta);
      setFlash({ side: j.side, text: j.side === 'l' ? `−${BOOTH_SKIP_BACK_SEC}s` : `+${BOOTH_SKIP_FWD_SEC}s`, key: now });
      return;
    }
    tap.current.last = now;
    const centre = j.dist < LABEL_TAP_RADIUS;
    tap.current.timer = window.setTimeout(() => { if (centre) onTogglePlay(); }, DOUBLE_TAP_MS);
  };
  useEffect(() => () => window.clearTimeout(tap.current.timer), []);

  const armDeg = isPlaying || shownPos > 0 ? tonearmAngle(shownPos, duration) : -12;
  const k = size / DESIGN;
  return (
    <div className="platterwrap" ref={wrapRef}>
      <div className="platter-box" style={{ width: size, height: size }}>
        <div className="platter" style={{ transform: `scale(${k})` }}
          role="group" data-testid="wl-platter"
          aria-label="Turntable. Drag around the record to jog, one turn is about 30 seconds. Double-tap left for −15 s, right for +30 s. Tap the label to play or pause."
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={e => finish(e, false)} onPointerCancel={e => finish(e, true)}>
          <div className="base" aria-hidden="true" />
          <div className="rec" ref={recRef} data-vinyl-id={setId} data-vinyl-color={vinylColor} data-vinyl-plate={plate.plateId ?? 'neutral'} data-vinyl-plate-index={plate.index === null ? '' : String(plate.index)} data-vinyl-plate-loaded={plate.url && plateReadyUrl === plate.url ? '1' : '0'} aria-hidden="true">
            <canvas ref={canvasRef} width={600} height={600} />
            <div className="label" style={{ background: labelBackground }}><div className="ltxt">{catNo} · 33⅓</div></div>
          </div>
          <div className="strobe" aria-hidden="true" />
          <div className="spindle" aria-hidden="true" />
          <div className="tonearm" data-testid="wl-tonearm" data-angle={armDeg.toFixed(2)} style={{ transform: `rotate(${armDeg}deg)` }} aria-hidden="true">
            <div className="pivot" /><div className="arm" /><div className="head" />
          </div>
          <div className={`jogread ${jogView ? 'on' : ''}`} role="status" aria-live="off">
            {jogView && <>JOG {jogView.delta < 0 ? '−' : '+'}{formatDeckTime(Math.abs(jogView.delta))}<small>{formatDeckTime(jogView.t)}{jogView.n ? ` · T${jogView.n}` : ''}</small></>}
          </div>
          {flash && <div key={flash.key} className={`tapflash ${flash.side} go`} aria-hidden="true" onAnimationEnd={() => setFlash(null)}>{flash.text}</div>}
        </div>
      </div>
    </div>
  );
}
