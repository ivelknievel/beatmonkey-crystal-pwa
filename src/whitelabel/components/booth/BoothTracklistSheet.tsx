import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { SetInfo, TrackCue } from '../../../types';
import { nextSheetState, type SheetState, type TrackSpan } from '../../lib/boothLogic';
import { isIdTrack, resolveTrackCueProgress } from '../../lib/wlLogic';
import type { DeckTracklistState } from '../../state/wlUiStore';
import { TrackList } from '../TrackList';

import { IconDown, IconUp, IconX } from '../icons';
import { useFavouriteActions, useFavouriteTracks } from '../../data/favourites';
import { OverviewWaveform } from './OverviewWaveform';

type Filter = 'all' | 'ids';

interface Props {
  state: SheetState;
  onState: (s: SheetState) => void;
  set: SetInfo;
  tracks: TrackCue[];
  listState: DeckTracklistState;
  spans: TrackSpan[];
  /** Index into `tracks` of the playing track, -1 if none. */
  currentIndex: number;
  duration: number;
  /** Real known duration (0 when unknown); used only for cue progress, leaving waveform duration untouched. */
  rawDuration: number;
  pos: number;
  onPlayFrom: (t: TrackCue) => void;
  /** Opens the manual tracklist dialog when the set has no timestamps yet. */
  onAddTracklist?: () => void;
}

/** HANDOFF §4.4 tracklist sheet inside the booth: closed → half → full; mini waveform stays visible at half. */
export function BoothTracklistSheet({ state, onState, set, tracks, listState, spans, currentIndex, duration, rawDuration, pos, onPlayFrom, onAddTracklist }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [showSync, setShowSync] = useState(false);
  const [dragDy, setDragDy] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y0: number; moved: boolean } | null>(null);
  const open = state !== 'closed';
  const favourites = useFavouriteTracks(open && tracks.length > 0);
  const favActions = useFavouriteActions(favourites.reload);

  const view = useMemo(() => {
    const all = tracks.map((t, i) => ({ t, i }));
    const rows = filter === 'ids' ? all.filter(r => isIdTrack(r.t)) : all;
    return { tracks: rows.map(r => r.t), numbers: rows.map(r => r.i + 1), current: rows.findIndex(r => r.i === currentIndex) };
  }, [tracks, filter, currentIndex]);

  const currentRow = () => bodyRef.current?.querySelector<HTMLElement>('.trk-main[aria-current="true"]')?.closest('li') ?? null;
  const scrollToCurrent = (smooth = false) => {
    const b = bodyRef.current, c = currentRow();
    if (b && c) b.scrollTo({ top: Math.max(0, c.offsetTop - b.clientHeight * 0.3), behavior: smooth ? 'smooth' : 'auto' });
  };
  const checkSync = () => {
    const b = bodyRef.current, c = currentRow();
    if (!b || !c) { setShowSync(false); return; }
    const off = c.offsetTop - b.scrollTop;
    setShowSync(off < -40 || off > b.clientHeight);
  };

  // On open: jump to the playing row (mockup scrollToCur()).
  useLayoutEffect(() => { if (open) { scrollToCurrent(); checkSync(); } }, [open, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) checkSync(); }, [currentIndex, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    drag.current = { id: e.pointerId, y0: e.clientY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y0;
    if (Math.abs(dy) > 6) d.moved = true;
    if (d.moved) setDragDy(Math.max(0, dy));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setDragDy(0);
    const dy = e.clientY - d.y0;
    if (!d.moved) { onState(nextSheetState(state, 'tap')); return; }
    if (dy < -40) onState(nextSheetState(state, 'up'));
    else if (dy > 40) onState(nextSheetState(state, 'down'));
  };

  return (
    <section className={`tsheet ${state}`} aria-label="Tracklist" data-testid="wl-booth-sheet" data-state={state}
      inert={!open} aria-hidden={!open || undefined}
      style={dragDy ? { transform: `translateY(${dragDy}px)`, transition: 'none' } : undefined}>
      <div className="hd" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { drag.current = null; setDragDy(0); }}>
        <div className="grip" aria-hidden="true" />
        <OverviewWaveform seed={set.id} duration={duration} spans={spans} pos={pos} mini />
        <div className="tbar">
          <div className="chips" role="group" aria-label="Filter tracklist">
            {([['all', 'All'], ['ids', 'IDs']] as const).map(([k, l]) => (
              <button key={k} type="button" className={`chip sm ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
          <button type="button" className="iconbtn" aria-label={state === 'full' ? 'Shrink tracklist' : 'Expand tracklist'} onClick={() => onState(state === 'full' ? 'half' : 'full')}>
            {state === 'full' ? <IconDown /> : <IconUp />}
          </button>
          <button type="button" className="iconbtn" aria-label="Close tracklist" onClick={() => onState('closed')}><IconX /></button>
        </div>
      </div>
      <div className="body" ref={bodyRef} onScroll={checkSync}>
        {listState === 'loading' || listState === 'idle' ? (
          <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>LOOKING UP THE TRACKLIST…</div>
        ) : tracks.length === 0 ? (
          <div className="empty" data-testid="wl-booth-no-tracklist">
            <div className="big">no tracklist yet</div>
            No track timestamps were found for this set, so previous/next track and the track rings are unavailable.
            <button type="button" className="btn-line" onClick={() => onAddTracklist?.()}>Add tracklist</button>
            <p className="kicker">Paste a 1001Tracklists or 1001.tl link and the set gets its timestamps.</p>
          </div>
        ) : view.tracks.length === 0 ? (
          <div className="empty"><div className="big">no IDs here</div>Every track in this set is identified.</div>
        ) : (
          <TrackList
            set={set}
            tracks={view.tracks}
            numbers={view.numbers}
            spans={spans}
            currentIndex={view.current}
            currentProgress={resolveTrackCueProgress(tracks, currentIndex, pos, rawDuration)}
            onPlayFrom={onPlayFrom}
            onPlayFromSeconds={seconds => onPlayFrom({ title: '', artist: '', timeSec: Math.max(0, seconds) })}
            favouriteTracks={favourites.tracks}
            onToggleFavourite={favActions.toggle}
            savingFavouriteKey={favActions.savingKey}
            showHint={false}
            label={`Booth tracklist, ${view.tracks.length} of ${tracks.length} tracks`}
          />
        )}
        {spans.length < tracks.length && tracks.length > 0 && (
          <p className="kicker sheet-foot">{tracks.length - spans.length} track(s) without a timestamp are not reachable with previous/next.</p>
        )}
      </div>
      {showSync && (
        <button type="button" className="sync on" onClick={() => scrollToCurrent(true)}>↓ Sync to now</button>
      )}
    </section>
  );
}
