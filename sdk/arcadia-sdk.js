/*
 * Arcadia SDK for browser games. One file, no dependencies.
 *
 * Games run in a sandboxed iframe and can't reach the hub's cookies or API. They talk to the hub
 * only through this SDK, and a score they report is always stored as unverified.
 *
 *   <script src="/api/game-files/_sdk/arcadia-sdk.js"></script>
 *   Arcadia.ready().then(info => { ... info.canSave ... });
 *   Arcadia.submitScore(27).then(r => r.accepted ? r.points : r.error);
 *
 * A sandboxed frame has no localStorage of its own, so this file installs one that the hub keeps for the game
 * (per game, per signed-in player, capped at 256 KB). Existing code that calls localStorage keeps working. Wait for
 * Arcadia.ready(timeoutMs) before the first read, because the saved data arrives with the hub's reply.
 */
(function (global) {
  "use strict";
  var V = 1, pending = {}, nextId = 1, init = null, initWaiters = [], startHandlers = [];
  var cache = {}, cacheLoaded = false;

  function send(msg) {
    msg.nf = V;
    // The hub's origin isn't visible from a sandboxed frame, so '*' is used. Nothing secret is sent.
    global.parent.postMessage(msg, "*");
  }

  // --- storage ---------------------------------------------------------------------------------------------
  // The cache is filled once, from the first init. After that the game is the source of truth for what it has
  // written, and each change is also sent to the hub, which saves it.
  var storage = {
    getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(cache, k) ? cache[k] : null; },
    setItem: function (k, v) { k = String(k); v = String(v); cache[k] = v; send({ type: "storage", op: "set", key: k, value: v }); },
    removeItem: function (k) { k = String(k); delete cache[k]; send({ type: "storage", op: "remove", key: k }); },
    clear: function () { cache = {}; send({ type: "storage", op: "clear" }); },
    key: function (i) { var ks = Object.keys(cache); return i >= 0 && i < ks.length ? ks[i] : null; },
  };
  Object.defineProperty(storage, "length", { get: function () { return Object.keys(cache).length; } });

  function installStorage() {
    try { if (global.localStorage && typeof global.localStorage.getItem === "function") return; } catch (e) { /* sandboxed: fall through */ }
    try { Object.defineProperty(global, "localStorage", { configurable: true, value: storage }); } catch (e) { /* leave the game to cope */ }
  }
  installStorage();

  global.addEventListener("message", function (e) {
    if (e.source !== global.parent) return;
    var m = e.data;
    if (!m || m.nf !== V) return;
    if (m.type === "init") {
      if (!cacheLoaded) {
        cacheLoaded = true;
        if (m.storage && typeof m.storage === "object") {
          Object.keys(m.storage).forEach(function (k) { if (typeof m.storage[k] === "string" && !(k in cache)) cache[k] = m.storage[k]; });
        }
      }
      init = { canSave: !!m.canSave, game: m.game };
      initWaiters.splice(0).forEach(function (fn) { fn(init); });
      startHandlers.forEach(function (fn) { fn(init); });
    } else if (m.type === "result" && pending[m.id]) {
      pending[m.id](m.ok ? { accepted: true, points: m.points } : { accepted: false, error: m.error || "not saved" });
      delete pending[m.id];
    }
  });

  global.Arcadia = {
    /**
     * Tell the hub the game has loaded. Resolves with { canSave, game } (canSave is false when nobody is signed in).
     * Pass a timeout in milliseconds if the page may also be opened outside the hub: it then resolves with
     * { canSave: false, offline: true } instead of waiting for a reply that will never come.
     */
    ready: function (timeoutMs) {
      send({ type: "ready" });
      if (init) return Promise.resolve(init);
      return new Promise(function (res) {
        initWaiters.push(res);
        if (timeoutMs > 0) setTimeout(function () { if (!init) { cacheLoaded = true; res({ canSave: false, offline: true }); } }, timeoutMs);
      });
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
