import { useEffect, useMemo, useState } from 'react';
import { loadStarredSets, toWlSets, useKnownFestivalNames, useWlLibraryStatus } from '../data/library';
import { useWlNavigate } from '../state/nav';
import { SetRow } from '../components/SetRow';
import { PlaceholderNote } from '../components/Placeholder';

type Seg = 'sets' | 'cues' | 'offline';

/** HANDOFF §4.5. Only "Sets" (existing Subsonic stars) is real in this slice. */
export function BagScreen() {
  const go = useWlNavigate();
  const [seg, setSeg] = useState<Seg>('sets');
  const starred = useWlLibraryStatus(s => s.starred);
  const state = useWlLibraryStatus(s => s.starredState);
  const known = useKnownFestivalNames();
  useEffect(() => { void loadStarredSets(); }, []);
  const sets = useMemo(() => toWlSets(starred ?? [], known), [starred, known]);

  return (
    <div className="screen-bag">
      <div className="h-sec page-title"><h1>Record bag</h1></div>
      <div className="seg" role="tablist" aria-label="Record bag sections">
        {([['sets', 'Sets'], ['cues', 'Hot cues'], ['offline', 'Offline']] as [Seg, string][]).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={seg === k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{l}</button>
        ))}
      </div>
      {seg === 'sets' && (
        <div role="tabpanel" aria-label="Sets">
          {state === 'loading' && !starred && <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>OPENING THE BAG…</div>}
          {state === 'error' && <div className="empty" role="alert"><div className="big">bag unavailable</div>Favourites could not be loaded.</div>}
          {state === 'ready' && sets.length === 0 && <div className="empty"><div className="big">your bag is empty</div>Tap the bag button on a set to keep it here.</div>}
          <ul className="rows">{sets.map(s => <SetRow key={s.id} set={s} onOpen={x => go(`/bag/set/${encodeURIComponent(x.id)}`)} />)}</ul>
        </div>
      )}
      {seg === 'cues' && (
        <div role="tabpanel" aria-label="Hot cues">
          <PlaceholderNote title="Hot cues are not wired">
            The pins API contract (<code>GET/POST /pins</code>) is not part of the PWA yet, so no cues are shown. Nothing here is real data.
          </PlaceholderNote>
        </div>
      )}
      {seg === 'offline' && (
        <div role="tabpanel" aria-label="Offline">
          <PlaceholderNote title="Offline audio is out of scope">
            Offline downloads need the iPhone storage spike (vooronderzoek §7b, A5) first. No sets are stored offline.
          </PlaceholderNote>
        </div>
      )}
    </div>
  );
}
