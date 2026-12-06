import { authenticatedFetch, getSessionGeneration } from './authService';
import { getAlbum, getSong } from './subsonic';

const RECORDING_ID = /^bm_[0-9a-f]{32}$/;

export function isRecordingId(id: string): boolean {
  return RECORDING_ID.test(id);
}

// A supplied songId must resolve as exactly that song. An album is accepted only
// if the user's authenticated Subsonic response contains exactly one song.
export async function recordingForShare(set: { id: string; songId?: string }): Promise<string> {
  const generation = getSessionGeneration();
  const checkSession = () => { if (generation !== getSessionGeneration()) throw new Error('Sessie gewijzigd'); };
  let songId = set.songId;
  if (songId) {
    const result = await getSong(songId);
    if (result?.song?.id !== songId) throw new Error('Opname niet beschikbaar');
  } else {
    const song = await getSong(set.id).catch((error: unknown) => {
      // Only a definitive Subsonic 'not found' may be considered an album.
      // Auth, permission, network and malformed-response errors fail closed.
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 70) return null;
      throw error;
    });
    if (song?.song?.id === set.id) {
      songId = set.id;
    } else {
      const album = await getAlbum(set.id);
      if (!Array.isArray(album?.album?.song) || album.album.song.length !== 1 || !album.album.song[0]?.id) {
        throw new Error('Kies een specifieke opname om te delen');
      }
      songId = album.album.song[0].id;
    }
  }
  checkSession();
  const response = await authenticatedFetch('/api/share/recordings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'song', id: songId }),
  });
  if (!response.ok) throw new Error('Deellink maken mislukt');
  const data = await response.json();
  checkSession();
  if (!isRecordingId(data?.recording_id)) throw new Error('Ongeldige deellink');
  return data.recording_id;
}

export async function resolveRecording(recordingId: string): Promise<string> {
  if (!isRecordingId(recordingId)) throw new Error('Ongeldige deellink');
  const response = await authenticatedFetch('/api/share/recordings/' + encodeURIComponent(recordingId), { cache: 'no-store' });
  if (!response.ok) throw new Error('Deellink niet beschikbaar');
  const data = await response.json();
  if (typeof data?.song_id !== 'string' || !data.song_id) throw new Error('Ongeldige deellink');
  // Resolution is not a capability. The caller must still fetch/play with its
  // own Subsonic account; the route performs that check before playback.
  return data.song_id;
}
