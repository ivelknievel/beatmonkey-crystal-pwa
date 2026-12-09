import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Video, Music2, Clipboard, RefreshCw, X, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';
import {
  validateYoutubeUrl,
  canonicalizeYoutubeUrl,
  submitYoutubeJob,
  listYoutubeJobs,
  type YoutubeJob,
  type JobStatus,
} from '../services/youtubeDownloads';
import {
  parseSoundcloudTrackUrl,
  sanitizeSoundcloudDraft,
  SOUNDCLOUD_BACKEND_ERROR_MESSAGES,
  SOUNDCLOUD_FETCH_LIST_ERROR,
  SOUNDCLOUD_SUBMIT_ERROR,
  getAllowlistedSoundcloudErrorMessage,
  isAllowlistedSoundcloudUiMessage,
  submitSoundcloudJob,
  listSoundcloudJobs,
  type SoundcloudJob,
} from '../services/soundcloudDownloads';
import { invalidateDiscoveryCache } from '../services/discoveryApi';
import { useAuthStore } from '../stores/useAuthStore';

type DownloadSource = 'youtube' | 'soundcloud';
type PanelJob = (YoutubeJob | SoundcloudJob) & { source?: DownloadSource };

const DUTCH_STATUS_LABELS: Record<JobStatus, string> = {
  pending: 'In wachtrij',
  running: 'Bezig',
  completed: 'Voltooid',
  failed: 'Mislukt',
  uncertain: 'Status onzeker, ververs taken voordat opnieuw indienen',
};

const DRAFT_STORAGE_PREFIX = 'bm_yt_draft_';
const SC_DRAFT_STORAGE_PREFIX = 'bm_sc_draft_';

function getStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // sessionStorage blocked
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // localStorage blocked
  }
  return null;
}

function readFromStorageSafe(storage: Storage | null | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function removeFromStorageSafe(storage: Storage | null | undefined, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Safe wrapper
  }
}

function readDraftSafe(key: string, source: DownloadSource): string {
  let sessionStore: Storage | null = null;
  let localStore: Storage | null = null;
  if (typeof window !== 'undefined') {
    try {
      sessionStore = window.sessionStorage || null;
    } catch {
      sessionStore = null;
    }
    try {
      localStore = window.localStorage || null;
    } catch {
      localStore = null;
    }
  }

  let sessionItem = readFromStorageSafe(sessionStore, key);
  let localItem =
    localStore && localStore !== sessionStore ? readFromStorageSafe(localStore, key) : null;

  // Sanitize each copy independently: stale local data must not survive a good session draft.
  const sanitize = (value: string): string | null => {
    if (source === 'soundcloud') return sanitizeSoundcloudDraft(value);
    try { return canonicalizeYoutubeUrl(value); } catch { return null; }
  };
  const cleanCopy = (storage: Storage | null, value: string | null): string | null => {
    if (value === null) return null;
    const clean = sanitize(value);
    if (clean === null) {
      removeFromStorageSafe(storage, key);
    } else if (clean !== value) {
      try { storage?.setItem(key, clean); } catch { removeFromStorageSafe(storage, key); }
    }
    return clean;
  };
  sessionItem = cleanCopy(sessionStore, sessionItem);
  localItem = cleanCopy(localStore, localItem);
  const item = sessionItem ?? localItem;
  if (item === null) return '';
  if (sessionItem === null && localItem !== null && sessionStore) writeDraftSafe(key, item);
  return item;
}

function writeDraftSafe(key: string, value: string): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Safe wrapper
  }
  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage && window.localStorage !== storage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Safe wrapper
    }
  }
}

function removeDraftSafe(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(key);
  } catch {
    // Safe wrapper
  }
  try {
    window.localStorage?.removeItem(key);
  } catch {
    // Safe wrapper
  }
}

function getSafeJobDisplayUrl(job: PanelJob): string {
  if (job.source === 'soundcloud') {
    const parsed = parseSoundcloudTrackUrl(job.url);
    return parsed.ok && parsed.canonicalUrl
      ? parsed.canonicalUrl
      : 'SoundCloud-track (ongeldige of privélink verborgen)';
  }
  if (validateYoutubeUrl(job.url)) {
    return canonicalizeYoutubeUrl(job.url);
  }
  return 'YouTube-video (ongeldige link verborgen)';
}

function getSafeJobDisplayError(job: PanelJob): string | null {
  if (job.source === 'soundcloud') {
    if (isAllowlistedSoundcloudUiMessage(job.error)) {
      return job.error;
    }
    if (job.status === 'failed') {
      return SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed;
    }
    return null;
  }
  return job.status === 'failed' ? 'YouTube-download mislukt. Probeer het later opnieuw.' : null;
}

