import { formatDuration } from './wlLogic';

const ARTIST_SPLIT_RE = /\s+(?:b2b|vs\.?|x|and)\s+|\s*(?:&|,|\+|\/)\s*/i;

/**
 * Splits a single or B2B / collaborative artist credit into individual, deduplicated artist names.
 * E.g. "Amber Broos b2b Space 92" -> ["Amber Broos", "Space 92"].
 */
export function splitRecordingArtists(artist: string | null | undefined): string[] {
  const raw = (artist ?? '').trim();
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(ARTIST_SPLIT_RE)) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripArtistAndYearFromTitle(title: string, artist: string, year?: number): string {
  let text = title.trim();
  if (!text) return '';
  const trimmedArtist = artist.trim();
  if (trimmedArtist) {
    const prefixRe = new RegExp(`^${escapeRegExp(trimmedArtist)}(?:\\s*(?:@|[-–—|:]|live\\s+at)\\s*|\\s+)`, 'i');
    text = text.replace(prefixRe, '').trim();
    if (text.toLowerCase() === trimmedArtist.toLowerCase()) return '';
  }
  if (year && Number.isFinite(year) && year > 0) {
    const yearRe = new RegExp(`(?:\\s*[-–—|·,]?\\s*)\\(?${year}\\)?$`);
    text = text.replace(yearRe, '').trim();
  }
  return text;
}

/**
 * Builds the compact deduped metadata line ("Event · Year · Duration") for the recording menu header.
 * Never repeats the artist name in the metadata line.
 */
export function buildRecordingHeaderMeta(input: {
  artist: string;
  title: string;
  festival: string | null;
  hasExplicitNoEvent?: boolean;
  year?: number;
  duration?: number;
}): string {
  const parts: string[] = [];
  const fest = (input.festival ?? '').trim();
  if (fest) {
    parts.push(fest);
  } else if (!input.hasExplicitNoEvent) {
    const fallbackEvent = stripArtistAndYearFromTitle(input.title, input.artist, input.year);
    if (fallbackEvent) parts.push(fallbackEvent);
  }
  if (input.year && Number.isFinite(input.year) && input.year > 0) {
    parts.push(String(input.year));
  }
  if (input.duration && Number.isFinite(input.duration) && input.duration > 0) {
    parts.push(formatDuration(input.duration));
  }
  return parts.join(' · ');
}
