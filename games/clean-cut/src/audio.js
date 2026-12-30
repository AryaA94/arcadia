// Mixer, synthesised effects, room tone and music. Nothing plays until unlock() runs in a user gesture.
import { renderBeat } from './music.js';

export function buildAudio() {
  let ctx, master, sfx, music, tone_, noise, scrape, scrapeFilter, hum = null, beat = null, beatNode = null, player = null, trackUrl = null, custom = false;
  let mix = { music: .55, sfx: .8, musicOn: true, sfxOn: true, muted: false };
  const live = () => ctx && ctx.state === 'running';
  // Rendering starts at once and off-thread, so the beat is ready by the time someone presses Play.
  const rendering = typeof OfflineAudioContext === 'undefined' ? Promise.resolve(null) : renderBeat().catch(() => null);
  rendering.then(b => { beat = b; playMusic(); });

  function unlock() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = null; return; }
    const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -8; limiter.ratio.value = 8; limiter.attack.value = .002; limiter.release.value = .12;
    master = ctx.createGain(); master.connect(limiter).connect(ctx.destination);
    sfx = ctx.createGain(); sfx.connect(master);
    music = ctx.createGain(); tone_ = ctx.createBiquadFilter(); tone_.type = 'lowpass'; tone_.frequency.value = 18000; tone_.Q.value = .3; music.connect(tone_).connect(master);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;            // wooden slide, silent until you move
    scrapeFilter = ctx.createBiquadFilter(); scrapeFilter.type = 'bandpass'; scrapeFilter.frequency.value = 420; scrapeFilter.Q.value = .8;
    scrape = ctx.createGain(); scrape.gain.value = 0; src.connect(scrapeFilter).connect(scrape).connect(sfx); src.start();
    const room = ctx.createBufferSource(); room.buffer = kitchenTone(); room.loop = true; const rg = ctx.createGain(); rg.gain.value = .5; room.connect(rg).connect(sfx); room.start();
    applyMix(0); playMusic();
  }
  // Seven seconds of low room rumble with a faint pan sizzle and the odd crackle.
  function kitchenTone() {
    const sr = ctx.sampleRate, n = sr * 7, x = sr >> 1, raw = new Float32Array(n + x), b = ctx.createBuffer(1, n, sr), out = b.getChannelData(0);
    let low = 0, prev = 0, pop = 0, sizzle = .5;
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1; low = low * .995 + w * .005; const hi = w - prev; prev = w;
      if (i % 900 === 0) sizzle += (Math.random() - sizzle) * .25; if (Math.random() < 9 / sr) pop = .05 + Math.random() * .07; pop *= .985;
      raw[i] = low * .55 + hi * .0055 * sizzle + w * pop * .28;
    }
    out.set(raw.subarray(0, n)); for (let i = 0; i < x; i++) out[i] = raw[i] * (i / x) + raw[n + i] * (1 - i / x);   // crossfade the seam
    return b;
  }
  function applyMix(glide = .03) {
    if (!ctx) return; const t = ctx.currentTime, set = (g, v) => glide ? g.gain.setTargetAtTime(v, t, glide) : (g.gain.value = v);
    set(master, mix.muted ? 0 : .9); set(sfx, mix.sfxOn ? mix.sfx ** 1.5 * 1.2 : 0); set(music, mix.musicOn ? mix.music ** 1.5 : 0);
    if (player && custom) { if (mix.musicOn && live()) player.play().catch(() => {}); else player.pause(); }
  }
  function playMusic() {
    if (!ctx || !beat || custom || beatNode) return;
    beatNode = ctx.createBufferSource(); beatNode.buffer = beat; beatNode.loop = true; beatNode.connect(music); beatNode.start();
  }

  function env(peak, attack, decay, at = 0, out = sfx) {
    const g = ctx.createGain(), t = ctx.currentTime + at;
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + attack + decay);
    g.connect(out); return g;
  }
  function tone(type, f0, f1, peak, attack, decay, at = 0) {
    const o = ctx.createOscillator(), t = ctx.currentTime + at; o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    o.connect(env(peak, attack, decay, at)); o.start(t); o.stop(t + attack + decay + .05);
  }
  function hiss(type, f0, f1, q, peak, attack, decay, at = 0) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), t = ctx.currentTime + at; s.buffer = noise; s.loop = true; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    s.connect(f).connect(env(peak, attack, decay, at)); s.start(t, Math.random()); s.stop(t + attack + decay + .05);
  }
  function stopHum() { if (hum) { const g = hum.g.gain; g.cancelScheduledValues(ctx.currentTime); g.setTargetAtTime(0, ctx.currentTime, .03); hum.os.forEach(o => o.stop(ctx.currentTime + .2)); hum = null; } }
  const lift = combo => 2 ** (Math.min(combo - 1, 11) * .75 / 12);      // three quarters of a semitone per combo step
  const chime = (notes, peak, gap, decay) => notes.forEach((f, i) => { tone('sine', f, f, peak, .004, decay, i * gap); tone('sine', f * 2.76, f * 2.74, peak * .22, .002, decay * .35, i * gap); });
  function thud(weight) {
    tone('sine', 118, 34, .85 * weight, .003, .34); tone('triangle', 74, 41, .4 * weight, .004, .2);
    hiss('lowpass', 520, 90, .8, .6 * weight, .002, .13); hiss('bandpass', 240, 160, 2, .35 * weight, .002, .09, .05);
  }

  return {
    unlock,
    ready: rendering,
    get state() { return ctx?.state ?? 'none'; },
    get track() { return custom ? 'custom' : beatNode ? 'beat' : 'none'; },
    get level() { return ctx ? { master: master.gain.value, sfx: sfx.gain.value, music: music.gain.value } : null; },
    suspend() { player?.pause(); if (ctx?.state === 'running') ctx.suspend().catch(() => {}); },
    resume() { if (ctx?.state === 'suspended') ctx.resume().then(() => applyMix(), () => {}); },
    // In menus the music drops behind a low-pass, as if heard from the next room.
    muffle(on) { if (ctx) { tone_.frequency.setTargetAtTime(on ? 620 : 18000, ctx.currentTime, .12); if (on) { stopHum(); scrape.gain.setTargetAtTime(0, ctx.currentTime, .03); } } },
    setMix(m) { mix = { ...mix, ...m }; applyMix(); },

    // Plays a local file straight from disk. It is streamed by the browser and never uploaded anywhere.
    async loadTrack(file) {
      unlock(); if (!ctx) throw new Error('no audio');
      const url = URL.createObjectURL(file), next = new Audio(); next.loop = true; next.src = url;
      try { await new Promise((ok, no) => { next.oncanplay = ok; next.onerror = () => no(new Error('unreadable')); setTimeout(() => no(new Error('timeout')), 8000); next.load(); }); }
      catch (e) { next.removeAttribute('src'); URL.revokeObjectURL(url); throw e; }
      this.useBeat(false); player = next; trackUrl = url; custom = true;
      ctx.createMediaElementSource(player).connect(music); applyMix();
    },
    useBeat(restart = true) {
      if (player) { player.pause(); player.removeAttribute('src'); player.load(); URL.revokeObjectURL(trackUrl); player = trackUrl = null; }
      if (beatNode) { beatNode.stop(); beatNode.disconnect(); beatNode = null; }
      custom = false; if (restart) playMusic();
    },

    stop() { if (live()) stopHum(); },
    slide(v) { if (live()) { scrape.gain.setTargetAtTime(Math.min(.09, v * .011), ctx.currentTime, .05); scrapeFilter.frequency.setTargetAtTime(280 + v * 55, ctx.currentTime, .05); } },
    warn(dur, gold) {
      if (!live()) return; stopHum();
      const t = ctx.currentTime, g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3;
      f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(gold ? 2600 : 1900, t + dur);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.09, t + dur * .95); g.gain.exponentialRampToValueAtTime(.0001, t + dur + .08);
      const os = [1, 1.493, 2.76].map(m => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(190 * m, t); o.frequency.exponentialRampToValueAtTime((gold ? 520 : 400) * m, t + dur); o.connect(f); o.start(t); o.stop(t + dur + .12); return o; });
      f.connect(g).connect(sfx); hum = { os, g };
    },
    // The thunk of the blade landing behind you, then a rattle that speeds up until it tears loose.
    rattle(dur) {
      if (!live()) return; thud(.7);
      for (let t = .16, gap = .13; t < dur; t += gap, gap = Math.max(.035, gap * .88)) { const u = t / dur; tone('triangle', 1900 + 700 * u, 1500, .05 + .1 * u, .002, .05, t); hiss('bandpass', 3200, 2400, 4, .06 + .1 * u, .001, .03, t); }
    },
    feint() { if (live()) { stopHum(); hiss('bandpass', 1500, 400, 2, .1, .01, .15); } },
    // Whoosh, then the bite of the edge, then ringing steel. Climbs with the combo.
    slash(combo, gold) {
      if (!live()) return; hum = null; const p = lift(combo) * (gold ? .84 : 1);
      hiss('bandpass', 420 * p, 3400 * p, 1.1, .42, .07, .13);
      hiss('highpass', 6200 * p, 9000, .6, .4, .001, .05, .055); hiss('bandpass', 4300 * p, 1900 * p, 3.5, .34, .002, .1, .055);
      for (const [f, a, d] of [[2310, .055, .5], [3476, .04, .38], [5127, .028, .3], [6890, .014, .2]]) tone('sine', f * p, f * p * .985, a, .002, d, .055);
      tone('sine', 96, 48, .28, .003, .12, .05);
    },
    close(combo) { if (live()) { const n = 784 * lift(combo) ** 1.33; chime([n, n * 1.5, n * 2], .11, .045, .5); } },
    parry() { if (live()) { chime([698, 880, 1047, 1397, 2093], .13, .05, .9); hiss('highpass', 5000, 8000, .7, .25, .002, .3); thud(.6); } },
    jump() { if (live()) { tone('sine', 190, 380, .1, .005, .11); hiss('bandpass', 500, 1300, 1, .06, .01, .1); } },
    land(v) { if (live()) { tone('sine', 120, 55, Math.min(.32, v * .03), .003, .1); hiss('lowpass', 700, 200, .7, Math.min(.18, v * .02), .003, .08); } },
    dash() { if (live()) hiss('bandpass', 600, 2600, 1.1, .24, .03, .15); },
    cut() { if (live()) { thud(.8); hiss('lowpass', 2400, 300, 2, .32, .003, .16); } },
    over() { if (live()) { stopHum(); thud(1); hiss('lowpass', 2800, 180, 3, .5, .003, .35); for (let i = 0; i < 6; i++) hiss('bandpass', 1500 - i * 120, 500, 4, .14, .002, .07, .12 + i * .06 + Math.random() * .03); } },
    mend() { if (live()) chime([523, 659, 784], .12, .07, .5); },
    bonus() { if (live()) chime([1047, 1319], .1, .06, .4); },
    wave(n) {
      if (!live()) return; if (n === 1) return chime([349, 523], .1, .13, .7);
      hiss('bandpass', 300, 5200, 1.6, .16, .5, .08); tone('sawtooth', 87, 349, .045, .5, .06);      // riser
      setTimeout(() => { if (live()) { chime([698, 831, 1047, 1397, 1661], .1, .075, .9); tone('sine', 87, 87, .3, .005, .5); } }, 520);
    },
    click() { if (live()) { tone('triangle', 620, 380, .12, .002, .05); hiss('highpass', 4000, 6000, .7, .05, .001, .02); } },
  };
}
