import { useEffect, useMemo, useState } from 'react';
import { getAccountGeneration } from '../../services/discoveryApi';
import { getAlbumList, getCoverUrl } from '../../services/subsonic';
import { usePlayerStore } from '../../stores/playerStore';
import type { SetInfo } from '../../types';
import { mergeSetsById, normalizeSubsonicAlbum } from '../lib/catalogueLogic';
import { toWlSets, type WlSet } from './library';

const PAGE_SIZE = 100;
const CACHE_MS = 5 * 60 * 1000;
const MAX_PAGES = 20;
type Phase = 'idle' | 'loading' | 'ready' | 'partial' | 'error';
type Result = { phase: 'ready' | 'partial' | 'error'; sets: SetInfo[] };
type Snapshot = { generation: number; phase: Phase; sets: SetInfo[] };
type Cache = { generation: number; until: number; request: Promise<Result> };
let cached: Cache | null = null;

function readIndex(generation: number) {
  if (cached?.generation === generation && cached.until > Date.now()) return cached.request;
  const request = readPages(generation).then(result => {
    entry.until = result.phase === 'error' ? 0 : Date.now() + CACHE_MS;
    if (generation !== getAccountGeneration() && cached === entry) cached = null;
    return result;
  });
  const entry: Cache = { generation, until: Infinity, request };
  cached = entry;
  return entry.request;
}

async function readPages(generation: number): Promise<Result> {
  const seen = new Set<string>();
  const sets: SetInfo[] = [];
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      if (generation !== getAccountGeneration()) return { phase: 'error', sets: [] };
      // Read the same account-scoped endpoint as Catalogue, without changing its paging state.
      const res = await getAlbumList('newest', { offset: page * PAGE_SIZE, size: PAGE_SIZE });
      if (generation !== getAccountGeneration()) return { phase: 'error', sets: [] };
      const albums = res?.albumList2?.album ?? res?.albumList?.album ?? [];
      if (!Array.isArray(albums)) return { phase: 'error', sets };
      let fresh = 0;
      for (const album of albums) {
        const set = normalizeSubsonicAlbum(album, getCoverUrl);
        if (!set || seen.has(set.id)) continue;
        seen.add(set.id);
        sets.push(set);
        fresh++;
      }
      if (albums.length < PAGE_SIZE) return { phase: 'ready', sets };
      if (!fresh) return { phase: 'partial', sets };
    }
    return { phase: 'partial', sets };
  } catch {
    return { phase: 'error', sets };
  }
}

/** Index the library once per account in Dig, while the newest 20 stay instantly usable. */
export function useCrateLibrary(enabled: boolean, recent: WlSet[], known: readonly string[]) {
  const generation = getAccountGeneration();
  const recentRaw = usePlayerStore(s => s.recentSets);
  const [snapshot, setSnapshot] = useState<Snapshot>({ generation, phase: 'idle', sets: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setSnapshot(previous => ({
      generation, phase: 'loading',
      sets: previous.generation === generation ? previous.sets : [],
    }));
    void readIndex(generation).then(({ phase, sets }) => {
      if (active && generation === getAccountGeneration()) setSnapshot({ generation, phase, sets });
    });
    return () => { active = false; };
  }, [enabled, generation, attempt]);

  const sets = useMemo(() => snapshot.generation === generation && snapshot.sets.length
    ? toWlSets(mergeSetsById(recentRaw, snapshot.sets), known)
    : recent, [snapshot, generation, recentRaw, known, recent]);
  return { sets, phase: snapshot.generation === generation ? snapshot.phase : 'idle', retry: () => setAttempt(n => n + 1) };
}
