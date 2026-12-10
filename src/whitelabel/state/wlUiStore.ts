import { create } from 'zustand';
import { WL_DEFAULT_THEME, isWlThemeId, type WlThemeId } from '../theme/themes';

export type WlTab = 'dig' | 'catalogue' | 'bag' | 'studio';
export const WL_TABS: { id: WlTab; label: string; root: string }[] = [
  { id: 'dig', label: 'Dig', root: '/dig' },
  { id: 'catalogue', label: 'Catalogue', root: '/catalogue' },
  { id: 'bag', label: 'Record bag', root: '/bag' },
  { id: 'studio', label: 'Studio', root: '/studio' },
];

// Own storage namespace: never shares keys with the production PWA (`beatmonkey_*`, `bm_*`).
const THEME_KEY = 'wl-dev:theme';

function readTheme(): WlThemeId {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return isWlThemeId(v) ? v : WL_DEFAULT_THEME;
  } catch { return WL_DEFAULT_THEME; }
}

export function tabForPath(pathname: string): WlTab {
  const seg = pathname.replace(/^\/+/, '').split('/')[0];
  return (WL_TABS.find(t => t.id === seg)?.id) ?? 'dig';
}

export interface WlToast { id: number; message: string }

/** Tracklist lookup status for whatever is on the deck (booth: loading vs. genuinely empty). */
export type DeckTracklistState = 'idle' | 'loading' | 'ready' | 'empty';

interface WlUiState {
  theme: WlThemeId;
  setTheme: (theme: WlThemeId) => void;
  /** Last visited location per tab — the URL stays the source of truth (vooronderzoek §2). */
  lastPathByTab: Record<WlTab, string>;
  rememberPath: (path: string) => void;
  /** `seq` bumps on every explicit crate choice so the crate resets even mid-animation. */
  /** `pick` (transient): set ID rotated to the front of the "random" crate. */
  crate: { name: string; index: number; seq: number; pick?: string };
  setCrate: (name: string, index?: number, pick?: string) => void;
  setCrateIndex: (index: number) => void;
  catalogueQuery: string;
  setCatalogueQuery: (q: string) => void;
  deckTracklist: { setId: string | null; state: DeckTracklistState };
  setDeckTracklist: (setId: string | null, state: DeckTracklistState) => void;
  toast: WlToast | null;
  showToast: (message: string) => void;
  clearToast: () => void;
}

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useWlUiStore = create<WlUiState>((set) => ({
  theme: readTheme(),
  setTheme: (theme) => {
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* optional */ }
    set({ theme });
  },
  lastPathByTab: { dig: '/dig', catalogue: '/catalogue', bag: '/bag', studio: '/studio' },
  rememberPath: (path) => set(state => {
    const tab = tabForPath(path);
    if (state.lastPathByTab[tab] === path) return state;
    return { lastPathByTab: { ...state.lastPathByTab, [tab]: path } };
  }),
  crate: { name: 'new', index: 0, seq: 0 },
  setCrate: (name, index = 0, pick) => set(state => ({ crate: { name, index, seq: state.crate.seq + 1, pick } })),
  setCrateIndex: (index) => set(state => ({ crate: { ...state.crate, index } })),
  catalogueQuery: '',
  setCatalogueQuery: (catalogueQuery) => set({ catalogueQuery }),
  deckTracklist: { setId: null, state: 'idle' },
  setDeckTracklist: (setId, state) => set({ deckTracklist: { setId, state } }),
  toast: null,
  showToast: (message) => {
    clearTimeout(toastTimer);
    const toast = { id: ++toastSeq, message };
    set({ toast });
    toastTimer = setTimeout(() => set(s => (s.toast?.id === toast.id ? { toast: null } : s)), 3200);
  },
  clearToast: () => set({ toast: null }),
}));
