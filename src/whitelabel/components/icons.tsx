import type { ReactNode, SVGProps } from 'react';

// Stroke icons ported from the HTML handoff (`const IC` in beatmonkey-whitelabel.html).
function Stroke({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
      {children}
    </svg>
  );
}
type P = SVGProps<SVGSVGElement>;

export const IconDig = (p: P) => <Stroke {...p}><path d="M4 10h16l-1.5 10h-13z" /><path d="M7 10V5h3v5M11 10V3h3v7M15 10V6h3v4" /></Stroke>;
export const IconList = (p: P) => <Stroke {...p}><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h1M3 12h1M3 18h1" /></Stroke>;
export const IconBag = (p: P) => <Stroke {...p}><rect x="3" y="7" width="18" height="14" rx="2" /><path d="M8 7V4h8v3" /><circle cx="12" cy="14" r="3" /></Stroke>;
export const IconStudio = (p: P) => <Stroke {...p}><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></Stroke>;
export const IconSearch = (p: P) => <Stroke {...p}><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></Stroke>;
export const IconBell = (p: P) => <Stroke {...p}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" /></Stroke>;
export const IconBack = (p: P) => <Stroke {...p}><path d="M15 18l-6-6 6-6" /></Stroke>;
export const IconFwd = (p: P) => <Stroke {...p}><path d="M9 18l6-6-6-6" /></Stroke>;
export const IconUp = (p: P) => <Stroke {...p}><path d="M18 15l-6-6-6 6" /></Stroke>;
export const IconDown = (p: P) => <Stroke {...p}><path d="M6 9l6 6 6-6" /></Stroke>;
export const IconMore = (p: P) => <Stroke {...p}><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></Stroke>;
export const IconShare = (p: P) => <Stroke {...p}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></Stroke>;
export const IconSpotify = (p: P) => <Stroke {...p}><circle cx="12" cy="12" r="10" /><path d="M7 9.5c3.5-1 7-.6 10 1M7.5 13c3-.8 5.6-.4 8 .8M8 16.2c2.4-.6 4.4-.3 6.3.6" /></Stroke>;
export const IconX = (p: P) => <Stroke {...p}><path d="M18 6L6 18M6 6l12 12" /></Stroke>;
export const IconCheck = (p: P) => <Stroke {...p}><path d="M20 6L9 17l-5-5" /></Stroke>;
export const IconUser = (p: P) => <Stroke {...p}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Stroke>;
export const IconRefresh = (p: P) => <Stroke {...p}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></Stroke>;
export const IconHeart = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...p}>
    <path d="M20.8 4.8a5.5 5.5 0 0 0-7.8 0L12 5.9l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.4a5.5 5.5 0 0 0 0-7.8z" />
  </svg>
);
export const IconTrash = (p: P) => <Stroke {...p}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></Stroke>;
export const IconMic = (p: P) => <Stroke {...p}><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" /></Stroke>;
export const IconMerge = (p: P) => <Stroke {...p}><path d="M8 6l4-4 4 4" /><path d="M12 2v10.3a4 4 0 0 1-1.17 2.83L4 22" /><path d="M20 22l-5-5" /></Stroke>;
export const IconLinkPlus = (p: P) => <Stroke {...p}><path d="M9 15l6-6M7 11l-3 3a4 4 0 0 0 5.7 5.7l3-3M11 7l3-3a4 4 0 0 1 5.7 5.7l-2 2M19 15v7m-3.5-3.5h7" /></Stroke>;
export const IconPlay = (p: P) => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" {...p}><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" /></svg>;
export const IconPause = (p: P) => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" {...p}><rect x="5.5" y="4" width="4.5" height="16" rx="1" /><rect x="14" y="4" width="4.5" height="16" rx="1" /></svg>;
