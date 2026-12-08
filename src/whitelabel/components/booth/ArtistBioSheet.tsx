import { useCallback, useEffect, useRef, useState } from 'react';
import { getArtistBio, type ArtistBioProfile } from '../../../services/discoveryApi';
import { IconX } from '../icons';

interface Props {
  artistName: string;
  onClose: () => void;
}

type BioState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; profile: ArtistBioProfile };

export function ArtistBioSheet({ artistName, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<BioState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const retry = useCallback(() => {
    setAttempt(n => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setState({ status: 'loading' });
    getArtistBio(artistName, controller.signal)
      .then(profile => {
        if (!alive) return;
        setState({ status: 'ready', profile });
      })
      .catch(err => {
        if (!alive || (err instanceof DOMException && err.name === 'AbortError')) return;
        setState({ status: 'error' });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [artistName, attempt]);

  const profile = state.status === 'ready' ? state.profile : null;
  const paragraphs = profile?.bio
    ? profile.bio.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
    : [];
  const events = profile ? [...new Set([...profile.knownEvents, ...profile.festivalHistory])] : [];
  const hasAnyContent = Boolean(
    profile && (paragraphs.length > 0 || profile.realName || profile.genres.length > 0 || events.length > 0 || profile.livesetCount > 0)
  );
  const avatar = profile?.imageUrl || profile?.logoUrl || '';

  useEffect(() => {
    setAvatarFailed(false);
  }, [artistName, avatar]);

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <section
        className="biosheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Artist biography: ${artistName}`}
        data-testid="wl-artist-bio"
        data-state={state.status}
      >
        <div className="biosheet-hd">
          <div className="biosheet-title">
            <div className="k">ARTIST BIOGRAPHY</div>
            <h2>{profile?.djName || artistName}</h2>
            {profile?.realName && profile.realName.toLowerCase() !== profile.djName.toLowerCase() && (
              <div className="sub">{profile.realName}</div>
            )}
          </div>
          <button type="button" ref={closeRef} className="iconbtn" aria-label="Close artist biography" onClick={onClose}>
            <IconX />
          </button>
        </div>

        <div className="biosheet-body">
          {state.status === 'loading' && (
            <div className="loader" role="status" data-testid="wl-artist-bio-loading">
              <span className="bars"><i /><i /><i /></span>
              LOOKING UP ARTIST BIOGRAPHY…
            </div>
          )}

          {state.status === 'error' && (
            <div className="empty" role="alert" data-testid="wl-artist-bio-error">
              <div className="big">biography unavailable</div>
              Could not load artist biography right now.
              <div style={{ marginTop: 12 }}>
                <button type="button" className="btn-ink" onClick={retry}>Try again</button>
              </div>
            </div>
          )}

          {state.status === 'ready' && !hasAnyContent && (
            <div className="empty" data-testid="wl-artist-bio-empty">
              <div className="big">no biography yet</div>
              No artist biography is stored for {profile?.djName || artistName} yet.
            </div>
          )}

          {state.status === 'ready' && hasAnyContent && profile && (
            <div className="biosheet-content" data-testid="wl-artist-bio-content">
              {avatar && !avatarFailed && (
                <div className="bio-avatar">
                  <img src={avatar} alt={profile.djName} onError={() => setAvatarFailed(true)} />
                </div>
              )}

              {(profile.genres.length > 0 || profile.livesetCount > 0) && (
                <div className="bio-pills">
                  {profile.genres.map(g => <span key={g} className="pill">{g}</span>)}
                  {profile.livesetCount > 0 && (
                    <span className="pill fill">{profile.livesetCount} {profile.livesetCount === 1 ? 'SET' : 'SETS'}</span>
                  )}
                </div>
              )}

              {paragraphs.length > 0 ? (
                <div className="bio-text">
                  {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
                </div>
              ) : (
                <p className="kicker" data-testid="wl-artist-bio-empty">
                  No written biography is stored for {profile.djName} yet.
                </p>
              )}

              {events.length > 0 && (
                <div className="bio-section">
                  <div className="k">KNOWN EVENTS &amp; FESTIVALS</div>
                  <p>{events.join(' · ')}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
