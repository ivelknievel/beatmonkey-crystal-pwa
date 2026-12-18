import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AudioEngine, canCast } from '../../../engine/AudioEngine';
import { usePlayerStore } from '../../../stores/playerStore';
import { shareRecording } from '../../lib/shareRecording';
import type { TrackCue } from '../../../types';
import {
  BOOTH_SKIP_BACK_SEC, BOOTH_SKIP_FWD_SEC, UNDO_VISIBLE_MS, adjacentTrackStart, buildTrackSpans, clampSeek,
  effectiveDuration, isInMixZone, shouldOfferUndo, spanIndexAt, type SheetState,
} from '../../lib/boothLogic';
import { extractFestivalName, formatDeckTime, isIdTrack } from '../../lib/wlLogic';
import { vinylColor } from '../../lib/vinylColor';
import { useKnownFestivalNames, useWlCatalogueSets } from '../../data/library';
import { useWlUiStore } from '../../state/wlUiStore';
import { useWlNavigate, useWlPathname } from '../../state/nav';
import { labelBackground, useArtworkOk } from '../Sleeve';
import { ActionSheet } from '../ActionSheet';
import { IconDown, IconList, IconMore, IconPause, IconPlay, IconShare, IconX } from '../icons';
import { TurntablePlatter } from './TurntablePlatter';
import { OverviewWaveform } from './OverviewWaveform';
import {
  fetchRecordingSource,
  reportArtist,
  reportTracklist,
  requestCastStreamToken,
  youtubeMomentUrl,
  youtubeSearchUrl,
  type ArtistCheck,
  type ArtistReportKind,
} from '../../lib/wlActions';
import { CAST_MESSAGES, canCastLabel, mapCastError, resolveCastAction } from '../../lib/wlCast';
import { BoothTracklistSheet } from './BoothTracklistSheet';
import { ArtistBioSheet } from './ArtistBioSheet';
import { ArtistGateDialog } from './ArtistGateDialog';
import { IdentifySheet } from './IdentifySheet';
import { ManualTracklistDialog } from './ManualTracklistDialog';
import { heartAndDownloadRecording, useWlOfflineDownloads } from '../../state/wlOfflineDownloads';
import { readPlayhead, usePlayhead } from './playhead';
import './booth.css';

interface VizOverlayProps {
  set: { artist: string; title: string };
  isPlaying: boolean;
  pos: number;
  duration: number;
  currentTrackLabel: string;
  onTogglePlay: () => void;
  onSeekDelta: (deltaSec: number) => void;
  onClose: () => void;
  onRetry?: () => void;
}

function BoothVisualizerFallback({
  set,
  isPlaying,
  pos,
  duration,
  currentTrackLabel,
  onTogglePlay,
  onSeekDelta,
  onClose,
  onRetry,
}: VizOverlayProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  return (
    <div
      className="viz-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Visualiser unavailable: ${set.artist}`}
      data-testid="wl-booth-viz"
      data-renderer="fallback"
      data-state="error"
    >
      <div className="viz-head">
        <div className="viz-meta">
          <div className="k">AUDIO VISUALISER</div>
          <div className="v">{currentTrackLabel || `${set.artist} – ${set.title}`}</div>
        </div>
        <button type="button" ref={closeRef} className="iconbtn" aria-label="Close visualiser" onClick={onClose}>
          <IconX />
        </button>
      </div>
      <div className="viz-stage">
        <div className="viz-notice" role="alert" data-testid="wl-viz-notice">
          <p>Could not load the visualiser module. Audio playback is unaffected.</p>
          {onRetry && (
            <button type="button" className="btn-ink" onClick={onRetry}>
              Retry visualiser
            </button>
          )}
        </div>
      </div>
      <div className="viz-status" role="status" aria-live="polite" data-testid="wl-viz-status">
        <span>VISUALISER UNAVAILABLE · AUDIO UNAFFECTED</span>
        <span className="viz-time">{formatDeckTime(pos)} / {formatDeckTime(duration)}</span>
      </div>
      <div className="viz-controls">
        <button type="button" className="sk" aria-label={`Back ${BOOTH_SKIP_BACK_SEC} seconds`} onClick={() => onSeekDelta(-BOOTH_SKIP_BACK_SEC)}>
          −{BOOTH_SKIP_BACK_SEC}
        </button>
        <button type="button" className="pp" aria-label={isPlaying ? 'Pause' : 'Play'} onClick={onTogglePlay}>
          {isPlaying ? <IconPause /> : <IconPlay />}
        </button>
        <button type="button" className="sk" aria-label={`Forward ${BOOTH_SKIP_FWD_SEC} seconds`} onClick={() => onSeekDelta(BOOTH_SKIP_FWD_SEC)}>
          +{BOOTH_SKIP_FWD_SEC}
        </button>
      </div>
    </div>
  );
}

class VizErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  render() { return this.state.hasError ? this.props.fallback : this.props.children; }
}

function loadLazyBoothVisualizer() {
  return lazy(() =>
    import('./BoothVisualizer').catch(() => ({
      default: BoothVisualizerFallback,
    })),
  );
}

const InitialBoothVisualizer = loadLazyBoothVisualizer();

const IconPrev = () => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg>;
const IconNext = () => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg>;
const IconCast = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M2 16a6 6 0 0 1 6 6M2 12a10 10 0 0 1 10 10M2 20h.01" /><path d="M4 8V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>;
const IconViz = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M4 14v-4M8 18V6M12 21V3M16 17V7M20 14v-4" /></svg>;
const IconMic = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" width={16} height={16}><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg>;
const IconUndo = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true" width={15} height={15}><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>;

/**
 * The White Label booth (HANDOFF §4.4, Android `BoothPlayerScreen`). Replaces the reused
 * previous full player in this build. Bound 1:1 to the shared production player store /
 * AudioEngine: play/pause/seek/skip go through the same actions as everywhere else, so
 * position saving, restore and session handling are unchanged.
 */
export function BoothPlayer() {
  const set = usePlayerStore(s => s.currentSet);
  const currentSongId = usePlayerStore(s => s.currentSongId);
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
  const sets = useWlCatalogueSets();
  const artworkOk = useArtworkOk(set?.coverArt);
  const { pos: livePos, duration: rawDuration } = usePlayhead(!!set);
  const [jogPos, setJogPos] = useState<number | null>(null);
  const [sheet, setSheet] = useState<SheetState>('closed');
  const [menu, setMenu] = useState(false);
  const [menuSongId, setMenuSongId] = useState<string | null>(null);
  const [artistReportSongId, setArtistReportSongId] = useState<string | null>(null);
  const [artistReportBusy, setArtistReportBusy] = useState(false);
  const [artistReportError, setArtistReportError] = useState<{
    songId: string;
    kind: ArtistReportKind;
    message: string;
  } | null>(null);
  const [vizOpen, setVizOpen] = useState(false);
  const [vizKey, setVizKey] = useState(0);
  const [VizComponent, setVizComponent] = useState(() => InitialBoothVisualizer);
  const [bioOpen, setBioOpen] = useState(false);
  const [identifyOpen, setIdentifyOpen] = useState(false);
  const [manualTracklistOpen, setManualTracklistOpen] = useState(false);
  const [artistGate, setArtistGate] = useState<ArtistCheck | null>(null);
  const offlineSaved = useWlOfflineDownloads(s => (set ? s.saved.some(item => item.albumId === set.id) : false));
  const offlineTask = useWlOfflineDownloads(s => (set ? s.tasks[set.id] ?? null : null));
  const offlineBusy = offlineTask?.status === 'downloading';
  const [castBusy, setCastBusy] = useState(false);
  const [castAvailable, setCastAvailable] = useState<boolean | null>(null);
  const [undo, setUndo] = useState<{ t: number; key: number } | null>(null);
  useEffect(() => { if (set) useWlOfflineDownloads.getState().refreshSaved(); }, [set?.id]);
  // Watch whether a cast target is reachable; the element only exists once playback started,
  // so re-subscribe whenever the current song changes.
  useEffect(() => {
    if (!canCast()) return undefined;
    return AudioEngine.watchCastAvailability(setCastAvailable);
  }, [currentSongId]);
  const artistReportBusyRef = useRef(false);
  const artistReportEpochRef = useRef(0);
  useEffect(() => {
    artistReportEpochRef.current += 1;
    artistReportBusyRef.current = false;
    setArtistReportBusy(false);
    setMenuSongId(null);
    setArtistReportSongId(null);
    setArtistReportError(null);
  }, [currentSongId]);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const vizBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<SheetState>('closed');
  const vizOpenRef = useRef(false);
  const bioOpenRef = useRef(false);
  useEffect(() => { sheetRef.current = sheet; }, [sheet]);
  useEffect(() => { vizOpenRef.current = vizOpen; }, [vizOpen]);
  useEffect(() => { bioOpenRef.current = bioOpen; }, [bioOpen]);

  const tracks: TrackCue[] = useMemo(() => set?.tracklist ?? [], [set?.tracklist]);
  const listState = set?.tracklist?.length ? 'ready' : deckList.setId === set?.id ? deckList.state : 'loading';
  const duration = effectiveDuration(rawDuration, tracks);
  const spans = useMemo(() => buildTrackSpans(tracks, duration), [tracks, duration]);
  const pos = jogPos ?? livePos;
  const spanIdx = spanIndexAt(spans, pos);
  const span = spans[spanIdx];
  const currentTrack = span ? tracks[span.index] : undefined;
  const festival = useMemo(() => (set ? extractFestivalName(set.title, known) : null), [set, known]);
  const catNo = sets.find(s => s.id === set?.id)?.catNo ?? 'BM-····';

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
    artistReportEpochRef.current += 1;
    artistReportBusyRef.current = false;
    setArtistReportBusy(false);
    setMenu(false);
    setMenuSongId(null);
    setArtistReportSongId(null);
    setArtistReportError(null);
    setVizOpen(false);
    setBioOpen(false);
    setIdentifyOpen(false);
    setManualTracklistOpen(false);
    setArtistGate(null);
    setSheet('closed');
    setFullscreen(false);
    // MiniDeck re-mounts after close: hand focus back to it.
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.wl-app .deck .deck-open')?.focus());
  }, [setFullscreen]);

  const closeViz = useCallback(() => {
    setVizOpen(false);
    requestAnimationFrame(() => vizBtnRef.current?.focus());
  }, []);

  const retryViz = useCallback(() => {
    setVizComponent(() => loadLazyBoothVisualizer());
    setVizKey(k => k + 1);
  }, []);

  const closeBio = useCallback(() => {
    setBioOpen(false);
    requestAnimationFrame(() => moreBtnRef.current?.focus());
  }, []);

  // Focus in on open; Esc closes visualiser/bio/sheet first, then the booth (Android BackHandler order).
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Child dialogs and action sheets handle their own Esc.
      if (rootRef.current?.querySelector('.sheet[role="dialog"], .wl-dialog[role="dialog"], .identify-sheet[role="dialog"]')) return;
      e.preventDefault();
      if (vizOpenRef.current) closeViz();
      else if (bioOpenRef.current) closeBio();
      else if (sheetRef.current !== 'closed') setSheet('closed');
      else close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close, closeViz, closeBio]);

  if (!set) return null;

  const player = usePlayerStore.getState();
  const togglePlay = () => player.togglePlay();
  const playFrom = (t: TrackCue) => {
    jump(t.timeSec);
    if (!usePlayerStore.getState().isPlaying) void player.play();
  };
  const castSongId = (currentSongId && !currentSongId.startsWith('blob:') ? currentSongId : null)
    ?? (set.songId && !set.songId.startsWith('blob:') ? set.songId : null);
  const castAction = resolveCastAction({
    remoteSupported: canCast(),
    songId: castSongId,
    busy: castBusy,
  });
  const handleCast = async () => {
    if (castBusy || !castSongId) return;
    const mediaEl = AudioEngine.getAudioElement() as (HTMLAudioElement & {
      remote?: { prompt?: () => Promise<void> };
    }) | null;
    if (!mediaEl?.remote || typeof mediaEl.remote.prompt !== 'function') {
      toast(mapCastError(null, 'token'));
      return;
    }

    // No device on this network: say so instead of letting the browser dismiss its own picker.
    if (castAvailable === false) {
      toast(CAST_MESSAGES.noDevice);
      return;
    }

    setCastBusy(true);

    // The picker must open inside the click's transient user activation. Any await before
    // prompt() - minting the token, loading metadata, even play() honouring autoplay - spends
    // that activation, and Chrome then rejects the prompt at once ("prompt was dismissed"),
    // which used to surface as "Casten geannuleerd" without a device list ever appearing.
    let pickDevice: Promise<void>;
    try {
      pickDevice = AudioEngine.promptCast();
    } catch (err) {
      setCastBusy(false);
      toast(mapCastError(err, 'prompt'));
      return;
    }
    // Awaited below; this stops an early rejection becoming an unhandled rejection meanwhile.
    pickDevice.catch(() => undefined);

    let signedUrl: string;
    try {
      signedUrl = await requestCastStreamToken(castSongId);
    } catch (err) {
      toast(mapCastError(err, 'token'));
      await AudioEngine.endCastMode();
      setCastBusy(false);
      return;
    }
    try {
      await pickDevice;
      await AudioEngine.castCurrent(signedUrl);
    } catch (err) {
      await AudioEngine.endCastMode();
      toast(mapCastError(err, 'prompt'));
    } finally {
      setCastBusy(false);
    }
  };
  const openSetPage = () => {
    const tab = pathname.split('/')[1] || 'dig';
    close();
    go(`/${['dig', 'catalogue', 'bag'].includes(tab) ? tab : 'dig'}/set/${set.id}`);
  };
  const share = async (fromNow: boolean) => {
    await shareRecording(set, fromNow ? Math.floor(readPlayhead()) : 0, toast, `${set.artist} – ${set.title}`);
  };
  const watchOnYouTube = async () => {
    const sec = Math.max(0, Math.floor(readPlayhead()));
    try {
      const source = await fetchRecordingSource(set);
      if (source.found && source.youtube_url) {
        const momentUrl = youtubeMomentUrl(source.youtube_url, sec);
        if (momentUrl) {
          window.open(momentUrl, '_blank', 'noopener,noreferrer');
          return;
        }
      }
      toast('No linked YouTube video found — opening YouTube search');
      window.open(youtubeSearchUrl(source.search_query || `${set.artist} ${set.title}`), '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not look up YouTube source');
    }
  };
  const handleReportTracklist = async () => {
    try {
      const result = await reportTracklist(set);
      if (result.ok) {
        toast('Report sent — the tracklist search runs again');
      } else {
        setArtistGate(result.gate);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send tracklist report');
    }
  };
  const openMenu = () => {
    const liveSongId = usePlayerStore.getState().currentSongId;
    const validSongId = liveSongId && !liveSongId.startsWith('blob:') ? liveSongId.trim() : '';
    setMenuSongId(validSongId || null);
    setMenu(true);
  };
  const submitArtistReport = async (songId: string, kind: ArtistReportKind) => {
    if (artistReportBusyRef.current) return;
    const liveSongId = usePlayerStore.getState().currentSongId?.trim() ?? '';
    if (!songId || !liveSongId || liveSongId.startsWith('blob:') || liveSongId !== songId) {
      setArtistReportSongId(null);
      setArtistReportError(null);
      return;
    }
    const epoch = artistReportEpochRef.current;
    artistReportBusyRef.current = true;
    setArtistReportBusy(true);
    try {
      await reportArtist(songId, kind);
      if (artistReportEpochRef.current !== epoch) return;
      setArtistReportError(null);
      toast('Artist report sent');
    } catch (err) {
      if (artistReportEpochRef.current !== epoch) return;
      const message = err instanceof Error ? err.message : 'Could not report artist';
      setArtistReportError({ songId, kind, message });
    } finally {
      if (artistReportEpochRef.current === epoch) {
        artistReportBusyRef.current = false;
        setArtistReportBusy(false);
      }
    }
  };
  const markAsPlayed = () => {
    if (usePlayerStore.getState().isPlaying) usePlayerStore.getState().pause();
    if (duration > 0) jump(duration);
    toast('Marked as played');
  };
  const downloadOffline = async () => {
    if (offlineBusy) return;
    toast('Downloading this set for offline use…');
    const saved = await useWlOfflineDownloads.getState().startDownload(set, { bypassCellular: true });
    if (saved) {
      toast('Saved for offline listening');
    } else {
      const failed = useWlOfflineDownloads.getState().tasks[set.id];
      toast(failed?.error || 'Could not save this set offline');
    }
  };

  const prev = adjacentTrackStart(spans, pos, -1);
  const next = adjacentTrackStart(spans, pos, 1);
  const inMix = isInMixZone(spans, pos);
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
            <button type="button" className="idbtn" onClick={() => setIdentifyOpen(true)}><IconMic /> What is this? Listen along</button>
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
        {castAction !== 'hide' && (
          <button
            type="button"
            className="iconbtn"
            aria-label={canCastLabel()}
            disabled={castAction === 'disabled'}
            onClick={() => void handleCast()}
          >
            <IconCast />
          </button>
        )}
        <button type="button" ref={moreBtnRef} className="iconbtn" aria-label="More options" aria-haspopup="dialog" onClick={openMenu}><IconMore /></button>
      </div>
      {nowTrack}
      {error && <div className="booth-error" role="alert">{error}</div>}
      {artistReportError && (
        <div className="booth-error" role="alert" data-testid="wl-artist-report-error">
          <span>{artistReportError.message}</span>{' '}
          <button
            type="button"
            className="btn-line"
            disabled={artistReportBusy}
            onClick={() => void submitArtistReport(artistReportError.songId, artistReportError.kind)}
          >
            Retry
          </button>
        </div>
      )}
      {offlineTask && (offlineTask.status === 'failed' || offlineTask.status === 'cellular_blocked') && (
        <div
          className="booth-error"
          role={offlineTask.status === 'failed' ? 'alert' : 'status'}
          data-testid="wl-offline-retry-banner"
        >
          <span>
            {offlineTask.status === 'cellular_blocked'
              ? 'Paused on cellular (Wi-Fi only)'
              : offlineTask.error || 'Offline download failed'}
          </span>{' '}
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
      <TurntablePlatter duration={duration} pos={pos} isPlaying={isPlaying} spans={spans} labelBackground={label} catNo={catNo} setId={set.id} vinylColor={vinylColor(set.id)}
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
        <button
          type="button"
          ref={vizBtnRef}
          className={`sqbtn ${vizOpen ? 'on' : ''}`}
          aria-label="Open audio visualiser"
          aria-pressed={vizOpen}
          onClick={() => {
            // Never attach MediaElementAudioSourceNode here before origin/CORS + WebGL2 verification;
            // only resume an already-attached graph synchronously inside the user gesture.
            if (AudioEngine.hasAudioGraph()) void AudioEngine.resumeAudioContext();
            setVizOpen(true);
          }}
        >
          <IconViz />
        </button>
        <button type="button" className="listbig" aria-label={tracks.length ? `Open tracklist, ${tracks.length} tracks` : 'Open tracklist (none yet)'} onClick={() => setSheet('half')}>
          <IconList /> {tracks.length ? `TRACKLIST · ${tracks.length}` : 'TRACKLIST +'}
        </button>
        <button type="button" className={`sqbtn ${liked ? 'on' : ''}`} aria-pressed={liked} aria-label={liked ? 'In your record bag' : 'Add to record bag'} onClick={() => heartAndDownloadRecording(set)}>
          <svg viewBox="0 0 24 24" fill={liked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M20.8 4.8a5.5 5.5 0 0 0-7.8 0L12 5.9l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.4a5.5 5.5 0 0 0 0-7.8z" /></svg>
        </button>
      </div>
      <BoothTracklistSheet state={sheet} onState={setSheet} set={set} tracks={tracks} listState={listState} spans={spans}
        currentIndex={span ? span.index : -1} duration={duration} pos={pos} onPlayFrom={playFrom}
        onAddTracklist={() => { setSheet('closed'); setManualTracklistOpen(true); }} />
      {menu && (
        <ActionSheet title={set.artist} subtitle={set.title} onClose={() => { setMenu(false); setMenuSongId(null); }} actions={[
          { label: 'Open set sleeve', icon: <IconList width={22} height={22} />, onSelect: openSetPage },
          { label: `Share from ${formatDeckTime(readPlayhead())}`, hint: 'Same share link format as the existing app', icon: <IconShare width={22} height={22} />, onSelect: () => void share(true) },
          { label: 'Share from the start', icon: <IconShare width={22} height={22} />, onSelect: () => void share(false) },
          { label: 'Artist biography', hint: `About ${set.artist}`, onSelect: () => setBioOpen(true) },
          { label: 'Watch on YouTube', hint: `Open at ${formatDeckTime(readPlayhead())}`, onSelect: () => void watchOnYouTube() },
          { label: 'Report tracklist', hint: 'Request a fresh tracklist search', onSelect: () => void handleReportTracklist() },
          {
            label: 'Report artist',
            hint: artistReportBusy ? 'Sending report…' : 'Flag a missing or incorrect artist',
            disabled: artistReportBusy || !menuSongId,
            onSelect: () => {
              if (menuSongId) setArtistReportSongId(menuSongId);
            },
          },
          { label: tracks.length > 0 ? 'Replace tracklist' : 'Add tracklist', hint: 'Submit a 1001Tracklists or 1001.tl link', onSelect: () => setManualTracklistOpen(true) },
          {
            label: offlineSaved ? 'Downloaded for offline' : 'Download for offline',
            hint: offlineSaved ? 'Stored on this device' : offlineBusy ? 'Downloading…' : 'Save this set to this device',
            disabled: offlineBusy || offlineSaved,
            onSelect: () => void downloadOffline(),
          },
          { label: 'Mark as played', onSelect: markAsPlayed },
          { label: 'Start from 0:00', onSelect: () => jump(0) },
        ]} />
      )}
      {artistReportSongId && (
        <ActionSheet
          title="Report artist"
          subtitle={`${set.artist} – ${set.title}`}
          onClose={() => setArtistReportSongId(null)}
          actions={[
            {
              label: 'Artist is missing',
              hint: 'No artist is listed for this recording',
              disabled: artistReportBusy,
              onSelect: () => void submitArtistReport(artistReportSongId, 'missing'),
            },
            {
              label: 'Artist is incorrect',
              hint: 'The credited artist does not match this recording',
              disabled: artistReportBusy,
              onSelect: () => void submitArtistReport(artistReportSongId, 'incorrect'),
            },
          ]}
        />
      )}
      {bioOpen && <ArtistBioSheet artistName={set.artist} onClose={closeBio} />}
      {identifyOpen && <IdentifySheet setId={set.id} onClose={() => setIdentifyOpen(false)} />}
      {artistGate && (
        <ArtistGateDialog
          set={set}
          gate={artistGate}
          onClose={() => setArtistGate(null)}
          onToast={toast}
        />
      )}
      {manualTracklistOpen && (
        <ManualTracklistDialog
          set={set}
          hasTracklist={tracks.length > 0}
          onClose={() => setManualTracklistOpen(false)}
          onToast={toast}
        />
      )}
      {vizOpen && (() => {
        const vizTrackLabel = currentTrack
          ? (isId ? 'ID – ID' : `${currentTrack.artist ? `${currentTrack.artist} – ` : ''}${currentTrack.title}`)
          : `${set.artist} – ${set.title}`;
        const vizFallback = (
          <BoothVisualizerFallback
            set={set}
            isPlaying={isPlaying}
            pos={pos}
            duration={duration}
            currentTrackLabel={vizTrackLabel}
            onTogglePlay={togglePlay}
            onSeekDelta={d => jump(readPlayhead() + d)}
            onClose={closeViz}
            onRetry={retryViz}
          />
        );
        return (
          <VizErrorBoundary key={vizKey} fallback={vizFallback}>
            <Suspense
              fallback={(
                <div className="viz-overlay" role="dialog" aria-modal="true" aria-label="Loading visualiser" data-testid="wl-booth-viz" data-state="checking">
                  <div className="viz-head">
                    <div className="viz-meta">
                      <div className="k">AUDIO VISUALISER</div>
                      <div className="v">{vizTrackLabel}</div>
                    </div>
                    <button type="button" className="iconbtn" aria-label="Close visualiser" onClick={closeViz}>
                      <IconX />
                    </button>
                  </div>
                  <div className="viz-stage">
                    <div className="viz-notice" role="status">Loading visualiser…</div>
                  </div>
                </div>
              )}
            >
              <VizComponent
                set={set}
                isPlaying={isPlaying}
                pos={pos}
                duration={duration}
                currentTrackLabel={vizTrackLabel}
                onTogglePlay={togglePlay}
                onSeekDelta={d => jump(readPlayhead() + d)}
                onClose={closeViz}
                onRetry={retryViz}
              />
            </Suspense>
          </VizErrorBoundary>
        );
      })()}
      <span className="sr-only" aria-live="polite">{loading ? 'Loading set…' : ''}</span>
    </div>
  );
}
