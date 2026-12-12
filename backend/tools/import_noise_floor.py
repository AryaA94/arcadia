"""Install the Noise Floor game into the hub.

    python -m tools.import_noise_floor path/to/noise-floor/web/dist/index.html

The game is one self-contained HTML file built from the C++ project (C++ compiled to WebAssembly, embedded).
This copies it to games/noise-floor/index.html and adds the few hooks Arcadia needs. It changes nothing else
in the game, and it stops with a clear message if the file isn't the page it expects.

  1. Loads the Arcadia SDK first. That also gives the page a localStorage, which a sandboxed frame lacks, so the
     game keeps its answer counts and its daily-dive progress in the hub.
  2. Waits for the hub's saved data before the game starts (and carries on after 2.5 s if it is opened on its own).
  3. When a SOLO DAILY dive finishes, sends the total (0 to 700) to the hub. Course dives, precision dives and
     pass-and-play dives send nothing, the same rule the game's own leaderboard used.
  4. Hides the game's own Leaderboard buttons. They only worked on claude.ai; Arcadia's League tab replaces them.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

MARKER = "<!-- arcadia-import -->"
SDK_TAG = '<script src="/api/game-files/_sdk/arcadia-sdk.js"></script>'
HIDE_BOARD = "<style>#board-open,#final-board{display:none!important}</style>"

# The game starts when its engine has loaded. Also wait for the hub's reply, which carries the saved data.
BOOT_OLD = "createNoiseFloor().then((mod) => {"
BOOT_NEW = "Promise.all([createNoiseFloor(), window.Arcadia ? Arcadia.ready(2500) : null]).then(([mod]) => {"

# The game's own leaderboard post happens here, once, when a daily dive ends.
FINISH_OLD = 'if (game.mode === "daily") syncDailyPost();'
FINISH_NEW = FINISH_OLD + """
    if (game.mode === "daily" && game.players.length === 1 && window.Arcadia) {
      const mine = game.results[0], sum = total(mine);
      Arcadia.submitScore(sum, { depth: NF.depth(sum), bars: barsFor(mine.points) }).then((r) =>
        setPostStatus(r.accepted ? `Saved to Arcadia: ${r.points}/100.` : `Not saved to Arcadia: ${r.error}`));
    }"""


class ImportError_(Exception):
    pass


def _once(html: str, old: str, what: str) -> None:
    n = html.count(old)
    if n != 1:
        raise ImportError_(
            f"expected to find {what} exactly once but found it {n} time(s). "
            f"This importer was written for the single-file web build of Noise Floor; if the game's code has changed, "
            f"update the patterns in tools/import_noise_floor.py."
        )


def patch(html: str) -> str:
    if MARKER in html:
        raise ImportError_("that file already has the Arcadia hooks; give the original build instead")
    _once(html, BOOT_OLD, "the engine start-up call `createNoiseFloor().then((mod) => {`")
    _once(html, FINISH_OLD, "the end-of-dive call `syncDailyPost()` in finishGame")
    first = html.find("<script")
    if first == -1:
        raise ImportError_("no <script> in that file; is it the built single-file page?")
    out = html.replace(BOOT_OLD, BOOT_NEW).replace(FINISH_OLD, FINISH_NEW)
    return out[:first] + f"{MARKER}\n{HIDE_BOARD}\n{SDK_TAG}\n" + out[first:]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path, help="the built single-file game, usually web/dist/index.html")
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[2] / "games" / "noise-floor" / "index.html")
    a = ap.parse_args(argv)
    try:
        html = a.source.read_text(encoding="utf-8")
        result = patch(html)
    except (OSError, UnicodeDecodeError) as e:
        print(f"can't read {a.source}: {e}", file=sys.stderr)
        return 1
    except ImportError_ as e:
        print(f"not imported: {e}", file=sys.stderr)
        return 1
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(result, encoding="utf-8")
    print(f"wrote {a.out} ({len(result) / 1024:.0f} KB). Start the hub and open Arcade > Noise Floor.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
