import type { CSSProperties } from 'react';
import { vinylColor } from './vinylColor';
import { vinylPlateId, vinylPlateIndex, type VinylPlateId } from './vinylPlate';

import plate01 from '../assets/vinyl/01-afterhours-picture-disc.webp';
import plate02 from '../assets/vinyl/02-amber-smoke.webp';
import plate03 from '../assets/vinyl/03-ghost-etch.webp';
import plate04 from '../assets/vinyl/04-cobalt-current.webp';
import plate05 from '../assets/vinyl/05-cherry-splatter.webp';
import plate06 from '../assets/vinyl/06-acid-core.webp';
import plate07 from '../assets/vinyl/07-molten-copper.webp';
import plate08 from '../assets/vinyl/08-deep-sea.webp';
import plate09 from '../assets/vinyl/09-solar-grid.webp';
import plate10 from '../assets/vinyl/10-night-transit.webp';
import plate11 from '../assets/vinyl/11-op-art.webp';
import plate12 from '../assets/vinyl/12-orbit-etch.webp';
import plate13 from '../assets/vinyl/13-ferns-etch.webp';
import plate14 from '../assets/vinyl/14-radar-etch.webp';
import plate15 from '../assets/vinyl/15-faultline-etch.webp';

export const VINYL_PLATE_URLS = [
  plate01,
  plate02,
  plate03,
  plate04,
  plate05,
  plate06,
  plate07,
  plate08,
  plate09,
  plate10,
  plate11,
  plate12,
  plate13,
  plate14,
  plate15,
] as const;

export interface ResolvedVinylPlate {
  index: number | null;
  plateId: VinylPlateId | null;
  url: string | null;
  fallbackColor: string;
}

export function resolveVinylPlate(id: string): ResolvedVinylPlate {
  const index = vinylPlateIndex(id);
  return {
    index,
    plateId: vinylPlateId(id),
    url: index === null ? null : VINYL_PLATE_URLS[index],
    fallbackColor: vinylColor(id),
  };
}

export function vinylSurfaceProps(id: string): {
  'data-vinyl-id': string;
  'data-vinyl-color': string;
  'data-vinyl-plate': string;
  'data-vinyl-plate-index': string;
  style: CSSProperties;
} {
  const { index, plateId, url, fallbackColor } = resolveVinylPlate(id);
  return {
    'data-vinyl-id': id,
    'data-vinyl-color': fallbackColor,
    'data-vinyl-plate': plateId ?? 'neutral',
    'data-vinyl-plate-index': index === null ? '' : String(index),
    style: {
      backgroundColor: fallbackColor,
      '--wl-vinyl-plate': url ? `url("${url}")` : 'none',
    } as CSSProperties,
  };
}
