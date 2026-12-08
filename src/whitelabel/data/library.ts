import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import {
  getFestivals, getRecentSets, subscribeRecentSets, getDJs, subscribeLibrary, getAccountGeneration,
} from '../../services/discoveryApi';
import { getAlbumList, getCoverUrl, getStarred } from '../../services/subsonic';
import { usePlayerStore } from '../../stores/playerStore';
import type { SetInfo } from '../../types';
import { CATALOGUE_PAGE_SIZE, mergeSetsById, normalizeSubsonicAlbum } from '../lib/catalogueLogic';
import { catalogueNumber, extractFestivalName } from '../lib/wlLogic';

/**
 * WL data layer = the EXISTING PWA services (discoveryApi/subsonic) and the shared
 * player store. Nothing here talks to a new endpoint or mutates server data.
 */

export interface WlSet extends SetInfo {
  catNo: string;
  /** Festival detected from the title (heuristic, HANDOFF §6 `extractFestivalName`); null → Unsorted. */
  festivalName: string | null;
}

// Fallback names so detection works before /api/festivals answers. Heuristic only.
const KNOWN_FESTIVALS = [
  'Awakenings', 'Tomorrowland', 'Time Warp', 'ANTS', 'Ultra', 'EDC', 'Dekmantel', 'DGTL', 'ADE',
  'Mysteryland', 'Sónar', 'Sonar', 'Movement', 'Creamfields', 'Parookaville', 'Loveland', 'Kappa FuturFestival',
];

type LoadState = 'idle' | 'loading' | 'ready' | 'error';
type PageState = 'idle' | 'loading' | 'error';
interface WlLibraryStatus {
  recent: LoadState;
  starred: SetInfo[] | null;
  starredState: LoadState;
  extraSets: SetInfo[];
  pageOffset: number;
  hasMorePages: boolean;
  pageState: PageState;
  pageGeneration: number;
  set: (patch: Partial<Omit<WlLibraryStatus, 'set'>>) => void;
}
export const useWlLibraryStatus = create<WlLibraryStatus>((set) => ({
  recent: 'idle',
  starred: null,
  starredState: 'idle',
  extraSets: [],
  pageOffset: 0,
  hasMorePages: true,
  pageState: 'idle',
  pageGeneration: -1,
  set: (patch) => set(patch),
}));

/** Mount once inside the authenticated shell. */
export function useWlLibraryLoader(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const generation = getAccountGeneration();
    const current = () => alive && generation === getAccountGeneration();
    const status = useWlLibraryStatus.getState();
    const player = usePlayerStore.getState();
    status.set({
      recent: 'loading',
      extraSets: [],
      pageOffset: 0,
      hasMorePages: true,
      pageState: 'idle',
      pageGeneration: generation,
    });
    const unsubRecent = subscribeRecentSets(sets => {
      if (!current()) return;
      usePlayerStore.getState().setRecentSets(sets);
      const st = useWlLibraryStatus.getState();
      const baseOffset = st.pageGeneration === generation && st.pageOffset > sets.length ? st.pageOffset : sets.length;
      useWlLibraryStatus.getState().set({
        recent: 'ready',
        pageOffset: baseOffset,
        hasMorePages: st.extraSets.length > 0 ? st.hasMorePages : sets.length >= CATALOGUE_PAGE_SIZE,
        pageGeneration: generation,
      });
    });
    const unsubDjs = subscribeLibrary(djs => { if (current()) usePlayerStore.getState().setArtists(djs); });
    getRecentSets()
      .then(sets => { if (current() && sets.length === 0 && usePlayerStore.getState().recentSets.length === 0) useWlLibraryStatus.getState().set({ recent: 'ready' }); })
      .catch(() => { if (current() && usePlayerStore.getState().recentSets.length === 0) useWlLibraryStatus.getState().set({ recent: 'error' }); });
    getFestivals().then(list => { if (current()) player.setFestivals(list || []); }).catch(() => {});
    getDJs().catch(() => {});
    return () => { alive = false; unsubRecent(); unsubDjs(); };
  }, [enabled]);
}

export async function loadStarredSets(): Promise<void> {
  const status = useWlLibraryStatus.getState();
  status.set({ starredState: 'loading' });
  const generation = getAccountGeneration();
  try {
    const sets = await getStarred();
    if (generation !== getAccountGeneration()) return;
    useWlLibraryStatus.getState().set({ starred: sets, starredState: 'ready' });
  } catch {
    useWlLibraryStatus.getState().set({ starredState: 'error' });
  }
}

export function useKnownFestivalNames(): string[] {
  const festivals = usePlayerStore(s => s.festivals);
  return useMemo(() => [...new Set([...festivals.map(f => f.name).filter(Boolean), ...KNOWN_FESTIVALS])], [festivals]);
}

export function toWlSets(sets: readonly SetInfo[], known: readonly string[]): WlSet[] {
  return sets.map((s, i) => ({
    ...s,
    catNo: catalogueNumber(i, sets.length),
    festivalName: extractFestivalName(`${s.title} ${s.festival && s.festival !== 'Festival Live' ? s.festival : ''}`, known),
  }));
}

export function useWlSets(): WlSet[] {
  const recent = usePlayerStore(s => s.recentSets);
  const known = useKnownFestivalNames();
  return useMemo(() => toWlSets(recent, known), [recent, known]);
}

export async function loadNextCataloguePage(): Promise<void> {
  const generation = getAccountGeneration();
  const status = useWlLibraryStatus.getState();
  if (status.pageState === 'loading') return;
  const recent = usePlayerStore.getState().recentSets;
  const sameGen = status.pageGeneration === generation;
  const currentExtra = sameGen ? status.extraSets : [];
  const offset = sameGen && status.pageOffset > 0 ? status.pageOffset : recent.length;
  status.set({ pageState: 'loading', pageGeneration: generation });
  try {
    const resp = await getAlbumList('newest', { size: CATALOGUE_PAGE_SIZE, offset });
    if (generation !== getAccountGeneration()) return;
    const rawAlbums = resp?.albumList2?.album ?? resp?.albumList?.album ?? [];
    const normalized = Array.isArray(rawAlbums)
      ? rawAlbums.map(a => normalizeSubsonicAlbum(a, getCoverUrl)).filter((s): s is SetInfo => s !== null)
      : [];
    const existingIds = new Set(mergeSetsById(recent, currentExtra).map(s => s.id));
    const added = normalized.filter(s => !existingIds.has(s.id));
    const nextExtra = mergeSetsById(currentExtra, added);
    const nextOffset = offset + (Array.isArray(rawAlbums) ? rawAlbums.length : 0);
    const hasMore = Array.isArray(rawAlbums) && rawAlbums.length >= CATALOGUE_PAGE_SIZE && added.length > 0;
    useWlLibraryStatus.getState().set({
      extraSets: nextExtra,
      pageOffset: nextOffset,
      hasMorePages: hasMore,
      pageState: 'idle',
      pageGeneration: generation,
    });
  } catch {
    if (generation !== getAccountGeneration()) return;
    useWlLibraryStatus.getState().set({ pageState: 'error' });
  }
}

export function useWlCatalogueSets(): WlSet[] {
  const recent = usePlayerStore(s => s.recentSets);
  const extraSets = useWlLibraryStatus(s => s.extraSets);
  const pageGeneration = useWlLibraryStatus(s => s.pageGeneration);
  const known = useKnownFestivalNames();
  return useMemo(() => {
    const extra = pageGeneration === getAccountGeneration() ? extraSets : [];
    return toWlSets(mergeSetsById(recent, extra), known);
  }, [recent, extraSets, pageGeneration, known]);
}
