/*
 * Noise Floor SDK for browser games. One file, no dependencies.
 *
 * Games run in a sandboxed iframe and can't reach the hub's cookies or API. They talk to the hub
 * only through this SDK, and a score they report is always stored as unverified.
 *
 *   <script src="/api/game-files/_sdk/noisefloor-sdk.js"></script>
 *   NoiseFloor.ready().then(info => { ... info.canSave ... });
 *   NoiseFloor.submitScore(27).then(r => r.accepted ? r.points : r.error);
 */
(function (global) {
  "use strict";
  var V = 1, pending = {}, nextId = 1, init = null, initWaiters = [], startHandlers = [];

  function send(msg) {
    msg.nf = V;
    // The hub's origin isn't visible from a sandboxed frame, so '*' is used. Nothing secret is sent.
    global.parent.postMessage(msg, "*");
  }

  global.addEventListener("message", function (e) {
    if (e.source !== global.parent) return;
    var m = e.data;
    if (!m || m.nf !== V) return;
    if (m.type === "init") {
      init = { canSave: !!m.canSave, game: m.game };
      initWaiters.splice(0).forEach(function (fn) { fn(init); });
      startHandlers.forEach(function (fn) { fn(init); });
    } else if (m.type === "result" && pending[m.id]) {
      pending[m.id](m.ok ? { accepted: true, points: m.points } : { accepted: false, error: m.error || "not saved" });
      delete pending[m.id];
    }
  });

  global.NoiseFloor = {
    /** Tell the hub the game has loaded. Resolves with { canSave, game } (canSave is false when nobody is signed in). */
    ready: function () {
      send({ type: "ready" });
      return init ? Promise.resolve(init) : new Promise(function (res) { initWaiters.push(res); });
    },
    /** Called when the hub opens a fresh run, for example after a score was saved and the player plays again. */
    onStart: function (fn) { startHandlers.push(fn); },
    /** Report the final score of one play, in the units declared in manifest.json. Resolves with { accepted, points | error }. */
    submitScore: function (raw, details) {
      var id = nextId++;
      return new Promise(function (res) {
        pending[id] = res;
        send({ type: "score", id: id, raw: Number(raw), details: details || null });
      });
    },
  };
})(window);
