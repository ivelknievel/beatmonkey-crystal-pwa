import { useEffect, useMemo, useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { usePlayerStore } from '../../stores/playerStore';
import { getAlbum, getCoverUrl } from '../../services/subsonic';
import { getTracklist } from '../../services/discoveryApi';
import { parseShareTime } from '../../utils/shareLinks';
import { shareRecording } from '../lib/shareRecording';
import type { SetInfo, TrackCue } from '../../types';
import { toWlSets, useKnownFestivalNames, useWlCatalogueSets, useWlLibraryStatus, type WlSet } from '../data/library';
import { formatDeckTime, formatDuration, isIdTrack, resolveCurrentTrackIndex } from '../lib/wlLogic';
import { vinylColor } from '../lib/vinylColor';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlPathname, useWlNavigate } from '../state/nav';
import { SleeveFace, useSleeveStyle, labelBackground, useArtworkOk } from '../components/Sleeve';
import { TrackList } from '../components/TrackList';
import { useFavouriteActions, useFavouriteTracks } from '../data/favourites';
import { IconBack, IconBag, IconPause, IconPlay, IconShare } from '../components/icons';

function useSetById(id: string): { set: WlSet | null; state: 'loading' | 'ready' | 'missing' } {
  const sets = useWlCatalogueSets();
  const starred = useWlLibraryStatus(s => s.starred);
  const current = usePlayerStore(s => s.currentSet);
  const known = useKnownFestivalNames();
  const local = useMemo<WlSet | null>(() => {
    const hit = sets.find(s => s.id === id);
    if (hit) return hit;
    const other = (starred ?? []).find(s => s.id === id) ?? (current?.id === id ? current : null);
    return other ? toWlSets([other], known)[0] : null;
  }, [sets, starred, current, id, known]);
  const [remote, setRemote] = useState<WlSet | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  useEffect(() => {
    if (local) { setState('ready'); return; }
    let alive = true;
    setState('loading');
    getAlbum(id).then(data => {
      const a = data?.album;
      if (!alive) return;
      if (!a) { setState('missing'); return; }
      const info: SetInfo = { id: a.id, title: a.name || a.title || 'Live Set', artist: a.artist || 'Unknown', coverArt: getCoverUrl(a.coverArt || a.id), duration: a.duration || 0, year: a.year };
      setRemote(toWlSets([info], known)[0]); setState('ready');
    }).catch(() => { if (alive) setState('missing'); });
    return () => { alive = false; };
  }, [id, local, known]);
  return { set: local ?? remote, state: local ? 'ready' : state };
}

