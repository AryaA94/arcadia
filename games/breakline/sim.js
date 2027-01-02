// Race simulation. No rendering here, so it can be tested in Node (see sim.test.mjs).
// Positions are (s, x, y): metres along the road, metres right of centre, metres above the road surface.
import { GAP0, GAP1, LEN, clamp, lerp, rng, railY, railX, JUMP, ROUTE } from './world.js'; export { JUMP };

export const W_LEN = 22, W_GAP = 1.6, PITCH = W_LEN + W_GAP, WAGONS = 18,
  // what waits on each wagon: a load on the Right, Left, in the Middle or Sliding across, a Jump, or a wagon that blows up (X) as you get near
  PLAN = [0, 0, 'R', 0, 'S', 'J', 'X', 0, 'M', 'J', 'X', 'X', 0, 'S', 'J', 'X', 0, 0], WIDE = 1.3, far = i => { let j = i + 1; while (PLAN[j] === 'X') j++; return j; }, /* WIDE: how much broader than the model a wagon is drawn. far: the wagon a jump comes down on */ HOP_H = 1.8, HOP0 = 3, HOP1 = 11, BLAST = 95,
  TRAIN_V = 44, SLAB = 20, G = 24;
export const LANES = [-5.6, -1.9, 1.9, 5.6], TOP = 72, DECK = railY((GAP0 + GAP1) / 2) + 1.52;
const AHEAD = 660, EDGE = 7.75, // AHEAD: new traffic starts beyond the draw distance, so nothing pops up in view
  DECK_EDGE = 4.6, BOX_W = 2.25, BOX_L = 7.4, BOX_NOSE = 4.9, WRECK = 1.5, /* a car touches a load this far to the side, this far along, and square on beyond the last */ LIP = GAP0 - SLAB, LIP_H = 3, TRIGGER = GAP0 - 560, LAND = 1.25; // LAND: how many wagons from the tail a jump comes down
export const PAD = GAP0 - 200, PAD_V = 48; // boost pads before the ramp: nobody reaches the edge too slow to clear it
// the ride ends in a portal that opens ahead of the train as the player nears the front. The train smashes into it, and whoever drives through comes out at OUT, on the main road
export const NOSE = PITCH + 12, OUT = GAP1 + 30, WARP = .8; // NOSE: from the middle of the front wagon to the tip of the engine
// rivals by difficulty, 1 to 5: [added to their speed, slowest and fastest rubber band, how much bends slow them, chance of a shortcut, pace on the train, speed won back per metre behind]
export const LEVELS = [null, [-8, -17, 14, 1.3, .1, .8, .02], [-2, -14, 20, 1.1, .25, .92, .04], [4.5, -11, 27, .9, .4, 1, .065], [10, -4, 36, .6, .65, 1.12, .105], [14, 1, 42, .4, .85, 1.25, .14]];
// nitro levels, one tap each: [top speed, seconds a full bar lasts]. 2 = second tap, 3 = third tap, 4 = second tap timed inside the red zone
export const NITRO = [null, [88, 5.2], [95, 3.7], [104, 2.4], [104, 3.7]];
// real length and width of every body, in metres
export const SIZE = { r34: [4.6, 1.87], p930: [4.3, 1.95], coupe: [4.3, 1.95], sedan: [4.6, 1.8], suv: [4.5, 1.81], hatch: [4.05, 1.81], truck: [6.6, 2.5], box: [6.8, 2.2], f458: [4.5, 1.95], concept: [4.55, 2.05], supra: [4.5, 1.86] };
// how the player's cars differ: top speed, cornering, how fast nitro fills
export const TRAIT = { r34: [1, 1, 1], p930: [.985, 1.06, 1], f458: [1.02, 1.01, .92], supra: [1.012, .95, 1.08], concept: [.99, 1.02, 1.09] };
export const DOOR = 2.9, door = (q, t) => 4 * Math.sin(t * (.9 + q.z * .12) + q.i * 1.9), ROCK_T = 2.5; // half the gap of a light barrier, where the gap is, how long before you a rock starts to roll
export const RIVALS = [['Mako', 'f458', 0xe8c400], ['Vesper', 'concept', 0xb01212], ['Juno', 'r34', 0xd9dde2], ['Dash', 'p930', 0x1d6fd8], ['Nyx', 'supra', 0x6a28c8]];

// one number for a whole race, 0 to 1000: mostly the finishing place, more against harder rivals, plus style
export const racePoints = (place, rivals, st) => Math.min(1000, Math.round(([600, 450, 330, 230, 150, 80][place - 1] ?? 0) * (.55 + rivals * .15) + Math.min(120, Math.max(0, st.score) / 5) + Math.min(60, st.near * 4) + Math.min(75, st.takedowns * 15) + Math.min(60, st.tricks * 6)));
export class Sim {
  constructor(track, { car = 'r34', grip = 1, oncoming = false, seed = 1, level = 3, tune = { speed: 3, grip: 3, nitro: 3 } } = {}) {
    const [a, b, c] = TRAIT[car] || TRAIT.r34; this.k = { top: a * (1 + (tune.speed - 3) * .015), turn: b * (1 + (tune.grip - 3) * .05), fill: c * (1 + (tune.nitro - 3) * .09), burn: 1 - (tune.nitro - 3) * .06 };
    this.lv = LEVELS[level]; this.track = track; this.grip = grip; this.R = rng(seed); this.t = 0; this.count = 3.6; this.state = 'grid'; this.events = [];
    this.p = { rate: 0, grip: 1, combo: 1, gap: 9, last: 0, run: 0, kind: car, s: 8, x: 1.9, y: 0, v: 0, vy: 0, phi: 0, st: 0, sx: 0, slip: 0, drift: 0, nitro: .35, boost: false, nl: 0, zone: null, trick: null, air: false, where: 'road', route: null, ang: 0, wreck: 0, safe: 0, spin: 0, driftT: 0, brake: false };
    this.ai = RIVALS.map(([name, kind, color], i) => ({ name, kind, color, s: 18 + i * 9, x: LANES[(i * 2 + 1) % 4], y: 0, v: 0, lane: LANES[(i * 2 + 1) % 4], base: 66 + i * 1.3, mode: 'road', wreck: 0, spin: 0, phi: 0, route: null, way: null, ang: 0, think: i * .3, boost: false, slot: i, finish: 0, hidden: false }));
    const kinds = ['sedan', 'suv', 'hatch', 'truck', 'sedan', 'box', 'suv', 'hatch'], cols = [0x9aa3ab, 0x24364d, 0xc9ced2, 0x7b1f22, 0xe4e6e8, 0x35424e, 0x5b6a4a, 0xb9a27a];
    this.oncoming = oncoming; this.traffic = []; for (let i = 0; i < 20; i++) { const c = { kind: kinds[i % 8], color: cols[(i * 3) % 8], s: 0, x: 0, y: 0, vy: 0, v: 0, dir: 1, spin: 0, fly: 0, near: false, dead: false }; this.spawn(c, 260 + i * 62); this.traffic.push(c); }
    this.pick = []; for (let s = 380; s < LEN - 150; s += 210) if (s < GAP0 - 120 || s > GAP1 + 120) this.pick.push({ s, x: LANES[this.R() * 4 | 0], got: false });
    for (const r of track.routes) for (const s of [r.g0 + 8, r.b - r.E * .8]) this.pick.push({ s, x: r.c(s), got: false });
    this.tr = { s: GAP0 - 900, v: TRAIN_V, alive: Array(WAGONS).fill(true), drop: Array(WAGONS).fill(0), gate: null, on: false, next: 0, timer: 1e9, box: Array(WAGONS).fill(null) };
    this.traps = track.traps.map(q => ({ ...q })); this.chain = 0; this.collapse = -1; this.slabs = {}; this.stats = { near: 0, takedowns: 0, tricks: 0, perfect: 0, cuts: 0, loops: 0, twists: 0, drift: 0, score: 0, combo: 1, air: 0, top: 0 };
  }
  emit(type, data) { if (type === 'bump' || type === 'scrape') { if (this.t - (this.quiet ?? -1) < .22) return; this.quiet = this.t; } this.events.push({ type, ...data }); } // contact lasts many frames: report it once
  // true if a car at s would leave fewer than half the lanes on its side of the road open
  wall(c, s) { const lanes = new Set(); for (const o of this.traffic || []) if (o !== c && !o.dead && !o.fly && !o.park && o.dir === c.dir && Math.abs(o.x - c.x) > 2) { const d = (o.s - s) * c.dir; if (d >= 0 && d < 36) lanes.add(LANES.findIndex(l => Math.abs(l - o.x) < 2)); } return lanes.size >= (this.oncoming ? 1 : 2); }
  spawn(c, s) { const R = this.R, i = R() * 4 | 0; let x = LANES[i]; c.dir = this.oncoming && x < 0 ? -1 : 1; c.v = (c.dir > 0 ? 26 + (i % 2) * 5 : 22) + R() * 4; c.x = x; c.y = c.vy = c.spin = c.fly = 0; c.near = c.dead = c.park = false; c.lx = x; c.now = c.v;
    const p = this.p, meet_ = s => c.dir > 0 ? s + Math.max(0, s - p.s) * c.v / (Math.max(56, p.v * .9) - c.v) : s, busy = s => { let m = meet_(s); if (m > GAP0 - 620 && s < GAP1 + 150) return true; if (c.dir < 0) m = s - Math.max(0, s - p.s) * c.v / (Math.max(56, p.v) + c.v); return this.track.zones.some(z => m > z.a - 70 && m < z.b + 20); }; // no traffic where the set pieces are
    if (meet_(s) > GAP0 - 620 && s < GAP1 + 150) { s = GAP1 + 160 + R() * 350; if (p.s < GAP0 - 200) c.dead = true; } // where the player will catch it: never on the run-up to the ramp
    for (let t = 0; t < 120 && (busy(s) || (this.wall(c, s) || this.wall(c, s - 36 * c.dir) || this.traffic?.some(o => o !== c && !o.dead && Math.abs(o.s - s) < 30 && Math.abs(o.x - x) < 2))); t++) s += 29;
    if (s > LEN + 500) c.dead = true; c.s = s; }

