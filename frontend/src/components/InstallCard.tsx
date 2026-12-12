import { Download, Share } from "lucide-react";
import { useInstall } from "../pwa";

/** Offers "install as an app" only where it can work. Renders nothing otherwise. */
export function InstallCard() {
  const { mode, install } = useInstall();
  if (mode === "none") return null;
  return (
    <section className="card flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Install the app">
      <div>
        <h2 className="font-semibold">Install Noise Floor</h2>
        <p className="text-sm text-dim">
          {mode === "prompt"
            ? "Opens in its own window with an icon on your device, like an app."
            : <>On iPhone: tap <Share size={14} aria-label="Share" className="inline align-text-bottom" /> then "Add to Home Screen".</>}
        </p>
      </div>
      {mode === "prompt" && <button className="btn" onClick={() => void install()}><Download size={16} aria-hidden="true" />Install</button>}
    </section>
  );
}
