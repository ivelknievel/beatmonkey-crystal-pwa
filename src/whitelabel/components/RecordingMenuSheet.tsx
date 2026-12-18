import { useEffect, useMemo, useRef, useState } from 'react';
import { usePlayerStore } from '../../stores/playerStore';
import type { SetInfo } from '../../types';
import { formatBytes } from '../lib/offline';
import { buildRecordingHeaderMeta, splitRecordingArtists } from '../lib/recordingMenu';
import type { ArtistReportKind } from '../lib/wlActions';
import { formatDeckTime } from '../lib/wlLogic';
import { heartAndDownloadRecording, useWlOfflineDownloads } from '../state/wlOfflineDownloads';
import {
  IconBack,
  IconBag,
  IconCheck,
  IconFwd,
  IconHeart,
  IconList,
  IconMore,
  IconPlay,
  IconRefresh,
  IconShare,
  IconUser,
} from './icons';

type MenuView = 'main' | 'artists' | 'tracklist' | 'event' | 'report-artist';

export interface RecordingMenuSheetProps {
  surface: 'sleeve' | 'booth';
  set: SetInfo;
  festival: string | null;
  hasExplicitNoEvent?: boolean;
  knownFestivals: readonly string[];
  duration: number;
  currentTime?: number;
  hasTracklist: boolean;
  played: boolean;
  reportSongId: string | null;
  artistReportBusy: boolean;
  onClose: () => void;
  onShareFromCurrent?: () => void;
  onShareEntireSet: () => void;
  onWatchOnYouTube: () => void;
  onStartFromBeginning: () => void;
  onOpenSetSleeve?: () => void;
  onOpenArtistBio: (artistName: string) => void;
  onOpenManualTracklist: () => void;
  onSearchTracklistAgain: () => void;
  onChangeEvent: (festival: string | null) => void;
  onMarkAsPlayed: () => void;
  onReportArtist: (songId: string, kind: ArtistReportKind) => void;
}

