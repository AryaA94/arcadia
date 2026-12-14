import { NavLink } from "react-router-dom";

const LINKS = [
  { to: "/", label: "Discover", end: true },
  { to: "/browse", label: "Browse all" },
  { to: "/arcade", label: "Arcade" },
  { to: "/library", label: "Library" },
];

/** The store's own sub-navigation: the front page, the full catalogue, the browser-game arcade, and the player's library. */
export function StoreTabs() {
  return (
    <nav aria-label="Store" className="inline-flex w-fit rounded-lg bg-raised p-1">
      {LINKS.map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end}
          className={({ isActive }) => `flex min-h-9 items-center rounded-md px-4 text-sm font-medium no-underline ${isActive ? "bg-white text-bg" : "text-dim hover:text-ink"}`}>
          {l.label}
        </NavLink>
      ))}
    </nav>
  );
}
