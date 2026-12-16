import { useEffect, useState } from "react";
import { api } from "../api";
import { useFetch } from "../useFetch";

/** Whether friends see your scores and achievements in their activity feed. On by default; off hides you from it. */
export function SharingToggle() {
  const { data } = useFetch(() => api<{ shareActivity: boolean }>("/api/me/settings"), []);
  const [value, setValue] = useState<boolean | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) setValue(data.shareActivity); }, [data]);
  if (value === null) return null;
  const change = async (v: boolean) => {
    setErr(null);
    setValue(v); // show the choice at once; it goes back if the server refuses
    try { await api("/api/me/settings", { method: "PUT", body: { shareActivity: v } }); } catch (e) { setValue(!v); setErr(e instanceof Error ? e.message : "that didn't work"); }
  };
  return (
    <section className="card p-4" aria-label="Activity sharing">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="switch mt-0.5" checked={value} onChange={(e) => change(e.target.checked)} />
        <span><span className="font-medium">Show my activity to friends</span><span className="block text-sm text-dim">Your verified scores and achievements appear in your friends' activity feed. Turn it off and they won't. Leaderboards and leagues are unaffected.</span></span>
      </label>
      {err && <p role="alert" className="mt-2 text-fault">{err}</p>}
    </section>
  );
}
