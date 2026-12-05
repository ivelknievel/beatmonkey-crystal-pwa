// White Label palettes — values copied 1:1 from HANDOFF.md §10.1 (contrast-adjusted table).
// No imports: tests/unit/wl-logic.test.mjs loads this file directly to assert WCAG AA pairs.

export type WlThemeId = 'white-label' | 'midnight-crate' | 'berlin-concrete' | 'warm-vinyl-dub';

export interface WlPalette {
  name: string;
  paper: string; paper2: string; card: string;
  ink: string; ink2: string; ink3: string;
  pink: string; pinkText: string; blue: string; yellow: string; green: string;
  booth: string; booth2: string; booth3: string; boothLine: string; boothInk: string; boothInk2: string;
  waveLow: string; waveMid: string; waveHigh: string;
  /** Text on dark "ink" fills (selected chips, primary buttons). */
  onInk: string;
  /** Tab bar background and active indicator (tab bar stays dark in every theme). */
  tabBar: string; tabIndicator: string;
  rowLine: string; grain: number;
}

export const WL_THEMES: Record<WlThemeId, WlPalette> = {
  'white-label': {
    name: 'White Label',
    paper: '#EEE9DF', paper2: '#E4DDD0', card: '#F7F4EE',
    ink: '#151311', ink2: '#4A4540', ink3: '#656058',
    pink: '#FF3D7F', pinkText: '#B02A58', blue: '#2B4BFF', yellow: '#FFD23F', green: '#19B36B',
    booth: '#0D0C0B', booth2: '#191715', booth3: '#26231F', boothLine: '#33302B', boothInk: '#F1ECE2', boothInk2: '#9B958B',
    waveLow: '#3A5BFF', waveMid: '#FF3D7F', waveHigh: '#FFF0C8',
    onInk: '#EEE9DF', tabBar: '#151311', tabIndicator: '#FF3D7F', rowLine: '#D6CFC1', grain: 0.35,
  },
  'midnight-crate': {
    name: 'Midnight Crate',
    paper: '#101218', paper2: '#171B24', card: '#1D222E',
    ink: '#F2EFE9', ink2: '#B4BAC7', ink3: '#848B9C',
    pink: '#FF4D6D', pinkText: '#FF4D6D', blue: '#5B8CFF', yellow: '#FFB830', green: '#2EE59D',
    booth: '#07080C', booth2: '#11141C', booth3: '#1B202C', boothLine: '#2A3040', boothInk: '#F4F6FA', boothInk2: '#8E97AA',
    waveLow: '#4D7CFF', waveMid: '#FF4D6D', waveHigh: '#FFE6A3',
    onInk: '#0D0F14', tabBar: '#07080C', tabIndicator: '#FF4D6D', rowLine: '#232836', grain: 0.12,
  },
  'berlin-concrete': {
    name: 'Berlin Concrete',
    paper: '#E4E7EC', paper2: '#D6DBE3', card: '#F4F6F9',
    ink: '#0E1116', ink2: '#3E4654', ink3: '#575F6D',
    pink: '#FF5500', pinkText: '#A83800', blue: '#2448FF', yellow: '#B8FF00', green: '#00B86B',
    booth: '#0B0D12', booth2: '#151922', booth3: '#202634', boothLine: '#2E3648', boothInk: '#F2F5FA', boothInk2: '#8D97AB',
    waveLow: '#2448FF', waveMid: '#B8FF00', waveHigh: '#F4F6F9',
    onInk: '#E4E7EC', tabBar: '#0E1116', tabIndicator: '#B8FF00', rowLine: '#C5CCD6', grain: 0.25,
  },
  'warm-vinyl-dub': {
    name: 'Warm Vinyl Dub',
    paper: '#F4EDE2', paper2: '#E8DEC9', card: '#FBF8F2',
    ink: '#1E1713', ink2: '#5A4D43', ink3: '#6B5E55',
    pink: '#E04F2E', pinkText: '#AA3C23', blue: '#0D6D65', yellow: '#E5A924', green: '#2A9D6F',
    booth: '#14100E', booth2: '#211B18', booth3: '#302823', boothLine: '#423730', boothInk: '#F5EFE6', boothInk2: '#A89B8E',
    waveLow: '#0F7A72', waveMid: '#E04F2E', waveHigh: '#F6D27B',
    onInk: '#F4EDE2', tabBar: '#1E1713', tabIndicator: '#E04F2E', rowLine: '#DDD1BC', grain: 0.3,
  },
};

export const WL_THEME_IDS = Object.keys(WL_THEMES) as WlThemeId[];
export const WL_DEFAULT_THEME: WlThemeId = 'white-label';
export const HOT_CUE_COLORS = ['#FF3D7F', '#2B4BFF', '#E3B500', '#19B36B', '#FF7A1A', '#8B4DFF', '#14A8B8', '#6B645A'];

export function isWlThemeId(value: unknown): value is WlThemeId {
  return typeof value === 'string' && value in WL_THEMES;
}

function channel(hex: string, offset: number): number {
  const v = parseInt(hex.replace('#', '').slice(offset, offset + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
export function relativeLuminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 2) + 0.0722 * channel(hex, 4);
}
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a), lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** CSS custom properties for a palette (applied on the WL root element). */
export function paletteToCssVars(p: WlPalette): Record<string, string> {
  return {
    '--wl-paper': p.paper, '--wl-paper2': p.paper2, '--wl-card': p.card,
    '--wl-ink': p.ink, '--wl-ink2': p.ink2, '--wl-ink3': p.ink3,
    '--wl-pink': p.pink, '--wl-pink-text': p.pinkText, '--wl-blue': p.blue, '--wl-yellow': p.yellow, '--wl-green': p.green,
    '--wl-booth': p.booth, '--wl-booth2': p.booth2, '--wl-booth3': p.booth3, '--wl-booth-line': p.boothLine,
    '--wl-booth-ink': p.boothInk, '--wl-booth-ink2': p.boothInk2,
    '--wl-wave-low': p.waveLow, '--wl-wave-mid': p.waveMid, '--wl-wave-high': p.waveHigh,
    '--wl-on-ink': p.onInk, '--wl-tabbar': p.tabBar, '--wl-tab-indicator': p.tabIndicator,
    '--wl-row-line': p.rowLine, '--wl-grain': String(p.grain),
  };
}