  jumpAt(s, before = 0, after = 0) { return this.track.jumps.find(j => s > j.s - before && s < j.s + JUMP.L + after); }
  mid(o) { return o.route ? o.route.c(o.s) : 0; }
  ramp(o, before = 0, after = 0) { const j = o.route?.jump; return o.route ? (j && o.s > j.s - before && o.s < j.s + JUMP.L + after ? j : undefined) : this.jumpAt(o.s, before, after); } // the ramp ahead on the road this car is on
  // ---- shortcuts: a car on one still has (s, x) of the main road, but its rails, its direction and the length of its way are the shortcut's ----
  lim(o) { if (o.route) { const c = o.route.c(o.s); return [c - ROUTE.W, c + ROUTE.W]; } const r = this.track.fork(o.s); if (!r || (o.s >= r.g0 && o.s <= r.g1)) return [-EDGE, EDGE]; const e = Math.max(EDGE, Math.abs(r.c(o.s)) + ROUTE.W); return r.side > 0 ? [-EDGE, e] : [-e, EDGE]; }
  fit(o, x, more = 0) { const [a, b] = this.lim(o); return clamp(x, a - more, b + more); }
  go(o, d) { const s = o.s, r = o.route || this.track.fork(s); o.s += d / (o.route ? o.route.len(s) : this.track.stretch(s)); if (!r) return;
    if (o.route || (o.way === r && (s < r.g0 || s > r.g1))) o.x += r.c(o.s) - r.c(s);
    if (!o.route && s < r.g0 && o.s >= r.g0 && o.x * r.side > (EDGE + Math.abs(r.c(r.g0)) - ROUTE.W) / 2) { o.route = r; o.phi -= r.ang(o.s); if (o === this.p) { this.stats.cuts++; this.emit('shortcut'); } }
    else if (o.route && o.s > r.g1) { o.route = null; o.phi += r.ang(o.s); } o.ang = o.route ? r.ang(o.s) : 0; }
  dodge(x, s) { return this.jumpAt(s, 75, 4) && Math.abs(x) > .5 ? Math.sign(x) * (Math.abs(x) < 4 ? 3.05 : 6.3) : x; } // traffic and rivals make room for a ramp
  slabFallen(s) { return this.slabs[Math.floor((s - GAP0) / SLAB)] !== undefined; }
  wagonAt(s) { const i = Math.round((s - this.tr.s) / PITCH); return i >= 0 && i < WAGONS && this.tr.alive[i] ? i : -1; }
  // the middle of the load on wagon i, or null when it carries none (any more)
  spot(i, t = this.t) { const k = PLAN[i]; return k === 'R' ? 3.2 : k === 'L' ? -3.2 : k === 'M' ? 0 : k === 'S' ? 3.2 * Math.sin(t * 1.25 + i) : null; }
  boxX(i, t) { return !(i < WAGONS) || this.tr.box[i] || !this.tr.alive[i] ? null : this.spot(i, t); }
  // the clear line past the next load, for a car u metres from the tail closing at rv
  clear(u, x, rv = 30) { for (let i = Math.max(0, Math.ceil((u - 8.2) / PITCH)), j = i; j < i + 2; j++) { const b = this.boxX(j, this.t + Math.max(0, j * PITCH - u) / rv); if (b !== null) return PLAN[j] === 'M' ? (x < 0 ? -3.1 : 3.1) : b > 0 ? -2.6 : 2.6; } return clamp(x, -3.2, 3.2); }
  // a load is hit: it flies off the train
  smash(i, by) { const tr = this.tr, bx = this.boxX(i); tr.box[i] = { t: this.t, x: bx, v: Math.max(8, by.v - tr.v, this.p.v - tr.v) + 24, side: Math.sign(bx - this.p.x) || 1 }; /* never across the player's lane */ this.emit('crate', { i, mine: by === this.p, boost: !!by.boost }); }
  // how high the ramps and the hops between wagons carry a rival u metres from the tail
  hopY(u) { for (let i = 0; i < WAGONS; i++) if (PLAN[i] === 'J') { const a = i * PITCH + HOP0, l = i * PITCH + HOP1, e = far(i) * PITCH - 6; if (u > a && u <= l) return HOP_H * ((u - a) / (l - a)) ** 1.4; if (u > l && u < e) { const w = (u - l) / (e - l); return HOP_H * (1 - w) + (e - l) * .24 * w * (1 - w); } } return 0; }
  ground(s, x) { // surface height under a point, or -Infinity over nothing
    if (this.collapse >= 0 && s >= LIP && s < GAP0) return LIP_H * (s - LIP) / SLAB;
    if (s >= GAP0 && s < GAP1 && this.collapse >= 0) {
      const i = this.wagonAt(s); if (i >= 0 && Math.abs(x) < 5.7) { const u = s - this.tr.s - i * PITCH; return DECK + (PLAN[i] === 'J' && u > HOP0 && u < HOP1 ? HOP_H * ((u - HOP0) / (HOP1 - HOP0)) ** 1.4 : 0); }
      return this.slabFallen(s) ? -Infinity : 0; }
    const r = this.track.fork(s), c = r?.jump && s > r.jump.s && s < r.jump.s + JUMP.L ? r.c(s) : 1e9; if (Math.abs(x - c) < JUMP.W + .2) return JUMP.H * ((s - r.jump.s) / JUMP.L) ** 1.4;
    const j = Math.abs(x) < JUMP.W + .2 && this.jumpAt(s); return j ? JUMP.H * ((s - j.s) / JUMP.L) ** 1.4 : 0; }

