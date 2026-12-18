import type { FestivalCrate } from './festivalCrates';

export type FestivalTabRowKind = 'festival' | 'venue' | 'unsorted';

export interface FestivalTabRow<T> {
  key: string;
  label: string;
  logoName: string;
  kind: FestivalTabRowKind;
  subtitle: string;
  sets: T[];
}

export const UNSORTED_CRATE_KEY = 'unsorted';

const SUBTITLES: Record<FestivalTabRowKind, string> = {
  festival: 'detected from set titles',
  venue: 'recurring venue',
  unsorted: 'sets without a known event · white labels',
};

const UNSORTED_SEARCH_ALIASES = ['unsorted', 'no event', 'misc'] as const;

const foldSearch = (text: string) =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Build Catalogue → Festivals rows directly from `groupFestivalCrates` output:
 * festival brands then recurring venues (same order & counts as Dig), followed by Unsorted LAST.
 */
export function buildFestivalTabRows<T>(grouped: {
  crates: readonly FestivalCrate<T>[];
  unsorted: readonly T[];
}): FestivalTabRow<T>[] {
  const rows: FestivalTabRow<T>[] = grouped.crates.map(crate => ({
    key: crate.key,
    label: crate.label,
    logoName: crate.logoName,
    kind: crate.kind,
    subtitle: SUBTITLES[crate.kind],
    sets: [...crate.sets],
  }));
  rows.push({
    key: UNSORTED_CRATE_KEY,
    label: 'Unsorted',
    logoName: '',
    kind: 'unsorted',
    subtitle: SUBTITLES.unsorted,
    sets: [...grouped.unsorted],
  });
  return rows;
}

/**
 * Filter Festivals tab rows by label (case-insensitive, diacritic-insensitive).
 * Unsorted matches "unsorted", "no event", and "misc".
 */
export function filterFestivalTabRows<T>(
  rows: readonly FestivalTabRow<T>[],
  query: string,
): FestivalTabRow<T>[] {
  const raw = query.trim().toLowerCase();
  if (!raw) return [...rows];
  const folded = foldSearch(query);
  return rows.filter(row => {
    if (row.kind === 'unsorted') {
      return UNSORTED_SEARCH_ALIASES.some(alias => alias.includes(raw) || alias.includes(folded));
    }
    const labelLower = row.label.toLowerCase();
    return labelLower.includes(raw) || foldSearch(row.label).includes(folded);
  });
}
