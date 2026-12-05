import { usePlayerStore } from '../../stores/playerStore';
import { formatDuration } from '../lib/wlLogic';
import type { WlSet } from '../data/library';
import { SleeveThumb } from './Sleeve';

/** HANDOFF §3 `SetRow`: thumb, DJ, title/event, flags, duration + catalogue no., progress line. */
export function SetRow({ set, onOpen }: { set: WlSet; onOpen: (set: WlSet) => void }) {
  const isCurrent = usePlayerStore(s => s.currentSetId === set.id);
  const isPlaying = usePlayerStore(s => s.currentSetId === set.id && s.isPlaying);
  const progress = usePlayerStore(s => (s.currentSetId === set.id && s.duration > 0 ? s.currentTime / s.duration : 0));
  const inBag = usePlayerStore(s => s.likedSetIds.includes(set.id));
  const sub = set.title.replace(set.artist, '').replace(/^\s*[@–-]\s*/, '') || set.festivalName || '';
  return (
    <li>
      <button type="button" className="row" onClick={() => onOpen(set)} aria-label={`${set.artist} – ${set.title}, ${formatDuration(set.duration)}, ${set.catNo}`}>
        <SleeveThumb set={set} />
        <div className="row-mid">
          <div className="a">{set.artist}</div>
          <div className="b">{sub}</div>
          <div className="flags">
            {isCurrent && <span className="mini pink">{isPlaying ? 'PLAYING' : 'ON DECK'}</span>}
            {inBag && <span className="mini blue">IN BAG</span>}
            {!set.festivalName && <span className="mini">NO EVENT</span>}
          </div>
        </div>
        <div className="c">{formatDuration(set.duration).replace(' ', '')}<small>{set.catNo}</small></div>
        {progress > 0 && <span className="pbar" style={{ width: `calc(${progress * 100}% - 36px)` }} aria-hidden="true" />}
      </button>
    </li>
  );
}
