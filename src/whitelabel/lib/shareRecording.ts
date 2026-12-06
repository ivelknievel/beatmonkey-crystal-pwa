import { recordingForShare } from '../../services/shareIdentity';
import { buildListenUrl } from '../../utils/shareLinks';

/**
 * Shares one stable /listen link for a set (album or song id) at `seconds`.
 * `text` is optional context placed above the link. Never falls back to legacy URLs.
 */
export async function shareRecording(
  set: { id: string; songId?: string; title?: string },
  seconds: number,
  toast: (m: string) => void,
  text?: string,
): Promise<void> {
  let url: string;
  try {
    url = buildListenUrl(await recordingForShare(set), seconds);
  } catch {
    toast('Delen mislukt. Controleer je toegang en verbinding.');
    return;
  }
  const body = text ? `${text}\n\n${url}` : url;
  try {
    if (typeof navigator.share === 'function') { await navigator.share({ title: set.title, text: body }); return; }
    await navigator.clipboard.writeText(body);
    toast('Link copied');
  } catch (err) {
    if ((err as DOMException)?.name !== 'AbortError') toast('Sharing is not available here');
  }
}
