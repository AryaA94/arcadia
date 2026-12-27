// "Late Counter": an original 16-bar beat, 88 BPM in F minor. It is synthesised once in an
// OfflineAudioContext, off the main thread, then looped as a plain buffer, so it costs nothing per frame.
const BPM = 88, STEP = 60 / BPM / 4, BARS = 16, TAIL = 3;
export const LOOP_SECONDS = BARS * 16 * STEP;
const hz = n => 440 * 2 ** ((n - 69) / 12);
// [bass note, pad voicing], two bars each: Fm9, Dbmaj9, Bbm9, Cm7
const CHORDS = [[29, [56, 60, 63, 67]], [25, [53, 56, 60, 63]], [34, [53, 56, 60, 61]], [24, [55, 58, 63, 67]]];

export async function renderBeat() {
  const rate = 44100, ac = new OfflineAudioContext(2, Math.ceil((LOOP_SECONDS + TAIL) * rate), rate);
  let seed = 9; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const noise = ac.createBuffer(1, rate * 2, rate); { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; }
  const gain = (v, to) => { const g = ac.createGain(); g.gain.value = v; g.connect(to); return g; };
  const filter = (type, f, q, to) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };

  const out = gain(1, ac.destination), drums = gain(1, out);
  const room = ac.createConvolver(), ir = ac.createBuffer(2, rate * 2.2, rate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * (1 - i / d.length) ** 3.2; }
  room.buffer = ir; room.connect(gain(.16, out));
  const wet = filter('lowpass', 3200, .3, room);
  const duck = gain(1, out); duck.connect(wet);           // pads and keys breathe with the kick
  const env = (peak, t, attack, decay, to) => { const g = ac.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + attack + decay); g.connect(to); return g; };
  const osc = (type, f, t, len, to, detune = 0) => { const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune; o.connect(to); o.start(t); o.stop(t + len); return o; };
  const hiss = (t, len, to) => { const s = ac.createBufferSource(); s.buffer = noise; s.connect(to); s.start(t, rnd()); s.stop(t + len); };

  // Filtered pad: two detuned saws a voice, the cutoff drifting slowly.
  const padCut = filter('lowpass', 620, .8, gain(.05, duck)), lfo = ac.createOscillator(); lfo.frequency.value = 1 / (LOOP_SECONDS / 4); lfo.connect(gain(230, padCut.frequency)); lfo.start();
  CHORDS.concat(CHORDS).forEach(([, voices], i) => {
    const t = i * 32 * STEP, len = 32 * STEP, g = ac.createGain(); g.connect(padCut);
    g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(1, t + .9); g.gain.setValueAtTime(1, t + len - .3); g.gain.linearRampToValueAtTime(.0001, t + len + .7);
    for (const n of voices) { osc('sawtooth', hz(n), t, len + .8, g, -7); osc('sawtooth', hz(n), t, len + .8, g, 8); }
  });

  // 808: a long sine with a pitch drop, warmed by soft clipping.
  const warm = ac.createWaveShaper(); warm.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 1.9)); warm.connect(filter('lowpass', 900, .5, gain(.5, out)));
  function bass(t, note, len, slide) {
    const g = env(.95, t, .006, len, warm), o = osc('sine', hz(note) * 3.2, t, len + .1, g);
    o.frequency.exponentialRampToValueAtTime(hz(note), t + .055); if (slide) { o.frequency.setValueAtTime(hz(note), t + len * .5); o.frequency.exponentialRampToValueAtTime(hz(note + slide), t + len * .72); }
  }
  function kick(t) {
    const o = osc('sine', 150, t, .22, env(.6, t, .002, .17, drums)); o.frequency.exponentialRampToValueAtTime(46, t + .07);
    duck.gain.setValueAtTime(1, t); duck.gain.linearRampToValueAtTime(.5, t + .02); duck.gain.linearRampToValueAtTime(1, t + .26);
  }
  function snare(t) {
    t += .017;                                            // sits just behind the beat
    const g = env(.34, t, .002, .17, drums); g.connect(wet); hiss(t, .22, filter('bandpass', 1900, .7, g));
    hiss(t, .08, filter('highpass', 5200, .5, env(.12, t, .001, .06, drums)));
    osc('triangle', 196, t, .14, env(.24, t, .002, .09, drums)).frequency.exponentialRampToValueAtTime(140, t + .09);
  }
  const hatBus = filter('highpass', 7400, .8, drums);
  const hat = (t, v, open) => hiss(t, open ? .3 : .06, env(v, t, .001, open ? .24 : .035, hatBus));
  function key(t, note, v) {
    const g = env(v, t, .012, 1.5, filter('lowpass', 1500, .4, duck)); osc('sine', hz(note), t, 1.6, g); osc('sine', hz(note) * 2, t, 1.6, env(v * .22, t, .006, .5, duck));
  }

  for (let bar = 0; bar < BARS; bar++) {
    const at = s => (bar * 16 + s) * STEP, root = CHORDS[(bar >> 1) % 4][0], odd = bar % 2, thin = bar === 8;
    const low = root < 28 ? root + 12 : root;
    for (const [s, len, slide] of odd ? [[2, .5], [7, .42], [10, .8, bar % 4 === 3 ? 12 : 0]] : [[0, 1.15], [7, .4], [10, .75]]) { if (thin && s) continue; bass(at(s), low, len, slide); if (!(odd && s === 2)) kick(at(s)); }
    snare(at(4)); snare(at(12)); if (bar % 8 === 7) snare(at(15));
    if (!thin) for (let s = 0; s < 16; s += 2) {
      const swing = s % 4 === 2 ? .012 : 0, roll = (bar % 4 === 1 && s === 14) || (bar % 4 === 3 && s === 6) || (bar % 8 === 6 && s === 10);
      if (roll) { const n = bar % 4 === 3 ? 6 : 4; for (let k = 0; k < n; k++) hat(at(s) + k * 2 * STEP / n, .07 + .11 * k / n); }
      else hat(at(s) + swing, (s % 4 ? .1 : .16) * (.85 + rnd() * .3));
      if (bar % 2 && s === 8) hat(at(s + 1), .08);
    }
    if (odd) hat(at(10), .09, true);
    const line = { 4: [[0, 72], [3, 75], [6, 79]], 5: [[2, 77], [8, 75]], 6: [[0, 72], [6, 70]], 7: [[4, 67]], 12: [[0, 79], [3, 77], [6, 75], [10, 72]], 13: [[4, 75]], 14: [[0, 72], [3, 70], [8, 67]], 15: [[6, 70], [10, 72]], 1: [[8, 68]], 9: [[8, 72], [11, 68]] }[bar] ?? [];
    for (const [s, n] of line) { key(at(s) + .01, n, .12); key(at(s + 3) + .01, n, .035); }
  }

  const raw = await ac.startRendering(), len = Math.round(LOOP_SECONDS * rate), loop = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: rate });
  let peak = 0;
  for (let c = 0; c < 2; c++) {                           // fold the ringing tail onto the start: seamless loop
    const a = raw.getChannelData(c), b = loop.getChannelData(c); b.set(a.subarray(0, len));
    for (let i = len; i < a.length; i++) b[i - len] += a[i];
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(b[i]));
  }
  for (let c = 0; c < 2; c++) { const b = loop.getChannelData(c), k = .85 / peak; for (let i = 0; i < len; i++) b[i] *= k; }
  return loop;
}
