/**
 * White Label Flow vinyl plates (15 verified 600x600 circular-centered textures).
 * Deterministic pseudo-random index `% 15` over exact UTF-8 bytes of canonical set ID
 * using FNV-1a 32-bit unsigned hash. Empty/unknown IDs return `null` (neutral fallback).
 */
export const VINYL_PLATE_IDS = [
  '01-afterhours-picture-disc',
  '02-amber-smoke',
  '03-ghost-etch',
  '04-cobalt-current',
  '05-cherry-splatter',
  '06-acid-core',
  '07-molten-copper',
  '08-deep-sea',
  '09-solar-grid',
  '10-night-transit',
  '11-op-art',
  '12-orbit-etch',
  '13-ferns-etch',
  '14-radar-etch',
  '15-faultline-etch',
] as const;

export type VinylPlateId = (typeof VINYL_PLATE_IDS)[number];

export const VINYL_PLATE_COUNT = VINYL_PLATE_IDS.length;

const utf8 = new TextEncoder();

export function fnv1a32Utf8(id: string): number {
  let hash = 0x811c9dc5;
  for (const byte of utf8.encode(id)) {
    hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return hash >>> 0;
}

export function vinylPlateIndex(id: string): number | null {
  if (!id) return null;
  return fnv1a32Utf8(id) % VINYL_PLATE_COUNT;
}

export function vinylPlateId(id: string): VinylPlateId | null {
  const index = vinylPlateIndex(id);
  return index === null ? null : VINYL_PLATE_IDS[index];
}
