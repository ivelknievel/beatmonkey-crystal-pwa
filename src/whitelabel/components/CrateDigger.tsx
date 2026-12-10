import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { crateSleeveTransform } from '../lib/wlLogic';
import type { WlSet } from '../data/library';
import { SleeveFace, useSleeveStyle } from './Sleeve';
import { IconDown, IconUp } from './icons';

interface CrateDiggerProps {
  sets: WlSet[];
  crateName: string;
  index: number;
  onIndexChange: (index: number) => void;
  onOpen: (set: WlSet) => void;
}

const DRAG_PX_PER_SLEEVE = 90;
const TAP_SLOP = 6;

function CrateSleeve({ set, d, front, onActivate }: { set: WlSet; d: number; front: boolean; onActivate: () => void }) {
  const style = useSleeveStyle(set);
  const t = crateSleeveTransform(d);
  const css = {
    transform: t.transform,
    opacity: t.opacity,
    zIndex: t.zIndex,
    filter: t.brightness < 1 ? `brightness(${t.brightness})` : undefined,
    visibility: t.opacity <= 0.01 ? 'hidden' as const : undefined,
  };
  if (front) {
    return (
      <button type="button" className={`sleeve ${style}`} style={css} data-sleeve-id={set.id} data-front="true"
        aria-label={`Open set: ${set.artist} – ${set.title}`} onClick={onActivate}>
        <SleeveFace set={set} style={style} />
      </button>
    );
  }
  return (
    <div className={`sleeve ${style}`} style={css} data-sleeve-id={set.id} aria-hidden="true" onClick={onActivate}>
      <SleeveFace set={set} style={style} />
    </div>
  );
}

export function CrateDigger({ sets, crateName, index, onIndexChange, onOpen }: CrateDiggerProps) {
  const clampIndex = useCallback((i: number) => Math.max(0, Math.min(sets.length - 1, i)), [sets.length]);
  const [pos, setPos] = useState(() => clampIndex(index));
  const posRef = useRef(pos);
  const targetRef = useRef(clampIndex(index));
  const rafRef = useRef(0);
  const drag = useRef<{ id: number; x: number; y: number; start: number; t0: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const apply = (p: number) => { posRef.current = p; setPos(p); };

  const animateTo = useCallback((target: number) => {
    const t = clampIndex(target);
    targetRef.current = t;
    cancelAnimationFrame(rafRef.current);
    if (reduceMotion) { apply(t); onIndexChange(t); return; }
    const step = () => {
      const p = posRef.current + (targetRef.current - posRef.current) * 0.22;
      if (Math.abs(targetRef.current - p) < 0.002) { apply(targetRef.current); onIndexChange(targetRef.current); return; }
      apply(p);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [clampIndex, onIndexChange, reduceMotion]);

  // New crate selected / list changed: jump without animation.
  useEffect(() => {
    cancelAnimationFrame(rafRef.current);
    const i = clampIndex(index);
    targetRef.current = i;
    apply(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crateName, sets.length]);
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  const flip = (n: number) => {
    const t = clampIndex(Math.round(targetRef.current) + n);
    if (t !== targetRef.current) {
      animateTo(t);
      try { navigator.vibrate?.(5); } catch { /* haptics optional (not on iOS) */ }
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.ctrl')) return;
    cancelAnimationFrame(rafRef.current);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: posRef.current, t0: performance.now(), moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    const d = Math.abs(dy) > Math.abs(dx) ? dy : -dx;
    if (!g.moved && Math.abs(d) > TAP_SLOP) {
      g.moved = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    }
    if (g.moved) apply(Math.max(-0.4, Math.min(sets.length - 0.6, g.start + d / DRAG_PX_PER_SLEEVE)));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    drag.current = null;
    if (!g.moved) { animateTo(Math.round(posRef.current)); return; }
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    const v = (posRef.current - g.start) / Math.max(1, performance.now() - g.t0) * 1000;
    animateTo(Math.round(posRef.current + Math.max(-3, Math.min(3, v * 0.15))));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); flip(1); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); flip(-1); }
  };

  const c = Math.round(pos);
  const from = Math.max(0, c - 2), to = Math.min(sets.length - 1, c + 7);
  const visible = sets.slice(from, to + 1).map((s, k) => ({ s, i: from + k }));
  const current = sets[c];

  if (sets.length === 0) {
    return <div className="crate crate-empty"><p className="empty"><span className="big">empty crate</span>No sets in this crate yet.</p></div>;
  }

  return (
    <div className="crate" role="group" aria-roledescription="record crate"
      aria-label={`Crate ${crateName}: sleeve ${c + 1} of ${sets.length}${current ? `, ${current.artist} – ${current.title}` : ''}`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onClickCapture={e => { if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); } }}>
      <div className="stack">
        {visible.map(({ s, i }) => (
          <CrateSleeve key={s.id} set={s} d={i - pos} front={i === c}
            onActivate={() => { if (i === c) onOpen(s); else animateTo(i); }} />
        ))}
      </div>
      <div className="box" aria-hidden="true">
        <div className="lbl">CRATE<b>{crateName}</b></div>
        <div className="cnt">{String(c + 1).padStart(3, '0')} / {sets.length}<br /><span>{current?.catNo}</span></div>
      </div>
      <div className="ctrl">
        <button type="button" aria-label="Previous sleeve" onClick={() => flip(-1)} disabled={c <= 0}><IconUp /></button>
        <button type="button" aria-label="Next sleeve" onClick={() => flip(1)} disabled={c >= sets.length - 1}><IconDown /></button>
      </div>
      <p className="sr-only" aria-live="polite">{current ? `${c + 1} of ${sets.length}: ${current.artist} – ${current.title}` : ''}</p>
    </div>
  );
}
