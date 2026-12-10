import type { ArtistInfo, SearchResponse, SetInfo, SubsonicAlbum, SubsonicSong } from '../../types';
import type { WlSet } from '../data/library';

export const CATALOGUE_PAGE_SIZE = 20;
export const CATALOGUE_SEARCH_DEBOUNCE_MS = 250;

export type CatalogueFilter = 'all' | 'lt1' | '1to2' | 'gt2' | 'nofest' | 'bag' | 'unplayed' | 'offline';
export type CatalogueSort = 'new' | 'az' | 'long';

export interface CatalogueFilterPredicates {
  hasProgress?: (id: string) => boolean;
  isOffline?: (id: string) => boolean;
}

export function normalizeSetId(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

export function normalizeSubsonicAlbum(
  album: SubsonicAlbum | null | undefined,
  coverUrl: (id?: string | null, size?: number) => string,
): SetInfo | null {
  if (!album) return null;
  const id = normalizeSetId(album.id);
  if (!id) return null;
  const duration = typeof album.duration === 'number' && Number.isFinite(album.duration) && album.duration >= 0
    ? album.duration
    : 0;
  return {
    id,
    title: (album.title || album.name || 'Live Set').trim() || 'Live Set',
    artist: (album.artist || 'Unknown').trim() || 'Unknown',
    coverArt: coverUrl(album.coverArt || id, 300),
    duration,
    year: typeof album.year === 'number' && Number.isFinite(album.year) ? album.year : undefined,
    genre: typeof album.genre === 'string' ? album.genre : undefined,
  };
}

export function normalizeSubsonicSong(
  song: SubsonicSong | null | undefined,
  coverUrl: (id?: string | null, size?: number) => string,
): SetInfo | null {
  if (!song) return null;
  const rawSongId = normalizeSetId(song.id);
  const rawAlbumId = normalizeSetId(song.albumId);
  const id = rawAlbumId || rawSongId;
  if (!id) return null;
  const duration = typeof song.duration === 'number' && Number.isFinite(song.duration) && song.duration >= 0
    ? song.duration
    : 0;
  return {
    id,
    songId: rawAlbumId && rawSongId ? rawSongId : undefined,
    title: (song.album || song.title || 'Live Set').trim() || 'Live Set',
    artist: (song.artist || 'Unknown').trim() || 'Unknown',
    coverArt: coverUrl(song.coverArt || rawAlbumId || rawSongId, 300),
    duration,
    year: typeof song.year === 'number' && Number.isFinite(song.year) ? song.year : undefined,
    genre: typeof song.genre === 'string' ? song.genre : undefined,
  };
}

/** Deduplicate sets by normalized ID, preserving the first occurrence's order and metadata. */
export function mergeSetsById<T extends { id: string }>(...lists: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const list of lists) {
    for (const item of list) {
      const id = normalizeSetId(item.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(item.id === id ? item : { ...item, id });
    }
  }
  return out;
}

export function normalizeSearch3Response(
  resp: SearchResponse | null | undefined,
  coverUrl: (id?: string | null, size?: number) => string,
): { sets: SetInfo[]; artists: ArtistInfo[]; rawAlbumCount: number } {
  const result = resp?.searchResult3;
  const rawAlbums = Array.isArray(result?.album) ? result.album : [];
  const rawSongs = Array.isArray(result?.song) ? result.song : [];
  const rawArtists = Array.isArray(result?.artist) ? result.artist : [];

  const albumSets = rawAlbums
    .map(a => normalizeSubsonicAlbum(a, coverUrl))
    .filter((s): s is SetInfo => s !== null);
  const songSets = rawSongs
    .map(s => normalizeSubsonicSong(s, coverUrl))
    .filter((s): s is SetInfo => s !== null);

  const artists: ArtistInfo[] = [];
  const seenArtists = new Set<string>();
  for (const a of rawArtists) {
    const id = normalizeSetId(a?.id);
    const name = typeof a?.name === 'string' ? a.name.trim() : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenArtists.has(key)) continue;
    seenArtists.add(key);
    artists.push({
      id: id || key.replace(/\s+/g, '-'),
      name,
      image: a.artistImageUrl || (a.coverArt ? coverUrl(a.coverArt, 300) : ''),
      genres: [],
      setCount: typeof a.albumCount === 'number' && Number.isFinite(a.albumCount) ? a.albumCount : 0,
    });
  }

  return {
    sets: mergeSetsById(albumSets, songSets),
    artists,
    rawAlbumCount: rawAlbums.length,
  };
}

export function matchLocalQuery(sets: readonly WlSet[], q: string): WlSet[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [...sets];
  return sets.filter(s =>
    `${s.artist} ${s.title} ${s.festivalName ?? ''} ${s.catNo}`.toLowerCase().includes(needle) ||
    (s.tracklist ?? []).some(t => `${t.artist} ${t.title}`.toLowerCase().includes(needle)),
  );
}

export function applyFilterAndSort(
  sets: readonly WlSet[],
  filter: CatalogueFilter,
  sort: CatalogueSort,
  liked: readonly string[],
  predicates?: CatalogueFilterPredicates,
): WlSet[] {
  let out = [...sets];
  if (filter === 'lt1') out = out.filter(s => s.duration < 3600);
  if (filter === '1to2') out = out.filter(s => s.duration >= 3600 && s.duration < 7200);
  if (filter === 'gt2') out = out.filter(s => s.duration >= 7200);
  if (filter === 'nofest') out = out.filter(s => !s.festivalName);
  if (filter === 'bag') out = out.filter(s => liked.includes(s.id));
  if (filter === 'unplayed' && predicates?.hasProgress) out = out.filter(s => !predicates.hasProgress!(s.id));
  if (filter === 'offline' && predicates?.isOffline) out = out.filter(s => predicates.isOffline!(s.id));
  if (sort === 'az') out.sort((a, b) => a.artist.localeCompare(b.artist));
  if (sort === 'long') out.sort((a, b) => b.duration - a.duration);
  return out;
}

export function mergeDjsByName(
  local: readonly ArtistInfo[],
  server: readonly ArtistInfo[],
  q: string,
): ArtistInfo[] {
  const needle = q.trim().toLowerCase();
  const matchedLocal = needle
    ? local.filter(a => a.name.toLowerCase().includes(needle))
    : [...local];
  const seen = new Set(matchedLocal.map(a => a.name.trim().toLowerCase()));
  const out = [...matchedLocal];
  for (const a of server) {
    const key = a.name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}
