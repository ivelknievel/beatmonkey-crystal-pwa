import type { ReactNode } from 'react';

/**
 * Explicit marker for anything that is NOT backed by a real backend contract in
 * this slice. Visible to users and testers; never remove without wiring real data.
 */
export function PlaceholderTag({ children = 'PLACEHOLDER' }: { children?: ReactNode }) {
  return <span className="simtag" data-placeholder="true">{children}</span>;
}

export function PlaceholderNote({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="note" data-placeholder="true" role="note">
      <PlaceholderTag /> <b>{title}</b>
      <div>{children}</div>
    </div>
  );
}
