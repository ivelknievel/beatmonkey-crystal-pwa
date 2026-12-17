import { useEffect, useMemo, useRef, useState } from 'react';
import { loadStarredSets, toWlSets, useKnownFestivalNames, useWlCatalogueSets, useWlLibraryStatus } from '../data/library';
import { useWlNavigate } from '../state/nav';
import { SetRow } from '../components/SetRow';
import { IconTrash } from '../components/icons';
import { useFavouriteActions, useFavouriteTracks, type FavouriteTrack } from '../data/favourites';
import { formatBytes, listOfflineSets, offlineSupported, removeOfflineSet, type OfflineSet } from '../lib/offline';

import { getAlbum, getSong, search3, SubsonicError } from '../../services/subsonic';

async function resolveFavouriteAlbum(track: FavouriteTrack): Promise<string | null> {
  const savedSet = track.setId?.trim();
  if (savedSet) {
    try {
      const current = (await getAlbum(savedSet))?.album?.id;
      if (typeof current === 'string' && current === savedSet) return current;
    } catch (error) {
      // Only a missing album is a reason to remap, not an expired session or a network failure.
      if (!(error instanceof SubsonicError && error.code === 70)) throw error;
    }
  }

  // Some older clients saved a media-file id in the set_id field.
  const mediaIds = [...new Set([track.mediaId?.trim(), savedSet].filter((id): id is string => !!id))];
  for (const id of mediaIds) {
    try {
      const song = (await getSong(id)).song;
      if (song?.id === id && song.albumId) return song.albumId;
    } catch (error) {
      if (!(error instanceof SubsonicError && error.code === 70)) throw error;
    }
  }

  // A metadata-only fallback requires the complete title AND performer, and a single result.
  // Don't strap a saved timestamp onto a different recording because titles resemble one another.
  const normalize = (value?: string | null) =>
    (value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  const title = normalize(track.setTitle);
  const dj = normalize(track.djName);
  if (!title || !dj || dj === 'unknown' || dj === 'unknown artist') return null;
  const response = await search3(track.setTitle!.trim(), { albumCount: 50, artistCount: 0, songCount: 0 });
  const albums = response.searchResult3?.album ?? [];
  if (albums.length >= 50) return null;
  const exact = new Set(albums.filter(a =>
    a.id && normalize(a.name || a.title) === title && normalize(a.artist) === dj,
  ).map(a => a.id));
  return exact.size === 1 ? [...exact][0] ?? null : null;
}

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
  const [offlineSets, setOfflineSets] = useState<OfflineSet[]>([]);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const starred = useWlLibraryStatus(s => s.starred);
  const state = useWlLibraryStatus(s => s.starredState);
  const known = useKnownFestivalNames();
  const catalogue = useWlCatalogueSets();
  const favourites = useFavouriteTracks(seg === 'tracks');
  const favActions = useFavouriteActions(favourites.reload);
  useEffect(() => { void loadStarredSets(); }, []);
  useEffect(() => { if (seg === 'offline') setOfflineSets(listOfflineSets()); }, [seg]);
  const sets = useMemo(() => toWlSets(starred ?? [], known), [starred, known]);

  const [openError, setOpenError] = useState<string | null>(null);
  const openRequest = useRef(0);
  useEffect(() => () => { openRequest.current++; }, [seg]);
  const openFavourite = async (track: FavouriteTrack) => {
    const request = ++openRequest.current;
    setOpenError(null);
    try {
      const cachedId = catalogue.find(set => set.id === track.setId)?.id;
      const id = cachedId ?? await resolveFavouriteAlbum(track);
      if (openRequest.current !== request) return;
      if (!id) {
        setOpenError('This favourite could not be matched to a set in the catalogue. It is still saved.');
        return;
      }
      const at = track.startSeconds !== null && track.startSeconds > 0 ? `?t=${Math.floor(track.startSeconds)}` : '';
      go(`/dig/set/${encodeURIComponent(id)}${at}`);
    } catch {
      if (openRequest.current === request) {
        setOpenError('Could not open this favourite right now. Try again when online.');
      }
    }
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
          {openError && <div className="fav-error" role="alert">{openError}</div>}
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
          ) : offlineSets.length === 0 ? (
            <div className="empty"><div className="big">no sets stored offline</div>In the booth, open the ⋮ menu and choose Download for offline.</div>
          ) : (
            <>
              {offlineError && <div className="fav-error" role="alert">{offlineError}</div>}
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
                        void removeOfflineSet(item.albumId)
                          .then(() => setOfflineSets(listOfflineSets()))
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
