import { useRef, useState, type PointerEvent } from 'react';
import type { SetInfo, TrackCue } from '../../types';
import { formatTime } from '../../utils/format';
import {
  cueMomentLookupKey,
  findFavouriteMoment,
  useFavouriteActions,
  type FavouriteMomentInput,
  type FavouriteTrack,
} from '../data/favourites';
import { shareRecording } from '../lib/shareRecording';
import {
  SWIPE_AXIS_RATIO, SWIPE_THRESHOLD_PX, buildSpotifySearchUrl, buildTrackShareText, clampSwipeOffset,
  formatDeckTime, isIdTrack, resolveSwipeAction,
} from '../lib/wlLogic';
import { useWlUiStore } from '../state/wlUiStore';
import { ActionSheet } from './ActionSheet';
import { IconHeart, IconMore, IconPlay, IconShare, IconSpotify } from './icons';

interface TrackListProps {
  set: SetInfo;
  tracks: TrackCue[];
  /** Index of the playing track when this set is on the deck, else -1. */
  currentIndex: number;
  onPlayFrom: (track: TrackCue) => void;
  /** Original 1-based track numbers when `tracks` is a filtered subset (booth "IDs" chip). */
  numbers?: number[];
  /** Accessible list name; defaults to "Tracklist, N tracks". */
  label?: string;
  showHint?: boolean;
  /** Already-favourited moment keys (Set of `setId:startSec` or server moment keys, or Map from lookup key -> moment_key). */
  favouriteMomentKeys?: ReadonlySet<string> | ReadonlyMap<string, string>;
  /** Loaded favourite track moments for resolving server moment_keys and pressed state. */
  favouriteTracks?: readonly FavouriteTrack[] | null;
  /** Optional favourite toggle handler; falls back to internal `useFavouriteActions()`. */
  onToggleFavourite?: (input: FavouriteMomentInput, existingMomentKey?: string | null) => Promise<boolean | void> | void;
  /** Key currently being saved (disables that row's heart button while in flight). */
  savingFavouriteKey?: string | null;
  /** Lookup keys whose favourite write is queued for the server (offline outbox). */
  syncingFavouriteKeys?: ReadonlySet<string>;
}

/** Direction decided for WL (vooronderzoek §5): swipe LEFT = share, swipe RIGHT = Spotify search. */
export async function shareTrack(set: SetInfo, track: TrackCue, toast: (m: string) => void) {
  const text = buildTrackShareText(track, set.artist, set.title);
  await shareRecording(set, Math.floor(track.timeSec), toast, text);
}

export function openSpotifySearch(track: TrackCue, toast: (m: string) => void) {
  const url = buildSpotifySearchUrl(track);
  if (!url) { toast('No Spotify search for an ID track'); return; }
  window.open(url, '_blank', 'noopener,noreferrer');
}

function TrackRow({
  set,
  track,
  n,
  isCurrent,
  isFavourited,
  isSyncing,
  onPlayFrom,
  onToggleFavourite,
  onMenu,
}: {
  set: SetInfo;
  track: TrackCue;
  n: number;
  isCurrent: boolean;
  isFavourited: boolean;
  isSyncing: boolean;
  onPlayFrom: () => void;
  onToggleFavourite: () => void;
  onMenu: () => void;
}) {
  const toast = useWlUiStore(s => s.showToast);
  const [dx, setDx] = useState(0);
  const g = useRef<{ id: number; x: number; y: number; mode: 'pending' | 'swipe' | 'scroll' } | null>(null);
  const suppressUntil = useRef(0);
  const id = isIdTrack(track);
  const label = id ? 'ID – ID' : `${track.artist ? `${track.artist} – ` : ''}${track.title}`;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.more, .fav')) return;
    g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: 'pending' };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    const mx = e.clientX - s.x, my = e.clientY - s.y;
    if (s.mode === 'pending' && Math.hypot(mx, my) > 8) {
      s.mode = Math.abs(mx) > SWIPE_AXIS_RATIO * Math.abs(my) ? 'swipe' : 'scroll';
      if (s.mode === 'swipe') { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ } }
    }
    if (s.mode === 'swipe') setDx(clampSwipeOffset(mx, id));
  };
  const finish = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    g.current = null;
    if (s.mode === 'pending') return; // a real tap: the button's click handles it
    suppressUntil.current = performance.now() + 250; // a swipe or drag never seeks
    if (s.mode !== 'swipe') return;
    const action = cancelled ? null : resolveSwipeAction(e.clientX - s.x, e.clientY - s.y, id);
    setDx(0);
    if (action === 'share') void shareTrack(set, track, toast);
    if (action === 'spotify') openSpotifySearch(track, toast);
  };

  const reveal = Math.min(1, Math.abs(dx) / SWIPE_THRESHOLD_PX);
  return (
    <li className="trk-wrap">
      <div className="trk-under" aria-hidden="true">
        <span className="u-spotify" style={{ opacity: dx > 0 ? reveal : 0, transform: `scale(${0.7 + 0.3 * reveal})` }}><IconSpotify /> Spotify</span>
        <span className="u-share" style={{ opacity: dx < 0 ? reveal : 0, transform: `scale(${0.7 + 0.3 * reveal})` }}>Share <IconShare /></span>
      </div>
      <div className={`trk ${id ? 'id' : ''} ${isCurrent ? 'cur' : ''}`} style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        data-track-index={n} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={e => finish(e, false)} onPointerCancel={e => finish(e, true)}>
        <button type="button" className="trk-main" aria-current={isCurrent ? 'true' : undefined}
          aria-label={`Play from ${formatDeckTime(track.timeSec)}: track ${n}, ${label}`}
          onClick={() => { if (performance.now() < suppressUntil.current) return; onPlayFrom(); }}>
          <span className="ts">{formatDeckTime(track.timeSec)}</span>
          <span className="trk-text">
            <span className="ti">{id ? 'ID – ID' : track.title}</span>
            <span className="ar">{id ? `Unknown track ${n}` : track.artist}</span>
          </span>
        </button>
        <button
          type="button"
          className={`fav ${isFavourited ? 'on' : ''} ${isSyncing ? 'sync' : ''}`}
          aria-pressed={isFavourited}
          aria-label={`${isFavourited ? `Remove ${label} from favourite tracks` : `Save ${label} to favourite tracks`}${isSyncing ? ' (waiting to sync)' : ''}`}
          data-sync={isSyncing ? '1' : undefined}
          onPointerDown={e => e.stopPropagation()}
          onClick={e => {
            e.stopPropagation();
            onToggleFavourite();
          }}
        >
          <IconHeart filled={isFavourited} />
        </button>
        <button type="button" className="more" aria-label={`More actions: ${label}`} aria-haspopup="dialog" onClick={onMenu}><IconMore /></button>
        {isCurrent && <span className="curbar" aria-hidden="true" />}
      </div>
    </li>
  );
}

