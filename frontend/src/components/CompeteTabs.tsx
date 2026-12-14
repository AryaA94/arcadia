import { NavLink } from "react-router-dom";

/** Compete has two sides: leagues (groups with standings) and friends (codes, challenges, activity). */
export function CompeteTabs() {
  return (
    <nav aria-label="Compete" className="inline-flex w-fit rounded-lg bg-raised p-1">
      {[{ to: "/league", label: "Leagues" }, { to: "/friends", label: "Friends" }].map((l) => (
        <NavLink key={l.to} to={l.to} className={({ isActive }) => `flex min-h-9 items-center rounded-md px-4 text-sm font-medium no-underline ${isActive ? "bg-white text-bg" : "text-dim hover:text-ink"}`}>{l.label}</NavLink>
      ))}
    </nav>
  );
}
