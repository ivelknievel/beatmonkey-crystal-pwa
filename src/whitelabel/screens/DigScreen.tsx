import { useMemo, useRef, useState } from 'react';
import { usePlayerStore } from '../../stores/playerStore';
import { getRecentSets } from '../../services/discoveryApi';
import { useWlLibraryStatus, useWlSets, useKnownFestivalNames, toWlSets, type WlSet } from '../data/library';
import { extractFestivalName, isResumeEligible, seededUnit } from '../lib/wlLogic';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlNavigate } from '../state/nav';
import { CrateDigger } from '../components/CrateDigger';
import { ResumeCard } from '../components/ResumeCard';
import { NotificationsSheet } from '../components/NotificationsSheet';
import { IconBell, IconFwd, IconSearch } from '../components/icons';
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
  if (name === 'loose') return sets.filter(s => !s.festivalName);
  if (name === 'random') {
    // Stable seeded order, rotated so the surprise pick is the front sleeve (whole crate stays browsable).
    const ordered = seededOrder(sets);
    const i = pick === undefined ? -1 : ordered.findIndex(s => s.id === pick);
    return i > 0 ? [...ordered.slice(i), ...ordered.slice(0, i)] : ordered;
  }
  return sets.filter(s => s.festivalName === name);
}

/** Uniformly random set ID that differs from `currentId`; undefined when no other set exists. */
function surprisePick(sets: WlSet[], currentId: string | undefined): string | undefined {
  const ids = [...new Set(seededOrder(sets).map(s => s.id))].filter(id => id !== currentId);
  return ids.length ? ids[Math.floor(Math.random() * ids.length)] : undefined;
}
const CRATE_LABEL: Record<string, string> = { new: 'New in', loose: 'Unsorted', random: 'Surprise me' };

export function DigScreen() {
  const go = useWlNavigate();
  const sets = useWlSets();
  const known = useKnownFestivalNames();
  const recentState = useWlLibraryStatus(s => s.recent);
  const festivals = usePlayerStore(s => s.festivals);
  const artists = usePlayerStore(s => s.artists);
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

  const list = useMemo(() => crateList(sets, crate.name, crate.pick), [sets, crate.name, crate.pick]);
  const bins = useMemo(() => {
    const counts = new Map<string, number>();
    sets.forEach(s => { if (s.festivalName) counts.set(s.festivalName, (counts.get(s.festivalName) || 0) + 1); });
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [sets]);
  const loose = useMemo(() => sets.filter(s => !s.festivalName).length, [sets]);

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
  // A spotlight may only point at a crate that actually holds sets. `/api/festivals` has no
  // live route, so the festival list falls back to seeded names; leading with festivals[0]
  // advertised an empty crate (Awakenings) to real accounts.
  const spotlight = useMemo(
    () => festivals.find(f => (bins.find(([name]) => name === f.name)?.[1] ?? 0) > 0) ?? null,
    [festivals, bins]
  );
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
          {[['new', 'New in'], ['loose', `Unsorted · ${loose}`], ['random', '🎲 Surprise me']].map(([k, l]) => (
            <button key={k} type="button" className={`chip sm ${crate.name === k ? 'on' : ''}`} aria-pressed={crate.name === k} onClick={() => chooseCrate(k)}>{l}</button>
          ))}
          {bins.slice(0, 6).map(([f]) => (
            <button key={f} type="button" className={`chip sm ${crate.name === f ? 'on' : ''}`} aria-pressed={crate.name === f} onClick={() => setCrate(f, 0)}>{f}</button>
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
          <CrateDigger key={crate.seq} sets={list} crateName={CRATE_LABEL[crate.name] ?? crate.name} index={crate.index}
            onIndexChange={setCrateIndex} onOpen={openSet} />
        )}
      </section>

      {spotlight && (
        <button type="button" className="spot" onClick={() => pickCrate(spotlight.name)} aria-label={`Festival spotlight: ${spotlight.name}. Show its crate`}>
          <div className="in">
            <div className="k">FESTIVAL SPOTLIGHT</div>
            <div className="h">{spotlight.name}</div>
            <div className="s">{[spotlight.date, spotlight.description].filter(Boolean).join(' · ') || 'Festival crate'} · dig in →</div>
          </div>
          <div className="sticker" aria-hidden="true">DIG<br />THE<br />CRATE</div>
        </button>
      )}

      <button type="button" className="bigcat" onClick={() => go('/catalogue')}>
        <div className="n">{sets.length}</div>
        <div className="tx">recent sets loaded<small>Search, filter, sort and load more sets in the catalogue.</small></div>
        <div className="arr" aria-hidden="true"><IconFwd /></div>
      </button>

      <section aria-labelledby="h-bins">
        <div className="h-sec"><h2 id="h-bins">Festival crates</h2></div>
        <div className="hscroll">
          <button type="button" className="bin" onClick={() => pickCrate('loose')}>
            <div className="front front-loose"><div className="logo-fest hand">misc<br />?</div></div>
            <div className="t">Unsorted</div><div className="n">{loose} SETS</div>
          </button>
          {bins.map(([f, n]) => (
            <button type="button" className="bin" key={f} onClick={() => pickCrate(f)}>
              <div className="front">
                <div className="edges" aria-hidden="true">{[0, 1, 2, 3, 4].slice(0, Math.min(5, n)).map(i => <i key={i} style={{ background: ['#FF3D7F', '#2B4BFF', '#FFD23F', '#19B36B', '#FF7A1A'][Math.floor(seededUnit(f, i) * 5)], height: 16 + (i % 3) * 3 }} />)}</div>
                <span className="rubber yellow">{f}</span>
              </div>
              <div className="t">{f}</div><div className="n">{n} SETS</div>
            </button>
          ))}
        </div>
      </section>

      {artists.length > 0 && (
        <section aria-labelledby="h-djs">
          <div className="h-sec"><h2 id="h-djs">DJ's</h2></div>
          <div className="hscroll">
            {artists.slice(0, 12).map(a => (
              <button type="button" className="djc" key={a.id} onClick={() => { setCatalogueQuery(a.name); go('/catalogue'); }} aria-label={`${a.name}, ${a.setCount} sets. Search in catalogue`}>
                <div className="pic" style={a.image ? { backgroundImage: `url("${a.image}")` } : undefined}>{!a.image && <span>{a.name.slice(0, 2).toUpperCase()}</span>}</div>
                <div className="nm">{a.name}</div><div className="sub">{a.setCount} SETS</div>
              </button>
            ))}
          </div>
        </section>
      )}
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
