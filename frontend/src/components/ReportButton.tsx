import { Flag } from "lucide-react";
import { useState } from "react";
import { api } from "../api";

const REASONS: { id: string; label: string }[] = [
  { id: "abuse", label: "Abusive or harassing" },
  { id: "spam", label: "Spam" },
  { id: "cheating", label: "Cheating" },
  { id: "inappropriate_name", label: "Inappropriate name" },
  { id: "other", label: "Something else" },
];

/** A small "Report" control: opens a short form and sends it to the admins. Reports are never shown to the person reported. */
export function ReportButton({ targetType, targetId, name }: { targetType: "user" | "league"; targetId: number; name: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("abuse");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "sent") return <span role="status" className="text-sm text-ok">Thanks. An admin will look at it.</span>;
  if (!open) {
    return (
      <button className="btn btn-quiet" aria-label={`Report ${name}`} onClick={() => setOpen(true)}>
        <Flag size={16} aria-hidden="true" />
      </button>
    );
  }
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("sending");
    setError(null);
    try {
      await api("/api/reports", { method: "POST", body: { targetType, targetId, reason, note: note.trim() || null } });
      setState("sent");
    } catch (x) {
      setError(x instanceof Error ? x.message : "that didn't work");
      setState("idle");
    }
  };
  return (
    <form className="card flex w-full flex-col gap-2 p-3" onSubmit={send} aria-label={`Report ${name}`}>
      <label className="label" htmlFor={`reason-${targetType}-${targetId}`}>Report {name}</label>
      <select id={`reason-${targetType}-${targetId}`} className="field" value={reason} onChange={(e) => setReason(e.target.value)}>
        {REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <textarea className="field" aria-label="Details (optional)" placeholder="Details (optional)" maxLength={500} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p role="alert" className="text-sm text-fault">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" type="submit" disabled={state === "sending"}>Send report</button>
        <button className="btn btn-quiet" type="button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
