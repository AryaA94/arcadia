import { Bell } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../useAuth";

export const POLL_MS = 60_000;
/** Fired after notifications change (marked read) so the bell can refresh at once instead of at the next poll. */
export const NOTIFICATIONS_CHANGED = "arcadia:notifications-changed";

/** The bell in the top bar: a count of unread notifications for signed-in members, refreshed once a minute while the tab is open. */
export function NotificationBell() {
  const { user } = useAuth();
  const member = user !== null && !user.isGuest;
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!member) return setUnread(0);
    let live = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      api<{ unread: number }>("/api/notifications/unread-count").then((r) => live && setUnread(r.unread)).catch(() => undefined);
    };
    load();
    const t = window.setInterval(load, POLL_MS);
    window.addEventListener(NOTIFICATIONS_CHANGED, load);
    return () => { live = false; window.clearInterval(t); window.removeEventListener(NOTIFICATIONS_CHANGED, load); };
  }, [member, user?.id]);
  if (!member) return null;
  return (
    <Link to="/notifications" className="relative grid h-10 w-10 place-items-center rounded-full text-dim no-underline hover:bg-raised hover:text-ink" aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}>
      <Bell size={20} aria-hidden="true" />
      {unread > 0 && <span className="num absolute right-0.5 top-0.5 grid min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-bold leading-[18px] text-bg" data-testid="unread-badge">{unread > 99 ? "99+" : unread}</span>}
    </Link>
  );
}
