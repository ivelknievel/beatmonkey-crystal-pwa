import { useMemo, useRef, useState } from 'react';
import { usePlayerStore } from '../../stores/playerStore';
import { API_BASE, getRecentSets } from '../../services/discoveryApi';
import { useWlLibraryStatus, useWlSets, useKnownFestivalNames, toWlSets, type WlSet } from '../data/library';
import { useCrateLibrary } from '../data/crateLibrary';
import { useListenedDjs } from '../data/djListening';
import { djKey } from '../lib/djListening';
import { groupFestivalCrates } from '../lib/festivalCrates';
import { extractFestivalName, isResumeEligible, seededUnit } from '../lib/wlLogic';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlNavigate } from '../state/nav';
import { CrateDigger } from '../components/CrateDigger';
import { ResumeCard } from '../components/ResumeCard';
import { NotificationsSheet } from '../components/NotificationsSheet';
import { IconBell, IconSearch } from '../components/icons';
import { useWlNotifications } from '../lib/wlNotifications';
import apeSeal from '../assets/ape-seal.png';

export function Logo() {
  return (
    <div className="logo">
      <div className="seal"><img src={apeSeal} alt="" /></div>
      <div><div className="w1">BEATMONKEY</div></div>
    </div>
  );
}

const seededOrder = (sets: WlSet[]) => [...sets].sort((a, b) => seededUnit(a.id, 7) - seededUnit(b.id, 7));

function crateList(sets: WlSet[], name: string, pick?: string): WlSet[] {
  if (name === 'new') return sets;
  if (name === 'random') {
    // Stable seeded order, rotated so the surprise pick is the front sleeve (whole crate stays browsable).
    const ordered = seededOrder(sets);
    const i = pick === undefined ? -1 : ordered.findIndex(s => s.id === pick);
    return i > 0 ? [...ordered.slice(i), ...ordered.slice(0, i)] : ordered;
  }
  return [];
}

/** Uniformly random set ID that differs from `currentId`; undefined when no other set exists. */
function surprisePick(sets: WlSet[], currentId: string | undefined): string | undefined {
  const ids = [...new Set(seededOrder(sets).map(s => s.id))].filter(id => id !== currentId);
  return ids.length ? ids[Math.floor(Math.random() * ids.length)] : undefined;
}
const CRATE_LABEL: Record<string, string> = { new: 'New in', loose: 'Unsorted', random: 'Surprise me' };

function CrateMark({ name, logoName }: { name: string; logoName: string }) {
  const [state, setState] = useState<'pending' | 'loaded' | 'missing'>('pending');
  return (
    <div className="crate-mark" aria-hidden="true">
      {state !== 'loaded' && <span className="rubber yellow">{name}</span>}
      {state !== 'missing' && (
        <img className={state === 'loaded' ? 'loaded' : ''} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          src={`${API_BASE}/api/festivals/logo/${encodeURIComponent(logoName)}`}
          onLoad={() => setState('loaded')} onError={() => setState('missing')} />
      )}
    </div>
  );
}

