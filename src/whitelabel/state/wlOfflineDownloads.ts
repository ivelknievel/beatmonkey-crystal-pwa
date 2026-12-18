import { create } from 'zustand';
import { usePlayerStore } from '../../stores/playerStore';
import type { SetInfo } from '../../types';
import {
  getAllowCellularDownloads,
  isCellularConnection,
  isOfflineSaved,
  listOfflineSets,
  offlineSupported,
  removeOfflineSet,
  saveOfflineSet,
  setAllowCellularDownloads,
  type OfflineSet,
} from '../lib/offline';
import { pushNotification } from '../lib/wlNotifications';

export type OfflineDownloadStatus = 'downloading' | 'failed' | 'cellular_blocked';

export interface OfflineDownloadTask {
  albumId: string;
  set: SetInfo;
  status: OfflineDownloadStatus;
  received: number;
  total: number | null;
  error: string | null;
  updatedAt: number;
}

interface WlOfflineDownloadsState {
  saved: OfflineSet[];
  allowCellular: boolean;
  tasks: Record<string, OfflineDownloadTask>;
  refreshSaved: () => void;
  setAllowCellular: (allow: boolean) => void;
  startDownload: (set: SetInfo, options?: { bypassCellular?: boolean }) => Promise<OfflineSet | null>;
  retryDownload: (albumId: string, options?: { bypassCellular?: boolean }) => Promise<OfflineSet | null>;
  dismissTask: (albumId: string) => void;
  deleteDownload: (albumId: string) => Promise<void>;
}

const inFlight = new Map<string, Promise<OfflineSet | null>>();

function dropTask(tasks: Record<string, OfflineDownloadTask>, albumId: string): Record<string, OfflineDownloadTask> {
  if (!(albumId in tasks)) return tasks;
  const next = { ...tasks };
  delete next[albumId];
  return next;
}

export const useWlOfflineDownloads = create<WlOfflineDownloadsState>((setState, getState) => ({
  saved: listOfflineSets(),
  allowCellular: getAllowCellularDownloads(),
  tasks: {},

  refreshSaved: () => {
    setState({ saved: listOfflineSets() });
  },

  setAllowCellular: (allow) => {
    setAllowCellularDownloads(allow);
    setState({ allowCellular: allow });
  },

  startDownload: async (targetSet, options) => {
    const albumId = targetSet.id;
    if (!albumId) return null;

    if (!offlineSupported()) {
      setState(s => ({
        tasks: {
          ...s.tasks,
          [albumId]: {
            albumId,
            set: targetSet,
            status: 'failed',
            received: 0,
            total: null,
            error: 'Offline storage is not available in this browser.',
            updatedAt: Date.now(),
          },
        },
      }));
      return null;
    }

    // Dedup: preserve existing downloads and never re-fetch an already-saved recording.
    if (isOfflineSaved(albumId)) {
      const saved = listOfflineSets();
      setState(s => ({ saved, tasks: dropTask(s.tasks, albumId) }));
      return saved.find(item => item.albumId === albumId) ?? null;
    }

    // Dedup: share any active download for this recording instead of starting a second fetch.
    const active = inFlight.get(albumId);
    if (active) return active;

    // Respect cellular preference unless explicitly bypassed by user action.
    if (!options?.bypassCellular && !getState().allowCellular && isCellularConnection()) {
      setState(s => ({
        tasks: {
          ...s.tasks,
          [albumId]: {
            albumId,
            set: targetSet,
            status: 'cellular_blocked',
            received: 0,
            total: null,
            error: 'Paused on cellular (Wi-Fi only)',
            updatedAt: Date.now(),
          },
        },
      }));
      return null;
    }

    setState(s => ({
      tasks: {
        ...s.tasks,
        [albumId]: {
          albumId,
          set: targetSet,
          status: 'downloading',
          received: 0,
          total: null,
          error: null,
          updatedAt: Date.now(),
        },
      },
    }));

    const job = (async (): Promise<OfflineSet | null> => {
      try {
        const savedItem = await saveOfflineSet(targetSet, (received, total) => {
          setState(s => {
            const current = s.tasks[albumId];
            if (!current || current.status !== 'downloading') return s;
            return {
              tasks: {
                ...s.tasks,
                [albumId]: { ...current, received, total, updatedAt: Date.now() },
              },
            };
          });
        });
        setState(s => ({
          saved: listOfflineSets(),
          tasks: dropTask(s.tasks, albumId),
        }));
        pushNotification({
          id: `download:${albumId}`,
          kind: 'download',
          title: 'Offline download ready',
          body: targetSet.title,
          href: `/dig/set/${encodeURIComponent(albumId)}`,
        });
        return savedItem;
      } catch (err) {
        const message = err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Could not download this set';
        setState(s => ({
          tasks: {
            ...s.tasks,
            [albumId]: {
              albumId,
              set: targetSet,
              status: 'failed',
              received: 0,
              total: null,
              error: message,
              updatedAt: Date.now(),
            },
          },
        }));
        return null;
      } finally {
        inFlight.delete(albumId);
      }
    })();

    inFlight.set(albumId, job);
    return job;
  },

  retryDownload: async (albumId, options) => {
    const task = getState().tasks[albumId];
    if (!task) return null;
    return getState().startDownload(task.set, options);
  },

  dismissTask: (albumId) => {
    setState(s => ({ tasks: dropTask(s.tasks, albumId) }));
  },

  deleteDownload: async (albumId) => {
    await removeOfflineSet(albumId);
    setState(s => ({
      saved: listOfflineSets(),
      tasks: dropTask(s.tasks, albumId),
    }));
  },
}));

/**
 * Tapping any recording heart favorites it and automatically starts an offline download
 * on this device. Unhearting never deletes an existing offline download, and any download
 * error retains the favorite.
 */
export function heartAndDownloadRecording(set: SetInfo): void {
  const player = usePlayerStore.getState();
  const wasLiked = player.likedSetIds.includes(set.id);
  void player.toggleLike(set.id);
  if (!wasLiked) {
    void useWlOfflineDownloads.getState().startDownload(set);
  }
}
