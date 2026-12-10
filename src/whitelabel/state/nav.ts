import { useCallback } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';

// The global TanStack `Register` augmentation (src/main.tsx) types `to` against the
// PRODUCTION route tree. The WL slice has its own router, so navigation goes through
// this single loosely-typed helper instead of sprinkling casts around.
export const WL_BASE = '/wl-dev';

export function stripBase(pathname: string): string {
  return pathname.startsWith(WL_BASE) ? pathname.slice(WL_BASE.length) || '/' : pathname;
}

export function useWlNavigate() {
  const navigate = useNavigate();
  return useCallback((to: string, replace = false) => { void navigate({ to, replace } as never); }, [navigate]);
}

export function useWlPathname(): string {
  return stripBase(useRouterState({ select: s => s.location.pathname }));
}
