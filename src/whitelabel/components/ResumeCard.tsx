import { formatDeckTime, minutesLeft, resolveCurrentTrackIndex, trackLabel } from '../lib/wlLogic';
import { vinylColor } from '../lib/vinylColor';
import type { WlSet } from '../data/library';
import { labelBackground, useArtworkOk } from './Sleeve';
import { IconPause, IconPlay } from './icons';

interface ResumeCardProps {
  set: WlSet;
  position: number;
  duration: number;
  isPlaying: boolean;
  onToggle: () => void;
  onOpen: () => void;
}

/** HANDOFF §3 `ResumeCard`: black card, record with pink progress ring, "48 min left". */
export function ResumeCard({ set, position, duration, isPlaying, onToggle, onOpen }: ResumeCardProps) {
  const artworkOk = useArtworkOk(set.coverArt);
  const discColor = vinylColor(set.id);
  const R = 40, C = 2 * Math.PI * R;
  const ratio = duration > 0 ? Math.min(1, position / duration) : 0;
  const ti = resolveCurrentTrackIndex(set.tracklist, position);
  const track = ti >= 0 && set.tracklist ? set.tracklist[ti] : null;
  return (
    <article className="rcard cur" aria-label={`On the turntable: ${set.artist} – ${set.title}`}>
      <button type="button" className="rcard-open" onClick={onOpen} aria-label={`Open set: ${set.artist} – ${set.title}`} />
      <div className="rec" aria-hidden="true">
        <div className={`disc ${isPlaying ? 'spin' : ''}`} data-vinyl-id={set.id} data-vinyl-color={discColor} style={{ backgroundColor: discColor }}>
          <div className="lb" style={{ background: labelBackground(set, artworkOk) }} />
        </div>
        <svg viewBox="0 0 92 92">
          <circle cx="46" cy="46" r={R} stroke="#2d2a26" strokeWidth="5" fill="none" />
          <circle cx="46" cy="46" r={R} stroke="var(--wl-pink)" strokeWidth="5" fill="none" strokeDasharray={C}
            strokeDashoffset={C * (1 - ratio)} transform="rotate(-90 46 46)" strokeLinecap="round" />
        </svg>
      </div>
      <div className="meta" aria-hidden="true">
        <div className="dj">{set.artist}</div>
        <div className="ev">{set.festivalName ?? set.title}{set.year ? ` · ${set.year}` : ''}</div>
        <div className="left">{minutesLeft(position, duration)} min<small>left</small></div>
        <div className="last">{isPlaying ? 'playing now' : `resume ${formatDeckTime(position)}`}{track ? ` · T${ti + 1} ${trackLabel(track)}` : ''}</div>
      </div>
      <button type="button" className="go" onClick={onToggle} aria-label={isPlaying ? 'Pause' : `Resume at ${formatDeckTime(position)}`}>
        {isPlaying ? <IconPause /> : <IconPlay />}
      </button>
    </article>
  );
}
