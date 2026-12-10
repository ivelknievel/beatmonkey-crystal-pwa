import { useEffect, useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { getSong } from '../../services/subsonic';
import { isRecordingId, resolveRecording } from '../../services/shareIdentity';
import { parseShareTime } from '../../utils/shareLinks';
import { useWlNavigate } from '../state/nav';

/** Landing for shared links: resolves bm_ recordings with the current account, then opens the set at ?t. */
export function ListenScreen() {
  const { id = '' } = useParams({ strict: false }) as { id?: string };
  const go = useWlNavigate();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const t = (() => { try { return parseShareTime(new URLSearchParams(window.location.search).get('t') ?? '0'); } catch { return 0; } })();
    (async () => {
      let albumId = id;
      if (isRecordingId(id)) {
        const songId = await resolveRecording(id);
        const song = await getSong(songId);
        if (song?.song?.id !== songId) throw new Error('no access');
        albumId = song.song.albumId || songId;
      }
      if (alive) go(`/dig/set/${encodeURIComponent(albumId)}?t=${t}`);
    })().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [id]);
  return <div className="empty" role={failed ? 'alert' : 'status'}><div className="big">{failed ? 'gedeelde set niet beschikbaar' : 'pulling the sleeve…'}</div>{failed ? 'Deze link werkt niet of je account heeft geen toegang.' : null}</div>;
}
