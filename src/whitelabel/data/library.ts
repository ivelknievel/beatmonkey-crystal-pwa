import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import {
  getFestivals, getRecentSets, subscribeRecentSets, getDJs, subscribeLibrary, getAccountGeneration,
} from '../../services/discoveryApi';
import { getStarred } from '../../services/subsonic';
import { usePlayerStore } from '../../stores/playerStore';
import type { SetInfo } from '../../types';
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
interface WlLibraryStatus {
  recent: LoadState;
  starred: SetInfo[] | null;
  starredState: LoadState;
  set: (patch: Partial<Omit<WlLibraryStatus, 'set'>>) => void;
}
export const useWlLibraryStatus = create<WlLibraryStatus>((set) => ({
  recent: 'idle', starred: null, starredState: 'idle',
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
    status.set({ recent: 'loading' });
    const unsubRecent = subscribeRecentSets(sets => {
      if (!current()) return;
      usePlayerStore.getState().setRecentSets(sets);
      useWlLibraryStatus.getState().set({ recent: 'ready' });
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