  step(dt, inp) { // inp: { steer -1..1 (right +), brake, nitro }
    this.t += dt; if (this.state === 'grid') { const c = this.count; this.count -= dt; if (Math.ceil(c - .6) !== Math.ceil(this.count - .6) && this.count > .6) this.emit('count', { n: Math.ceil(this.count - .6) }); if (this.count <= 0) { this.state = 'race'; this.t = 0; this.emit('go'); } return; }
    if (this.state === 'done') inp = { steer: clamp(-this.p.x * .1 - this.p.phi * 2, -1, 1), brake: this.p.v > 30, nitro: false };
    this.stepWorld(dt); this.stepPlayer(dt, inp); this.stepTraps(dt); this.stepAI(dt); this.stepTraffic(dt); this.contacts(dt);
    if (this.state === 'race' && this.p.s >= LEN) { this.state = 'done'; this.time = this.t; this.finalPlace = this.place(); this.emit('finish', { place: this.finalPlace, time: this.t }); }
  }
  place() { return 1 + this.ai.filter(a => a.s > this.p.s).length; }

  stepWorld(dt) { const p = this.p, tr = this.tr;
    if (this.collapse < 0 && p.s > TRIGGER) { this.collapse = 0; this.emit('collapse'); }
    if (this.collapse >= 0) { this.collapse += dt; const n = (GAP1 - GAP0) / SLAB; // the near slabs wait for the player so the blasts happen in view, and the deck never under a rival still racing across it
      const runner = Math.min(Infinity, ...this.ai.filter(a => a.mode === 'road' && a.s > GAP0 - 5 && a.s < GAP1).map(a => a.s));
      for (let i = 0; i < n; i++) if (this.slabs[i] === undefined && (i < 14 ? p.s > GAP0 - 330 + (i * 5 % 14) * 20 : this.collapse > .5 + (i * 37 % 65) * .085) && GAP0 + (i + 1) * SLAB < runner - 8) { this.slabs[i] = this.t; this.emit('slab', { i }); } }
    // before the jump the train is steered so its tail is under the player exactly when they land
    if (p.air && p.where === 'road' && p.s > LIP && p.s < GAP1) { const left = (p.vy + Math.sqrt(Math.max(0, p.vy * p.vy + 2 * G * (p.y - DECK)))) / G; tr.s += TRAIN_V * dt + (p.s + p.v * left - tr.s - TRAIN_V * left - PITCH * LAND) * Math.min(1, dt * 6); } // in the air: close the last few metres, so the landing never misses
    else if (p.s < GAP0 && p.where === 'road') { const v = Math.max(p.v, 30), vy = v * LIP_H / SLAB, fall = (vy + Math.sqrt(vy * vy + 2 * G * (LIP_H - DECK))) / G, want = GAP0 + v * fall - PITCH * LAND - TRAIN_V * ((GAP0 - p.s) / v + fall);
      if (p.s < GAP0 - 950 || Math.abs(want - tr.s) > 500) tr.s = want; else tr.s += (TRAIN_V + clamp((want - tr.s) * 2.5, -45, 70)) * dt; tr.on = p.s > GAP0 - 950; }
    else tr.s += tr.v * dt;
    const front = tr.s + (WAGONS - 1) * PITCH; if (p.where === 'train' && !p.air && p.wreck <= 0 && tr.gate === null && (front - p.s < 96 || front > GAP1 - 170)) { tr.gate = front + NOSE + 40; this.emit('gate'); } if (tr.s > GAP1 + 850) tr.on = false;
    if (p.where === 'train') for (let i = 0; i < WAGONS; i++) if (PLAN[i] === 'X' && tr.alive[i] && tr.s + i * PITCH - p.s < BLAST) { tr.alive[i] = false; tr.drop[i] = this.t; this.emit('wagon', { i, s: tr.s + i * PITCH, ahead: true }); }
    while (tr.next < WAGONS && !tr.alive[tr.next]) tr.next++; tr.timer -= dt; if (tr.timer <= 0 && tr.next < WAGONS - 3 && tr.gate === null) { tr.alive[tr.next] = false; tr.drop[tr.next] = this.t; this.emit('wagon', { i: tr.next, s: tr.s + tr.next * PITCH }); tr.next++; tr.timer = 1.55; }
  }

  crash(why) { const p = this.p; if (p.wreck > 0) return; p.wreck = why === 'fall' ? 1.2 : WRECK; p.why = why; p.boost = false; p.nl = 0; p.zone = p.trick = null; p.drift = 0; this.bank(true); this.emit('wreck', { why }); }
  respawn() { const p = this.p, tr = this.tr, way = p.why === 'traffic' && p.where === 'road' ? p.route : null, x1 = p.x; Object.assign(p, { y: 0, vy: 0, phi: 0, st: 0, sx: 0, slip: 0, spin: 0, air: false, route: null, ang: 0, safe: 1.6, x: 1.9, v: Math.max(p.v, 8) }); const x0 = this.lastX ?? 1.9;
    if (p.why === 'fall' || p.why === 'late') { if (p.where === 'train') { tr.s = GAP1 - 800 - (WAGONS - 1) * PITCH; tr.gate = null; for (let i = 0; i < WAGONS; i++) tr.alive[i] = i > 1; tr.box.fill(null); tr.next = 2; tr.timer = 4; p.s = tr.s + 3 * PITCH - 8; p.x = 0; p.y = DECK; p.v = TRAIN_V + 12; }
      else { p.s = GAP0 - 430; p.where = 'road'; p.v = 58; p.x = 0; tr.alive.fill(true); tr.box.fill(null); tr.gate = null; tr.next = 0; tr.timer = 1e9; } }
    if (way) { p.route = way; p.x = x1; } // a crash on a shortcut does not lose the shortcut
    else if (p.where === 'road') { const free = LANES.filter(l => !this.ai.some(a => a.mode === 'road' && Math.abs(a.s - p.s) < 14 && Math.abs(a.x - l) < 2.4)); if (free.length && p.why !== 'fall') p.x = free.reduce((a, b) => Math.abs(b - x0) < Math.abs(a - x0) ? b : a); for (const c of this.traffic) if (!c.dead && c.s > p.s - 30 && c.s < p.s + 190) this.spawn(c, p.s + AHEAD + this.R() * 480); } // an empty road, so nobody has to be a ghost
    this.emit('respawn', { soft: p.why === 'traffic' && Math.abs(p.x - x0) < 9 }); }