export function RecordingMenuSheet({
  surface,
  set,
  festival,
  hasExplicitNoEvent,
  knownFestivals,
  duration,
  currentTime = 0,
  hasTracklist,
  played,
  reportSongId,
  artistReportBusy,
  onClose,
  onShareFromCurrent,
  onShareEntireSet,
  onWatchOnYouTube,
  onStartFromBeginning,
  onOpenSetSleeve,
  onOpenArtistBio,
  onOpenManualTracklist,
  onSearchTracklistAgain,
  onChangeEvent,
  onMarkAsPlayed,
  onReportArtist,
}: RecordingMenuSheetProps) {
  const [view, setView] = useState<MenuView>('main');
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const liked = usePlayerStore(s => s.likedSetIds.includes(set.id));
  const offlineItem = useWlOfflineDownloads(s => s.saved.find(item => item.albumId === set.id) ?? null);
  const offlineTask = useWlOfflineDownloads(s => s.tasks[set.id] ?? null);

  const heading = (set.artist || '').trim() || (set.title || '').trim() || 'Recording';
  const artists = useMemo(() => splitRecordingArtists(set.artist), [set.artist]);
  const isMultiArtist = artists.length > 1;
  const headerMeta = useMemo(
    () =>
      buildRecordingHeaderMeta({
        artist: set.artist,
        title: set.title,
        festival,
        hasExplicitNoEvent,
        year: set.year,
        duration: duration || set.duration,
      }),
    [set.artist, set.title, festival, hasExplicitNoEvent, set.year, duration, set.duration],
  );

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    sheetRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
      }
      if (e.key === 'Tab' && sheetRef.current) {
        const items = [...sheetRef.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      root.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, []);

  useEffect(() => {
    sheetRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, [view]);

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  const downloadPercent =
    offlineTask?.status === 'downloading' && offlineTask.total && offlineTask.total > 0
      ? Math.min(100, Math.round((offlineTask.received / offlineTask.total) * 100))
      : null;

  const downloadStatusText =
    offlineTask?.status === 'downloading'
      ? downloadPercent !== null
        ? `Downloading ${downloadPercent}%`
        : offlineTask.received > 0
          ? `Downloading ${Math.round(offlineTask.received / 1024)} KB`
          : 'Downloading…'
      : offlineTask?.status === 'cellular_blocked'
        ? 'Wi-Fi only'
        : offlineTask?.status === 'failed'
          ? 'Download failed'
          : offlineItem
            ? `Offline${offlineItem.bytes ? ` · ${formatBytes(offlineItem.bytes)}` : ''}`
            : null;

  const subViewTitle =
    view === 'artists'
      ? 'Artist biography'
      : view === 'tracklist'
        ? 'Tracklist'
        : view === 'event'
          ? 'Change event'
          : view === 'report-artist'
            ? 'Report artist'
            : '';

  return (
    <>
      <div className="scrim on" onClick={onClose} aria-hidden="true" />
      <div
        className="sheet on rec-menu"
        role="dialog"
        aria-modal="true"
        aria-label={view === 'main' ? heading : subViewTitle}
        data-testid="wl-recording-menu"
        ref={sheetRef}
      >
        <div className="grip" aria-hidden="true" />
        <div className="sc rec-menu-sc">
          {view === 'main' ? (
            <>
              <div className="rec-menu-hd">
                <div className="rec-menu-hd-tx">
                  <h3>{heading}</h3>
                  {headerMeta && (
                    <div className="rec-menu-meta" data-testid="wl-menu-meta">
                      {headerMeta}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={`round rec-menu-heart ${liked ? 'on' : ''}`}
                  aria-pressed={liked}
                  aria-label={liked ? 'Remove from record bag' : 'Add to record bag'}
                  data-testid="wl-menu-heart"
                  onClick={() => heartAndDownloadRecording(set)}
                >
                  <IconHeart filled={liked} width={20} height={20} />
                </button>
              </div>

              {downloadStatusText && (
                <div className="rec-menu-offline" data-testid="wl-menu-offline">
                  <span
                    className={`pill ${
                      offlineTask?.status === 'failed' || offlineTask?.status === 'cellular_blocked'
                        ? 'warn'
                        : 'blue'
                    }`}
                    data-testid="wl-menu-offline-status"
                  >
                    {downloadStatusText}
                  </span>
                  {offlineTask && (offlineTask.status === 'failed' || offlineTask.status === 'cellular_blocked') && (
                    <button
                      type="button"
                      className="btn-line rec-menu-retry"
                      data-testid="wl-menu-offline-retry"
                      onClick={() =>
                        void useWlOfflineDownloads.getState().retryDownload(set.id, {
                          bypassCellular: offlineTask.status === 'cellular_blocked',
                        })
                      }
                    >
                      {offlineTask.status === 'cellular_blocked' ? 'Download now' : 'Retry'}
                    </button>
                  )}
                </div>
              )}

              <div className="rec-menu-sec" data-section="play-share">
                <div className="rec-menu-sec-h">PLAY &amp; SHARE</div>
                <div className="rec-menu-list">
                  {surface === 'booth' && onShareFromCurrent && (
                    <button type="button" className="listbtn" onClick={() => runAndClose(onShareFromCurrent)}>
                      <IconShare width={18} height={18} />
                      <span className="tx">{`Share from ${formatDeckTime(currentTime)}`}</span>
                    </button>
                  )}
                  <button type="button" className="listbtn" onClick={() => runAndClose(onShareEntireSet)}>
                    <IconShare width={18} height={18} />
                    <span className="tx">Share entire set</span>
                  </button>
                  <button type="button" className="listbtn" onClick={() => runAndClose(onWatchOnYouTube)}>
                    <IconPlay width={18} height={18} />
                    <span className="tx">Watch on YouTube</span>
                  </button>
                  <button type="button" className="listbtn" onClick={() => runAndClose(onStartFromBeginning)}>
                    <IconRefresh width={18} height={18} />
                    <span className="tx">Start from beginning</span>
                  </button>
                </div>
              </div>

              <div className="rec-menu-sec" data-section="explore">
                <div className="rec-menu-sec-h">EXPLORE</div>
                <div className="rec-menu-list">
                  {surface === 'booth' && onOpenSetSleeve && (
                    <button type="button" className="listbtn" onClick={() => runAndClose(onOpenSetSleeve)}>
                      <IconList width={18} height={18} />
                      <span className="tx">Open set sleeve</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="listbtn"
                    onClick={() => {
                      if (isMultiArtist) {
                        setView('artists');
                      } else {
                        runAndClose(() => onOpenArtistBio(artists[0] ?? heading));
                      }
                    }}
                  >
                    <IconUser width={18} height={18} />
                    <span className="tx">Artist biography</span>
                    {isMultiArtist && <IconFwd className="rec-menu-chev" width={16} height={16} />}
                  </button>
                </div>
              </div>

              <div className="rec-menu-sec" data-section="manage">
                <div className="rec-menu-sec-h">MANAGE</div>
                <div className="rec-menu-list">
                  <button type="button" className="listbtn" onClick={() => setView('tracklist')}>
                    <IconList width={18} height={18} />
                    <span className="tx">Tracklist</span>
                    <IconFwd className="rec-menu-chev" width={16} height={16} />
                  </button>
                  <button type="button" className="listbtn" onClick={() => setView('event')}>
                    <IconBag width={18} height={18} />
                    <span className="tx">Change event</span>
                    <IconFwd className="rec-menu-chev" width={16} height={16} />
                  </button>
                  <button
                    type="button"
                    className="listbtn"
                    disabled={played}
                    onClick={() => runAndClose(onMarkAsPlayed)}
                  >
                    <IconCheck width={18} height={18} />
                    <span className="tx">{played ? 'Marked as played' : 'Mark as played'}</span>
                  </button>
                </div>
              </div>

              <div className="rec-menu-sec" data-section="report">
                <div className="rec-menu-sec-h">REPORT</div>
                <div className="rec-menu-list">
                  <button
                    type="button"
                    className="listbtn"
                    disabled={artistReportBusy || !reportSongId}
                    onClick={() => setView('report-artist')}
                  >
                    <IconMore width={18} height={18} />
                    <span className="tx">Report artist</span>
                    <IconFwd className="rec-menu-chev" width={16} height={16} />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="rec-menu-subhd">
                <button
                  type="button"
                  className="rec-menu-back"
                  aria-label="Back to menu"
                  onClick={() => setView('main')}
                >
                  <IconBack width={18} height={18} /> Back
                </button>
                <h3>{subViewTitle}</h3>
              </div>

              {view === 'artists' && (
                <div className="rec-menu-list">
                  {artists.map(name => (
                    <button
                      key={name}
                      type="button"
                      className="listbtn"
                      onClick={() => runAndClose(() => onOpenArtistBio(name))}
                    >
                      <IconUser width={18} height={18} />
                      <span className="tx">{name}</span>
                    </button>
                  ))}
                </div>
              )}

              {view === 'tracklist' && (
                <div className="rec-menu-list">
                  <button
                    type="button"
                    className="listbtn"
                    onClick={() => runAndClose(onOpenManualTracklist)}
                  >
                    <IconList width={18} height={18} />
                    <span className="tx">{hasTracklist ? 'Replace tracklist' : 'Add tracklist'}</span>
                  </button>
                  <button
                    type="button"
                    className="listbtn"
                    onClick={() => runAndClose(onSearchTracklistAgain)}
                  >
                    <IconRefresh width={18} height={18} />
                    <span className="tx">Search again / Report tracklist</span>
                  </button>
                </div>
              )}

              {view === 'event' && (
                <div className="rec-menu-list">
                  {knownFestivals.map(name => (
                    <button
                      key={name}
                      type="button"
                      className="listbtn"
                      onClick={() => runAndClose(() => onChangeEvent(name))}
                    >
                      {festival === name ? <IconCheck width={18} height={18} /> : <span className="rec-menu-spacer" aria-hidden="true" />}
                      <span className="tx">{name}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="listbtn"
                    onClick={() => runAndClose(() => onChangeEvent(null))}
                  >
                    {festival === null ? <IconCheck width={18} height={18} /> : <span className="rec-menu-spacer" aria-hidden="true" />}
                    <span className="tx">No event</span>
                  </button>
                </div>
              )}

              {view === 'report-artist' && reportSongId && (
                <div className="rec-menu-list">
                  <button
                    type="button"
                    className="listbtn"
                    disabled={artistReportBusy}
                    onClick={() => runAndClose(() => onReportArtist(reportSongId, 'missing'))}
                  >
                    <span className="tx">Artist is missing</span>
                  </button>
                  <button
                    type="button"
                    className="listbtn"
                    disabled={artistReportBusy}
                    onClick={() => runAndClose(() => onReportArtist(reportSongId, 'incorrect'))}
                  >
                    <span className="tx">Artist is incorrect</span>
                  </button>
                </div>
              )}
            </>
          )}

          <button type="button" className="btn-line sheet-cancel" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}
