import type { CSSProperties } from "react";
import type { GameTheme } from "@hub/types";

const idx = (i: number) => ({ "--i": i }) as CSSProperties;

/**
 * A game's own motion, drawn from its manifest theme: Westerndle's guess tiles flip, Number Hunt's digits roll and settle,
 * Signal Lock's radar locks on, Noise Floor's beacon sinks on its cable and pings. Pure decoration, so it is hidden from screen readers
 * and from anyone who asks their device for less motion. "hover" plays while a card is hovered or focused; "launch" plays
 * on the play page. The animation itself lives in index.css.
 */
export function GameMotion({ theme, mode = "hover" }: { theme?: GameTheme | null; mode?: "hover" | "launch" }) {
  if (!theme) return null;
  return (
    <div aria-hidden="true" data-mode={mode} className={`gm gm-${theme.motion}`} style={{ "--gm": theme.accent } as CSSProperties}>
      {theme.motion === "tiles" && (
        <div className="gm-row">{[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i} className="gm-tile" style={idx(i)} />)}</div>
      )}
      {theme.motion === "digits" && (
        <div className="gm-wheels">
          {[0, 1, 2].map((i) => (
            <span key={i} className="gm-wheel"><span className="gm-strip" style={idx(i)}>{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d, n) => <b key={n} data-d={d} />)}</span></span>
          ))}
        </div>
      )}
      {theme.motion === "radar" && (
        <>
          {[0, 1, 2].map((i) => <i key={i} className="gm-ring" style={idx(i)} />)}
          <i className="gm-sweep" />
          <i className="gm-lock" />
        </>
      )}
      {theme.motion === "sonar" && (
        <>
          {[0, 1, 2].map((i) => <i key={i} className="gm-ping" style={idx(i)} />)}
          <div className="gm-dive"><i className="gm-cable" /><i className="gm-rov" /></div>
        </>
      )}
    </div>
  );
}
