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
import { vinylSurfaceProps } from '../lib/vinylPlateAssets';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlPathname, useWlNavigate } from '../state/nav';
import { SleeveFace, useSleeveStyle, labelBackground, useArtworkOk } from '../components/Sleeve';
import { TrackList } from '../components/TrackList';
import { SetRow } from '../components/SetRow';
import { ActionSheet, type SheetAction } from '../components/ActionSheet';
import { useFavouriteActions, useFavouriteTracks } from '../data/favourites';
import { fetchRecordingAttribution, fetchRecordingSource, type RecordingSourceResponse } from '../lib/wlActions';
import { buildMoreFrom, primaryDjName } from '../lib/moreFrom';
import { useSetExtrasStore } from '../data/setExtras';
import { formatBytes, offlineSupported } from '../lib/offline';
import { heartAndDownloadRecording, useWlOfflineDownloads } from '../state/wlOfflineDownloads';
import { buildTrackSpans } from '../lib/boothLogic';
import { OverviewWaveform } from '../components/booth/OverviewWaveform';
import { ManualTracklistDialog } from '../components/booth/ManualTracklistDialog';
import { ArtistBioSheet } from '../components/booth/ArtistBioSheet';
import { IconBack, IconBag, IconCheck, IconMore, IconPause, IconPlay, IconRefresh, IconShare, IconUser } from '../components/icons';

