import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayerStore } from '../../../stores/playerStore';
import { buildShareUrl } from '../../../utils/shareLinks';
import type { TrackCue } from '../../../types';
import {
  BOOTH_SKIP_BACK_SEC, BOOTH_SKIP_FWD_SEC, UNDO_VISIBLE_MS, adjacentTrackStart, buildTrackSpans, clampSeek,
  effectiveDuration, isInMixZone, shouldOfferUndo, spanIndexAt, upNext, type SheetState,
} from '../../lib/boothLogic';
import { extractFestivalName, formatDeckTime, isIdTrack, trackLabel } from '../../lib/wlLogic';
import { useKnownFestivalNames, useWlSets } from '../../data/library';
import { useWlUiStore } from '../../state/wlUiStore';
import { useWlNavigate, useWlPathname } from '../../state/nav';
import { labelBackground, useArtworkOk } from '../Sleeve';
import { ActionSheet } from '../ActionSheet';
import { IconDown, IconList, IconMore, IconPause, IconPlay, IconShare } from '../icons';
import { TurntablePlatter } from './TurntablePlatter';
import { OverviewWaveform } from './OverviewWaveform';
import { BoothTracklistSheet } from './BoothTracklistSheet';
import { readPlayhead, usePlayhead } from './playhead';
import apeSeal from '../../assets/ape-seal.png';
import './booth.css';

const IconPrev = () => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg>;
const IconNext = () => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg>;
const IconCast = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M2 16a6 6 0 0 1 6 6M2 12a10 10 0 0 1 10 10M2 20h.01" /><path d="M4 8V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>;
const IconViz = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M4 14v-4M8 18V6M12 21V3M16 17V7M20 14v-4" /></svg>;
const IconMic = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" width={16} height={16}><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg>;
const IconUndo = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true" width={15} height={15}><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>;

/**
 * The White Label booth (HANDOFF §4.4, Android `BoothPlayerScreen`). Replaces the reused
 * Crystal full player in the WL build. Bound 1:1 to the shared production player store /
 * AudioEngine: play/pause/seek/skip go through the same actions as everywhere else, so
 * position saving, restore and session handling are unchanged.
 */