  // the challenges of each map
  stepTraps(dt) { const p = this.p, road = p.where === 'road' && p.wreck <= 0 && this.state === 'race'; p.snow = 0;
    if (road) for (const z of this.track.zones) if (p.s > z.a - 170 && p.s < z.a && this.toldZ !== z) { this.toldZ = z; this.chain = 0; this.emit('zone', { kind: z.kind }); }
    for (const q of this.traps) { const d = q.s - p.s, was = q.d ?? d; q.d = d; if (d > 420 || d < -60) continue; const over = was > 0 && d <= 0 && was - d < 12 && road, low = p.y < 1.8;
      if (q.kind === 'rock') { if (q.t === undefined && road && d > 0 && d < Math.max(p.v, 30) * ROCK_T) { q.t = 0; q.v = (q.x + 14) / (d / Math.max(p.v, 30)); this.emit('rock', { s: q.s }); } // it reaches its lane just as you get there
        if (q.t === undefined || q.gone) continue; q.t += dt; q.at = -14 + q.v * q.t; q.y = q.t < .5 ? 7 * (1 - (q.t / .5) ** 2) : Math.abs(Math.sin((q.t - .5) * 4.2)) * 1.5 * Math.exp(-(q.t - .5) * .7); if (q.at > 15) { q.gone = true; continue; }
        const rival = this.ai.find(a => a.mode === 'road' && !a.route && Math.abs(a.s - q.s) < 3.2 && Math.abs(a.x - q.at) < 2.1), mine = road && low && q.y < 1.6 && d < 3.4 && d > -3 && Math.abs(q.at - p.x) < 2.15; if (!mine && !rival) continue;
        q.gone = true; if (mine) { if (p.boost) p.nitro = clamp(p.nitro + .08, 0, 1); else { p.v *= .5; this.bank(true); p.drift = 0; } } this.emit('rockhit', { s: q.s, x: q.at, y: q.y, mine, boost: p.boost }); }
      else if (q.kind === 'slide') { if (q.t === undefined && road && d > 0 && d < Math.max(p.v, 30) * 2.6) { q.t = 0; this.emit('slide', { s: q.s, side: q.side }); } if (q.t !== undefined) { q.t += dt; q.u = 1 - Math.exp(-Math.max(0, q.t - .2) * 2.6); if (road && p.y < .8 && Math.abs(d) < 9 && p.x * q.side > 9 - 10.2 * q.u) { p.snow = 1; p.v *= Math.exp(-(p.boost ? .35 : 1.5) * dt); } } }
      else if (q.kind === 'torii') { if (!over) continue; if (Math.abs(p.x - q.x) < 2.2 && p.y < 3) { q.got = true; this.chain = q.i && this.chain ? this.chain + 1 : 1; p.nitro = clamp(p.nitro + .05 + .012 * this.chain, 0, 1); p.v += 1.6; const all = this.chain === q.n; if (all) { p.nitro = 1; p.nl = 4; p.boost = true; p.zone = null; } this.emit('torii', { n: this.chain, all }); } else this.chain = 0; }
      else if (q.kind === 'door') { if (!over || !low) continue; if (Math.abs(p.x - door(q, this.t)) < DOOR - .55) { q.got = true; p.nitro = clamp(p.nitro + .1, 0, 1); this.emit('thread'); } else { q.zap = this.t; p.v *= .62; p.nl = 0; p.zone = null; this.bank(true); this.emit('zap', { s: q.s }); } }
      else if (over && Math.abs(p.x - q.x) < 2 && low) { p.v = Math.min(p.v + 14, 104); p.nitro = clamp(p.nitro + .06, 0, 1); this.emit('strip'); } } }

