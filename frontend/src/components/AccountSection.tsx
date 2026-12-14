import { Download, LogOut, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useAuth } from "../useAuth";

/** What a player controls about their own account: sign out everywhere, download their data, delete the account. */
export function AccountSection() {
  const { user, signOutEverywhere, clearUser } = useAuth();
  if (!user) return null;
  return <AccountActions onSignOutEverywhere={user.isGuest ? undefined : signOutEverywhere} onDeleted={clearUser} />;
}

/** The same controls without needing a signed-in user object (a suspended player has none but can still use these). */
export function AccountActions({ onSignOutEverywhere, onDeleted }: { onSignOutEverywhere?: () => Promise<void>; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setError(null);
    try {
      const data = await api<unknown>("/api/me/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "arcadia-my-data.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "couldn't download your data");
    }
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/me/delete", { method: "POST", body: { confirm: typed } });
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "couldn't delete the account");
      setBusy(false);
    }
  };

  return (
    <section className="card flex flex-col gap-4 p-4" aria-label="Account">
      <h2 className="label">Your account</h2>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-quiet" onClick={() => void download()}><Download size={16} aria-hidden="true" /> Download my data</button>
        {onSignOutEverywhere && <button className="btn btn-quiet" onClick={() => void onSignOutEverywhere()}><LogOut size={16} aria-hidden="true" /> Sign out everywhere</button>}
        {!confirming && <button className="btn btn-quiet" onClick={() => setConfirming(true)}><Trash2 size={16} aria-hidden="true" /> Delete account</button>}
      </div>
      {confirming && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void remove(); }}>
          <p className="text-sm text-dim">
            This permanently deletes your scores, friends and league memberships. Leagues you own pass to another member. It can't be undone.
            Type <strong className="text-ink">DELETE</strong> to confirm.
          </p>
          <div className="flex gap-2">
            <input className="field" aria-label="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            <button className="btn" type="submit" disabled={typed !== "DELETE" || busy}>Delete forever</button>
            <button className="btn btn-quiet" type="button" onClick={() => { setConfirming(false); setTyped(""); }}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-fault">{error}</p>}
    </section>
  );
}
