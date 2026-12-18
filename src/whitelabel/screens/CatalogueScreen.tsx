import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { usePlayerStore } from '../../stores/playerStore';
import { API_BASE, getAccountGeneration } from '../../services/discoveryApi';
import { getCoverUrl, search3 } from '../../services/subsonic';
import type { ArtistInfo, SetInfo } from '../../types';
import {
  loadNextCataloguePage, toWlSets, useKnownFestivalNames, useWlCatalogueSets, useWlLibraryStatus, type WlSet,
} from '../data/library';
import {
  CATALOGUE_PAGE_SIZE, CATALOGUE_SEARCH_DEBOUNCE_MS, applyFilterAndSort, matchLocalQuery,
  mergeDjsByName, mergeSetsById, normalizeSearch3Response,
  type CatalogueFilter as Filter, type CatalogueFilterPredicates, type CatalogueSort as Sort,
} from '../lib/catalogueLogic';
import { useWlOfflineDownloads } from '../state/wlOfflineDownloads';
import { hasPlaybackProgress } from '../lib/wlPlayed';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlNavigate } from '../state/nav';
import { SetRow } from '../components/SetRow';
import { ShelfImportSheet } from '../components/ShelfImportSheet';
import { IconLinkPlus, IconSearch, IconX } from '../components/icons';

type Seg = 'sets' | 'djs' | 'festivals';
type SearchState = 'idle' | 'loading' | 'ready' | 'error';

const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['lt1', '< 1 hour'],
  ['1to2', '1–2 hours'],
  ['gt2', '2 hours+'],
  ['nofest', 'No event'],
  ['bag', 'In bag'],
  ['unplayed', 'Unplayed'],
  ['offline', 'Offline'],
];
const SORT_LABEL: Record<Sort, string> = { new: 'Newest', az: 'A–Z', long: 'Longest first' };
const NEXT_SORT: Record<Sort, Sort> = { new: 'az', az: 'long', long: 'new' };

export function filterSets(
  sets: WlSet[],
  q: string,
  filter: Filter,
  sort: Sort,
  liked: string[],
  predicates?: CatalogueFilterPredicates,
): WlSet[] {
  return applyFilterAndSort(matchLocalQuery(sets, q), filter, sort, liked, predicates);
}

