export interface PlateImageLike {
  src: string;
  complete: boolean;
  naturalWidth: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onload: ((this: any, ev: any) => unknown) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onerror: ((this: any, ev: any) => unknown) | null;
}

interface CacheEntry<T extends PlateImageLike> {
  img: T;
  status: 'loading' | 'loaded' | 'error';
  listeners: Set<() => void>;
}

export interface VinylPlateCache<T extends PlateImageLike = HTMLImageElement> {
  /** Returns already-decoded image synchronously if ready, else null. */
  getReady(url: string): T | null;
  /**
   * Ensures `url` is loaded in the bounded cache and invokes `onReady` when decoded
   * (or synchronously if already loaded). Returns a cancel function that detaches
   * `onReady` so a late onload can never paint over a newly selected set.
   */
  request(url: string, onReady: (img: T) => void): () => void;
  size(): number;
}

export function createVinylPlateCache<T extends PlateImageLike>(
  maxEntries = 15,
  createImage: () => T,
): VinylPlateCache<T> {
  const cap = Math.max(1, maxEntries);
  const entries = new Map<string, CacheEntry<T>>();

  function touch(url: string, entry: CacheEntry<T>) {
    entries.delete(url);
    entries.set(url, entry);
  }

  function evictIfNeeded() {
    while (entries.size > cap) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = entries.get(oldestKey);
      if (oldest) {
        oldest.listeners.clear();
        oldest.img.onload = null;
        oldest.img.onerror = null;
      }
      entries.delete(oldestKey);
    }
  }

  return {
    getReady(url: string): T | null {
      const entry = entries.get(url);
      if (!entry) return null;
      if (entry.status === 'loaded' || (entry.img.complete && entry.img.naturalWidth > 0)) {
        entry.status = 'loaded';
        touch(url, entry);
        return entry.img;
      }
      return null;
    },

    request(url: string, onReady: (img: T) => void): () => void {
      if (!url) return () => {};
      let active = true;
      let entry = entries.get(url);

      if (entry) {
        touch(url, entry);
        if (entry.status === 'loaded' || (entry.img.complete && entry.img.naturalWidth > 0)) {
          entry.status = 'loaded';
          onReady(entry.img);
          return () => { active = false; };
        }
        if (entry.status === 'error') {
          return () => { active = false; };
        }
      } else {
        const img = createImage();
        entry = { img, status: 'loading', listeners: new Set() };
        entries.set(url, entry);
        evictIfNeeded();
        const current = entry;
        img.onload = () => {
          if (img.naturalWidth > 0) {
            current.status = 'loaded';
            for (const fn of [...current.listeners]) fn();
          } else {
            current.status = 'error';
          }
          current.listeners.clear();
        };
        img.onerror = () => {
          current.status = 'error';
          current.listeners.clear();
        };
        img.src = url;
      }

      const listener = () => {
        if (!active) return;
        if (entry && entry.img.complete && entry.img.naturalWidth > 0) {
          onReady(entry.img);
        }
      };
      entry.listeners.add(listener);

      return () => {
        active = false;
        entry?.listeners.delete(listener);
      };
    },

    size(): number {
      return entries.size;
    },
  };
}

let browserCache: VinylPlateCache<HTMLImageElement> | null = null;

export function getBrowserVinylPlateCache(): VinylPlateCache<HTMLImageElement> {
  if (!browserCache) {
    browserCache = createVinylPlateCache<HTMLImageElement>(15, () => new Image());
  }
  return browserCache;
}