type SetTab = 'tracklist' | 'more';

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
  const [tracks, setTracks] = useState<TrackCue[] | null>(null);
  const [tracklistGeneration, setTracklistGeneration] = useState(0);
  const style = useSleeveStyle(set ?? ({ id, title: '', artist: '', coverArt: '', duration: 0, catNo: '', festivalName: null } as WlSet));
  const artworkOk = useArtworkOk(set?.coverArt);

  const albumId = set?.id === id ? id : null;
  const [attribution, setAttribution] = useState<{ albumId: string; name: string | null } | null>(null);
  useEffect(() => {
    if (!albumId) return;
    const controller = new AbortController();
    setAttribution(null);
    void fetchRecordingAttribution(albumId, controller.signal).then(name => {
      if (!controller.signal.aborted) setAttribution({ albumId, name });
    }).catch(() => { /* Keep the sleeve usable when offline or unavailable. */ });
    return () => controller.abort();
  }, [albumId]);

  const [tab, setTab] = useState<SetTab>('tracklist');
  const [menuOpen, setMenuOpen] = useState(false);
  const [refileOpen, setRefileOpen] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [youtube, setYoutube] = useState<RecordingSourceResponse | null>(null);
  const [youtubeFailed, setYoutubeFailed] = useState(false);
  const offlineItem = useWlOfflineDownloads(s => s.saved.find(item => item.albumId === id) ?? null);
  const offlineTask = useWlOfflineDownloads(s => s.tasks[id] ?? null);
  const offline = Boolean(offlineItem);
  const offlineBytes = offlineItem?.bytes ?? null;
  const download = offlineTask?.status === 'downloading'
    ? { received: offlineTask.received, total: offlineTask.total }
    : null;

  const extras = useSetExtrasStore(s => s.byId[id]);
  const setFestivalOverride = useSetExtrasStore(s => s.setFestivalOverride);
  const markPlayed = useSetExtrasStore(s => s.markPlayed);
  const played = extras?.played === true;
  const festival = extras && 'festivalOverride' in extras ? extras.festivalOverride ?? null : set?.festivalName ?? null;

  const catalogue = useWlCatalogueSets();
  const knownFestivals = useKnownFestivalNames();
  const more = useMemo(
    () => (set ? buildMoreFrom({ id: set.id, artist: set.artist, festivalName: festival }, catalogue) : { sameDj: [], sameFestival: [] }),
    [catalogue, set, festival],
  );

  useEffect(() => {
    let alive = true;
    setTracks(null);
    if (!set) return () => { alive = false; };
    getTracklist(id, { album: set.title, artist: set.artist }).then(t => { if (alive) setTracks(t); }).catch(() => { if (alive) setTracks([]); });
    return () => { alive = false; };
  }, [id, set?.title, set?.artist, tracklistGeneration]);

  useEffect(() => { useWlOfflineDownloads.getState().refreshSaved(); }, [id]);

  // YouTube is looked up lazily: only when the menu is opened, so the set page stays quiet.
  useEffect(() => {
    if (!menuOpen || !set || youtube || youtubeFailed) return;
    let alive = true;
    fetchRecordingSource({ id: set.id, songId: (set as SetInfo & { songId?: string }).songId, artist: set.artist, title: set.title })
      .then(source => { if (alive) setYoutube(source); })
      .catch(() => { if (alive) setYoutubeFailed(true); });
    return () => { alive = false; };
  }, [menuOpen, set, youtube, youtubeFailed]);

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

  const duration = set?.duration || (list?.length ? Math.max(...list.map(t => t.timeSec)) + 300 : 0);
  const spans = useMemo(() => buildTrackSpans(list ?? [], duration), [list, duration]);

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
  const playFromSeconds = (seconds: number) => {
    const target = Math.max(0, seconds);
    if (isCurrent) { player.seek(target); if (!usePlayerStore.getState().isPlaying) void player.play(); return; }
    void player.loadSet(set, target);
  };
  const playFrom = (t: TrackCue) => playFromSeconds(t.timeSec);
  const share = async () => {
    await shareRecording(set, isCurrent ? Math.floor(currentTime) : 0, toast, `${set.artist} – ${set.title}`);
  };
  const primaryLabel = isCurrent ? (isPlaying ? 'Pause' : currentTime > 30 ? `Resume at ${formatDeckTime(currentTime)}` : 'Play set') : 'Play set';
  const dj = primaryDjName(set.artist) || set.artist;

  const startFromZero = () => {
    markPlayed(set.id, false);
    const p = usePlayerStore.getState();
    if (p.currentSetId === set.id) {
      p.seek(0);
      if (!usePlayerStore.getState().isPlaying) void p.play();
      return;
    }
    void p.loadSet(set, 0);
  };

  const toggleOffline = async () => {
    if (!offlineSupported()) { toast('Offline audio is not available in this browser'); return; }
    const offlineStore = useWlOfflineDownloads.getState();
    if (offline) {
      try {
        await offlineStore.deleteDownload(set.id);
        toast('Download removed');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not remove the download');
      }
      return;
    }
    const saved = await offlineStore.startDownload(set, { bypassCellular: true });
    if (saved) {
      toast('Saved for offline');
    } else {
      const failed = useWlOfflineDownloads.getState().tasks[set.id];
      toast(failed?.error || 'Could not download this set');
    }
  };

  const openYouTube = () => {
    const url = youtube?.found && youtube.youtube_url
      ? `${youtube.youtube_url}${youtube.youtube_url.includes('?') ? '&' : '?'}t=${Math.max(0, Math.floor(isCurrent ? currentTime : 0))}s`
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(youtube?.search_query ?? `${set.artist} ${set.title}`)}`;
    window.open(url, '_blank', 'noopener');
    toast(youtube?.found ? 'Opening the verified video' : 'Searching YouTube');
  };

  const markAsPlayed = () => {
    markPlayed(set.id, true);
    const p = usePlayerStore.getState();
    if (p.currentSetId === set.id) {
      if (usePlayerStore.getState().isPlaying) p.pause();
      if (set.duration > 0) p.seek(set.duration);
    }
    toast('Marked as played');
  };

  const downloadHint = download
    ? `${download.total ? Math.min(100, Math.round((download.received / download.total) * 100)) : Math.round(download.received / 1024)}${download.total ? '%' : ' KB'}`
    : offline
      ? `On this device${offlineBytes ? ` · ${formatBytes(offlineBytes)}` : ''}`
      : 'Keeps the audio on this device';

  const menuActions: SheetAction[] = [
    {
      label: youtube?.found ? 'Play on YouTube' : 'Find on YouTube',
      hint: youtubeFailed ? 'Lookup failed — opens a search' : youtube === null ? 'Looking up…' : youtube.found ? 'Verified video at this position' : 'No video known — opens a search',
      icon: <IconPlay width={18} height={18} />,
      onSelect: openYouTube,
    },
    { label: 'Artist biography', hint: dj, icon: <IconUser width={18} height={18} />, onSelect: () => setBioOpen(true) },
    {
      label: offline ? 'Remove download' : 'Download for offline',
      hint: downloadHint,
      icon: <IconCheck width={18} height={18} />,
      disabled: Boolean(download),
      onSelect: () => { void toggleOffline(); },
    },
    {
      label: list && list.length ? 'Replace tracklist' : 'Add tracklist',
      hint: 'Paste a 1001Tracklists or 1001.tl link',
      icon: <IconMore width={18} height={18} />,
      onSelect: () => setManualOpen(true),
    },
    {
      label: 'Refile event',
      hint: festival ?? 'No event',
      icon: <IconBag width={18} height={18} />,
      onSelect: () => setRefileOpen(true),
    },
    {
      label: played ? 'Marked as played' : 'Mark as played',
      hint: played ? 'Already marked on this device' : 'Clears the resume point for this sleeve',
      icon: <IconCheck width={18} height={18} />,
      disabled: played,
      onSelect: markAsPlayed,
    },
    { label: 'Start from 0:00', hint: 'Play this sleeve from the top', icon: <IconRefresh width={18} height={18} />, onSelect: startFromZero },
  ];

  const refileActions: SheetAction[] = [
    ...knownFestivals.map(name => ({
      label: name,
      icon: festival === name ? <IconCheck width={18} height={18} /> : undefined,
      onSelect: () => {
        setFestivalOverride(set.id, name);
        toast(`Refiled to ${name}`);
      },
    })),
    {
      label: 'No event',
      icon: festival === null ? <IconCheck width={18} height={18} /> : undefined,
      onSelect: () => {
        setFestivalOverride(set.id, null);
        toast('Refiled to no event');
      },
    },
  ];


  return (
    <div className="screen-set">
      <div className="setbar">
        <button type="button" className="back" onClick={() => go(tabRoot)}><IconBack /> Back</button>
        <div className="setbar-end">
          <span className="kicker">{set.catNo}</span>
          <button type="button" className="round ghost" aria-label="Set actions" data-testid="wl-set-menu" onClick={() => setMenuOpen(true)}><IconMore width={18} height={18} /></button>
        </div>
      </div>
      <div className="hero" aria-hidden="true">
        <div className="sleevebig">
          <div className="vinyl" {...vinylSurfaceProps(set.id)}><div className="lb" style={{ background: labelBackground(set, artworkOk) }} /></div>
          <div className={`cover sleeve ${style}`}><SleeveFace set={set} style={style} /></div>
        </div>
      </div>
      <div className="settitle">
        <h1 className="d"><u>{set.artist}</u></h1>
        <div className="e">{festival ? <b>{festival}</b> : <span className="hand">no event</span>}{set.year ? ` · ${set.year}` : ''} · {set.title}</div>
      </div>
      {attribution?.albumId === id && attribution.name && (
        <p className="set-attribution" data-testid="wl-set-attribution">Added by <b>{attribution.name}</b></p>
      )}
      <div className="pills">
        <span className="pill">{formatDuration(set.duration)}</span>
        <span className="pill">{list === null ? 'tracklist…' : list.length ? `${list.length} tracks` : 'no tracklist'}</span>
        {ids > 0 && <span className="pill warn">{ids} ID</span>}
        {liked && <span className="pill fill">IN BAG</span>}
        {offline && <span className="pill blue" data-testid="wl-set-offline">OFFLINE</span>}
        {youtube?.found && <span className="pill">YOUTUBE</span>}
        {played && <span className="pill fill">PLAYED</span>}
        {download && <span className="pill blue" data-testid="wl-offline-status">{downloadHint}</span>}
        {offlineTask?.status === 'cellular_blocked' && <span className="pill warn" data-testid="wl-offline-status">WI-FI ONLY</span>}
        {offlineTask?.status === 'failed' && <span className="pill warn" data-testid="wl-offline-status">DOWNLOAD FAILED</span>}
      </div>
      <div className="actions">
        <button type="button" className="btn-ink" onClick={primary} aria-busy={status === 'loading' || undefined}>
          {isPlaying ? <IconPause width={18} height={18} /> : <IconPlay width={18} height={18} />}{status === 'loading' ? 'Loading…' : primaryLabel}
        </button>
        <button type="button" className={`round ${liked ? 'on' : ''}`} aria-pressed={liked} aria-label={liked ? 'Remove from record bag' : 'Add to record bag'} onClick={() => heartAndDownloadRecording(set)}><IconBag /></button>
        <button type="button" className="round" aria-label="Share set" onClick={() => void share()}><IconShare /></button>
      </div>
      {offlineTask && (offlineTask.status === 'failed' || offlineTask.status === 'cellular_blocked') && (
        <div
          className="offline-banner"
          role={offlineTask.status === 'failed' ? 'alert' : 'status'}
          data-testid="wl-offline-retry-banner"
        >
          <span>
            {offlineTask.status === 'cellular_blocked'
              ? 'Paused on cellular (Wi-Fi only) — favorite kept.'
              : `${offlineTask.error || 'Offline download failed'} — favorite kept.`}
          </span>
          <button
            type="button"
            className="btn-line"
            onClick={() => void useWlOfflineDownloads.getState().retryDownload(set.id, {
              bypassCellular: offlineTask.status === 'cellular_blocked',
            })}
          >
            {offlineTask.status === 'cellular_blocked' ? 'Download now' : 'Retry download'}
          </button>
        </div>
      )}
      {list && list.length > 0 && (
        <div className="wavepreview">
          <OverviewWaveform
            seed={set.id}
            duration={duration}
            spans={spans}
            pos={isCurrent ? currentTime : 0}
            mini
            onSeek={isCurrent ? t => usePlayerStore.getState().seek(t) : undefined}
          />
        </div>
      )}
      <div className="tabs" role="tablist" aria-label="Set sections">
        <button type="button" role="tab" aria-selected={tab === 'tracklist'} className={tab === 'tracklist' ? 'tab-on' : 'tab'} onClick={() => setTab('tracklist')}>Tracklist ({list?.length ?? 0})</button>
        <button type="button" role="tab" aria-selected={tab === 'more'} className={tab === 'more' ? 'tab-on' : 'tab'} onClick={() => setTab('more')}>More from…</button>
      </div>
      {tab === 'tracklist' && (
        <>
          {list === null && <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>LOOKING UP THE TRACKLIST…</div>}
          {list && list.length === 0 && (
            <div className="empty">
              <div className="big">no tracklist yet</div>
              No track timestamps were found for this set.
              <button type="button" className="btn-line" onClick={() => setManualOpen(true)}>Add tracklist</button>
            </div>
          )}
          {list && list.length > 0 && (
            <TrackList
              set={set}
              tracks={list}
              spans={spans}
              currentIndex={currentIndex}
              onPlayFrom={playFrom}
              onPlayFromSeconds={playFromSeconds}
              favouriteTracks={favourites.tracks}
              onToggleFavourite={favActions.toggle}
              savingFavouriteKey={favActions.savingKey}
            />
          )}
        </>
      )}
      {tab === 'more' && (
        <div className="morefrom" data-testid="wl-set-more">
          {more.sameDj.length === 0 && more.sameFestival.length === 0 && (
            <div className="empty"><div className="big">nothing else here</div>No other sleeves by {dj}{festival ? ` or from ${festival}` : ''} in the loaded catalogue.</div>
          )}
          {more.sameDj.length > 0 && (
            <>
              <h2 className="more-h">More from {dj}</h2>
              <ul className="rows">{more.sameDj.map(s => <SetRow key={s.id} set={s} onOpen={target => go(`${tabRoot}/set/${target.id}`)} />)}</ul>
            </>
          )}
          {more.sameFestival.length > 0 && (
            <>
              <h2 className="more-h">At {festival}</h2>
              <ul className="rows">{more.sameFestival.map(s => <SetRow key={s.id} set={s} onOpen={target => go(`${tabRoot}/set/${target.id}`)} />)}</ul>
            </>
          )}
        </div>
      )}

      {menuOpen && <ActionSheet title={set.catNo} subtitle={`${set.artist} · ${set.title}`} actions={menuActions} onClose={() => setMenuOpen(false)} />}
      {refileOpen && <ActionSheet title="Refile event" subtitle={`Now: ${festival ?? 'no event'}`} actions={refileActions} onClose={() => setRefileOpen(false)} />}
      {bioOpen && <ArtistBioSheet artistName={dj} onClose={() => setBioOpen(false)} />}
      {manualOpen && (
        <ManualTracklistDialog
          set={set}
          hasTracklist={Boolean(list && list.length)}
          onClose={() => { setManualOpen(false); setTracklistGeneration(n => n + 1); }}
          onToast={toast}
        />
      )}
    </div>
  );
}