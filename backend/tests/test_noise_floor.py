"""The Noise Floor importer, run against a stand-in page that has the same hook points as the real build."""

import json

import pytest
from conftest import ROOT

from tools.import_noise_floor import MARKER, SDK_TAG, main, patch

PAGE = """<!doctype html><html><head><style>.x{}</style></head><body>
<button id="board-open"></button>
<script>
var createNoiseFloor=(()=>{return async function(){return {}}})();
</script>
<script>
(() => {
  function finishGame() {
    if (game.mode === "daily") saveDaily({ status: "done" });
    game.playing = false;
    if (game.mode === "daily") syncDailyPost();
    showLayers("final");
  }
  createNoiseFloor().then((mod) => {
    NF = mod;
  }).catch((e) => fail(String(e)));
})();
</script></body></html>"""


def test_patch_adds_the_hooks_and_keeps_the_rest():
    out = patch(PAGE)
    assert out.index(MARKER) < out.index(SDK_TAG) < out.index("var createNoiseFloor")  # SDK runs before any game code
    assert "Promise.all([createNoiseFloor(), window.Arcadia ? Arcadia.ready(2500) : null]).then(([mod]) => {" in out
    assert "Arcadia.submitScore(sum" in out and 'game.players.length === 1' in out
    assert out.count("syncDailyPost();") == 1 and ".catch((e) => fail(String(e)))" in out
    assert "#board-open,#final-board{display:none!important}" in out


def test_only_a_solo_daily_dive_reports_a_score():
    block = patch(PAGE).split('if (game.mode === "daily") syncDailyPost();')[1].split('showLayers("final")')[0]
    assert 'game.mode === "daily"' in block and "game.players.length === 1" in block
    assert block.count("submitScore") == 1  # one call, inside that condition


def test_refuses_a_page_it_does_not_recognise():
    with pytest.raises(Exception, match="exactly once"):
        patch("<html><script>nothing here</script></html>")
    with pytest.raises(Exception, match="engine start-up"):
        patch(PAGE.replace("createNoiseFloor().then((mod) => {", "go().then((mod) => {"))
    with pytest.raises(Exception, match="end-of-dive"):
        patch(PAGE.replace('syncDailyPost();', "other();"))


def test_refuses_a_page_that_is_already_patched():
    with pytest.raises(Exception, match="already"):
        patch(patch(PAGE))


def test_command_writes_the_file_and_reports_problems(tmp_path, capsys):
    src, out = tmp_path / "in.html", tmp_path / "games" / "noise-floor" / "index.html"
    src.write_text(PAGE)
    assert main([str(src), "--out", str(out)]) == 0
    assert MARKER in out.read_text()
    src.write_text("<html></html>")
    assert main([str(src), "--out", str(tmp_path / "x.html")]) == 1 and "not imported" in capsys.readouterr().err
    assert main([str(tmp_path / "missing.html")]) == 1


def test_the_hub_folder_is_a_valid_game():
    m = json.loads((ROOT / "games" / "noise-floor" / "manifest.json").read_text())
    assert m["type"] == "sandboxed" and m["cadence"] == "daily" and m["score"]["max"] == 700  # 7 prompts x 100 points
    assert set(m["capabilities"]) == {"wasm", "eval", "fonts"}
    assert (ROOT / "games" / "noise-floor" / m["cover"]).is_file()