export function SetScreen() {
  const { id = '' } = useParams({ strict: false }) as { id?: string };
  const go = useWlNavigate();
  const pathname = useWlPathname();
  const tabRoot = `/${pathname.split('/')[1] || 'dig'}`;
  const { set, state } = useSetById(id);
  const toast = useWlUiStore(s => s.showToast);
  const isCurrent = usePlayerStore(s => s.currentSetId === id);
  const isPlaying = usePlayerStore(s => s.currentSetId === id && s.isPlaying);
  const status = usePlayerStore(s => (s.currentSetId === id ? s.status : 'idle'));
  const currentTime = usePlayerStore(s => (s.currentSetId === id ? s.currentTime : 0));
  const storeTracklist = usePlayerStore(s => (s.currentSetId === id ? s.currentSet?.tracklist : undefined));
  const liked = usePlayerStore(s => s.likedSetIds.includes(id));
  const toggleLike = usePlayerStore(s => s.toggleLike);
  const [tracks, setTracks] = useState<TrackCue[] | null>(null);
  const style = useSleeveStyle(set ?? ({ id, title: '', artist: '', coverArt: '', duration: 0, catNo: '', festivalName: null } as WlSet));
  const artworkOk = useArtworkOk(set?.coverArt);

  useEffect(() => {
    let alive = true;
    setTracks(null);
    if (!set) return () => { alive = false; };
    getTracklist(id, { album: set.title, artist: set.artist }).then(t => { if (alive) setTracks(t); }).catch(() => { if (alive) setTracks([]); });
    return () => { alive = false; };
  }, [id, set?.title, set?.artist]);

  const startAt = useMemo(() => {
    try { const v = new URLSearchParams(window.location.search).get('t'); return v === null ? null : parseShareTime(v); } catch { return null; }
  }, [id]);
  const [startedFromLink, setStartedFromLink] = useState(false);
  useEffect(() => {
    if (startAt === null || !set || startedFromLink) return;
    setStartedFromLink(true);
    const p = usePlayerStore.getState();
    if (p.currentSetId === id) { p.seek(startAt); return; }
    void p.loadSet(set, startAt);
  }, [startAt, set, id, startedFromLink]);

  const list = storeTracklist && storeTracklist.length ? storeTracklist : tracks;
  const favourites = useFavouriteTracks(Boolean(list && list.length > 0));
  const favActions = useFavouriteActions(favourites.reload);
  const currentIndex = isCurrent ? resolveCurrentTrackIndex(list ?? undefined, currentTime) : -1;
  const ids = (list ?? []).filter(t => isIdTrack(t)).length;

  if (!set) {
    return (
      <div className="screen-set">
        <button type="button" className="back" onClick={() => go(tabRoot)}><IconBack /> Back</button>
        <div className="empty" role={state === 'missing' ? 'alert' : 'status'}><div className="big">{state === 'missing' ? 'sleeve not found' : 'pulling the sleeve…'}</div></div>
      </div>
    );
  }

  const player = usePlayerStore.getState();
  const primary = () => {
    if (isCurrent) { player.togglePlay(); return; }
    void player.loadSet(set, 0);
  };
  const playFrom = (t: TrackCue) => {
    if (isCurrent) { player.seek(t.timeSec); if (!usePlayerStore.getState().isPlaying) void player.play(); return; }
    void player.loadSet(set, t.timeSec);
  };
  const share = async () => {
    await shareRecording(set, isCurrent ? Math.floor(currentTime) : 0, toast, `${set.artist} – ${set.title}`);
  };
  const primaryLabel = isCurrent ? (isPlaying ? 'Pause' : currentTime > 30 ? `Resume at ${formatDeckTime(currentTime)}` : 'Play set') : 'Play set';

  return (
    <div className="screen-set">
      <div className="setbar">
        <button type="button" className="back" onClick={() => go(tabRoot)}><IconBack /> Back</button>
        <span className="kicker">{set.catNo}</span>
      </div>
      <div className="hero" aria-hidden="true">
        <div className="sleevebig">
          <div className="vinyl" data-vinyl-id={set.id} data-vinyl-color={vinylColor(set.id)} style={{ backgroundColor: vinylColor(set.id) }}><div className="lb" style={{ background: labelBackground(set, artworkOk) }} /></div>
          <div className={`cover sleeve ${style}`}><SleeveFace set={set} style={style} /></div>
        </div>
      </div>
      <div className="settitle">
        <h1 className="d"><u>{set.artist}</u></h1>
        <div className="e">{set.festivalName ? <b>{set.festivalName}</b> : <span className="hand">no event</span>}{set.year ? ` · ${set.year}` : ''} · {set.title}</div>
      </div>
      <div className="pills">
        <span className="pill">{formatDuration(set.duration)}</span>
        <span className="pill">{list === null ? 'tracklist…' : list.length ? `${list.length} tracks` : 'no tracklist'}</span>
        {ids > 0 && <span className="pill warn">{ids} ID</span>}
        {liked && <span className="pill fill">IN BAG</span>}
      </div>
      <div className="actions">
        <button type="button" className="btn-ink" onClick={primary} aria-busy={status === 'loading' || undefined}>
          {isPlaying ? <IconPause width={18} height={18} /> : <IconPlay width={18} height={18} />}{status === 'loading' ? 'Loading…' : primaryLabel}
        </button>
        <button type="button" className={`round ${liked ? 'on' : ''}`} aria-pressed={liked} aria-label={liked ? 'Remove from record bag' : 'Add to record bag'} onClick={() => void toggleLike(set.id)}><IconBag /></button>
        <button type="button" className="round" aria-label="Share set" onClick={() => void share()}><IconShare /></button>
      </div>
      <div className="tabs" role="presentation"><span className="tab-on">Tracklist ({list?.length ?? 0})</span></div>
      {list === null && <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>LOOKING UP THE TRACKLIST…</div>}
      {list && list.length === 0 && <div className="empty"><div className="big">no tracklist yet</div>No track timestamps were found for this set.</div>}
      {list && list.length > 0 && (
        <TrackList
          set={set}
          tracks={list}
          currentIndex={currentIndex}
          onPlayFrom={playFrom}
          favouriteTracks={favourites.tracks}
          onToggleFavourite={favActions.toggle}
          savingFavouriteKey={favActions.savingKey}
        />
      )}
    </div>
  );
}
