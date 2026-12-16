import { useId } from "react";
import { CalendarDays, Search, Store, Swords, UserRound, type LucideIcon } from "lucide-react";
import { Link, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../useAuth";
import { useGames } from "../useGames";
import { Avatar } from "./Avatar";
import { NotificationBell } from "./NotificationBell";
import { SocialPanel } from "./SocialPanel";

/** Four places, not six: Arcade lives inside the Store, and League and Friends are two sides of Compete. */
export const TABS: { to: string; label: string; Icon: LucideIcon; end?: boolean; also?: string[] }[] = [
  { to: "/", label: "Store", Icon: Store, end: true, also: ["/browse", "/arcade", "/library", "/game"] },
  { to: "/today", label: "Today", Icon: CalendarDays },
  { to: "/league", label: "Compete", Icon: Swords, also: ["/friends"] },
  { to: "/profile", label: "Profile", Icon: UserRound },
];

/** Highlight a tab for its own page and for the pages grouped under it. */
const isOn = (pathname: string, t: { to: string; also?: string[] }) => [t.to, ...(t.also ?? [])].some((p) => (p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`)));

function Wordmark() {
  const gid = useId(); // two wordmarks exist (sidebar and mobile bar); each needs its own gradient id
  return (
    <Link to="/" className="flex items-center gap-2.5 no-underline" aria-label="Arcadia home">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <defs><linearGradient id={gid} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#69e2ff" /><stop offset="1" stopColor="#c58bff" /></linearGradient></defs>
        <rect width="30" height="30" rx="9" fill={`url(#${gid})`} />
        <path d="M4 17 L9 17 L11 9 L15 22 L18 12 L20 16 L26 16" fill="none" stroke="#0f1220" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="bg-gradient-to-r from-[#69e2ff] to-[#c58bff] bg-clip-text text-xl font-extrabold tracking-tight text-transparent">Arcadia</span>
    </Link>
  );
}

/** Store pages search the whole catalogue (the address keeps the words); Today and Arcade just narrow what's on screen. */
const STORE_PATHS = ["/", "/browse", "/library"];

function SearchBox({ className = "" }: { className?: string }) {
  const { query, setQuery } = useGames();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const storeSearch = STORE_PATHS.includes(pathname) || pathname.startsWith("/game/");
  const value = storeSearch ? params.get("q") ?? "" : query;
  const change = (v: string) => {
    if (!storeSearch) return setQuery(v);
    const next = new URLSearchParams(pathname === "/browse" ? params : undefined);
    if (v) next.set("q", v);
    else next.delete("q");
    next.delete("page");
    navigate({ pathname: "/browse", search: next.toString() ? `?${next}` : "" }, { replace: pathname === "/browse" });
  };
  return (
    <label className={`relative block transition-[max-width] duration-300 ease-out md:max-w-64 md:focus-within:max-w-md ${className}`}>
      <span className="sr-only">Search games</span>
      <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim" />
      <input type="search" className="field !min-h-10 !pl-10" placeholder="Search games" value={value} onChange={(e) => change(e.target.value)} />
    </label>
  );
}

function Account() {
  const { user } = useAuth();
  if (!user) return <Link to="/profile" className="btn !min-h-10">Sign in</Link>;
  const name = user.name ?? user.email ?? "Guest";
  return (
    <Link to="/profile" className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 no-underline hover:bg-raised" aria-label="Your profile">
      <Avatar name={name} picture={user.picture} size={34} />
      <span className="hidden max-w-36 truncate text-sm font-medium sm:inline">{name}</span>
    </Link>
  );
}

export function Shell() {
  const { pathname } = useLocation();
  const searchable = [...STORE_PATHS, "/today", "/arcade"].includes(pathname) || pathname.startsWith("/game/");
  return (
    <div className="flex min-h-screen">
      {/* Desktop: side navigation */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-bg/40 p-5 backdrop-blur md:flex">
        <Wordmark />
        <nav aria-label="Main" className="mt-8 flex flex-col gap-1">
          {TABS.map((t) => {
            const on = isOn(pathname, t);
            return (
              <Link key={t.to} to={t.to} aria-current={on ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-full px-4 font-medium no-underline transition-colors ${on ? "bg-white/12 text-ink" : "text-dim hover:bg-raised hover:text-ink"}`}>
                <t.Icon size={19} aria-hidden="true" className={on ? "text-ink" : ""} />
                {t.label}
              </Link>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: search and account on desktop; logo and account on phones */}
        <header className="sticky top-0 z-40 flex items-center gap-4 border-b border-line bg-bg/60 px-4 py-3 backdrop-blur md:px-8">
          <div className="md:hidden"><Wordmark /></div>
          {searchable && <SearchBox className="hidden w-full max-w-md md:block" />}
          <div className="ml-auto flex items-center gap-1"><NotificationBell /><Account /></div>
        </header>
        <div className="flex min-w-0 flex-1">
          <main className="min-w-0 flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-12 md:pt-8">
            {searchable && <SearchBox className="mb-5 md:hidden" />}
            <Outlet />
          </main>
          {pathname !== "/friends" && <SocialPanel />}
        </div>
      </div>

      {/* Mobile: tabs at the thumb */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-4 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {TABS.map((t) => (
          <Link key={t.to} to={t.to} aria-current={isOn(pathname, t) ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium no-underline ${isOn(pathname, t) ? "text-ink" : "text-dim"}`}>
            <t.Icon size={21} aria-hidden="true" />
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
