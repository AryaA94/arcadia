import { useState } from "react";
import type { VerifiedGameProps } from "@hub/types";

interface View {
  status: "playing" | "won" | "lost";
  maxGuesses: number;
  guesses: { value: number; hint: "higher" | "lower" | "correct" }[];
  answer?: number;
}

export default function NumberHunt({ view, busy, act }: VerifiedGameProps<View>) {
  const [value, setValue] = useState("");
  const left = view.maxGuesses - view.guesses.length;
  const over = view.status !== "playing";

  return (
    <div className="flex flex-col gap-4">
      <p className="text-dim">
        {over
          ? view.status === "won" ? `Found it: ${view.answer}.` : `Out of guesses. The number was ${view.answer}.`
          : `The number is between 1 and 100. ${left} ${left === 1 ? "guess" : "guesses"} left.`}
      </p>
      {!over && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(value);
            act({ value: n }).then(() => setValue("")).catch(() => undefined);
          }}
        >
          <input className="field" inputMode="numeric" aria-label="Your guess" placeholder="1 to 100" value={value} onChange={(e) => setValue(e.target.value)} />
          <button className="btn" type="submit" disabled={busy || value.trim() === ""}>Guess</button>
        </form>
      )}
      <ol className="flex flex-col gap-2">
        {view.guesses.map((g, i) => (
          <li key={i} className={`card flex items-center justify-between p-3 ${g.hint === "correct" ? "tile-correct" : ""}`}>
            <span className="num text-2xl">{g.value}</span>
            <span className="text-sm">{g.hint === "correct" ? "Correct" : g.hint === "higher" ? "Go higher" : "Go lower"}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
