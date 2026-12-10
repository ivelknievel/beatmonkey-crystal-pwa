import { useEffect, useRef } from 'react';
import {
  clearNotifications,
  formatRelativeTimeNl,
  markAllRead,
  useWlNotifications,
  type WlNotification,
} from '../lib/wlNotifications';
import { IconX } from './icons';

interface Props {
  onClose: () => void;
  onNavigate: (href: string) => void;
  returnFocusTo?: React.RefObject<HTMLElement | null>;
}

/** Accessible modal sheet for local White Label notifications. */
export function NotificationsSheet({ onClose, onNavigate, returnFocusTo }: Props) {
  const { items, unread } = useWlNotifications();
  const sheetRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Mark all read as soon as the sheet opens.
  useEffect(() => {
    markAllRead();
  }, []);

  // Move focus into the sheet, lock scroll, trap Tab, close on Esc, and restore focus to the bell.
  useEffect(() => {
    const previous = returnFocusTo?.current ?? (document.activeElement as HTMLElement | null);
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    closeBtnRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key === 'Tab' && sheetRef.current) {
        const focusable = [...sheetRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')];
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      root.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [returnFocusTo]);

  const handleSelect = (item: WlNotification) => {
    if (!item.href) return;
    onClose();
    onNavigate(item.href);
  };

  return (
    <>
      <div className="scrim on" onClick={onClose} aria-hidden="true" />
      <section
        ref={sheetRef}
        className="sheet notif-sheet on"
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        data-testid="wl-notifications-sheet"
        data-unread={unread}
      >
        <div className="grip" aria-hidden="true" />
        <div className="notif-sheet-hd">
          <div className="notif-sheet-title">
            <h3>Notifications</h3>
            <span className="kicker">
              {unread > 0 ? `${unread} unread` : `${items.length} ${items.length === 1 ? 'item' : 'items'}`}
            </span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="iconbtn"
            aria-label="Close notifications"
            onClick={onClose}
          >
            <IconX />
          </button>
        </div>

        <div className="notif-sheet-actions">
          <button
            type="button"
            className="btn-line"
            onClick={() => markAllRead()}
            disabled={unread === 0}
          >
            Mark all read
          </button>
          <button
            type="button"
            className="btn-line"
            onClick={() => clearNotifications()}
            disabled={items.length === 0}
          >
            Clear
          </button>
        </div>

        <div className="sc notif-sheet-body">
          {items.length === 0 ? (
            <div className="empty" data-testid="wl-notifications-empty">
              <div className="big">No notifications yet</div>
              Downloads, app updates and sync alerts will appear here.
            </div>
          ) : (
            <ul className="notif-list" data-testid="wl-notifications-list">
              {items.map(item => {
                const time = formatRelativeTimeNl(item.at);
                const content = (
                  <>
                    <div className="notif-row-top">
                      <span className="notif-title">{item.title}</span>
                      <span className="notif-time">{time}</span>
                    </div>
                    {item.body && <div className="notif-body">{item.body}</div>}
                  </>
                );
                return (
                  <li key={item.id} className={`notif-entry ${item.read ? 'read' : 'unread'}`} data-testid="wl-notification-item">
                    {item.href ? (
                      <button
                        type="button"
                        className="notif-item clickable"
                        onClick={() => handleSelect(item)}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="notif-item">{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
