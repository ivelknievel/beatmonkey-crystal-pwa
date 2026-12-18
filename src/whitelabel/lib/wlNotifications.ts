/**
 * Local notification centre for the White Label PWA.
 *
 * Mirrors the Android app's local-only NotificationManager: there is no server
 * notification feed, so events (app updates, completed offline downloads, stuck
 * favourite syncs) are recorded in localStorage under `wl-notifications-v1`.
 */
import { useSyncExternalStore } from 'react';

export const WL_NOTIFICATIONS_KEY = 'wl-notifications-v1';
export const WL_NOTIFICATIONS_MAX_ENTRIES = 100;

export type WlNotificationKind = 'update' | 'download' | 'outbox' | 'import' | (string & {});

export interface WlNotification {
  id: string;
  kind: WlNotificationKind;
  title: string;
  body: string;
  at: number;
  read: boolean;
  href?: string;
}

export interface PushNotificationInput {
  kind: WlNotificationKind;
  title: string;
  body: string;
  href?: string;
  id?: string;
  at?: number;
}

export interface WlNotificationsSnapshot {
  items: readonly WlNotification[];
  unread: number;
}

const EMPTY_LIST: readonly WlNotification[] = Object.freeze([]);
const EMPTY_SNAPSHOT: WlNotificationsSnapshot = Object.freeze({ items: EMPTY_LIST, unread: 0 });

const listeners = new Set<() => void>();
let seq = 0;
let storageListenerAttached = false;
let cachedRaw: string | null | undefined = undefined;
let cachedSnapshot: WlNotificationsSnapshot = EMPTY_SNAPSHOT;

function readRaw(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(WL_NOTIFICATIONS_KEY);
  } catch {
    return null;
  }
}

function writeRaw(raw: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WL_NOTIFICATIONS_KEY, raw);
  } catch {
    /* storage unavailable, blocked, or full */
  }
}

function sanitiseEntry(value: unknown): WlNotification | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const kind = typeof record.kind === 'string' ? record.kind.trim() : '';
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const body = typeof record.body === 'string' ? record.body.trim() : '';
  const at = record.at;
  const read = record.read;
  if (!id || !kind || !title) return null;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  if (typeof read !== 'boolean') return null;
  const href = typeof record.href === 'string' && record.href.trim() ? record.href.trim() : undefined;
  return href ? { id, kind, title, body, at, read, href } : { id, kind, title, body, at, read };
}

function parseRaw(raw: string | null): WlNotification[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: WlNotification[] = [];
    for (const item of parsed) {
      const clean = sanitiseEntry(item);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      out.push(clean);
    }
    out.sort((a, b) => b.at - a.at);
    return out.slice(0, WL_NOTIFICATIONS_MAX_ENTRIES);
  } catch {
    return [];
  }
}

function getNotificationsSnapshot(): WlNotificationsSnapshot {
  const raw = readRaw();
  if (raw === cachedRaw) return cachedSnapshot;
  cachedRaw = raw;
  const items = parseRaw(raw);
  if (items.length === 0) {
    cachedSnapshot = EMPTY_SNAPSHOT;
    return cachedSnapshot;
  }
  let unread = 0;
  for (const item of items) {
    if (!item.read) unread += 1;
  }
  cachedSnapshot = Object.freeze({ items: Object.freeze(items), unread });
  return cachedSnapshot;
}

function getServerNotificationsSnapshot(): WlNotificationsSnapshot {
  return EMPTY_SNAPSHOT;
}

function emit(): void {
  for (const fn of listeners) fn();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== null && event.key !== WL_NOTIFICATIONS_KEY) return;
    cachedRaw = undefined;
    emit();
  });
}

function persistList(items: WlNotification[]): void {
  const raw = JSON.stringify(items);
  writeRaw(raw);
  cachedRaw = undefined;
  emit();
}

/** Records a local notification. Same `id` replaces the existing entry without duplicating. */
export function pushNotification(input: PushNotificationInput): WlNotification | null {
  const kind = typeof input.kind === 'string' ? input.kind.trim() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!kind || !title) return null;

  const at = typeof input.at === 'number' && Number.isFinite(input.at) ? input.at : Date.now();
  const rawId = typeof input.id === 'string' ? input.id.trim() : '';
  const id = rawId || `${kind}:${at}:${++seq}`;
  const href = typeof input.href === 'string' && input.href.trim() ? input.href.trim() : undefined;

  const entry: WlNotification = href
    ? { id, kind, title, body, at, read: false, href }
    : { id, kind, title, body, at, read: false };

  const current = parseRaw(readRaw());
  const next = [entry, ...current.filter(item => item.id !== id)];
  next.sort((a, b) => b.at - a.at);
  persistList(next.slice(0, WL_NOTIFICATIONS_MAX_ENTRIES));
  return entry;
}

export function listNotifications(): WlNotification[] {
  return [...getNotificationsSnapshot().items];
}

export function unreadCount(): number {
  return getNotificationsSnapshot().unread;
}

export function markAllRead(): void {
  const current = parseRaw(readRaw());
  if (!current.some(item => !item.read)) return;
  persistList(current.map(item => (item.read ? item : { ...item, read: true })));
}

export function clearNotifications(): void {
  const current = parseRaw(readRaw());
  if (current.length === 0 && readRaw() === null) return;
  persistList([]);
}

export function subscribeNotifications(fn: () => void): () => void {
  ensureStorageListener();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useWlNotifications(): WlNotificationsSnapshot {
  return useSyncExternalStore(
    subscribeNotifications,
    getNotificationsSnapshot,
    getServerNotificationsSnapshot,
  );
}

/** Relative timestamp in Dutch (e.g. "zojuist", "5 min geleden", "2 uur geleden"). */
export function formatRelativeTimeNl(at: number, now = Date.now()): string {
  if (!Number.isFinite(at)) return 'zojuist';
  const diffSec = Math.max(0, Math.floor((now - at) / 1000));
  if (diffSec < 60) return 'zojuist';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} min geleden`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} uur geleden`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days === 1 ? '1 dag' : `${days} dagen`} geleden`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks === 1 ? '1 week' : `${weeks} weken`} geleden`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} mnd geleden`;
  const years = Math.floor(days / 365);
  return `${years} jaar geleden`;
}
