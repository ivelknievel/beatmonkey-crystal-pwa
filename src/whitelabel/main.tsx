import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import './wl.css';
import { useAuthStore } from '../stores/useAuthStore';
import { setAccountScope } from '../services/discoveryApi';
import { createWlRouter } from './router';

/**
 * White Label DEV entry. Hard isolation rules (do not relax without review):
 * 1. Never call navigator.serviceWorker.register — the WL slice has NO service worker.
 * 2. Only ever unregister registrations inside our own `/wl-dev/` scope; the
 *    production worker (scope /app/), its caches and manifest are never touched or adopted.
 */
async function ensureNoWlServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const ownScope = `${location.origin}${import.meta.env.BASE_URL}`;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.filter(r => r.scope.startsWith(ownScope)).map(r => r.unregister()));
  } catch { /* not available (e.g. insecure context) */ }
}
void ensureNoWlServiceWorker();

// Same account scoping as the production entry: discovery caches are per account.
setAccountScope(useAuthStore.getState().accountScope);
useAuthStore.subscribe(state => setAccountScope(state.accountScope));

const router = createWlRouter();
createRoot(document.getElementById('root')!).render(<RouterProvider router={router as never} />);