function getJobSource(job: Pick<PanelJob, 'source'>): DownloadSource {
  return job.source === 'soundcloud' ? 'soundcloud' : 'youtube';
}

function getPanelJobKey(job: Pick<PanelJob, 'id' | 'source'>): string {
  return `${getJobSource(job)}:${job.id}`;
}

function mergeJobs(ytJobs: YoutubeJob[], scJobs: SoundcloudJob[]): PanelJob[] {
  const byKey = new Map<string, PanelJob>();
  for (const job of ytJobs) {
    const normalized: PanelJob = { ...job, source: job.source || 'youtube' };
    byKey.set(getPanelJobKey(normalized), normalized);
  }
  for (const job of scJobs) {
    const normalized: PanelJob = { ...job, source: 'soundcloud' };
    byKey.set(getPanelJobKey(normalized), normalized);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : 0;
    const tb = b.created_at ? Date.parse(b.created_at) : 0;
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
      return tb - ta;
    }
    return 0;
  });
}

function mergeProviderJobUpdates(
  prev: PanelJob[],
  ytJobs: YoutubeJob[] | null,
  scJobs: SoundcloudJob[] | null
): PanelJob[] {
  const nextYt: YoutubeJob[] = ytJobs ?? prev.filter((j) => j.source !== 'soundcloud');
  const nextSc: SoundcloudJob[] =
    scJobs ?? prev.filter((j): j is SoundcloudJob => j.source === 'soundcloud');
  return mergeJobs(nextYt, nextSc);
}

function looksLikeSoundcloudInput(value: string): boolean {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'soundcloud.com' ||
      host === 'www.soundcloud.com' ||
      host === 'm.soundcloud.com' ||
      host === 'on.soundcloud.com' ||
      host === 'snd.sc' ||
      host === 'www.snd.sc'
    );
  } catch {
    return false;
  }
}

