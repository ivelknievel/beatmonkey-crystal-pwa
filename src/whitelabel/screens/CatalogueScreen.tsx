import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { usePlayerStore } from '../../stores/playerStore';
import { useWlSets, type WlSet } from '../data/library';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlNavigate } from '../state/nav';
import { SetRow } from '../components/SetRow';
import { PlaceholderNote } from '../components/Placeholder';
import { IconSearch, IconX } from '../components/icons';

type Seg = 'sets' | 'djs' | 'festivals';
type Filter = 'all' | 'lt1' | '1to2' | 'gt2' | 'nofest' | 'bag';
type Sort = 'new' | 'az' | 'long';
const FILTERS: [Filter, string][] = [['all', 'All'], ['lt1', '< 1 hour'], ['1to2', '1–2 hours'], ['gt2', '2 hours+'], ['nofest', 'No event'], ['bag', 'In bag']];
const SORT_LABEL: Record<Sort, string> = { new: 'Newest', az: 'A–Z', long: 'Longest first' };
const NEXT_SORT: Record<Sort, Sort> = { new: 'az', az: 'long', long: 'new' };

export function filterSets(sets: WlSet[], q: string, filter: Filter, sort: Sort, liked: string[]): WlSet[] {
  const needle = q.trim().toLowerCase();
  let out = needle
    ? sets.filter(s => `${s.artist} ${s.title} ${s.festivalName ?? ''} ${s.catNo}`.toLowerCase().includes(needle) ||
      (s.tracklist ?? []).some(t => `${t.artist} ${t.title}`.toLowerCase().includes(needle)))
    : sets;
  if (filter === 'lt1') out = out.filter(s => s.duration < 3600);
  if (filter === '1to2') out = out.filter(s => s.duration >= 3600 && s.duration < 7200);
  if (filter === 'gt2') out = out.filter(s => s.duration >= 7200);
  if (filter === 'nofest') out = out.filter(s => !s.festivalName);
  if (filter === 'bag') out = out.filter(s => liked.includes(s.id));
  if (sort === 'az') out = [...out].sort((a, b) => a.artist.localeCompare(b.artist));
  if (sort === 'long') out = [...out].sort((a, b) => b.duration - a.duration);
  return out;
}

export function CatalogueScreen() {
  const go = useWlNavigate();
  const sets = useWlSets();
  const artists = usePlayerStore(s => s.artists);
  const liked = usePlayerStore(s => s.likedSetIds);
  const q = useWlUiStore(s => s.catalogueQuery);
  const setQ = useWlUiStore(s => s.setCatalogueQuery);
  const focus = useRouterState({ select: s => (s.location.search as Record<string, unknown>).focus });
  const [seg, setSeg] = useState<Seg>('sets');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('new');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) inputRef.current?.focus(); }, [focus]);

  const rows = useMemo(() => filterSets(sets, q, filter, sort, liked), [sets, q, filter, sort, liked]);
  const djs = useMemo(() => artists.filter(a => a.name.toLowerCase().includes(q.trim().toLowerCase())), [artists, q]);
  const fests = useMemo(() => {
    const m = new Map<string, number>();
    sets.forEach(s => { const k = s.festivalName ?? 'Unsorted'; m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => (a[0] === 'Unsorted' ? -1 : b[0] === 'Unsorted' ? 1 : b[1] - a[1]));
  }, [sets]);

  return (
    <div className="screen-catalogue">
      <div className="h-sec page-title"><h1>The whole shelf</h1></div>
      <div className="searchbar">
        <IconSearch />
        <label htmlFor="wl-cat-search" className="sr-only">Search DJ, title, event, catalogue no. or track</label>
        <input id="wl-cat-search" ref={inputRef} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search DJ, event, BM-no., track…" autoComplete="off" />
        {q && <button type="button" className="iconbtn sm" aria-label="Clear search" onClick={() => setQ('')}><IconX /></button>}
      </div>
      <div className="seg" role="tablist" aria-label="Catalogue sections">
        {(['sets', 'djs', 'festivals'] as Seg[]).map(k => (
          <button key={k} type="button" role="tab" aria-selected={seg === k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{k === 'djs' ? 'DJs' : k[0].toUpperCase() + k.slice(1)}</button>
        ))}
      </div>

      {seg === 'sets' && (
        <div role="tabpanel" aria-label="Sets">
          <div className="chips" role="toolbar" aria-label="Filter sets">
            {FILTERS.map(([k, l]) => <button key={k} type="button" className={`chip sm ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
          </div>
          <div className="catmeta">
            <span className="kicker" aria-live="polite">{rows.length} of {sets.length} loaded</span>
            <button type="button" className="lnk" onClick={() => setSort(NEXT_SORT[sort])} aria-label={`Sort: ${SORT_LABEL[sort]}. Change sort`}>⇅ {SORT_LABEL[sort]}</button>
          </div>
          <div className="cathead" aria-hidden="true"><span>SLEEVE</span><span>DJ · EVENT</span><span>LENGTH</span></div>
          <ul className="rows">{rows.map(s => <SetRow key={s.id} set={s} onOpen={x => go(`/catalogue/set/${encodeURIComponent(x.id)}`)} />)}</ul>
          {rows.length === 0 && <div className="empty"><div className="big">nothing on this shelf</div>Try another search or filter.</div>}
          <div className="loader">— END OF THE LOADED SHELF —</div>
          <PlaceholderNote title="Paging & server search not wired yet">
            Only the first page of recent sets from the existing PWA feed is shown. "Fetch the next 20", Navidrome
            <code> search3</code> and the Unplayed/Offline filters need wiring in a later slice.
          </PlaceholderNote>
        </div>
      )}
      {seg === 'djs' && (
        <ul className="rows" role="tabpanel" aria-label="DJs">
          {djs.map(a => (
            <li key={a.id}><button type="button" className="row row-dj" onClick={() => { setQ(a.name); setSeg('sets'); }}>
              <div className="th th-dj" aria-hidden="true" style={a.image ? { backgroundImage: `url("${a.image}")` } : undefined} />
              <div className="row-mid"><div className="a">{a.name}</div><div className="b">{a.genres.join(' · ')}</div></div>
              <div className="c">{a.setCount}<small>SETS</small></div>
            </button></li>
          ))}
          {djs.length === 0 && <li className="empty">No DJs loaded.</li>}
        </ul>
      )}
      {seg === 'festivals' && (
        <ul className="rows" role="tabpanel" aria-label="Festivals">
          {fests.map(([f, n]) => (
            <li key={f}><button type="button" className="row row-dj" onClick={() => { setQ(f === 'Unsorted' ? '' : f); setFilter(f === 'Unsorted' ? 'nofest' : 'all'); setSeg('sets'); }}>
              <div className="th th-fest" aria-hidden="true">{f === 'Unsorted' ? '?' : f.slice(0, 2).toUpperCase()}</div>
              <div className="row-mid"><div className="a">{f}</div><div className="b">{f === 'Unsorted' ? 'sets without a known event · white labels' : 'detected from set titles'}</div></div>
              <div className="c">{n}<small>SETS</small></div>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