  stepPlayer(dt, inp) { const p = this.p, tr = this.tr, ice = !p.air && p.where === 'road' && this.track.iceAt(p.s, p.x), g = this.grip * (ice ? .7 : 1), pad = this.collapse >= 0 && p.where === 'road' && p.s > PAD && p.s < GAP0; if (ice && !p.ice) this.emit('ice'); p.ice = ice;
    if (p.wreck > 0) { p.wreck -= dt; if (p.why === 'fall') { p.vy -= G * dt; p.y += p.vy * dt; p.v *= Math.exp(-1.2 * dt); p.s += p.v * dt; } else { p.v *= Math.exp(-1.6 * dt); p.spin += p.v * .12 * dt * (p.x > 0 ? -1 : 1); if (p.where === 'train') p.s += (tr.v - p.v) * dt; this.go(p, p.v * dt); if (p.where === 'road' && this.collapse >= 0 && p.s < GAP0 + 30) p.s = Math.min(p.s, LIP - 3); p.x = this.fit(p, p.x + Math.sin(p.phi) * p.v * dt); } if (p.wreck <= 0) { this.lastX = p.x; this.respawn(); } return; }
    if (p.where === 'warp') { p.warp += dt / WARP; const u = Math.min(1, p.warp); p.s = lerp(tr.gate, OUT, u); p.x += (0 - p.x) * Math.min(1, 3 * dt); p.y = lerp(DECK, 0, u); p.phi *= Math.exp(-6 * dt); p.st *= Math.exp(-6 * dt); p.slip *= Math.exp(-6 * dt); p.v += (86 - p.v) * Math.min(1, 3 * dt); if (u >= 1) { p.where = 'road'; p.air = false; p.y = p.vy = 0; p.nitro = 1; p.held = inp.nitro; p.safe = Math.max(p.safe, .5); this.emit('escaped'); } return; }
    p.safe = Math.max(0, p.safe - dt); const stunt = !p.air && p.where === 'road' && this.track.stunt(p.s, p.x), onTrain = p.where === 'train';
    // nitro
    const tap = inp.nitro && !p.held; p.held = inp.nitro; if (this.state !== 'race' || p.nitro <= 0 || p.brake && p.boost && !tap) { p.nl = 0; p.zone = null; }
    if (tap && this.state === 'race') { if (!p.nl) { if (p.nitro > .08) { p.nl = 1; p.zone = [p.nitro * .42, p.nitro * .66]; this.emit('nitro', { level: 1 }); } }
      else if (p.nl === 1) { const hit = p.nitro > p.zone[0] && p.nitro < p.zone[1]; p.nl = hit ? 4 : 2; p.zone = null; if (hit) this.stats.perfect++; this.emit('nitro', { level: p.nl }); } else if (p.nl === 2) { p.nl = 3; this.emit('nitro', { level: 3 }); } }
    p.boost = p.nl > 0; if (p.boost) p.nitro = clamp(p.nitro - dt / NITRO[p.nl][1] * this.k.burn, 0, 1);
    // speed: the throttle is always down, braking and drifting trim it
    let top = (p.boost ? NITRO[p.nl][0] : TOP) * (p.drift ? 1 - .17 * Math.abs(p.slip) : 1) * this.k.top; if (onTrain) top = tr.v + (p.boost ? 44 : 31) * this.k.top; if (this.state === 'done') top = 34;
    p.brake = false; if (!p.air) { if ((inp.brake || inp.drift) && !p.drift && Math.abs(inp.steer) > .25 && p.v > 28 && !onTrain) { const d = Math.sign(inp.steer); p.rate += d * (inp.brake ? 1.9 : 1.5); this.slide(d); } // the weight goes forward and the back steps out
      if (pad && p.v < PAD_V) p.v += (PAD_V + 4 - p.v) * Math.min(1, 4 * dt); if (inp.brake && !p.drift && !pad) { p.brake = true; p.v = Math.max(onTrain ? tr.v - 14 : 6, p.v - 30 * dt); } else p.v += clamp((top - p.v) * (p.boost ? 1.25 : .5), -22, p.boost ? 34 : 17) * dt; }
    if (p.safe > 0 && !p.air && p.where === 'road' && p.v < 46) p.v += 45 * dt; // back up to speed after a crash
    if (stunt && p.v < 64) p.v += (68 - p.v) * Math.min(1, 4 * dt); // nobody falls off a loop
    // a slide: the angle swings like a weight on a spring. Steering in opens it up, the brake more so, steering against it catches it
    p.grip += ((p.drift ? .4 : 1) - p.grip) * Math.min(1, dt * (p.drift ? 7 : 2.4)); let angle = p.slip * p.drift;
    if (p.drift) { const w = inp.steer * p.drift, aim = Math.max(.02, .3 + .3 * w) + (inp.brake ? .14 : 0); p.rate += ((aim * p.drift - p.slip) * 22 - p.rate * 7) * dt; p.slip = clamp(p.slip + p.rate * dt, -.95, .95); angle = p.slip * p.drift;
      p.hold = Math.abs(w) > .15 ? 0 : p.hold + dt; p.driftT += dt; p.run += p.v * dt; this.stats.drift += p.v * dt; const pts = p.v * dt * (.6 + 2.4 * clamp(angle, 0, .7)) * p.combo; p.pts += pts; this.stats.score += pts; p.nitro = clamp(p.nitro + dt * (.10 + .05 * p.combo) * this.k.fill, 0, 1);
      if (w < -.5 && angle < .12) this.slide(-p.drift); // swung through straight with the wheel still over: on to the other side
      else if (p.hold > .3 || p.v < 22 || p.air) p.drift = 0; }
    else { p.gap += dt; if (p.pts > 0 && p.gap > 2) this.bank(); }
    if (p.trick) p.trick.t += dt;
    if (p.air && this.state === 'race') { this.stats.air += dt; p.nitro = clamp(p.nitro + dt * .2 * this.k.fill, 0, 1); }
    // steering
    { const q = Math.min(1, dt * (p.drift ? 10 : 15) * lerp(1, g, .7)); p.sx += (inp.steer - p.sx) * q; p.st += (p.sx - p.st) * q; } // two steps, so a key press turns the wheel along a curve and not with a jerk
    const k = p.route ? p.route.curv(p.s) * .5 : this.track.curv(p.s), turn = lerp(1.25, .60, clamp(p.v / TOP, 0, 1)) * (p.air ? .55 : 1) * this.k.turn;
    if (onTrain) p.phi += (p.st * .24 - p.phi) * Math.min(1, dt * 7); else if (p.drift) p.phi += ((p.st * 7 + p.drift * angle * 6) * this.k.turn / Math.max(p.v, 25) - p.phi) * Math.min(1, dt * 4 * lerp(1, g, .5)) + k * p.v * .4 * dt; // a slide crosses the road at a speed you choose with the wheel, it does not wind up
    else p.phi += (p.st * lerp(.8, 1, p.grip) * turn + k * p.v * (p.air ? 0 : .5) - p.phi * lerp(2.6, .55, Math.min(1, Math.abs(p.st) * 2)) * lerp(1, g, .6)) * dt;
    p.phi = clamp(p.phi, -.55, .55); if (!p.drift) { p.rate = 0; p.slip += (p.st * (.05 + Math.max(0, 1 - g) * .28) - p.slip) * Math.min(1, dt * lerp(2.5, 6, p.grip)); } // the tyres take a moment to bite again
    { const r = !onTrain && this.track.routes.find(r => p.s > r.a - 170 && p.s < r.a); if (r && this.told !== r) { this.told = r; this.emit('fork', { side: r.side, loop: !!r.loop }); } }
    { const q = stunt || null; if (q !== p.on) { p.on = q; if (q) { p.nitro = clamp(p.nitro + (q.loop ? .5 : .25), 0, 1); this.stats[q.loop ? 'loops' : 'twists']++; this.emit('stunt', { loop: !!q.loop }); } } }
    this.go(p, p.v * Math.cos(p.phi) * dt); const [lo, hi] = onTrain || p.s > GAP0 && p.s < GAP1 && this.collapse >= 0 ? [-DECK_EDGE, DECK_EDGE] : this.lim(p), dx = Math.sin(p.phi) * (onTrain ? 48 : p.v) * dt, out = Math.sign(dx), room = Math.max(0, out > 0 ? hi - p.x : p.x - lo), most = room * (p.air ? 3.2 : 9) * dt; p.x += clamp(dx, -most, most); this.stats.top = Math.max(this.stats.top, p.v); // the edge is a cushion: the closer, the slower a car can still drift out
    if (p.route && !p.air && !p.drift && Math.abs(inp.steer) < .12) p.x += clamp(this.mid(p) - p.x, -2.6, 2.6) * 3.2 * dt; // hands off the wheel: a shortcut leads you to its ramp
    // guard rails
    p.x += clamp(clamp(p.x, lo, hi) - p.x, -25 * dt, 25 * dt); p.touch = Math.max(0, (p.touch || 0) - dt);
    if (room < .3 && Math.abs(dx) > most) { const hit = Math.abs(Math.sin(p.phi)); p.phi *= Math.exp(-7 * dt); if (!p.air) { if (!onTrain) p.v *= 1 - .35 * dt; p.scrape = .12; if (!p.touch && hit > .1) { this.emit('scrape', { hard: hit, side: out }); this.bank(true); p.drift = 0; if (!onTrain) p.v *= 1 - Math.min(.22, hit * .75); } p.touch = .35; } }
    p.scrape = Math.max(0, (p.scrape || 0) - dt);
    // a ramp is a wedge: cars beside it are eased past, not lifted
    const jr = !p.air && p.where === 'road' && this.ramp(p, 28); if (jr) { const u = p.s - jr.s, w = JUMP.W + .85, m = this.mid(p), q = p.x - m, ax = Math.abs(q), low = u > 0 && p.y < this.ground(p.s, m) - .6; if (low && ax < w) p.x = m + Math.sign(q || 1) * w; else if (ax > JUMP.W && ax < w && p.y < .1) p.x += Math.sign(q) * 5 * dt; }
    // vertical
    const h = this.ground(p.s, p.x);
    if (p.air && p.where === 'road' && this.collapse >= 0 && p.s > LIP - 5 && p.s < GAP1 + 60) { p.x += (clamp(p.x, -2.8, 2.8) - p.x) * Math.min(1, 7 * dt); p.phi *= Math.exp(-6 * dt); } // mid-air help towards the train
    if (p.air) { p.vy -= (p.g || G) * dt; p.y += p.vy * dt; if (p.y <= h && p.y > h - 2.5 && p.vy < 0) { p.air = false; p.y = h; const hard = -p.vy; p.vy = 0; p.g = 0; this.emit('land', { hard, train: h < -1 }); if (p.trick) { const q = p.trick; p.trick = null; p.safe = Math.max(p.safe, .5); if (q.n) { this.stats.tricks += q.n; p.nitro = clamp(p.nitro + .25 * q.n, 0, 1); this.emit('trick', q); } }
        if (h < -1) { if (p.where !== 'train') { p.where = 'train'; tr.next = 0; tr.timer = 3.4; this.emit('aboard'); } } }
      if (p.y < DECK - 9) this.crash('fall'); }
    else if (h === -Infinity || h < p.y - .6) { const flat = p.drift, j = p.where === 'road' && this.ramp(p, 0, 6), off = j && p.s > j.s + JUMP.L - .5; p.air = true; p.drift = 0;
      if (j) { p.vy = off ? Math.max(8.5, p.v * .165) : 0; if (off) { p.g = 17; const T = (p.vy + Math.sqrt(p.vy * p.vy + 2 * p.g * p.y)) / p.g; p.trick = { kind: flat ? 'spin' : j.roll ? 'roll' : 'jump', dir: flat || j.roll || 1, n: flat || j.roll ? Math.max(1, Math.floor(T / .8)) : 0, T, t: 0 }; this.emit('jump', p.trick); } }
      else if (p.where === 'road' && p.s < GAP0 + 30) { p.vy = p.v * LIP_H / SLAB; this.emit('leap'); } else if (onTrain) { const i = Math.round((p.s - tr.s) / PITCH), u = p.s - tr.s - i * PITCH; // off a ramp on the train: just enough height to come down on the far wagon, however fast
        if (PLAN[i] === 'J' && u > HOP1 - 1.5) { p.v = Math.max(p.v, tr.v + 22); const T = ((far(i) - i) * PITCH - 6 - u) / (p.v - tr.v); p.g = Math.min(20, 46 / (T * T)); p.vy = p.g * T / 2 - (p.y - DECK) / T; p.trick = { kind: 'roll', dir: p.x > 0 ? -1 : 1, n: far(i) - i - 1, T, t: 0 }; this.emit('hop', { far: tr.s + far(i) * PITCH }); } else p.vy = 0; }
      else p.vy = 0; }
    else p.y = h;
    if (p.where === 'train' && p.wreck <= 0 && tr.gate !== null && p.s >= tr.gate) { Object.assign(p, { where: 'warp', warp: 0, s: tr.gate, air: false, vy: 0, drift: 0, pts: 0, nl: 0, boost: false, zone: null }); this.emit('warp'); return; }
    if (p.where === 'train' && !p.air) {
      { const f = tr.s + (WAGONS - 1) * PITCH + 9; if (tr.gate === null && p.s > f) { p.s = f; p.v = Math.min(p.v, tr.v); } } const i = this.wagonAt(p.s), bx = i < 0 ? null : this.boxX(i); if (bx !== null) { const du = p.s - tr.s - i * PITCH, sd = Math.sign(p.x - bx) || 1; if (Math.abs(p.x - bx) < BOX_W && Math.abs(du) < BOX_L) {
        if (du < -BOX_NOSE || Math.abs(bx + sd * BOX_W) > DECK_EDGE) { this.smash(i, p); if (!p.boost) { p.v = tr.v + (p.v - tr.v) * .35; this.bank(true); } } // hit square on: it costs speed, unless the nitro is lit
        else { p.x = bx + sd * BOX_W; if (p.phi * sd < 0) p.phi *= -.2; p.scrape = .12; } } } }
    for (const q of this.pick) if (!q.got && Math.abs(q.s - p.s) < 3 && Math.abs(q.x - p.x) < 1.9 && p.y < 1.5) { q.got = true; p.nitro = clamp(p.nitro + .3, 0, 1); this.emit('pickup'); }
  }

