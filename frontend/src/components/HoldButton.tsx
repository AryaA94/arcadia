import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A button for something you can't take back: press and hold until the fill is full. Letting go early does nothing.
 * Keyboard: hold Enter or Space. Assistive technology that activates the button with a plain click confirms at once,
 * since "hold" has no meaning there.
 */
export function HoldButton({ label, onConfirm, children, className = "btn btn-quiet", holdMs = 700 }: {
  label: string; onConfirm: () => void; children: ReactNode; className?: string; holdMs?: number;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const keyed = useRef(false);
  const cancel = () => { window.clearTimeout(timer.current); setHolding(false); keyed.current = false; };
  const start = () => {
    window.clearTimeout(timer.current);
    setHolding(true);
    timer.current = window.setTimeout(() => { setHolding(false); keyed.current = false; onConfirm(); }, holdMs);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button type="button" aria-label={label} title="Press and hold to confirm" className={`${className} hold relative overflow-hidden`}
      data-holding={holding || undefined} style={{ "--hold-ms": `${holdMs}ms` } as React.CSSProperties}
      onPointerDown={(e) => { if (!(e.button > 0)) start(); }} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); keyed.current = true; start(); } }}
      onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") cancel(); }} onBlur={cancel}
      onClick={(e) => { if (e.detail === 0 && !keyed.current) onConfirm(); }}>
      <span aria-hidden="true" className="hold-fill" />
      <span className="relative inline-flex items-center gap-2">{children}</span>
    </button>
  );
}
