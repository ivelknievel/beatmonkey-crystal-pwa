import { useEffect, useState, type CSSProperties } from 'react';
import { formatDuration, seededUnit, sleeveStyle, type SleeveStyle } from '../lib/wlLogic';
import { vinylColor } from '../lib/vinylColor';
import type { WlSet } from '../data/library';

const INKS = ['#FF3D7F', '#2B4BFF', '#FFD23F', '#19B36B', '#FF7A1A', '#8B4DFF'];

/** Tracks whether a cover URL actually loads; failures fall back to print/white sleeves. */
export function useArtworkOk(url: string | undefined): boolean {
  const [ok, setOk] = useState<boolean>(false);
  useEffect(() => {
    if (!url) { setOk(false); return; }
    let alive = true;
    const img = new Image();
    img.onload = () => { if (alive) setOk(img.naturalWidth > 1); };
    img.onerror = () => { if (alive) setOk(false); };
    img.src = url;
    return () => { alive = false; img.onload = null; img.onerror = null; };
  }, [url]);
  return ok;
}

export function printBackground(seed: string): string {
  const a = INKS[Math.floor(seededUnit(seed, 1) * INKS.length)];
  const b = INKS[(INKS.indexOf(a) + 1 + Math.floor(seededUnit(seed, 2) * (INKS.length - 1))) % INKS.length];
  const x = Math.round(20 + seededUnit(seed, 3) * 60), y = Math.round(20 + seededUnit(seed, 4) * 50);
  return `radial-gradient(circle at ${x}% ${y}%, ${a} 0 28%, transparent 28.5%), radial-gradient(circle at ${100 - x}% ${y + 25}%, ${b} 0 22%, transparent 22.5%), repeating-linear-gradient(-45deg, rgba(0,0,0,.06) 0 2px, transparent 2px 7px), #EEE9DF`;
}

function eventLine(set: WlSet): string {
  return set.festivalName ?? (set.title !== set.artist ? set.title : 'home / studio?');
}

export function SleeveFace({ set, style }: { set: WlSet; style: SleeveStyle }) {
  const year = set.year ? ` · ${set.year}` : '';
  if (style === 'white') {
    const discColor = vinylColor(set.id);
    return (
      <>
        <div className="face" />
        <div className="hole" data-vinyl-id={set.id} data-vinyl-color={discColor} style={{ backgroundColor: discColor }} />
        <span className="catno">{set.catNo}</span>
        <div className="marker">{set.artist}</div>
        <div className="marker2">{eventLine(set)}{year}</div>
        <span className="rubber" style={{ right: 10, top: 70 }}>no event</span>
      </>
    );
  }
  const faceStyle: CSSProperties = style === 'photo'
    ? { backgroundImage: `url("${set.coverArt}")` }
    : { background: printBackground(set.id) };
  return (
    <>
      <div className="face" style={faceStyle} />
      <span className="catno">{set.catNo}</span>
      {style === 'print' && set.festivalName && <span className="rubber ink" style={{ left: 14, top: 44 }}>{set.festivalName}</span>}
      <div className="ttl">
        <div className="d">{set.artist}</div>
        <div className="e">{eventLine(set)}{year}</div>
      </div>
      <span className="dur">{formatDuration(set.duration)}</span>
    </>
  );
}

export function useSleeveStyle(set: WlSet): SleeveStyle {
  const ok = useArtworkOk(set.coverArt);
  return sleeveStyle(ok, set.festivalName);
}

/** 44 px catalogue thumb (`thumb()` in the handoff). */
export function SleeveThumb({ set }: { set: WlSet }) {
  const style = useSleeveStyle(set);
  if (style === 'white') {
    const discColor = vinylColor(set.id);
    return (
      <div className="th th-white" aria-hidden="true">
        <span className="th-disc" data-vinyl-id={set.id} data-vinyl-color={discColor} style={{ backgroundColor: discColor }} /><span className="th-label" />
      </div>
    );
  }
  return <div className="th" aria-hidden="true" style={style === 'photo' ? { backgroundImage: `url("${set.coverArt}")` } : { background: printBackground(set.id) }} />;
}

/** CSS background for a record label (mini record, resume card). */
export function labelBackground(set: WlSet | null, artworkOk: boolean): string {
  if (!set) return 'linear-gradient(#f1ece0,#e8e1d3)';
  if (artworkOk) return `center / cover url("${set.coverArt}")`;
  return set.festivalName ? printBackground(set.id) : 'linear-gradient(#f1ece0,#e8e1d3)';
}