  stepAI(dt) { const p = this.p, tr = this.tr, R = this.R;
    for (const a of this.ai) {
      if (a.wreck > 0 && a.mode === 'road') { a.wreck -= dt; a.v *= Math.exp(-1.5 * dt); a.spin += a.v * .11 * dt; this.go(a, a.v * dt); a.x = this.fit(a, a.x, 1); a.y = Math.max(0, a.y - 12 * dt); a.fly = null; if (a.wreck <= 0) { a.spin = 0; a.v = 35; } continue; }
      if (a.mode === 'road') { const gap = p.s - a.s, near = this.collapse < 0 && p.s > GAP0 - 1500 ? Math.max(.06, this.lv[6]) : this.lv[6]; let want = a.base + this.lv[0] + clamp(gap * near, this.lv[1], this.lv[2]) - Math.min(.009, Math.abs(this.track.curv(a.s))) * 420 * this.lv[3]; if (this.track.stunt(a.s, a.x)) { want = Math.max(want, 64); a.v = Math.max(a.v, 50); } a.boost = gap > 60 || want > 74;
        if (this.state === 'done') want = 60; a.think -= dt; let block = null; for (const o of this.traffic) if (!o.dead && !o.fly && Math.abs(o.x - a.lane) < 2.2 && o.s > a.s && o.s - a.s < (o.dir < 0 ? 95 : 48)) block = o;
        if (block && a.think < 0) { a.think = .5; const free = LANES.filter(l => !this.traffic.some(o => !o.dead && !o.fly && Math.abs(o.x - l) < 2.2 && o.s > a.s - 8 && o.s - a.s < 70)); if (free.length) a.lane = free.sort((l, m) => Math.abs(l - a.x) - Math.abs(m - a.x))[0]; } else if (a.think < -2.5) { a.think = R() * 2; a.lane = LANES[clamp(LANES.indexOf(a.lane) + (R() < .5 ? -1 : 1), 0, 3)]; }
        if (block && block.dir > 0 && Math.abs(block.x - a.x) < 2 && block.s - a.s < 14) want = Math.min(want, block.v);
        for (const o of this.ai) if (o !== a && o.mode === 'road' && Math.abs(o.x - a.x) < 1.9 && o.s > a.s && o.s - a.s < 9) want = Math.min(want, o.v - 2);
        a.v += clamp((want - a.v) * .8, -20, 15) * dt; { const r = this.track.routes.find(r => a.s > r.a - 80 && a.s < r.a); if (r && a.saw !== r) { a.saw = r; a.way = R() < this.lv[4] ? r : null; a.off = R() < .5 ? -3.1 : 3.1; } if (a.way && (a.s > a.way.b || (a.s > a.way.g0 && a.s < a.way.g1 && !a.route))) { a.way = null; a.lane = LANES.reduce((m, l) => Math.abs(l - a.x) < Math.abs(m - a.x) ? l : m); } } // some take the shortcut
        const cut = a.way && a.s > a.way.a, j = !cut && this.jumpAt(a.s, 130); if (j && a.jr !== j) { a.jr = j; a.up = R() < .45 && !this.ai.some(o => o !== a && o.up && Math.abs(o.s - a.s) < 25); } if (a.up && !this.jumpAt(a.s, 130, 1)) a.up = false; // some rivals take the ramp
        const dx = clamp((a.y > 0 ? 0 : (cut ? a.way.c(a.s) + a.off : a.up ? 0 : this.dodge(a.lane, a.s)) - a.x) * 1.6, -9, 9); a.x += dx * dt; a.phi = dx / Math.max(20, a.v); this.go(a, a.v * dt); a.x = this.fit(a, a.x); if (!a.route && cut) a.phi += Math.atan(a.way.c(a.s + 1) - a.way.c(a.s));
        if (a.up || a.y > 0) { const g = this.jumpAt(a.s) && Math.abs(a.x) < JUMP.W ? this.ground(a.s, a.x) : 0; if (a.y > g + .05 || a.fly) { if (!a.fly) { a.fly = { t: 0, dir: a.jr.roll }; a.vy = Math.max(8.5, a.v * .165); a.fly.T = (a.vy + Math.sqrt(a.vy * a.vy + 34 * a.y)) / 17; } a.fly.t += dt; a.vy -= 17 * dt; a.y = Math.max(0, a.y + a.vy * dt); if (a.y === 0) a.fly = null; } else a.y = g; }
        if (this.collapse > 0 && a.s >= GAP0 && a.s < GAP1 && this.slabFallen(a.s)) this.hopOn(a); if (!a.finish && a.s > LEN) a.finish = this.t; }
      else if (a.mode === 'hop') { a.u = Math.min(1, a.u + dt / a.T); if (p.where === 'train') { const g = tr.s + a.tu - p.s; a.push += ((g > -13 && g < 7 ? g < 0 ? -45 : 45 : 0) - a.push) * Math.min(1, 7 * dt); a.tu += a.push * dt; } /* never comes down on the player */
        // one smooth curve that leaves at the speed it was driving and arrives at the speed it will drive on the train
        const u = a.u, w = 1 - u, end = tr.s + a.tu + tr.v * a.T * w, y0 = a.y; a.s = a.from.s * w * w * (1 + 2 * u) + a.T * a.from.v * u * w * w + end * u * u * (3 - 2 * u) - a.T * (tr.v + 9) * u * u * w; a.x = lerp(a.from.x, a.tx, u * u * (3 - 2 * u)); a.phi = (a.tx - a.from.x) * 6 * u * w / a.T / 60; a.y = a.from.y * w * w * (1 + 2 * u) + a.T * a.from.vy * u * w * w + DECK * u * u * (3 - 2 * u) + a.T * 13 * u * u * w; a.pitch = clamp((a.y - y0) / dt / 60, -.3, .3) * .8; if (u >= 1) { a.pitch = 0; a.mode = 'train'; a.y = DECK; a.rv = 9; a.v = tr.v + 9; this.emit('rland', { i: a.slot }); } }
      else if (a.mode === 'train') { // drives up the wagons past the containers, timed to reach the front about when the player does
        const end = (WAGONS - 1) * PITCH + 7, left = end - a.tu, mine = Math.max(8, end + tr.s - p.s) / Math.max(12, p.v - tr.v); a.tx = this.clear(a.tu, a.x, Math.max(8, a.rv || 9)); const to = a.tx;
        let rv = tr.gate !== null ? 36 : p.where === 'train' ? clamp(left / mine * this.lv[5], 7, 38) : 9; for (const o of [...this.ai, p]) if (o !== a && (o === p ? p.where === 'train' : o.mode === 'train') && o.s > a.s && o.s - a.s < (o === p ? 11 : 8) && Math.abs(o.x - a.x) < 2.6) rv = Math.min(rv, o.v - tr.v - (o === p ? 6 : 1 + Math.max(0, 7 - o.s + a.s) * 1.6)); /* the camera needs the room behind the player */ a.rv = (a.rv ?? 9) + clamp(rv - (a.rv ?? 9), -30 * dt, 16 * dt); a.tu += a.rv * dt; if (tr.gate === null) a.tu = Math.min(a.tu, end); a.v = tr.v + a.rv;
        let dx = clamp((to - a.x) * 2.4, -8, 8); if (this.ai.some(o => o !== a && o.mode === 'train' && Math.abs(o.s - a.s) < 5.4 && Math.abs(o.x - a.x) < 2.5 && (o.x - a.x) * dx > 0)) dx = 0; /* never into a car alongside */ a.x += dx * dt; a.phi = dx / 45; a.s = tr.s + a.tu; a.y = DECK + this.hopY(a.tu); { const i = this.wagonAt(a.s), b = i < 0 ? null : this.boxX(i); if (b !== null && Math.abs(a.x - b) < BOX_W && Math.abs(a.tu - i * PITCH) < BOX_L) { const sd = Math.sign(a.x - b) || 1; if (a.tu - i * PITCH < -BOX_NOSE || Math.abs(b + sd * BOX_W) > DECK_EDGE) this.smash(i, a); else a.x = b + sd * BOX_W; } } if (tr.gate !== null && a.s > tr.gate) { a.mode = 'warp'; a.hidden = true; a.u = 0; a.s = OUT; } }
      else if (a.mode === 'warp') { a.u += dt / WARP; const l = LANES[(a.slot * 2 + 1) % 4], o = q => q !== a && (q === p ? p.where !== 'train' : q.mode === 'road') && Math.abs(q.s - OUT) < 9 && Math.abs(q.x - l) < 3; if (a.u >= 1 && !this.ai.some(o) && !o(p)) Object.assign(a, { mode: 'road', hidden: false, s: OUT, x: l, lane: l, y: 0, phi: 0, v: 76, up: false, fly: null }); }
      else if (a.mode === 'detour') { a.s += 53 * dt; if (a.s > GAP1 + 25) { a.mode = 'road'; a.hidden = false; a.y = 0; a.v = 60; } } } }
  hopOn(a) { const tr = this.tr, lip = a.s < GAP0 + 4, u = a.s + 45 - tr.s, n = [3, 7, 12].reduce((m, k) => Math.abs(k * PITCH - u) < Math.abs(m * PITCH - u) ? k : m), tu = [0, -8, 8, -16, 16].map(k => n * PITCH + (a.slot % 3 - 1) * 5 + k).find(t => !this.ai.some(o => o !== a && (o.mode === 'hop' || o.mode === 'train') && Math.abs(o.tu - t) < 7)) ?? n * PITCH, d = tr.s + tu - a.s; /* no two land on the same spot */ /* wagons with nothing on them */ if (d > -12 && d < 400 && tr.gate === null) { Object.assign(a, { mode: 'hop', tu, tx: a.slot % 2 ? 2.6 : -2.6, u: 0, push: 0, from: { s: a.s, x: a.x, v: a.v, y: lip ? this.ground(GAP0 - .1, a.x) : 0, vy: lip ? clamp((this.ground(GAP0 - .1, a.x) - this.ground(GAP0 - 2.1, a.x)) / 2 * a.v, 6, 22) : 8 }, y: lip ? this.ground(GAP0 - .1, a.x) : 0, T: clamp(d / Math.max(4, (a.v + tr.v + 9) / 2 - tr.v), 1.5, 3.2) }); } else { a.mode = 'detour'; a.hidden = true; } }

