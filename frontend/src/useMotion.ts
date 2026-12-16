import { useCallback, useRef } from "react";

/** A ref callback that runs `setup` when the element appears (even late, after a page has loaded) and its cleanup when it goes. */
function useAttach<T extends HTMLElement>(setup: (el: T) => void | (() => void)) {
  const undo = useRef<void | (() => void)>(undefined);
  const setupRef = useRef(setup);
  setupRef.current = setup;
  return useCallback((el: T | null) => {
    if (typeof undo.current === "function") undo.current();
    undo.current = el ? setupRef.current(el) : undefined;
  }, []);
}

const fine = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: fine) and (prefers-reduced-motion: no-preference)").matches;

/** Leans an element a few degrees in the direction the pointer is moving, faster movement leans further, then settles. Mouse only. */
export function useTilt<T extends HTMLElement>(max = 7): (el: T | null) => void {
  return useAttach<T>((el) => {
    if (!fine()) return;
    let t: number | undefined;
    const move = (e: PointerEvent) => {
      const clamp = (v: number) => Math.max(-max, Math.min(max, v));
      el.style.setProperty("--tx", `${clamp(e.movementX * 0.9)}deg`);
      el.style.setProperty("--ty", `${clamp(-e.movementY * 0.9)}deg`);
      window.clearTimeout(t);
      t = window.setTimeout(rest, 90);
    };
    const rest = () => { el.style.setProperty("--tx", "0deg"); el.style.setProperty("--ty", "0deg"); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", rest);
    return () => { window.clearTimeout(t); el.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", rest); };
  });
}

/** Pulls a primary button a few pixels toward the pointer while it is near. Mouse only. */
export function useMagnetic<T extends HTMLElement>(pull = 0.25, reach = 70): (el: T | null) => void {
  return useAttach<T>((el) => {
    if (!fine()) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const near = Math.abs(dx) < r.width / 2 + reach && Math.abs(dy) < r.height / 2 + reach;
      el.style.transform = near ? `translate(${(dx * pull).toFixed(1)}px, ${(dy * pull).toFixed(1)}px)` : "";
    };
    const off = () => { el.style.transform = ""; };
    window.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", off);
    el.style.transition = "transform 0.18s ease-out";
    return () => { window.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", off); el.style.transform = ""; };
  });
}
