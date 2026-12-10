import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import './wl.css';
import { useAuthStore } from '../stores/useAuthStore';
import { setAccountScope } from '../services/discoveryApi';
import { createWlRouter } from './router';
import { offerWlUpdate } from './state/wlUpdate';

/**
 * White Label app identity and service-worker lifecycle.
 *
 * The deployed build is a real installable app: its manifest and worker are generated
 * by vite.wl.config.ts (wlWebApp) with WL_BASE baked in, and the worker only claims
 * that same base.
 *
 * Isolation rules that still hold (do not relax without review):
 * 1. Local dev and the `/wl-dev/` preview never register a worker — they only remove
 *    registrations inside their own scope.
 * 2. Crystal's scope, manifest and caches are never adopted or touched.
 */
const WL_BASE = import.meta.env.BASE_URL;

async function removeOwnRegistrations(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const ownScope = `${location.origin}${WL_BASE}`;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.filter(r => r.scope.startsWith(ownScope)).map(r => r.unregister()));
  } catch { /* not available (e.g. insecure context) */ }
}

async function syncWlServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  // Only a production build served from a real app base owns a worker.
  if (!import.meta.env.PROD || WL_BASE.includes('wl-dev')) {
    await removeOwnRegistrations();
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register(`${WL_BASE}sw.js`, { scope: WL_BASE });
    // A newer build waits for consent (state/wlUpdate.ts) instead of taking over under the user.
    if (reg.waiting) offerWlUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed') offerWlUpdate(reg.waiting ?? installing);
      });
    });
  } catch { /* the app stays installable; offline shell is the only loss */ }
}

void syncWlServiceWorker();

// Same account scoping as the production entry: discovery caches are per account.
setAccountScope(useAuthStore.getState().accountScope);
useAuthStore.subscribe(state => setAccountScope(state.accountScope));

const router = createWlRouter();
createRoot(document.getElementById('root')!).render(<RouterProvider router={router as never} />);