  stepTraffic(dt) { const p = this.p;
    for (const c of this.traffic) { if (c.dead) { if (p.s < GAP0 - 1900 || (p.s > GAP1 - 200 && p.s < LEN - 900)) this.spawn(c, p.s + AHEAD + this.R() * 400); continue; }
      if (c.fly) { c.fly += dt; c.vy -= G * dt; c.y += c.vy * dt; c.s += c.v * dt; c.x += c.vx * dt; c.spin += dt * 5; if (c.y < 0 && c.vy < 0 && Math.abs(c.x) < 9 && !c.sunk) { c.y = 0; c.vy *= -.35; } if (c.fly > 2.6) this.spawn(c, p.s + AHEAD + this.R() * 400); continue; }
      let v = c.v * (this.wall(c, c.s) ? .7 : 1); const near = this.collapse >= 0 && c.dir > 0 && c.s < GAP0 - 60 && c.s > GAP0 - 900; // the bridge is out: pull onto the shoulder and stop
      if (near && (c.park || c.s + c.v * c.v / 16 < GAP0 - 70)) { c.park = true; v = Math.min(v, Math.sqrt(Math.max(0, 16 * (GAP0 - 70 - c.s - (c.slot ?? 0)))), Math.max(0, c.now - 8 * dt)); const to = Math.sign(c.x) * 6.7; c.x += clamp(to - c.x, -2.2 * dt, 2.2 * dt); }
      else if (!c.park) { const to = this.dodge(c.lx, c.s); if (this.jumpAt(c.s, 90, 40)) c.x += clamp(to - c.x, -3 * dt, 3 * dt); }
      for (const o of this.traffic) if (o !== c && !o.dead && !o.fly && o.dir === c.dir && Math.abs(o.x - c.x) < 2 && (o.s - c.s) * c.dir > 0 && (o.s - c.s) * c.dir < 18) v = Math.min(v, (o.now ?? o.v) - ((o.s - c.s) * c.dir < 9 ? 3 : 0)); c.now += clamp(v - c.now, -14 * dt, 6 * dt); v = c.now = Math.max(0, c.now); c.s += v * c.dir * dt / this.track.stretch(c.s);
      if (this.collapse >= 0 && c.s > GAP0 && c.s < GAP1 && this.slabFallen(c.s)) { c.fly = .01; c.vx = 0; c.vy = -2; c.sunk = true; continue; }
      if (c.s < p.s - 45 || c.s > p.s + 1400) { this.spawn(c, p.s + AHEAD + this.R() * 480); continue; }
      if (!c.near && p.wreck <= 0 && !p.air && p.v > 45 && Math.abs(c.s - p.s) < 3 && Math.abs(c.x - p.x) < 3.3) { c.near = true; this.stats.near++; p.nitro = clamp(p.nitro + .09 * this.k.fill, 0, 1); this.emit('near', { side: Math.sign(c.x - p.x) }); } } }