export function DigScreen() {
  const go = useWlNavigate();
  const sets = useWlSets();
  const known = useKnownFestivalNames();
  const recentState = useWlLibraryStatus(s => s.recent);
  const artists = usePlayerStore(s => s.artists);
  const listenedDjs = useListenedDjs();
  const djImages = useMemo(() => new Map(artists.map(artist => [djKey(artist.name), artist.image])), [artists]);
  const currentSet = usePlayerStore(s => s.currentSet);
  const currentTime = usePlayerStore(s => s.currentTime);
  const duration = usePlayerStore(s => s.duration);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const crate = useWlUiStore(s => s.crate);
  const setCrate = useWlUiStore(s => s.setCrate);
  const setCrateIndex = useWlUiStore(s => s.setCrateIndex);
  const setCatalogueQuery = useWlUiStore(s => s.setCatalogueQuery);
  const crateRef = useRef<HTMLElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const { unread } = useWlNotifications();

  const library = useCrateLibrary(recentState === 'ready', sets, known);
  const { crates, unsorted } = useMemo(() => groupFestivalCrates(library.sets), [library.sets]);
  const selectedFestival = crates.find(f => f.key === crate.name);
  const list = useMemo(() => crate.name === 'loose' ? unsorted
    : selectedFestival?.sets ?? crateList(sets, crate.name, crate.pick),
  [sets, crate.name, crate.pick, unsorted, selectedFestival]);

  // "On the turntable": only REAL restored/active position from the player store.
  const resume = useMemo(() => {
    if (!currentSet) return null;
    const dur = duration || currentSet.duration;
    if (!isResumeEligible(currentTime, dur)) return null;
    const known1 = sets.find(s => s.id === currentSet.id);
    const wl: WlSet = known1 ? { ...known1, tracklist: currentSet.tracklist } : toWlSets([currentSet], known)[0];
    return { set: { ...wl, catNo: known1?.catNo ?? '', festivalName: known1?.festivalName ?? extractFestivalName(currentSet.title, known) }, dur };
  }, [currentSet, currentTime, duration, sets, known]);

  const pickCrate = (name: string) => {
    setCrate(name, 0);
    crateRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const chooseCrate = (name: string) => {
    if (name !== 'random') { setCrate(name, 0); return; }
    const front = list[Math.max(0, Math.min(list.length - 1, crate.index))];
    setCrate('random', 0, surprisePick(sets, front?.id) ?? front?.id);
  };
  const openSet = (s: WlSet) => go(`/dig/set/${encodeURIComponent(s.id)}`);
  // The shell holds exactly one deck, so a rendered resume card is one set in progress.
  // Keep the count derived (and pluralised) instead of hardcoding the sentence.
  const inProgressCount = resume ? 1 : 0;

  return (
    <div className="screen-dig">
      <header className="topbar">
        <Logo />
        <div className="grow" />
        <button
          ref={bellRef}
          type="button"
          className="iconbtn"
          aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
          data-testid="wl-notifications-btn"
          onClick={() => setNotifOpen(true)}
        >
          <IconBell />
          {unread > 0 && (
            <span className="notif-badge" aria-hidden="true" data-testid="wl-notifications-badge">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
        <button type="button" className="iconbtn" aria-label="Search the catalogue" onClick={() => go('/catalogue?focus=1')}><IconSearch /></button>
      </header>

      {resume && (
        <section aria-labelledby="h-turntable">
          <div className="h-sec">
            <h2 id="h-turntable">On the turntable</h2>
            <span className="kicker">{inProgressCount} {inProgressCount === 1 ? 'set' : 'sets'} in progress</span>
          </div>
          <div className="resumes">
            <ResumeCard set={resume.set} position={currentTime} duration={resume.dur} isPlaying={isPlaying}
              onToggle={() => togglePlay()} onOpen={() => openSet(resume.set)} />
          </div>
        </section>
      )}

      <section aria-labelledby="h-dig" ref={crateRef}>
        <div className="h-sec"><h2 id="h-dig">Dig</h2><button type="button" className="lnk" onClick={() => go('/catalogue')}>whole crate →</button></div>
        <div className="crate-tabs" role="toolbar" aria-label="Choose a crate">
          {[['new', 'New in'], ['loose', `Unsorted · ${unsorted.length}`], ['random', '🎲 Surprise me']].map(([k, l]) => (
            <button key={k} type="button" className={`chip sm ${crate.name === k ? 'on' : ''}`} aria-pressed={crate.name === k} onClick={() => chooseCrate(k)}>{l}</button>
          ))}
          {crates.slice(0, 6).map(f => (
            <button key={f.key} type="button" className={`chip sm ${crate.name === f.key ? 'on' : ''}`} aria-pressed={crate.name === f.key} onClick={() => setCrate(f.key, 0)}>{f.label}</button>
          ))}
        </div>
        {recentState === 'loading' && sets.length === 0 ? (
          <div className="crate crate-empty" role="status"><div className="loader"><span className="bars"><i /><i /><i /></span>FETCHING SLEEVES FROM THE STOCKROOM…</div></div>
        ) : recentState === 'error' && sets.length === 0 ? (
          <div className="crate crate-empty" role="alert">
            <div className="empty"><div className="big">crate unavailable</div>Could not load recent sets.
              <div><button type="button" className="btn-ink" onClick={() => void getRecentSets().catch(() => {})}>Try again</button></div></div>
          </div>
        ) : (
          <CrateDigger key={crate.seq} sets={list} crateName={CRATE_LABEL[crate.name] ?? selectedFestival?.label ?? crate.name} index={crate.index}
            onIndexChange={setCrateIndex} onOpen={openSet} />
        )}
      </section>

      <section aria-labelledby="h-bins">
        <div className="h-sec">
          <h2 id="h-bins">Festival crates</h2>
          {library.phase === 'loading' && <small className="kicker" role="status">Checking library…</small>}
          {library.phase === 'partial' && <small className="kicker">Partial library</small>}
          {library.phase === 'error' && <button className="lnk" type="button" onClick={library.retry}>Retry library</button>}
        </div>
        <div className="hscroll">
          <button type="button" className="bin" aria-pressed={crate.name === 'loose'} onClick={() => pickCrate('loose')}>
            <div className="front front-loose"><div className="logo-fest hand">misc<br />?</div></div>
            <div className="t">Unsorted</div><div className="n">{unsorted.length} SETS</div>
          </button>
          {crates.map(({ key, label, logoName, sets: matches }) => (
            <button type="button" className="bin" key={key} aria-pressed={crate.name === key} onClick={() => pickCrate(key)}>
              <div className="front">
                <div className="edges" aria-hidden="true">{[0, 1, 2, 3, 4].slice(0, Math.min(5, matches.length)).map(i => <i key={i} style={{ background: ['#FF3D7F', '#2B4BFF', '#FFD23F', '#19B36B', '#FF7A1A'][Math.floor(seededUnit(key, i) * 5)], height: 16 + (i % 3) * 3 }} />)}</div>
                <CrateMark key={logoName} name={label} logoName={logoName} />
              </div>
              <div className="t">{label}</div><div className="n">{matches.length} {matches.length === 1 ? 'SET' : 'SETS'}</div>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="h-djs">
        <div className="h-sec"><h2 id="h-djs">DJ's</h2></div>
        {listenedDjs.length === 0 ? (
          <p className="note">DJs show up here once you listen to their sets on this device.</p>
        ) : (
          <div className="hscroll">
            {listenedDjs.slice(0, 12).map(dj => {
              const key = djKey(dj.name);
              const image = djImages.get(key);
              const minutes = Math.floor(dj.seconds / 60);
              return (
                <button type="button" className="djc" key={key} onClick={() => { setCatalogueQuery(dj.name); go('/catalogue'); }} aria-label={`${dj.name}. Search in catalogue`}>
                  <div className="pic" aria-hidden="true" style={image ? { backgroundImage: `url("${image}")` } : undefined}>{!image && <span>{dj.name.slice(0, 2).toUpperCase()}</span>}</div>
                  <div className="nm">{dj.name}</div><div className="sub">{minutes ? `${minutes} MIN` : '<1 MIN'} LISTENED</div>
                </button>
              );
            })}
          </div>
        )}
      </section>
      <div style={{ height: 20 }} />
      {notifOpen && (
        <NotificationsSheet
          onClose={() => setNotifOpen(false)}
          onNavigate={href => go(href)}
          returnFocusTo={bellRef}
        />
      )}
    </div>
  );
}