export function YouTubeDownloadPanel() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeSource, setActiveSource] = useState<DownloadSource>('youtube');
  const [ytUrl, setYtUrl] = useState('');
  const [scUrl, setScUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [ytJobsLoading, setYtJobsLoading] = useState(false);
  const [scJobsLoading, setScJobsLoading] = useState(false);
  const [jobs, setJobs] = useState<PanelJob[]>([]);
  const [ytError, setYtError] = useState<string | null>(null);
  const [scError, setScError] = useState<string | null>(null);
  const [ytFetchError, setYtFetchError] = useState<string | null>(null);
  const [scFetchError, setScFetchError] = useState<string | null>(null);
  const [ytIsAuthError, setYtIsAuthError] = useState(false);
  const [scIsAuthError, setScIsAuthError] = useState(false);
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [exhaustedBudget, setExhaustedBudget] = useState(false);

  const setSourceError = useCallback((source: DownloadSource, msg: string | null) => {
    if (source === 'soundcloud') {
      setScError(msg);
    } else {
      setYtError(msg);
    }
  }, []);

  const setSourceAuthError = useCallback((source: DownloadSource, val: boolean) => {
    if (source === 'soundcloud') {
      setScIsAuthError(val);
    } else {
      setYtIsAuthError(val);
    }
  }, []);

  const accountScope = useAuthStore((s) => s.accountScope);
  const logout = useAuthStore((s) => s.logout);

  const pollCountRef = useRef(0);
  const pollTimerRef = useRef<number | null>(null);
  const schedulePollRef = useRef<(() => void) | null>(null);
  const ytAbortControllerRef = useRef<AbortController | null>(null);
  const scAbortControllerRef = useRef<AbortController | null>(null);
  const submitAbortControllerRef = useRef<AbortController | null>(null);
  const currentScopeRef = useRef<string | null>(accountScope);
  const isSubmittingRef = useRef<boolean>(false);
  const authStoppedRef = useRef<boolean>(false);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => j.status === 'pending' || j.status === 'running'),
    [jobs]
  );
  const hasActiveJobsRef = useRef(hasActiveJobs);
  useEffect(() => {
    hasActiveJobsRef.current = hasActiveJobs;
  }, [hasActiveJobs]);

  // Sync ref to avoid stale closure during rapid unmount / auth switch
  useEffect(() => {
    currentScopeRef.current = accountScope;
  }, [accountScope]);

  const completedJobsRef = useRef(new Set<string>());
  useEffect(() => { completedJobsRef.current.clear(); }, [accountScope]);
  useEffect(() => {
    if (!accountScope || useAuthStore.getState().accountScope !== accountScope) return;
    const completed = jobs.filter(
      (job) => job.status === 'completed' && !completedJobsRef.current.has(getPanelJobKey(job))
    );
    if (!completed.length) return;
    completed.forEach((job) => completedJobsRef.current.add(getPanelJobKey(job)));
    void invalidateDiscoveryCache('all');
  }, [jobs, accountScope]);

  // Account-scoped draft keys
  const ytDraftKey = accountScope ? `${DRAFT_STORAGE_PREFIX}${accountScope}` : null;
  const scDraftKey = accountScope ? `${SC_DRAFT_STORAGE_PREFIX}${accountScope}` : null;

  const activeUrl = activeSource === 'youtube' ? ytUrl : scUrl;

  const scPreview = useMemo(() => {
    if (activeSource !== 'soundcloud' || !scUrl.trim()) return null;
    return parseSoundcloudTrackUrl(scUrl);
  }, [activeSource, scUrl]);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  // Stop polling & abort provider requests
  const stopPolling = useCallback(() => {
    clearPollTimer();
    if (ytAbortControllerRef.current) {
      ytAbortControllerRef.current.abort();
      ytAbortControllerRef.current = null;
    }
    if (scAbortControllerRef.current) {
      scAbortControllerRef.current.abort();
      scAbortControllerRef.current = null;
    }
  }, [clearPollTimer]);

  // Abort all requests across controllers
  const abortAllRequests = useCallback(() => {
    stopPolling();
    if (submitAbortControllerRef.current) {
      submitAbortControllerRef.current.abort();
      submitAbortControllerRef.current = null;
    }
  }, [stopPolling]);

  // Reset on EVERY scope change: abort all requests, clear jobs/errors/loading/urls, restore B draft if any
  useEffect(() => {
    abortAllRequests();
    authStoppedRef.current = false;
    setJobs([]);
    setYtError(null);
    setScError(null);
    setYtFetchError(null);
    setScFetchError(null);
    setYtIsAuthError(false);
    setScIsAuthError(false);
    setLoading(false);
    setYtJobsLoading(false);
    setScJobsLoading(false);
    setClipboardNotice(null);
    setExhaustedBudget(false);
    pollCountRef.current = 0;

    if (!accountScope) {
      setYtUrl('');
      setScUrl('');
      return;
    }

    setYtUrl(readDraftSafe(`${DRAFT_STORAGE_PREFIX}${accountScope}`, 'youtube'));
    setScUrl(readDraftSafe(`${SC_DRAFT_STORAGE_PREFIX}${accountScope}`, 'soundcloud'));
  }, [accountScope, abortAllRequests]);

  // Save draft whenever url changes for active source (never persist private SoundCloud URLs, shortlinks, or auth/signature drafts)
  const handleUrlChange = useCallback(
    (newVal: string, targetSource: DownloadSource = activeSource) => {
      setSourceError(targetSource, null);
      setSourceAuthError(targetSource, false);
      setClipboardNotice(null);
      if (targetSource === 'youtube') {
        setYtUrl(newVal);
        if (ytDraftKey) {
          try {
            writeDraftSafe(ytDraftKey, canonicalizeYoutubeUrl(newVal));
          } catch {
            removeDraftSafe(ytDraftKey);
          }
        }
      } else {
        setScUrl(newVal);
        if (scDraftKey) {
          const sanitized = sanitizeSoundcloudDraft(newVal);
          if (sanitized === null) {
            removeDraftSafe(scDraftKey);
          } else {
            writeDraftSafe(scDraftKey, sanitized);
          }
        }
      }
    },
    [activeSource, ytDraftKey, scDraftKey, setSourceError, setSourceAuthError]
  );

  // Clear draft for target source
  const clearDraft = useCallback(
    (targetSource: DownloadSource) => {
      if (targetSource === 'youtube') {
        setYtUrl('');
        if (ytDraftKey) removeDraftSafe(ytDraftKey);
      } else {
        setScUrl('');
        if (scDraftKey) removeDraftSafe(scDraftKey);
      }
    },
    [ytDraftKey, scDraftKey]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortAllRequests();
    };
  }, [abortAllRequests]);

  // Run YouTube fetch independently so a slow/hung SoundCloud request never blocks YouTube
  const runYoutubeFetch = useCallback(
    async (
      expectedScope: string,
      options: { isPoll: boolean; isDisposed?: () => boolean; onSettled?: () => void }
    ) => {
      // Never abort an in-flight request for an overlapping poll tick (prevents abort starvation).
      if (options.isPoll && ytAbortControllerRef.current) {
        return;
      }
      if (ytAbortControllerRef.current) {
        ytAbortControllerRef.current.abort();
        ytAbortControllerRef.current = null;
      }
      const ac = new AbortController();
      ytAbortControllerRef.current = ac;

      if (!options.isPoll) {
        setYtJobsLoading(true);
      }

      let stoppedForAuth = false;
      try {
        const ytJobs = await listYoutubeJobs(ac.signal);
        if (
          ac.signal.aborted ||
          ytAbortControllerRef.current !== ac ||
          currentScopeRef.current !== expectedScope ||
          options.isDisposed?.()
        ) {
          return;
        }
        authStoppedRef.current = false;
        setJobs((prev) => mergeProviderJobUpdates(prev, ytJobs, null));
        setYtFetchError(null);
        if (!options.isPoll) {
          setYtError(null);
          setYtIsAuthError(false);
        }
      } catch (err: any) {
        if (
          ac.signal.aborted ||
          ytAbortControllerRef.current !== ac ||
          currentScopeRef.current !== expectedScope ||
          options.isDisposed?.()
        ) {
          return;
        }
        const msg = err?.message === 'Sessie verlopen. Log opnieuw in om door te gaan.'
          ? 'Sessie verlopen. Log opnieuw in om door te gaan.'
          : 'Fout bij ophalen van downloads';
        setYtFetchError(msg);
        if (/sessie verlopen|401/i.test(msg)) {
          setYtIsAuthError(true);
          if (options.isPoll) {
            stoppedForAuth = true;
            authStoppedRef.current = true;
            stopPolling();
          }
        }
        if (!options.isPoll) {
          setYtError(null);
          setYtIsAuthError(false);
        }
      } finally {
        const wasAborted = ac.signal.aborted;
        const isCurrent = ytAbortControllerRef.current === ac;
        if (isCurrent) {
          ytAbortControllerRef.current = null;
        }
        if (!options.isPoll && isCurrent && currentScopeRef.current === expectedScope) {
          setYtJobsLoading(false);
        }
        if (!stoppedForAuth && !wasAborted) {
          options.onSettled?.();
        }
      }
    },
    [stopPolling]
  );

  // Run SoundCloud fetch independently so a slow/hung YouTube request never blocks SoundCloud
  const runSoundcloudFetch = useCallback(
    async (
      expectedScope: string,
      options: { isPoll: boolean; isDisposed?: () => boolean; onSettled?: () => void }
    ) => {
      // Never abort an in-flight request for an overlapping poll tick (prevents abort starvation).
      if (options.isPoll && scAbortControllerRef.current) {
        return;
      }
      if (scAbortControllerRef.current) {
        scAbortControllerRef.current.abort();
        scAbortControllerRef.current = null;
      }
      const ac = new AbortController();
      scAbortControllerRef.current = ac;

      if (!options.isPoll) {
        setScJobsLoading(true);
      }

      try {
        const scJobs = await listSoundcloudJobs(ac.signal);
        if (
          ac.signal.aborted ||
          scAbortControllerRef.current !== ac ||
          currentScopeRef.current !== expectedScope ||
          options.isDisposed?.()
        ) {
          return;
        }
        setJobs((prev) => mergeProviderJobUpdates(prev, null, scJobs));
        setScFetchError(null);
        if (!options.isPoll) {
          setScError(null);
          setScIsAuthError(false);
        }
      } catch (err: any) {
        if (
          ac.signal.aborted ||
          scAbortControllerRef.current !== ac ||
          currentScopeRef.current !== expectedScope ||
          options.isDisposed?.()
        ) {
          return;
        }
        const isAuth = err?.message === SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required;
        const msg = isAuth
          ? SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required
          : getAllowlistedSoundcloudErrorMessage(err?.message, SOUNDCLOUD_FETCH_LIST_ERROR);
        setScFetchError(msg);
        if (isAuth) {
          setScIsAuthError(true);
        }
        if (!options.isPoll) {
          setScError(null);
          setScIsAuthError(false);
        }
      } finally {
        const wasAborted = ac.signal.aborted;
        const isCurrent = scAbortControllerRef.current === ac;
        if (isCurrent) {
          scAbortControllerRef.current = null;
        }
        if (!options.isPoll && isCurrent && currentScopeRef.current === expectedScope) {
          setScJobsLoading(false);
        }
        if (!wasAborted) {
          options.onSettled?.();
        }
      }
    },
    []
  );

  // Restore jobs from server (each provider updates independently)
  const fetchJobs = useCallback(
    (manualResetBudget = false) => {
      if (!accountScope) return;
      const expectedScope = accountScope;
      authStoppedRef.current = false;
      clearPollTimer();

      if (manualResetBudget) {
        pollCountRef.current = 0;
        setExhaustedBudget(false);
      }

      const onManualSettled = () => {
        if (
          currentScopeRef.current === expectedScope &&
          hasActiveJobsRef.current &&
          !authStoppedRef.current &&
          pollTimerRef.current === null
        ) {
          schedulePollRef.current?.();
        }
      };

      void runYoutubeFetch(expectedScope, { isPoll: false, onSettled: onManualSettled });
      void runSoundcloudFetch(expectedScope, { isPoll: false, onSettled: onManualSettled });
    },
    [accountScope, clearPollTimer, runYoutubeFetch, runSoundcloudFetch]
  );

  // Restore jobs when panel opens or account becomes ready
  useEffect(() => {
    if (isOpen && accountScope) {
      fetchJobs(true);
    }
  }, [isOpen, accountScope, fetchJobs]);

  // Close handler: abort poll requests and timer
  const handleClose = useCallback(() => {
    stopPolling();
    setIsOpen(false);
  }, [stopPolling]);

  const handleOpenSource = useCallback((source: DownloadSource) => {
    setSourceError(source, null);
    setSourceAuthError(source, false);
    setClipboardNotice(null);
    setActiveSource(source);
    setIsOpen(true);
  }, [setSourceError, setSourceAuthError]);

  const handleSourceTabChange = useCallback((source: DownloadSource) => {
    setClipboardNotice(null);
    setActiveSource(source);
  }, []);

  // Bounded polling loop: max 60 polls, 5s interval, pauses when hidden/offline/submitting
  useEffect(() => {
    if (!isOpen || !accountScope) {
      schedulePollRef.current = null;
      stopPolling();
      return;
    }

    if (!hasActiveJobs) {
      schedulePollRef.current = null;
      // Clear pending timer without aborting an in-flight sibling provider fetch
      clearPollTimer();
      return;
    }

    let isDisposed = false;

    const scheduleNext = () => {
      clearPollTimer();
      if (
        isDisposed ||
        !accountScope ||
        currentScopeRef.current !== accountScope ||
        authStoppedRef.current
      ) {
        return;
      }

      if (pollCountRef.current >= 60) {
        setExhaustedBudget(true);
        return;
      }

      // Pause while document hidden or offline
      if (typeof document !== 'undefined' && (document.hidden || !navigator.onLine)) {
        return;
      }

      pollTimerRef.current = window.setTimeout(() => {
        pollTimerRef.current = null;
        if (
          isDisposed ||
          !accountScope ||
          currentScopeRef.current !== accountScope ||
          authStoppedRef.current
        ) {
          return;
        }
        if (document.hidden || !navigator.onLine) {
          scheduleNext();
          return;
        }

        // Do not poll while submission is active
        if (isSubmittingRef.current) {
          scheduleNext();
          return;
        }

        const ytInFlight = ytAbortControllerRef.current !== null;
        const scInFlight = scAbortControllerRef.current !== null;
        if (ytInFlight && scInFlight) {
          scheduleNext();
          return;
        }

        const expectedScope = accountScope;
        pollCountRef.current += 1;

        const onProviderSettled = () => {
          if (
            isDisposed ||
            currentScopeRef.current !== expectedScope ||
            !hasActiveJobsRef.current ||
            authStoppedRef.current
          ) {
            return;
          }
          if (pollTimerRef.current === null) {
            scheduleNext();
          }
        };

        if (!ytInFlight) {
          void runYoutubeFetch(expectedScope, {
            isPoll: true,
            isDisposed: () => isDisposed,
            onSettled: onProviderSettled,
          });
        }
        if (!scInFlight) {
          void runSoundcloudFetch(expectedScope, {
            isPoll: true,
            isDisposed: () => isDisposed,
            onSettled: onProviderSettled,
          });
        }
      }, 5000);
    };

    schedulePollRef.current = scheduleNext;
    scheduleNext();

    const handleVisibilityOrOnline = () => {
      if (!document.hidden && navigator.onLine) {
        if (pollTimerRef.current === null) {
          scheduleNext();
        }
      } else {
        clearPollTimer();
      }
    };

    window.addEventListener('online', handleVisibilityOrOnline);
    window.addEventListener('offline', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);

    return () => {
      isDisposed = true;
      schedulePollRef.current = null;
      clearPollTimer();
      window.removeEventListener('online', handleVisibilityOrOnline);
      window.removeEventListener('offline', handleVisibilityOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    };
  }, [
    isOpen,
    hasActiveJobs,
    accountScope,
    stopPolling,
    clearPollTimer,
    runYoutubeFetch,
    runSoundcloudFetch,
  ]);

  // Optional Plakken button on user click navigator.clipboard.readText with generation guard
  const handlePasteClick = async () => {
    setClipboardNotice(null);
    const scopeAtStart = accountScope;
    const sourceAtStart = activeSource;
    try {
      if (!navigator.clipboard?.readText) {
        throw new Error('Clipboard API niet ondersteund');
      }
      const text = await navigator.clipboard.readText();
      // Guard against account switch during clipboard await
      if (currentScopeRef.current !== scopeAtStart) {
        return;
      }
      if (text && typeof text === 'string') {
        handleUrlChange(text.trim(), sourceAtStart);
      }
    } catch {
      if (currentScopeRef.current !== scopeAtStart) return;
      // Safe fallback message without overwriting input
      setClipboardNotice('Klembord kon niet gelezen worden. Gebruik handmatig plakken.');
      setSourceError(sourceAtStart, 'Klembord niet toegankelijk. Plak de URL handmatig in het veld.');
    }
  };

  // Submit job
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const submitSource = activeSource;
    setSourceError(submitSource, null);
    setSourceAuthError(submitSource, false);
    setClipboardNotice(null);

    const trimmed = activeUrl.trim();

    if (submitSource === 'youtube') {
      if (!trimmed) {
        setSourceError('youtube', 'Voer een geldige YouTube URL in.');
        return;
      }

      if (!validateYoutubeUrl(trimmed)) {
        if (looksLikeSoundcloudInput(trimmed)) {
          setSourceError('youtube', 'Dit lijkt een SoundCloud-link. Kies hierboven het tabblad SoundCloud om deze tracklink te gebruiken.');
        } else {
          setSourceError('youtube', 'Ongeldige YouTube URL. Controleer de link en probeer opnieuw.');
        }
        return;
      }
    } else {
      const scParsed = parseSoundcloudTrackUrl(trimmed);
      if (!scParsed.ok || !scParsed.canonicalUrl) {
        setSourceError('soundcloud', scParsed.error || 'Ongeldige publieke SoundCloud-tracklink.');
        return;
      }
    }

    if (!accountScope) {
      setSourceAuthError(submitSource, true);
      setSourceError(submitSource, 'Sessie verlopen. Log opnieuw in om door te gaan.');
      return;
    }

    const expectedScope = accountScope;
    setLoading(true);
    isSubmittingRef.current = true;

    if (submitAbortControllerRef.current) {
      submitAbortControllerRef.current.abort();
      submitAbortControllerRef.current = null;
    }
    const ac = new AbortController();
    submitAbortControllerRef.current = ac;

    try {
      const newJob: PanelJob =
        submitSource === 'youtube'
          ? { ...(await submitYoutubeJob(trimmed, { fmt: 'mp3', signal: ac.signal })), source: 'youtube' }
          : { ...(await submitSoundcloudJob(trimmed, { fmt: 'mp3', signal: ac.signal })), source: 'soundcloud' };

      if (currentScopeRef.current !== expectedScope || ac.signal.aborted) return;

      // Succeeded: dedupe by composite (source, job.id), update jobs list and clear input draft
      authStoppedRef.current = false;
      const newJobKey = getPanelJobKey(newJob);
      setJobs((prev) => [newJob, ...prev.filter((j) => getPanelJobKey(j) !== newJobKey)]);
      clearDraft(submitSource);
      pollCountRef.current = 0;
      setExhaustedBudget(false);
    } catch (err: any) {
      if (ac.signal.aborted || currentScopeRef.current !== expectedScope) return;

      if (submitSource === 'soundcloud') {
        if (err?.message === SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required) {
          setSourceAuthError('soundcloud', true);
          // Retain draft in state & storage!
          setSourceError('soundcloud', SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required);
        } else if (err?.status === 'uncertain' || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
          // NEVER create fabricated tempjob on abort; keep draft and show warning message
          setSourceError('soundcloud', 'Status onzeker, ververs taken voordat opnieuw indienen');
        } else {
          setSourceError(
            'soundcloud',
            getAllowlistedSoundcloudErrorMessage(err?.message, SOUNDCLOUD_SUBMIT_ERROR)
          );
        }
      } else if (err?.message === 'Sessie verlopen. Log opnieuw in om door te gaan.') {
        setSourceAuthError(submitSource, true);
        // Retain draft in state & storage!
        setSourceError(submitSource, 'Sessie verlopen. Log opnieuw in om door te gaan.');
      } else if (err?.status === 'uncertain' || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        // NEVER create fabricated tempjob on abort; keep draft and show warning message
        setSourceError(submitSource, 'Status onzeker, ververs taken voordat opnieuw indienen');
      } else {
        setSourceError(submitSource, 'Fout bij indienen van download');
      }
    } finally {
      isSubmittingRef.current = false;
      if (currentScopeRef.current === expectedScope && !ac.signal.aborted) {
        setLoading(false);
      }
    }
  };

  // Synchronous render guard: if no accountScope, render null
  if (!accountScope) {
    return null;
  }

  const isSoundcloud = activeSource === 'soundcloud';
  const activeJobsLoading = isSoundcloud ? scJobsLoading : ytJobsLoading;
  const bothJobsLoading = ytJobsLoading && scJobsLoading;
  const activeSourceError = isSoundcloud ? scError : ytError;
  const activeSourceAuthError = isSoundcloud ? scIsAuthError : ytIsAuthError;
  const activeProviderFetchError = isSoundcloud ? scFetchError : ytFetchError;
  const displayedErrorRaw = activeSourceError || clipboardNotice || activeProviderFetchError;
  const displayedError = displayedErrorRaw
    ? isSoundcloud
      ? getAllowlistedSoundcloudErrorMessage(
          displayedErrorRaw,
          SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed
        )
      : displayedErrorRaw
    : null;
  const showAuthAction =
    activeSourceAuthError ||
    Boolean(
      activeProviderFetchError &&
        (isSoundcloud
          ? activeProviderFetchError === SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required
          : /sessie verlopen|401/i.test(activeProviderFetchError))
    );

  return (
    <div className="w-full">
      {!isOpen ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleOpenSource('youtube')}
            className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-red-600/20 to-red-500/10 hover:from-red-600/30 hover:to-red-500/20 border border-red-500/30 text-white font-medium flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-red-500/50"
          >
            <Video className="w-5 h-5 text-red-500" />
            <span>YouTube-set toevoegen</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenSource('soundcloud')}
            className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-orange-600/20 to-amber-500/10 hover:from-orange-600/30 hover:to-amber-500/20 border border-orange-500/30 text-white font-medium flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-orange-500/50"
          >
            <Music2 className="w-5 h-5 text-orange-400" />
            <span>SoundCloud-track toevoegen</span>
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-[var(--color-crystal-border,#222230)] bg-[var(--color-crystal-card,#1a1a26)] p-4 sm:p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-[var(--color-crystal-border,#222230)] pb-3">
            <div className="flex items-center gap-2 text-white font-semibold">
              {isSoundcloud ? (
                <Music2 className="w-5 h-5 text-orange-400" />
              ) : (
                <Video className="w-5 h-5 text-red-500" />
              )}
              <span>{isSoundcloud ? 'SoundCloud-track toevoegen' : 'YouTube-set toevoegen'}</span>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Sluiten"
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 cursor-pointer focus:outline-none focus:ring-2 focus:ring-white/20"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Source Switcher */}
          <div
            role="tablist"
            aria-label="Downloadbron"
            className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[var(--color-crystal-surface,#12121a)] border border-[var(--color-crystal-border,#222230)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isSoundcloud}
              onClick={() => handleSourceTabChange('youtube')}
              className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                !isSoundcloud
                  ? 'bg-red-500/20 text-white border border-red-500/30'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Video className="w-4 h-4 text-red-500" />
              <span>YouTube</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSoundcloud}
              onClick={() => handleSourceTabChange('soundcloud')}
              className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                isSoundcloud
                  ? 'bg-orange-500/20 text-white border border-orange-500/30'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Music2 className="w-4 h-4 text-orange-400" />
              <span>SoundCloud</span>
            </button>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor={isSoundcloud ? 'sc-download-url' : 'yt-download-url'}
                className="block text-xs sm:text-sm font-medium text-gray-300"
              >
                {isSoundcloud ? 'SoundCloud track-URL' : 'YouTube URL'}
              </label>
              <div className="relative flex items-center gap-2">
                <input
                  id={isSoundcloud ? 'sc-download-url' : 'yt-download-url'}
                  type="url"
                  value={activeUrl}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  placeholder={
                    isSoundcloud
                      ? 'https://soundcloud.com/artiest/track'
                      : 'https://www.youtube.com/watch?v=...'
                  }
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck="false"
                  disabled={loading}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--color-crystal-surface,#12121a)] border border-[var(--color-crystal-border,#222230)] text-white placeholder-gray-500 focus:outline-none focus:border-[var(--color-crystal-cyan,#00e5ff)] focus:ring-1 focus:ring-[var(--color-crystal-cyan,#00e5ff)] transition-colors text-[16px] leading-normal"
                />
                <button
                  type="button"
                  onClick={handlePasteClick}
                  disabled={loading}
                  className="px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-gray-200 text-xs sm:text-sm font-medium flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-white/20"
                >
                  <Clipboard className="w-4 h-4" />
                  <span>Plakken</span>
                </button>
              </div>
              {isSoundcloud && (
                <p className="text-[11px] text-gray-400">
                  Alleen publieke tracklinks (https://soundcloud.com/artiest/track). Trackingparameters uit screenshots worden veilig gestript; shortlinks (on.soundcloud.com) en geheime links worden geweigerd.
                </p>
              )}
              {isSoundcloud && scPreview?.ok && scPreview.strippedTracking && scPreview.canonicalUrl && (
                <div
                  data-testid="sc-canonical-preview"
                  className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs flex items-start gap-2"
                >
                  <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
                  <span className="break-all">
                    Trackingparameters gestript. Publieke tracklink: {scPreview.canonicalUrl}
                  </span>
                </div>
              )}
            </div>

            {/* Error or auth message live region */}
            {displayedError && (
              <div
                role="alert"
                aria-live="assertive"
                className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs sm:text-sm flex flex-col gap-2"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{displayedError}</span>
                </div>
                {showAuthAction && (
                  <div className="pl-6 pt-1">
                    <button
                      type="button"
                      onClick={() => logout()}
                      className="text-xs font-semibold text-white underline hover:text-[var(--color-crystal-cyan,#00e5ff)] cursor-pointer"
                    >
                      Opnieuw inloggen (concept blijft bewaard)
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="submit"
                disabled={loading || !activeUrl.trim()}
                className={`px-5 py-2.5 rounded-xl text-white font-semibold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 ${
                  isSoundcloud
                    ? 'bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-500 hover:to-amber-400 focus:ring-orange-400/50'
                    : 'bg-gradient-to-r from-red-600 to-red-500 hover:from-red-500 hover:to-red-400 focus:ring-red-400/50'
                }`}
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Download starten</span>
              </button>
            </div>
          </form>

          {/* Job List / Status Section */}
          <div className="border-t border-[var(--color-crystal-border,#222230)] pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                Recente downloads
              </span>
              <button
                type="button"
                onClick={() => fetchJobs(true)}
                disabled={bothJobsLoading}
                aria-label="Status vernieuwen"
                className="text-xs text-[var(--color-crystal-cyan,#00e5ff)] hover:underline flex items-center gap-1 cursor-pointer focus:outline-none focus:ring-1 focus:ring-[var(--color-crystal-cyan,#00e5ff)] p-1 rounded"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${activeJobsLoading ? 'animate-spin' : ''}`} />
                <span>Status vernieuwen</span>
              </button>
            </div>

            {exhaustedBudget && (
              <div
                role="status"
                className="p-2.5 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-400 text-xs flex items-center justify-between"
              >
                <span>Automatisch bijwerken gepauzeerd.</span>
                <button
                  type="button"
                  onClick={() => fetchJobs(true)}
                  className="font-medium underline hover:text-yellow-300 ml-2"
                >
                  Status vernieuwen
                </button>
              </div>
            )}

            {jobs.length === 0 ? (
              <p className="text-xs text-gray-500 py-2 text-center">
                Geen actieve of recente downloads gevonden.
              </p>
            ) : (
              <div
                aria-live="polite"
                aria-relevant="additions text"
                className="space-y-2 max-h-60 overflow-y-auto pr-1"
              >
                {jobs.map((job) => {
                  const label = DUTCH_STATUS_LABELS[job.status] || job.status;
                  const isPending = job.status === 'pending';
                  const isRunning = job.status === 'running';
                  const isDone = job.status === 'completed';
                  const isFailed = job.status === 'failed';
                  const isUncertain = job.status === 'uncertain';
                  const jobIsSoundcloud = job.source === 'soundcloud';
                  const safeJobError = getSafeJobDisplayError(job);

                  return (
                    <div
                      key={getPanelJobKey(job)}
                      className="p-3 rounded-xl bg-[var(--color-crystal-surface,#12121a)] border border-[var(--color-crystal-border,#222230)] flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-white truncate font-medium">
                          {getSafeJobDisplayUrl(job)}
                        </div>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full font-medium ${
                              jobIsSoundcloud
                                ? 'bg-orange-500/10 text-orange-300 border border-orange-500/20'
                                : 'bg-red-500/10 text-red-300 border border-red-500/20'
                            }`}
                          >
                            {jobIsSoundcloud ? 'SoundCloud' : 'YouTube'}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full font-medium ${
                              isDone
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                : isFailed
                                ? 'bg-red-500/10 text-red-400 border border-red-500/20'
                                : isUncertain
                                ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                                : 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20'
                            }`}
                          >
                            {(isPending || isRunning) && (
                              <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                            )}
                            {label}
                          </span>
                          {job.created_at && (
                            <span className="text-gray-500 text-[10px]">
                              {new Date(job.created_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                        {safeJobError && (
                          <div className="text-red-400 mt-1 text-[11px] truncate">{safeJobError}</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default YouTubeDownloadPanel;
