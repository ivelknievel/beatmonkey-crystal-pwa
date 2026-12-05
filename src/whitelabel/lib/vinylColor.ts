/** Shared with Android: FNV-1a 32-bit of the exact UTF-8 set ID; overflow wraps. */
export const VINYL_COLORS = ['#711b2b', '#b88a27', '#1746a0', '#0b0b0b'] as const;
export function vinylColorIndex(id: string): number {
  if (!id) return 3; // unknown identity: neutral black, never a stale selection
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(id)) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0) & 3;
}
export function vinylColor(id: string): string { return VINYL_COLORS[vinylColorIndex(id)]; }
