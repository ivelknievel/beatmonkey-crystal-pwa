import { useEffect, useMemo, useRef } from 'react';
import { usePlayerStore } from '../../stores/playerStore';
import { AudioEngine } from '../../engine/AudioEngine';
import { DECK_SKIP_BACK_SEC, extractFestivalName, formatDeckTime, resolveMiniDeckPrimaryText } from '../lib/wlLogic';
import { vinylColor } from '../lib/vinylColor';
import { useKnownFestivalNames } from '../data/library';
import { labelBackground, useArtworkOk } from './Sleeve';
import { IconPause, IconPlay } from './icons';

/**
 * HANDOFF §3 `MiniDeck`: floating booth-coloured deck above the tab bar.
 * Bound to the shared production player store/engine — no separate playback path.
 */
export function MiniDeck() {
  const set = usePlayerStore(s => s.currentSet);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const status = usePlayerStore(s => s.status);
  const error = usePlayerStore(s => s.error);
  const currentTime = usePlayerStore(s => s.currentTime);
  const isFullscreen = usePlayerStore(s => s.isFullscreen);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const skipBack = usePlayerStore(s => s.skipBack);
  const setFullscreen = usePlayerStore(s => s.setFullscreen);
  const known = useKnownFestivalNames();
  const artworkOk = useArtworkOk(set?.coverArt);
  const progressRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const ct = AudioEngine.getCurrentTime();
      const dur = AudioEngine.getDuration() || usePlayerStore.getState().duration;
      if (progressRef.current) progressRef.current.style.width = dur > 0 ? `${Math.min(100, Math.max(0, (ct / dur) * 100))}%` : '0%';
      if (timeRef.current) timeRef.current.textContent = formatDeckTime(ct || usePlayerStore.getState().currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const festival = useMemo(() => (set ? extractFestivalName(set.title, known) : null), [set, known]);
  if (!set || isFullscreen) return null;

  const primary = resolveMiniDeckPrimaryText(set.title, set.tracklist, currentTime);
  const secondary = `${set.artist}${festival ? ` @ ${festival}` : ''}`;
  const loading = status === 'loading';
  const wlSetLike = { ...set, catNo: '', festivalName: festival };
  const discColor = vinylColor(set.id);

  return (
    <section className={`deck ${isPlaying ? '' : 'paused'}`} aria-label={`Mini deck: ${primary}`} data-testid="wl-minideck">
      <button type="button" className="deck-open" onClick={() => setFullscreen(true)} aria-label={`Open player: ${primary} – ${secondary}`} />
      <div className="progbg" aria-hidden="true" />
      <div className="prog" ref={progressRef} aria-hidden="true" />
      <div className="minirec" data-vinyl-id={set.id} data-vinyl-color={discColor} style={{ backgroundColor: discColor }} aria-hidden="true">
        <div className="lbl spin" style={{ background: labelBackground(wlSetLike, artworkOk) }} />
      </div>
      <div className="info" aria-hidden="true">
        <div className="t1">{primary}</div>
        <div className="t2">{secondary} · <span ref={timeRef}>{formatDeckTime(currentTime)}</span></div>
        {error && <div className="t2 deck-error" role="status">{error}</div>}
      </div>
      <button type="button" className="btn skip" onClick={() => skipBack(DECK_SKIP_BACK_SEC)} aria-label={`Back ${DECK_SKIP_BACK_SEC} seconds`}>−15</button>
      <button type="button" className="btn play" onClick={() => togglePlay()} aria-label={isPlaying ? 'Pause' : 'Play'} aria-busy={loading || undefined}>
        {isPlaying ? <IconPause width={22} height={22} /> : <IconPlay width={22} height={22} />}
      </button>
    </section>
  );
}
