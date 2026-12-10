import { create } from 'zustand';

/**
 * Per-sleeve local metadata the White Label app keeps on the device: a refiled event
 * and a "played" mark. The Android reference does the same (a local festival override
 * and `markedAsPlayedLocally`) — it never writes these to the catalogue, so this store
 * is deliberately local-only and namespaced away from Crystal's keys.
 */

export interface SetExtras {
  /** `null` means "no event", `undefined` means "never refiled" (follow the detection). */
  festivalOverride?: string | null;
  played?: boolean;
}

const STORAGE_KEY = 'wl-set-extras-v1';

function readAll(): Record<string, SetExtras> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, SetExtras> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!id || !value || typeof value !== 'object') continue;
      const entry = value as Record<string, unknown>;
      const extras: SetExtras = {};
      if ('festivalOverride' in entry) {
        extras.festivalOverride = typeof entry.festivalOverride === 'string' && entry.festivalOverride.trim()
          ? entry.festivalOverride.trim()
          : null;
      }
      if (entry.played === true) extras.played = true;
      out[id] = extras;
    }
    return out;
  } catch {
    return {};
  }
}

interface SetExtrasState {
  byId: Record<string, SetExtras>;
  setFestivalOverride: (setId: string, festival: string | null) => void;
  markPlayed: (setId: string, played?: boolean) => void;
  reset: (setId: string) => void;
}

function persist(byId: Record<string, SetExtras>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(byId));
  } catch {
    // Private mode / quota: the value still applies for this session.
  }
}

export const useSetExtrasStore = create<SetExtrasState>((set, get) => ({
  byId: typeof localStorage === 'undefined' ? {} : readAll(),
  setFestivalOverride: (setId, festival) => {
    const byId = { ...get().byId, [setId]: { ...(get().byId[setId] ?? {}), festivalOverride: festival } };
    persist(byId);
    set({ byId });
  },
  markPlayed: (setId, played = true) => {
    const byId = { ...get().byId, [setId]: { ...(get().byId[setId] ?? {}), played } };
    persist(byId);
    set({ byId });
  },
  reset: (setId) => {
    const byId = { ...get().byId };
    delete byId[setId];
    persist(byId);
    set({ byId });
  },
}));

/** Effective event for a sleeve: a refiled value wins, otherwise the detected festival. */
export function effectiveFestival(setId: string, detected: string | null | undefined): string | null {
  const extras = useSetExtrasStore.getState().byId[setId];
  if (extras && 'festivalOverride' in extras) return extras.festivalOverride ?? null;
  return detected ?? null;
}
