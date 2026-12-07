import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, X } from "lucide-react";
import { api, type InboxNotification } from "../api";
import { readableError } from "../lib/format";

const POLL_MS = 60_000;

function timeAgo(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/**
 * Topbar bell with an unread badge and a dropdown inbox. Polls the unread
 * count every minute; loads the list when opened.
 */
export default function NotificationBell({
  onNavigate,
}: {
  /** Called when the user clicks a notification, so the app can switch view. */
  onNavigate: (audience: "owner" | "reader") => void;
}) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(async () => {
    try {
      const result = await api.unreadNotificationCount();
      setUnread(result?.unreadCount ?? 0);
    } catch {
      /* A failed background poll is not worth interrupting the user for. */
    }
  }, []);

  useEffect(() => {
    void refreshCount();
    const timer = window.setInterval(() => void refreshCount(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [refreshCount]);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api.listNotifications(20, 0);
      setItems(result?.notifications ?? []);
      setUnread(result?.unreadCount ?? 0);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadList();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    function onClick(event: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open, loadList]);

  async function select(item: InboxNotification) {
    if (!item.readAt) {
      setItems((current) =>
        current.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      try {
        const result = await api.markNotificationRead(item.id);
        setUnread(result?.unreadCount ?? 0);
      } catch (err) {
        setError(readableError(err));
      }
    }
    setOpen(false);
    onNavigate(item.audience);
  }

  async function markAll() {
    try {
      await api.markAllNotificationsRead();
      setItems((current) =>
        current.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
      );
      setUnread(0);
    } catch (err) {
      setError(readableError(err));
    }
  }

  return (
    <div className="notification-bell" ref={panelRef}>
      <button
        className="help-button bell-button"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={17} />
        {unread > 0 && <span className="bell-badge">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="inbox-panel" role="dialog" aria-label="Notifications">
          <div className="inbox-head">
            <strong>Notifications</strong>
            <div className="inbox-head-actions">
              <button className="text-link" disabled={unread === 0} onClick={() => void markAll()}>
                <CheckCheck size={14} /> Mark all read
              </button>
              <button
                className="icon-button"
                aria-label="Close notifications"
                onClick={() => setOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
          </div>
          {error && <div className="form-error inbox-error">{error}</div>}
          <div className="inbox-list">
            {loading && items.length === 0 ? (
              <p className="muted-note inbox-empty">Loading…</p>
            ) : items.length === 0 ? (
              <p className="muted-note inbox-empty">You're all caught up.</p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  className={item.readAt ? "inbox-item" : "inbox-item unread"}
                  onClick={() => void select(item)}
                >
                  <span className="inbox-dot" aria-hidden="true" />
                  <span className="inbox-copy">
                    <strong>{item.title}</strong>
                    <span>{item.body}</span>
                    <small>{timeAgo(item.createdAt)}</small>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
