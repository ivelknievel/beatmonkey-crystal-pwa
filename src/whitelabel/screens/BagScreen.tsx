import { useEffect, useMemo, useState } from 'react';
import { loadStarredSets, toWlSets, useKnownFestivalNames, useWlLibraryStatus } from '../data/library';
import { useWlNavigate } from '../state/nav';
import { SetRow } from '../components/SetRow';
import { IconTrash } from '../components/icons';
import { useFavouriteActions, useFavouriteTracks, type FavouriteTrack } from '../data/favourites';
import { formatBytes, offlineSupported } from '../lib/offline';
import { useWlOfflineDownloads } from '../state/wlOfflineDownloads';

type Seg = 'tracks' | 'sets' | 'offline';

function FavouriteTrackRow({
  track,
  removing,
  syncing,
  onOpen,
  onRemove,
}: {
  track: FavouriteTrack;
  removing: boolean;
  syncing: boolean;
  onOpen: (t: FavouriteTrack) => void;
  onRemove: (momentKey: string) => void;
}) {
  const sub = [track.djName || track.setTitle, track.remix].filter(Boolean).join(' · ');
  const label = `${track.artist} – ${track.title}${track.displayTime ? `, ${track.displayTime}` : ''}`;
  return (
    <li className="row-fav-item">
      <button type="button" className="row row-fav" onClick={() => onOpen(track)} aria-label={label}>
        <div className="t">{track.displayTime ?? '--:--'}</div>
        <div className="row-mid">
          <div className="a">{track.artist}</div>
          <div className="b">{track.title}</div>
          <div className="flags">
            {sub && <span className="mini blue">{sub}</span>}
            {!track.setId && <span className="mini">NO SET</span>}
            {syncing && <span className="mini sync" data-testid="wl-fav-syncing">SYNC</span>}
          </div>
        </div>
      </button>
      <button
        type="button"
        className="row-fav-del"
        aria-label={`Remove ${track.artist} – ${track.title} from favourite tracks`}
        disabled={removing || !track.momentKey}
        onClick={() => onRemove(track.momentKey)}
      >
        <IconTrash />
      </button>
    </li>
  );
}