function FestivalTile({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  if (name === 'Unsorted') {
    return <div className="th th-fest" aria-hidden="true">?</div>;
  }
  return (
    <div className="th th-fest" aria-hidden="true">
      {failed ? (
        name.slice(0, 2).toUpperCase()
      ) : (
        <img
          src={`${API_BASE}/api/festivals/logo/${encodeURIComponent(name)}`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

export function CatalogueScreen() {
  const go = useWlNavigate();
  const sets = useWlCatalogueSets();
  const known = useKnownFestivalNames();
  const hasMorePages = useWlLibraryStatus(s => s.hasMorePages);
  const pageState = useWlLibraryStatus(s => s.pageState);
  const artists = usePlayerStore(s => s.artists);
  const liked = usePlayerStore(s => s.likedSetIds);
  const offlineSaved = useWlOfflineDownloads(s => s.saved);
  const currentSetId = usePlayerStore(s => s.currentSetId);
  const q = useWlUiStore(s => s.catalogueQuery);
  const setQ = useWlUiStore(s => s.setCatalogueQuery);
  const focus = useRouterState({ select: s => (s.location.search as Record<string, unknown>).focus });
  const [seg, setSeg] = useState<Seg>('sets');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('new');
  const [importOpen, setImportOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const importBtnRef = useRef<HTMLButtonElement>(null);

  const [searchState, setSearchState] = useState<SearchState>('idle');
  const [searchSets, setSearchSets] = useState<SetInfo[]>([]);
  const [searchArtists, setSearchArtists] = useState<ArtistInfo[]>([]);
  const [searchOffset, setSearchOffset] = useState(0);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchMoreError, setSearchMoreError] = useState(false);
  const [searchRetryTick, setSearchRetryTick] = useState(0);
  const searchSeqRef = useRef(0);
  const searchSetsRef = useRef<SetInfo[]>([]);
  useEffect(() => { searchSetsRef.current = searchSets; }, [searchSets]);

  useEffect(() => { if (focus) inputRef.current?.focus(); }, [focus]);

  const trimmed = q.trim();
  const isSearching = trimmed.length > 0;

  useEffect(() => {
    const seq = ++searchSeqRef.current;
    if (!trimmed) {
      setSearchState('idle');
      setSearchSets([]);
      setSearchArtists([]);
      setSearchOffset(0);
      setSearchHasMore(false);
      setSearchLoadingMore(false);
      setSearchMoreError(false);
      return;
    }

    const generation = getAccountGeneration();
    setSearchState('loading');
    setSearchHasMore(false);
    setSearchLoadingMore(false);
    setSearchMoreError(false);

    const timer = window.setTimeout(() => {
      search3(trimmed, {
        albumCount: CATALOGUE_PAGE_SIZE,
        albumOffset: 0,
        artistCount: 20,
        songCount: 20,
      })
        .then(resp => {
          if (searchSeqRef.current !== seq || generation !== getAccountGeneration()) return;
          const parsed = normalizeSearch3Response(resp, getCoverUrl);
          setSearchSets(parsed.sets);
          setSearchArtists(parsed.artists);
          setSearchOffset(parsed.rawAlbumCount);
          setSearchHasMore(parsed.rawAlbumCount >= CATALOGUE_PAGE_SIZE);
          setSearchState('ready');
        })
        .catch(() => {
          if (searchSeqRef.current !== seq || generation !== getAccountGeneration()) return;
          setSearchSets([]);
          setSearchArtists([]);
          setSearchOffset(0);
          setSearchHasMore(false);
          setSearchState('error');
        });
    }, CATALOGUE_SEARCH_DEBOUNCE_MS);

    return () => { window.clearTimeout(timer); };
  }, [trimmed, searchRetryTick]);

  const loadMoreSearch = useCallback(() => {
    if (!trimmed || searchLoadingMore || !searchHasMore) return;
    const seq = searchSeqRef.current;
    const generation = getAccountGeneration();
    setSearchLoadingMore(true);
    setSearchMoreError(false);
    search3(trimmed, {
      albumCount: CATALOGUE_PAGE_SIZE,
      albumOffset: searchOffset,
      artistCount: 0,
      songCount: 0,
    })
      .then(resp => {
        if (searchSeqRef.current !== seq || generation !== getAccountGeneration()) return;
        const parsed = normalizeSearch3Response(resp, getCoverUrl);
        const prev = searchSetsRef.current;
        const merged = mergeSetsById(prev, parsed.sets);
        const addedCount = merged.length - prev.length;
        setSearchSets(merged);
        setSearchOffset(o => o + parsed.rawAlbumCount);
        // Stop paging if fewer than a full page came back OR the server returned only duplicates.
        setSearchHasMore(parsed.rawAlbumCount >= CATALOGUE_PAGE_SIZE && addedCount > 0);
        setSearchLoadingMore(false);
      })
      .catch(() => {
        if (searchSeqRef.current !== seq || generation !== getAccountGeneration()) return;
        setSearchLoadingMore(false);
        setSearchMoreError(true);
      });
  }, [trimmed, searchLoadingMore, searchHasMore, searchOffset]);

  const serverWlSets = useMemo(() => toWlSets(searchSets, known), [searchSets, known]);

  const rows = useMemo(() => {
    const offlineIds = new Set(offlineSaved.map(item => item.albumId));
    const predicates: CatalogueFilterPredicates = {
      hasProgress: id => hasPlaybackProgress(id) || id === currentSetId,
      isOffline: id => offlineIds.has(id),
    };
    if (!isSearching) return applyFilterAndSort(sets, filter, sort, liked, predicates);
    const localHits = matchLocalQuery(sets, trimmed);
    const merged = mergeSetsById(localHits, serverWlSets);
    return applyFilterAndSort(merged, filter, sort, liked, predicates);
  }, [isSearching, sets, trimmed, serverWlSets, filter, sort, liked, currentSetId, offlineSaved]);

  const djs = useMemo(
    () => mergeDjsByName(artists, isSearching ? searchArtists : [], trimmed),
    [artists, isSearching, searchArtists, trimmed],
  );

  const fests = useMemo(() => {
    const m = new Map<string, number>();
    sets.forEach(s => { const k = s.festivalName ?? 'Unsorted'; m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => (a[0] === 'Unsorted' ? -1 : b[0] === 'Unsorted' ? 1 : b[1] - a[1]));
  }, [sets]);

  const metaSummary = !isSearching
    ? `${rows.length} of ${sets.length} loaded`
    : searchState === 'loading'
      ? `${rows.length} ${rows.length === 1 ? 'match' : 'matches'} · searching server…`
      : searchState === 'error'
        ? `${rows.length} loaded · server search unavailable`
        : `${rows.length} ${rows.length === 1 ? 'match' : 'matches'}`;

  return (
    <div className="screen-catalogue">
      <div className="h-sec page-title shelf-header">
        <h1>The whole shelf</h1>
        <button
          ref={importBtnRef}
          type="button"
          className="shelf-import-btn"
          aria-label="Import set"
          data-testid="wl-shelf-import-btn"
          onClick={() => setImportOpen(true)}
        >
          <IconLinkPlus />
        </button>
      </div>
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
            <span className="kicker" aria-live="polite" data-testid="wl-cat-meta">{metaSummary}</span>
            <button type="button" className="lnk" onClick={() => setSort(NEXT_SORT[sort])} aria-label={`Sort: ${SORT_LABEL[sort]}. Change sort`}>⇅ {SORT_LABEL[sort]}</button>
          </div>
          {isSearching && searchState === 'error' && (
            <div className="cat-banner" role="alert" data-testid="wl-cat-search-error">
              <span>Server search unavailable — showing loaded matches.</span>
              <button type="button" className="lnk" onClick={() => setSearchRetryTick(n => n + 1)}>Retry</button>
            </div>
          )}
          <div className="cathead" aria-hidden="true"><span>SLEEVE</span><span>DJ · EVENT</span><span>LENGTH</span></div>
          <ul className="rows">{rows.map(s => <SetRow key={s.id} set={s} onOpen={x => go(`/catalogue/set/${encodeURIComponent(x.id)}`)} />)}</ul>
          {rows.length === 0 && !(isSearching && searchState === 'loading') && (
            <div className="empty"><div className="big">nothing on this shelf</div>Try another search or filter.</div>
          )}
          {isSearching ? (
            <div className="cat-foot">
              {searchState === 'loading' && (
                <div className="loader" role="status"><span className="bars"><i /><i /><i /></span>SEARCHING THE SHELF…</div>
              )}
              {searchMoreError && (
                <div className="cat-banner" role="alert" data-testid="wl-cat-search-more-error">
                  <span>Could not load more search results.</span>
                  <button type="button" className="lnk" onClick={loadMoreSearch}>Try again</button>
                </div>
              )}
              {searchState === 'ready' && searchHasMore && (
                <button type="button" className="btn-ink cat-more" data-testid="wl-cat-search-more" onClick={loadMoreSearch} disabled={searchLoadingMore}>
                  {searchLoadingMore ? 'Loading more results…' : 'Load more results'}
                </button>
              )}
              {searchState === 'ready' && !searchHasMore && rows.length > 0 && (
                <div className="loader">— END OF SEARCH RESULTS —</div>
              )}
            </div>
          ) : (
            <div className="cat-foot">
              {pageState === 'error' && (
                <div className="cat-banner" role="alert" data-testid="wl-cat-page-error">
                  <span>Could not load more sets.</span>
                  <button type="button" className="lnk" onClick={() => void loadNextCataloguePage()}>Try again</button>
                </div>
              )}
              {hasMorePages ? (
                <button
                  type="button"
                  className="btn-ink cat-more"
                  data-testid="wl-cat-load-more"
                  onClick={() => void loadNextCataloguePage()}
                  disabled={pageState === 'loading'}
                >
                  {pageState === 'loading' ? 'Loading more sets…' : 'Load more sets'}
                </button>
              ) : (
                <div className="loader">— END OF THE SHELF —</div>
              )}
            </div>
          )}
        </div>
      )}
      {seg === 'djs' && (
        <ul className="rows" role="tabpanel" aria-label="DJs">
          {djs.map(a => (
            <li key={a.id}><button type="button" className="row row-dj" onClick={() => { setQ(a.name); setSeg('sets'); }}>
              <div className="th th-dj" aria-hidden="true" style={a.image ? { backgroundImage: `url("${a.image}")` } : undefined} />
              <div className="row-mid"><div className="a">{a.name}</div><div className="b">{a.genres.join(' · ') || 'DJ'}</div></div>
              <div className="c">{a.setCount}<small>SETS</small></div>
            </button></li>
          ))}
          {djs.length === 0 && <li className="empty">No DJs found.</li>}
        </ul>
      )}
      {seg === 'festivals' && (
        <ul className="rows" role="tabpanel" aria-label="Festivals">
          {fests.map(([f, n]) => (
            <li key={f}><button type="button" className="row row-dj" onClick={() => { setQ(f === 'Unsorted' ? '' : f); setFilter(f === 'Unsorted' ? 'nofest' : 'all'); setSeg('sets'); }}>
              <FestivalTile name={f} />
              <div className="row-mid"><div className="a">{f}</div><div className="b">{f === 'Unsorted' ? 'sets without a known event · white labels' : 'detected from set titles'}</div></div>
              <div className="c">{n}<small>SETS</small></div>
            </button></li>
          ))}
        </ul>
      )}
      {importOpen && (
        <ShelfImportSheet
          onClose={() => setImportOpen(false)}
          returnFocusTo={importBtnRef}
        />
      )}
    </div>
  );
}