  // ---- contacts: every car is a solid box, turned by its slide angle ----
  box(o, yaw) { const [l, w] = SIZE[o.kind], c = Math.cos(yaw), n = Math.abs(Math.sin(yaw)); return [(l * c + w * n) / 2, (w * c + l * n) / 2]; }
  hit(a, ya, b, yb) { const roll = a === this.p && a.where === 'train' && a.trick; if (Math.abs((a.y || 0) - (b.y || 0)) > (roll ? 2.3 : 1.4)) return null; const [al, aw] = this.box(a, ya), [bl, bw] = this.box(b, yb), L = al + bl, W = aw + bw + (roll ? .5 : 0), /* a car rolling over needs more room */ ds = b.s - a.s, dx = b.x - a.x; return Math.abs(ds) < L && Math.abs(dx) < W ? { L, W, ds, dx } : null; }
  // start a slide to side d. Swapping sides within two seconds of a real slide raises the multiplier
  slide(d) { const p = this.p; if (p.gap > 2 && !p.drift) this.bank(); if (p.last === -d && p.run > 25 && p.combo < 3) { p.combo += .5; this.stats.combo = Math.max(this.stats.combo, p.combo); this.emit('link', { combo: p.combo }); } p.drift = d; p.last = d; p.hold = p.gap = p.run = 0; this.emit('drift'); }
  bank(broken = false) { const p = this.p; if (p.pts > 60) this.emit('drifted', { pts: Math.round(p.pts), broken }); p.pts = p.driftT = p.run = p.last = 0; p.combo = 1; }
  contacts(dt) { const p = this.p, train = p.where === 'train', side = dx => Math.sign(dx) || 1, yaw = o => clamp(Math.abs(o.phi || 0) + Math.abs(o.slip || 0), 0, .75) , solid = c => !c.dead && !c.fly;
    const aiYaw = a => a.wreck > 0 ? Math.abs(Math.sin(a.spin)) * .9 : Math.abs(a.phi);
    // rivals against traffic and each other
    for (const a of [...this.ai].sort((a, b) => b.s - a.s)) { // from the front, so a queue closes up without anyone being pushed into the next
      if (a.mode !== 'road' || a.hidden) continue;
      for (const c of this.traffic) { if (!solid(c)) continue; const h = this.hit(a, aiYaw(a), c, 0); if (!h) continue; const rel = a.v - (c.now ?? c.v) * c.dir;
        if (a.wreck > 0 || (c.dir < 0 && h.L - Math.abs(h.ds) < rel * dt + .6)) { this.knock(c, a); a.v *= .8; } else if (h.ds > 0 && h.L - h.ds < Math.max(0, rel) * dt + .5) { a.s = c.s - h.L; a.v = Math.min(a.v, c.v); } else { a.x = this.fit(a, c.x - side(h.dx) * h.W); if (Math.abs(a.x - c.x) < h.W - .01) { a.s = c.s - h.L; a.v = Math.min(a.v, c.v); } } }
      for (const b of this.ai) { if (b === a || b.mode !== 'road' || b.s < a.s) continue; const h = this.hit(a, aiYaw(a), b, aiYaw(b)); if (!h) continue; if (h.L - h.ds < h.W - Math.abs(h.dx)) { a.s = b.s - h.L; a.v = Math.min(a.v, Math.max(b.v, 12)); } else { const m = (h.W - Math.abs(h.dx)) / 2 * side(h.dx); a.x = this.fit(a, a.x - m); b.x = this.fit(b, b.x + m); if (Math.abs(b.x - a.x) < h.W - .05) { a.s = b.s - h.L; a.v = Math.min(a.v, Math.max(b.v, 12)); } } } }
    // the player against traffic
    if (p.wreck > 0 && p.why !== 'traffic') return; const wrecked = p.wreck > 0, py = Math.min(.75, wrecked ? Math.abs(Math.sin(p.spin)) : yaw(p)), edge = DECK_EDGE;
    if (!train) for (const c of this.traffic) { if (!solid(c)) continue; const h = this.hit(p, py, c, 0); if (!h) continue; const cv = (c.now ?? c.v) * c.dir, rel = p.v - cv, nose = h.ds > 0 && h.L - h.ds < Math.max(0, rel) * dt + .7;
      if (wrecked) { this.knock(c, p); continue; }
      if (p.air && p.trick && p.vy < 0) { this.knock(c, p); this.emit('smash'); } else if (p.boost && c.dir > 0 && nose) { p.s = c.s - h.L; this.knock(c, p); p.v *= .92; this.emit('smash'); }
      else if (nose && Math.abs(h.dx) < h.W * .78) { p.s = c.s - h.L; if (rel > 24 && p.safe <= 0) { this.knock(c, p); p.v *= .6; this.crash('traffic'); } else if (c.dir < 0) { this.knock(c, p); p.v *= .6; this.emit('bump'); } else { p.v = Math.min(p.v, cv - 1); this.emit('bump'); } }
      else if (h.ds < 0 && h.L + h.ds < .7) { c.s = p.s - h.L; c.near = true; }
      else { const sd = side(h.dx); const x = c.x - sd * h.W; p.x = this.fit(p, x); if (p.x !== x) c.x = p.x + sd * h.W; p.phi = -sd * .06; p.v *= nose ? .88 : 1 - .8 * dt; c.near = true; p.scrape = .15; if (p.drift) p.drift = 0; this.bank(true); this.emit('scrape', { hard: nose ? .3 : .1 }); } }
    // the player against rivals, on the road and on the train
    for (const a of this.ai) { if (train && a.mode === 'hop') { const h = this.hit(p, py, a, 0); if (h) { const g = side(h.ds) * h.L - h.ds; a.s += g; a.tu += g / Math.max(.5, a.u); } } if (a.hidden || a.mode === 'hop' || (train ? a.mode !== 'train' : a.mode !== 'road')) continue; const h = this.hit(p, py, a, aiYaw(a)); if (!h) continue; const sd = side(h.dx), rel = p.v - a.v, end = h.L - Math.abs(h.ds) < Math.abs(rel) * dt + .6;
      if (train) { const back = () => { a.s = p.s - h.L; a.tu = a.s - this.tr.s; a.rv = Math.min(a.rv ?? 9, p.v - this.tr.v); }; if (end && h.ds > 0) { if (p.v > a.v + 4) this.emit('bump'); a.s = p.s + h.L; a.tu = a.s - this.tr.s; a.rv = Math.max(a.rv ?? 9, p.v - this.tr.v + 1); if (!p.air) p.v -= 12 * dt; } /* shoved along: a rival in the way is no wall, and never spoils a jump */ else if (end) back(); else { const m = h.W - Math.abs(h.dx); a.x = clamp(a.x + sd * m, -edge, edge); p.x = clamp(a.x - sd * h.W, -edge, edge); if (Math.abs(p.x - a.x) < h.W - .01) back(); if (p.phi * sd > 0) p.phi *= -.2; } continue; }
      if (wrecked || a.wreck > 0) { if (end && h.ds > 0) { a.s = p.s + h.L; a.v = Math.max(a.v, p.v * 1.04); } else if (end) { a.s = p.s - h.L; a.v = Math.min(a.v, p.v * .9); } else { const x = p.x + sd * h.W; a.x = this.fit(a, x, 1); if (a.x !== x) p.x = a.x - sd * h.W; } if (!wrecked) { p.v *= 1 - .6 * dt; p.scrape = .12; } continue; }
      const push = Math.sin(p.phi) * p.v * sd; if (this.state === 'race' && ((p.boost && end && h.ds > 0) || (!end && push > 6.5))) { a.wreck = 2.4; if (end) { a.s = p.s + h.L; a.v = p.v * 1.06; } else a.x = this.fit(a, p.x + sd * h.W, 1); this.stats.takedowns++; p.nitro = clamp(p.nitro + .35, 0, 1); p.v *= .96; this.emit('takedown', { name: a.name }); continue; }
      if (end) { if (h.ds > 0) { p.s = a.s - h.L; a.v = Math.max(a.v, p.v + 1); p.v = Math.min(p.v, a.v - 2); } else { a.s = p.s - h.L; a.v = Math.min(a.v, p.v - 2); p.v += .6; } }
      else { const x = p.x + sd * h.W; a.x = this.fit(a, x); if (a.x !== x) p.x = a.x - sd * h.W; if (p.phi * sd > 0) p.phi *= -.2; p.scrape = .12; } this.emit('bump'); } }
  // thrown forward and outward, faster than whoever hit it, so nobody drives through the wreck
  knock(c, by) { c.fly = .01; c.vy = 8 + this.R() * 4; c.v = Math.max(20, by.v * 1.12); c.dir = 1; const out = c.x - by.x || c.x; c.vx = Math.sign(out || 1) * (7 + this.R() * 7); c.sunk = false; }
}