export function TrackList({
  set,
  tracks,
  currentIndex,
  onPlayFrom,
  numbers,
  label,
  showHint = true,
  favouriteMomentKeys,
  favouriteTracks,
  onToggleFavourite,
  savingFavouriteKey,
  syncingFavouriteKeys,
}: TrackListProps) {
  const toast = useWlUiStore(s => s.showToast);
  const fallbackFav = useFavouriteActions();
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const menuTrack = menuFor !== null ? tracks[menuFor] : null;
  const activeSavingKey = savingFavouriteKey ?? fallbackFav.savingKey;
  const activeSyncingKeys = syncingFavouriteKeys ?? fallbackFav.pendingKeys;

  const resolveMomentMatch = (track: TrackCue): { favourited: boolean; momentKey: string | null; lookupKey: string } => {
    const startSec = Math.max(0, Math.floor(track.timeSec));
    const lookupKey = cueMomentLookupKey(set.id, startSec);
    const matched = findFavouriteMoment(favouriteTracks, set.id, startSec, track.artist, track.title);
    if (matched) {
      return { favourited: true, momentKey: matched.momentKey || null, lookupKey };
    }
    if (favouriteMomentKeys instanceof Map) {
      const key = favouriteMomentKeys.get(lookupKey) ?? null;
      return { favourited: key !== null, momentKey: key, lookupKey };
    }
    if (favouriteMomentKeys instanceof Set) {
      const has = favouriteMomentKeys.has(lookupKey);
      return { favourited: has, momentKey: has ? lookupKey : null, lookupKey };
    }
    return { favourited: false, momentKey: null, lookupKey };
  };

  const handleToggleFavourite = async (track: TrackCue) => {
    const { favourited, momentKey } = resolveMomentMatch(track);
    const startSec = Math.max(0, Math.floor(track.timeSec));
    const remix = (track as TrackCue & { remix?: string }).remix;
    const payload: FavouriteMomentInput = {
      set_id: set.id,
      start_seconds: startSec,
      artist: track.artist,
      title: track.title,
      ...(remix ? { remix } : {}),
      display_time: formatTime(track.timeSec),
      set_title: set.title,
      dj_name: set.artist,
    };
    try {
      const action = onToggleFavourite ?? fallbackFav.toggle;
      const result = await action(payload, momentKey);
      if (result === false || (result === undefined && favourited)) {
        toast('Removed from favourite tracks');
      } else {
        toast('Saved to favourite tracks');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update favourite track');
    }
  };

  return (
    <>
      {showHint && <p className="kicker swipe-hint">← swipe to share · swipe right for Spotify → · or use ⋯</p>}
      <ol className="tl" aria-label={label ?? `Tracklist, ${tracks.length} tracks`}>
        {tracks.map((t, i) => {
          const match = resolveMomentMatch(t);
          const isSaving = activeSavingKey !== null && (activeSavingKey === match.momentKey || activeSavingKey === match.lookupKey);
          const isSyncing = activeSyncingKeys.has(match.lookupKey);
          return (
            <TrackRow
              key={`${numbers?.[i] ?? i}-${t.timeSec}`}
              set={set}
              track={t}
              n={numbers?.[i] ?? i + 1}
              isCurrent={i === currentIndex}
              isFavourited={match.favourited}
              isSyncing={isSyncing || isSaving}
              onPlayFrom={() => onPlayFrom(t)}
              onToggleFavourite={() => void handleToggleFavourite(t)}
              onMenu={() => setMenuFor(i)}
            />
          );
        })}
      </ol>
      {menuTrack && (
        <ActionSheet
          title={isIdTrack(menuTrack) ? 'ID – ID' : menuTrack.title}
          subtitle={`${isIdTrack(menuTrack) ? 'Unknown artist' : menuTrack.artist} · at ${formatDeckTime(menuTrack.timeSec)}`}
          onClose={() => setMenuFor(null)}
          actions={[
            { label: 'Play from here', hint: formatDeckTime(menuTrack.timeSec), icon: <IconPlay width={22} height={22} />, onSelect: () => onPlayFrom(menuTrack) },
            { label: 'Share track', hint: 'Swipe left on the row does the same', icon: <IconShare width={22} height={22} />, onSelect: () => void shareTrack(set, menuTrack, toast) },
            { label: 'Search on Spotify', hint: isIdTrack(menuTrack) ? 'Not available for an ID' : 'Swipe right on the row does the same', icon: <IconSpotify width={22} height={22} />, disabled: isIdTrack(menuTrack), onSelect: () => openSpotifySearch(menuTrack, toast) },
          ]}
        />
      )}
    </>
  );
}
