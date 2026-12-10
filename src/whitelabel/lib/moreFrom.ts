/**
 * "More from…" on the set page (pure logic, mirrors the Android reference
 * `buildMoreFromSets`). Two sections: other sets by the same primary DJ, and other
 * sets at the same festival — never the set you are looking at.
 */

export interface MoreFromCandidate {
  id: string;
  artist: string;
  festivalName: string | null;
}

export interface MoreFromSections<T> {
  sameDj: T[];
  sameFestival: T[];
}

/** First artist of a b2b / "&" credit, matching the DJ identity used elsewhere. */
export function primaryDjName(artist: string | null | undefined): string {
  const raw = (artist ?? '').trim();
  if (!raw) return '';
  const first = raw
    .split(/\s+b2b\s+|\s*&\s*|\s*,\s*|\s+x\s+/i)[0]
    ?.trim() ?? '';
  return first;
}

function normalise(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/**
 * Related sets for the viewed sleeve. `maxPerSection` keeps the tab scannable, exactly
 * like the reference (5 per section); a set already listed under the DJ is not repeated
 * under the festival.
 */
export function buildMoreFrom<T extends MoreFromCandidate>(
  current: MoreFromCandidate,
  all: readonly T[],
  maxPerSection = 5,
): MoreFromSections<T> {
  const primary = primaryDjName(current.artist);
  const festival = normalise(current.festivalName);

  const others = all.filter(set => set.id !== current.id);

  const sameDj = primary
    ? others
        .filter(set => normalise(set.artist).includes(normalise(primary)))
        .slice(0, maxPerSection)
    : [];

  const seen = new Set(sameDj.map(set => set.id));
  const sameFestival = festival
    ? others
        .filter(set => normalise(set.festivalName) === festival && !seen.has(set.id))
        .slice(0, maxPerSection)
    : [];

  return { sameDj, sameFestival };
}