export function BoothPlayer() {
  const set = usePlayerStore(s => s.currentSet);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const status = usePlayerStore(s => s.status);
  const error = usePlayerStore(s => s.error);
  const liked = usePlayerStore(s => (s.currentSetId ? s.likedSetIds.includes(s.currentSetId) : false));
  const setFullscreen = usePlayerStore(s => s.setFullscreen);
  const deckList = useWlUiStore(s => s.deckTracklist);
  const toast = useWlUiStore(s => s.showToast);
  const go = useWlNavigate();
  const pathname = useWlPathname();
  const known = useKnownFestivalNames();
  const sets = useWlSets();
  const artworkOk = useArtworkOk(set?.coverArt);
  const { pos: livePos, duration: rawDuration } = usePlayhead(!!set);
  const [jogPos, setJogPos] = useState<number | null>(null);
  const [sheet, setSheet] = useState<SheetState>('closed');
  const [menu, setMenu] = useState(false);
  const [undo, setUndo] = useState<{ t: number; key: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<SheetState>('closed');
  useEffect(() => { sheetRef.current = sheet; }, [sheet]);

  const tracks: TrackCue[] = useMemo(() => set?.tracklist ?? [], [set?.tracklist]);
  const listState = set?.tracklist?.length ? 'ready' : deckList.setId === set?.id ? deckList.state : 'loading';
  const duration = effectiveDuration(rawDuration, tracks);
  const spans = useMemo(() => buildTrackSpans(tracks, duration), [tracks, duration]);
  const pos = jogPos ?? livePos;
  const spanIdx = spanIndexAt(spans, pos);
  const span = spans[spanIdx];
  const currentTrack = span ? tracks[span.index] : undefined;
  const festival = useMemo(() => (set ? extractFestivalName(set.title, known) : null), [set, known]);
  const catNo = sets.find(s => s.id === set?.id)?.catNo ?? 'WL-····';

  // Undo pill auto-hides after 8 s.
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(u => (u?.key === undo.key ? null : u)), UNDO_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  /** Every jump goes through here: clamp, offer undo for ≥ 2 s, then the store's own seek. */
  const jump = useCallback((target: number, from = readPlayhead()) => {
    const t = clampSeek(target, duration);
    if (shouldOfferUndo(from, t)) setUndo({ t: from, key: performance.now() });
    usePlayerStore.getState().seek(t);
  }, [duration]);

  const close = useCallback(() => {
    setSheet('closed');
    setFullscreen(false);
    // MiniDeck re-mounts after close: hand focus back to it.
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.wl-app .deck .deck-open')?.focus());
  }, [setFullscreen]);

  // Focus in on open; Esc closes the sheet first, then the booth (Android BackHandler order).
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (rootRef.current?.querySelector('.sheet[role="dialog"]')) return; // an action sheet handles its own Esc
      e.preventDefault();
      if (sheetRef.current !== 'closed') setSheet('closed'); else close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close]);

  if (!set) return null;

  const player = usePlayerStore.getState();
  const togglePlay = () => player.togglePlay();
  const playFrom = (t: TrackCue) => {
    jump(t.timeSec);
    if (!usePlayerStore.getState().isPlaying) void player.play();
  };
  const placeholder = (what: string) => toast(`PLACEHOLDER · ${what}`);
  const openSetPage = () => {
    const tab = pathname.split('/')[1] || 'dig';
    close();
    go(`/${['dig', 'catalogue', 'bag'].includes(tab) ? tab : 'dig'}/set/${set.id}`);
  };
  const share = async (fromNow: boolean) => {
    const url = buildShareUrl(set, fromNow ? Math.floor(readPlayhead()) : 0);
    try {
      if (typeof navigator.share === 'function') await navigator.share({ title: set.title, url });
      else { await navigator.clipboard.writeText(url); toast('Set link copied'); }
    } catch (e) { if ((e as DOMException)?.name !== 'AbortError') toast('Sharing is not available here'); }
  };

  const prev = adjacentTrackStart(spans, pos, -1);
  const next = adjacentTrackStart(spans, pos, 1);
  const inMix = isInMixZone(spans, pos);
  const nx = upNext(spans, pos);
  const isId = !!currentTrack && isIdTrack(currentTrack);
  const ctx = `${set.artist} @ ${festival ?? set.title}`;
  const describe = (t: number) => {
    const s = spans[spanIndexAt(spans, t)];
    if (!s) return '';
    const tr = tracks[s.index];
    return `T${s.n} ${isIdTrack(tr) ? 'ID – ID' : tr.artist || tr.title}`;
  };
  const loading = status === 'loading';

  let nowTrack;
  if (listState === 'loading' || listState === 'idle') {
    nowTrack = <div className="nowtrk"><div className="k">NOW PLAYING · LOOKING UP THE TRACKLIST…</div><div className="t">{set.artist}</div><div className="a">{set.title}</div></div>;
  } else if (!tracks.length) {
    nowTrack = (
      <div className="nowtrk" data-testid="wl-booth-now">
        <div className="k">NO TRACKLIST</div><div className="t">{set.artist}</div>
        <button type="button" className="idbtn" onClick={() => setSheet('half')}>+ Add tracklist</button>
      </div>
    );
  } else if (!currentTrack || !span) {
    nowTrack = <div className="nowtrk" data-testid="wl-booth-now"><div className="k">NOW PLAYING</div><div className="t">{set.title}</div><div className="a">{set.artist}</div></div>;
  } else {
    nowTrack = (
      <div className={`nowtrk ${isId ? 'isid' : ''}`} data-testid="wl-booth-now" aria-live="polite">
        <div className="k">NOW · TRACK {span.n}/{tracks.length}</div>
        {isId ? (
          <>
            <div className="t">ID – ID</div>
            <button type="button" className="idbtn" onClick={() => placeholder('Identify (audio recognition / resolve-id) is not wired in the web booth')}><IconMic /> What is this? Listen along</button>
          </>
        ) : (
          <><div className="t">{currentTrack.title}</div><div className="a">{currentTrack.artist}</div></>
        )}
      </div>
    );
  }

  const tStart = span?.start ?? 0, tEnd = span?.end ?? duration;
  const microPct = span ? Math.min(100, Math.max(0, ((pos - tStart) / Math.max(1, tEnd - tStart)) * 100)) : 0;
  const bg = artworkOk && set.coverArt ? `url("${set.coverArt}")` : 'none';
  const label = labelBackground({ ...set, catNo, festivalName: festival }, artworkOk);

  return (
    <div className="booth" ref={rootRef} role="dialog" aria-modal="true" aria-label={`Booth player: ${set.artist}`} data-testid="wl-booth">
      <div className="bgart" style={{ backgroundImage: bg }} aria-hidden="true" />
      <div className="ptop">
        <button type="button" ref={closeRef} className="iconbtn" aria-label="Close player" onClick={close}><IconDown /></button>
        <button type="button" className="ctx" onClick={openSetPage} aria-label={`Open set sleeve: ${ctx}`}>
          <div className="k">{catNo} · NOW ON THE TURNTABLE</div>
          <div className="v">{ctx}</div>
        </button>
        <button type="button" className="iconbtn" aria-label="Cast (not available in the web booth)" onClick={() => placeholder('Cast / Sonos output is not available in the web booth')}><IconCast /></button>
        <button type="button" className="iconbtn" aria-label="More options" aria-haspopup="dialog" onClick={() => setMenu(true)}><IconMore /></button>
      </div>
      {nowTrack}
      {error && <div className="booth-error" role="alert">{error}</div>}
      <TurntablePlatter duration={duration} pos={pos} isPlaying={isPlaying} spans={spans} labelBackground={label} catNo={catNo}
        readPos={readPlayhead} onJogPreview={setJogPos} onJogEnd={(t, from) => jump(t, from)}
        onSkip={d => jump(readPlayhead() + d)} onTogglePlay={togglePlay} />
      <div className="scrub">
        <div className="micro" aria-hidden="true">
          <span>{span ? formatDeckTime(pos - tStart) : '—'}</span>
          <div className="bar"><i style={{ width: `${microPct}%` }} /></div>
          <span>{span ? `−${formatDeckTime(tEnd - pos)}` : '—'}</span>
        </div>
        <div className="ovw-wrap">
          <button type="button" className={`undo ${undo ? 'on' : ''}`} tabIndex={undo ? 0 : -1} aria-hidden={!undo || undefined}
            onClick={() => { if (!undo) return; const t = undo.t; setUndo(null); usePlayerStore.getState().seek(t); toast(`Back at ${formatDeckTime(t)}`); }}>
            <IconUndo /> <span>{undo ? `Back to ${formatDeckTime(undo.t)}` : ''}</span>
          </button>
          <OverviewWaveform seed={set.id} duration={duration} spans={spans} pos={pos} onSeek={t => jump(t)} describe={describe} />
        </div>
        <div className="times">
          <b data-testid="wl-booth-pos">{formatDeckTime(pos)}</b>
          <span className="mix">{inMix ? '⤫ MIX' : ''}</span>
          <span>−{formatDeckTime(duration - pos)}</span>
        </div>
      </div>
      <div className="transport">
        <button type="button" aria-label="Previous track in set" disabled={prev === null} onClick={() => prev !== null && jump(prev)}><IconPrev /></button>
        <button type="button" className="sk" aria-label={`Back ${BOOTH_SKIP_BACK_SEC} seconds`} onClick={() => jump(readPlayhead() - BOOTH_SKIP_BACK_SEC)}>−{BOOTH_SKIP_BACK_SEC}</button>
        <button type="button" className="pp" aria-label={isPlaying ? 'Pause' : 'Play'} aria-busy={loading || undefined} onClick={togglePlay}>
          {isPlaying ? <IconPause /> : <IconPlay />}
        </button>
        <button type="button" className="sk" aria-label={`Forward ${BOOTH_SKIP_FWD_SEC} seconds`} onClick={() => jump(readPlayhead() + BOOTH_SKIP_FWD_SEC)}>+{BOOTH_SKIP_FWD_SEC}</button>
        <button type="button" aria-label="Next track in set" disabled={next === null} onClick={() => next !== null && jump(next)}><IconNext /></button>
      </div>
      <div className="cuebar">
        <button type="button" className="sqbtn" aria-label="Visualiser (not wired in the web booth)" onClick={() => placeholder('The projectM visualiser is not wired in the web booth')}><IconViz /></button>
        <button type="button" className="listbig" aria-label={tracks.length ? `Open tracklist, ${tracks.length} tracks` : 'Open tracklist (none yet)'} onClick={() => setSheet('half')}>
          <IconList /> {tracks.length ? `TRACKLIST · ${tracks.length}` : 'TRACKLIST +'}
        </button>
        <button type="button" className={`sqbtn ${liked ? 'on' : ''}`} aria-pressed={liked} aria-label={liked ? 'In your record bag' : 'Add to record bag'} onClick={() => void player.toggleLike(set.id)}>
          <span className="apefav" style={{ backgroundImage: `url(${apeSeal})` }} />
        </button>
      </div>
      <button type="button" className="peek" onClick={() => setSheet('half')} aria-label="Open tracklist sheet">
        <div className="grip" aria-hidden="true" />
        <div className="row1"><span>{span ? `TRACK ${span.n}/${tracks.length}` : tracks.length ? 'BEFORE TRACK 1' : 'NO TRACKLIST'}</span><span>TRACKLIST ↑</span></div>
        <div className="row2" data-testid="wl-booth-upnext">
          {!tracks.length ? 'Add a 1001Tracklists link' : nx
            ? (nx.inMix
              ? <><b>⤫ TRANSITION NOW</b> → {trackLabel(tracks[nx.span.index])}</>
              : <>Up next in {formatDeckTime(nx.inSec)} · {trackLabel(tracks[nx.span.index])}</>)
            : 'Last track of the set'}
        </div>
      </button>
      <BoothTracklistSheet state={sheet} onState={setSheet} set={set} tracks={tracks} listState={listState} spans={spans}
        currentIndex={span ? span.index : -1} duration={duration} pos={pos} onPlayFrom={playFrom} />
      {menu && (
        <ActionSheet title={set.artist} subtitle={set.title} onClose={() => setMenu(false)} actions={[
          { label: 'Open set sleeve', icon: <IconList width={22} height={22} />, onSelect: openSetPage },
          { label: `Share from ${formatDeckTime(readPlayhead())}`, hint: 'Same share link format as the existing app', icon: <IconShare width={22} height={22} />, onSelect: () => void share(true) },
          { label: 'Share from the start', icon: <IconShare width={22} height={22} />, onSelect: () => void share(false) },
          { label: 'Artist biography', hint: 'PLACEHOLDER · not wired in the web booth', disabled: true, onSelect: () => {} },
        ]} />
      )}
      <span className="sr-only" aria-live="polite">{loading ? 'Loading set…' : ''}</span>
    </div>
  );
}
