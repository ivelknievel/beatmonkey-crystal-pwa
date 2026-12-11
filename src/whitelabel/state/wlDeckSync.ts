/**
 * Cross-device deck sync evidence, shown in Studio → App. Without this a user cannot tell
 * "the other device never saved", "this build never read the queue" and "another account"
 * apart — they all look like "it doesn't work".
 *
 * Plain module state with subscribers (no store dependency) so the player store and the
 * audio engine can report into it without importing React or zustand.
 */
export type DeckSyncAction =
  | 'adopt-deck'
  | 'adopt-position'
  | 'keep-local'
  | 'skip-playing'
  | 'skip-route'
  | 'no-entry'
  | 'error';

export interface DeckSyncRead {
  at: number;
  action: DeckSyncAction;
  songId?: string;
  title?: string;
  position?: number;
  changedAt?: number;
  changedBy?: string;
}

export interface DeckSyncWrite {
  at: number;
  ok: boolean;
  songId?: string;
  position?: number;
}

export interface DeckSyncState {
  read?: DeckSyncRead;
  write?: DeckSyncWrite;
}

let state: DeckSyncState = {};
const listeners = new Set<() => void>();

function publish(next: DeckSyncState): void {
  state = next;
  listeners.forEach(cb => { try { cb(); } catch { /* a bad subscriber must not break playback */ } });
}

export function getDeckSyncState(): DeckSyncState {
  return state;
}

export function subscribeDeckSync(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** A different account has its own queue: old evidence must not survive the switch. */
export function resetDeckSync(): void {
  publish({});
}

/** Record the outcome of one server play-queue read (called from the player store). */
export function noteDeckSyncRead(read: Omit<DeckSyncRead, 'at'> & { at?: number }): void {
  publish({ ...state, read: { at: read.at ?? Date.now(), ...read } });
}

/** Record one published position (called after savePlayQueue). */
export function noteDeckSyncWrite(write: Omit<DeckSyncWrite, 'at'> & { at?: number }): void {
  publish({ ...state, write: { at: write.at ?? Date.now(), ...write } });
}

function clock(at: number): string {
  try { return new Date(at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
}

function mmss(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/** "21:18 · adopt-deck · Dimension · pwa" for the panel; never throws on a missing entry. */
export function deckSyncReadLabel(read?: DeckSyncRead): string {
  if (!read) return 'nog niets gelezen';
  if (read.action === 'no-entry') return `${clock(read.at)} · queue leeg`;
  const bits = [clock(read.at), read.action, read.title || read.songId || '',
    typeof read.position === 'number' ? mmss(read.position) : '', read.changedBy || ''];
  return bits.filter(Boolean).join(' · ');
}

export function deckSyncWriteLabel(write?: DeckSyncWrite): string {
  if (!write) return 'nog niets verstuurd';
  return [clock(write.at), write.ok ? 'opgeslagen' : 'mislukt', write.songId || '',
    typeof write.position === 'number' ? mmss(write.position) : ''].filter(Boolean).join(' · ');
}