/** HANDOFF §4.5. "Sets" = existing Subsonic stars, "Tracks" = Core favourite track moments. */
export function BagScreen() {
  const go = useWlNavigate();
  const [seg, setSeg] = useState<Seg>('sets');
  const [removeError, setRemoveError] = useState<string | null>(null);
  const offlineSets = useWlOfflineDownloads(s => s.saved);
  const offlineTasks = useWlOfflineDownloads(s => s.tasks);
  const refreshOffline = useWlOfflineDownloads(s => s.refreshSaved);
  const deleteDownload = useWlOfflineDownloads(s => s.deleteDownload);
  const retryDownload = useWlOfflineDownloads(s => s.retryDownload);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const starred = useWlLibraryStatus(s => s.starred);
  const state = useWlLibraryStatus(s => s.starredState);
  const known = useKnownFestivalNames();
  const favourites = useFavouriteTracks(seg === 'tracks');
  const favActions = useFavouriteActions(favourites.reload);
  useEffect(() => { void loadStarredSets(); }, []);
  useEffect(() => { if (seg === 'offline') refreshOffline(); }, [seg, refreshOffline]);
  const pendingOfflineTasks = useMemo(() => Object.values(offlineTasks), [offlineTasks]);
  const sets = useMemo(() => toWlSets(starred ?? [], known), [starred, known]);

  const openFavourite = (track: FavouriteTrack) => {
    if (!track.setId) return;
    const at = track.startSeconds !== null && track.startSeconds > 0 ? `?t=${Math.floor(track.startSeconds)}` : '';
    go(`/dig/set/${encodeURIComponent(track.setId)}${at}`);
  };

  const handleRemoveFavourite = async (momentKey: string) => {
    setRemoveError(null);
    try {
      const track = favourites.tracks?.find(t => t.momentKey === momentKey);
      await favActions.remove(momentKey, { setId: track?.setId ?? null, startSeconds: track?.startSeconds ?? null });
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : 'Could not remove favourite track.');
    }
  };

  return (
    <div className="screen-bag">
      <div className="h-sec page-title"><h1>Record bag</h1></div>
      <div className="seg" role="tablist" aria-label="Record bag sections">
        {([['tracks', 'Tracks'], ['sets', 'Sets'], ['offline', 'Offline']] as [Seg, string][]).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={seg === k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{l}</button>
        ))}
      </div>
      {seg === 'sets' && (
        <div role="tabpanel" aria-label="Sets">
          {state === 'loading' && !starred && <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>OPENING THE BAG…</div>}
          {state === 'error' && <div className="empty" role="alert"><div className="big">bag unavailable</div>Favourites could not be loaded.</div>}
          {state === 'ready' && sets.length === 0 && <div className="empty"><div className="big">your bag is empty</div>Tap the bag button on a set to keep it here.</div>}
          <ul className="rows">{sets.map(s => <SetRow key={s.id} set={s} onOpen={x => go(`/bag/set/${encodeURIComponent(x.id)}`)} />)}</ul>
        </div>
      )}
      {seg === 'tracks' && (
        <div role="tabpanel" aria-label="Favourite tracks">
          {favourites.state === 'loading' && !favourites.tracks && <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>DIGGING OUT YOUR FAVOURITES…</div>}
          {favourites.state === 'error' && (
            <div className="empty" role="alert">
              <div className="big">favourites unavailable</div>
              Favourite tracks could not be loaded.
              <div><button type="button" className="btn-ink" onClick={() => void favourites.reload()}>Try again</button></div>
            </div>
          )}
          {favourites.state === 'ready' && (favourites.tracks?.length ?? 0) === 0 && (
            <div className="empty"><div className="big">no favourite tracks yet</div>Like a track in a set and it lands here.</div>
          )}
          {removeError && (
            <div className="fav-error" role="alert" data-testid="wl-fav-remove-error">{removeError}</div>
          )}
          <ul className="rows">
            {(favourites.tracks ?? []).map(t => (
              <FavouriteTrackRow
                key={t.momentKey || `${t.artist}-${t.title}`}
                track={t}
                removing={favActions.savingKey === t.momentKey}
                syncing={t.setId !== null && t.startSeconds !== null && favActions.pendingKeys.has(`${t.setId}:${Math.floor(t.startSeconds > 0 ? t.startSeconds : 0)}`)}
                onOpen={openFavourite}
                onRemove={(key) => void handleRemoveFavourite(key)}
              />
            ))}
          </ul>
        </div>
      )}
      {seg === 'offline' && (
        <div role="tabpanel" aria-label="Offline">
          {!offlineSupported() ? (
            <div className="empty"><div className="big">offline not available</div>This browser does not expose offline storage.</div>
          ) : offlineSets.length === 0 && pendingOfflineTasks.length === 0 ? (
            <div className="empty"><div className="big">no sets stored offline</div>Heart a set to keep it on this device for offline listening.</div>
          ) : (
            <>
              {offlineError && <div className="fav-error" role="alert">{offlineError}</div>}
              {pendingOfflineTasks.map(task => (
                <div
                  key={task.albumId}
                  className="offline-banner"
                  role={task.status === 'failed' ? 'alert' : 'status'}
                  data-testid="wl-offline-retry-banner"
                >
                  <span>
                    {task.set.title}: {task.status === 'downloading'
                      ? 'Downloading…'
                      : task.status === 'cellular_blocked'
                        ? 'Paused on cellular (Wi-Fi only)'
                        : task.error || 'Download failed'}
                  </span>
                  {task.status !== 'downloading' && (
                    <button
                      type="button"
                      className="btn-line"
                      onClick={() => void retryDownload(task.albumId, {
                        bypassCellular: task.status === 'cellular_blocked',
                      })}
                    >
                      {task.status === 'cellular_blocked' ? 'Download now' : 'Retry download'}
                    </button>
                  )}
                </div>
              ))}
              <ul className="rows">
                {offlineSets.map(item => (
                  <li key={item.albumId} className="row-fav-item">
                    <button type="button" className="row row-fav" onClick={() => go(`/dig/set/${encodeURIComponent(item.albumId)}`)}
                      aria-label={`${item.artist} – ${item.title}, ${formatBytes(item.bytes)}`}>
                      <div className="t">{formatBytes(item.bytes)}</div>
                      <div className="row-mid">
                        <div className="tt">{item.title}</div>
                        <div className="sub">{item.artist}</div>
                      </div>
                    </button>
                    <button type="button" className="row-fav-del" aria-label={`Delete ${item.artist} – ${item.title} from offline`}
                      onClick={() => {
                        setOfflineError(null);
                        void deleteDownload(item.albumId)
                          .catch(err => setOfflineError(err instanceof Error ? err.message : 'Could not delete this download.'));
                      }}>
                      <IconTrash />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
