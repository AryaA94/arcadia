// One run of the game. Retry = `new Sim(...)`, so nothing can leak between runs.
import {
  FOODS, HALF_WIDTH, SPAWN_Z, END_Z, Z_MIN, Z_MAX, GRAVITY, TUCK_SCALE, TUCK_TIME,
  Z_SPEED, STICK_Z, RETURN_END, RETURN_SPEED, rattleTime, returnWall,
  hits, scaleOutline, slice, area, DEAD_BELOW, extent, xRange, tuning, kindsFor, finaleFor, makeAttack,
} from './rules.js';

export const MAX_DT = 0.05;
export const GRAZE = 0.3;           // clearance that counts as a close call
export const MAX_COMBO = 12;
export const GARNISH_REACH = 0.45;
const DASH_GRACE = 0.18;
const COMBO_HOLD = 9, GARNISH_LIFE = 14;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Sim {
  constructor(foodId, { rng = Math.random, emit = () => {} } = {}) {
    this.food = FOODS[foodId]; this.rng = rng; this.emit = emit;
    this.time = 0; this.slow = 0; this.over = false;
    this.wave = 0; this.queue = []; this.wait = .6; this.groups = []; this.lastKind = null;
    this.stun = 0; this.score = 0; this.combo = 1; this.comboTime = 0;
    this.closeCalls = 0; this.parries = 0; this.garnish = null;
    this.player = {
      x: 0, y: 0, z: .4, vx: 0, vy: 0, vz: 0, grounded: true, jumpBuffer: 0,
      tuck: 0, cooldown: 0, dashX: 0, dashZ: 0, armed: 0, paid: false, invuln: 0,
      outline: this.food.outline, left: 1, cuts: [],      // cuts: outlines from before each slice, newest last
    };
  }

  get phase() {
    if (this.stun > 0) return 'Stunned';
    if (this.groups.some(g => g.fired && !g.resolved)) return 'Slashing';
    if (this.groups.some(g => g.t >= 0 && !g.fired)) return 'Winding up';
    return 'Waiting';
  }
  // Points multiplier for standing close to the chef: x1 at the back line, x2 at the front.
  get nerve() { return 1 + clamp((.4 - this.player.z) / (.4 - Z_MIN), 0, 1); }
  hitbox() {
    const p = this.player;
    return p.tuck > 0 ? scaleOutline(p.outline, TUCK_SCALE) : p.outline;
  }

  step(realDt, input) {
    if (this.over) return 0;
    realDt = clamp(realDt, 0, MAX_DT);
    this.slow = Math.max(0, this.slow - realDt);
    const dt = this.slow > 0 ? realDt * .15 : realDt;
    this.time += dt;
    this.movePlayer(dt, input);
    this.direct(dt);
    this.collect(dt);
    for (const g of this.groups) { this.moveGroup(g, dt); if (this.over) return dt; }
    this.groups = this.groups.filter(g => !g.done);
    if (this.combo > 1 && (this.comboTime -= dt) <= 0) { this.combo--; this.comboTime = COMBO_HOLD / 2; }
    return dt;
  }

  movePlayer(dt, input) {
    const p = this.player, f = this.food;
    p.cooldown = Math.max(0, p.cooldown - dt);
    p.tuck = Math.max(0, p.tuck - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    const len = Math.max(1, Math.hypot(input.x, input.z)), ix = input.x / len, iz = input.z / len;

    // A press tucks at once and arms one burst. The burst fires whenever a direction appears: already
    // held, or picked while Shift stays down, or within DASH_GRACE of a quick tap.
    const moving = ix !== 0 || iz !== 0;
    if (input.dash || (input.dashHold && p.armed > 0)) p.armed = DASH_GRACE; else p.armed = Math.max(0, p.armed - dt);
    if (p.armed === 0) p.paid = false;
    if (p.armed > 0 && moving && (p.cooldown === 0 || p.paid)) { this.startDash(ix, iz); p.armed = 0; p.paid = false; }
    else if (input.dash && p.cooldown === 0) { this.startDash(0, 0); p.paid = true; }   // the tuck already paid for its burst
    if (p.tuck > 0 && (p.dashX || p.dashZ) && moving) { p.dashX = ix; p.dashZ = iz; }   // steer mid-burst
    const dashing = p.tuck > 0, boost = dashing && (p.dashX || p.dashZ) ? 1.9 : dashing ? .35 : 1;
    const grip = dashing ? 30 : p.grounded ? f.grip : Math.min(f.grip, 9);
    const k = 1 - Math.exp(-grip * dt);
    const tx = boost > 1 ? p.dashX : ix, tz = boost > 1 ? p.dashZ : iz;
    p.vx += (tx * f.speed * boost - p.vx) * k;
    p.vz += (tz * f.speed * Z_SPEED * boost - p.vz) * k;
    p.x += p.vx * dt; p.z += p.vz * dt;
    const [lo, hi] = xRange(p.outline);
    if (p.x < lo || p.x > hi) { p.x = clamp(p.x, lo, hi); p.vx = 0; }
    if (p.z < Z_MIN || p.z > Z_MAX) { p.z = clamp(p.z, Z_MIN, Z_MAX); p.vz = 0; }

    p.jumpBuffer = input.jump ? .12 : Math.max(0, p.jumpBuffer - dt);
    if (p.jumpBuffer > 0 && p.grounded) {
      p.vy = Math.sqrt(2 * GRAVITY * f.jump); p.grounded = false; p.jumpBuffer = 0;
      this.emit('jump');
    }
    if (!p.grounded) {
      p.y += p.vy * dt - GRAVITY * dt * dt / 2; p.vy -= GRAVITY * dt;
      if (p.y <= 0) { this.emit('land', -p.vy); p.y = 0; p.vy = 0; p.grounded = true; }
    }
  }

  // One garnish per wave, always out in front. It repairs the last cut, or pays out if you are whole.
  collect(dt) {
    const g = this.garnish, p = this.player; if (!g) return;
    if ((g.life -= dt) <= 0) { this.garnish = null; this.emit('garnishGone'); return; }
    const e = extent(p.outline);
    if (Math.abs(g.z - p.z) > this.food.d / 2 + GARNISH_REACH || g.x < p.x + e.left - GARNISH_REACH || g.x > p.x + e.right + GARNISH_REACH) return;
    this.garnish = null;
    if (p.cuts.length) { p.outline = p.cuts.pop(); p.left = area(p.outline) / area(this.food.outline); this.emit('mend'); }
    else { this.bumpCombo(1); this.addScore(300); this.emit('bonus'); }
  }

  startDash(x, z) {
    const p = this.player;
    p.tuck = TUCK_TIME; p.cooldown = this.food.cooldown; p.dashX = x; p.dashZ = z;
    this.emit('dash');
  }

  direct(dt) {
    if (this.stun > 0) { this.stun = Math.max(0, this.stun - dt); return; }
    if (this.groups.some(g => !g.resolved || g.boomerang)) return;   // a boomerang is not over until it is back
    if ((this.wait -= dt) > 0) return;
    if (!this.queue.length) return this.nextWave();
    this.launch(this.queue.shift());
  }
  nextWave() {
    if (this.wave) this.addScore(250);
    this.wave++;
    const t = tuning(this.wave), finale = finaleFor(this.wave), pool = kindsFor(this.wave);
    const fresh = kindsFor(this.wave - 1).length < pool.length ? pool.slice(kindsFor(this.wave - 1).length) : [];
    // New patterns for the wave always appear; the rest is random without repeats.
    this.queue = this.wave === 1 ? ['single', 'sweep'] : fresh;
    while (this.queue.length < t.attacks - (finale ? 1 : 0)) {
      const k = pool[Math.floor(this.rng() * pool.length)];
      if (k !== this.queue.at(-1)) this.queue.push(k);
    }
    if (finale) this.queue.push(finale);
    this.wait = 1.3;
    this.garnish = { x: (this.rng() * 2 - 1) * 2.3, z: -2.6 - this.rng() * 2, life: GARNISH_LIFE };
    this.emit('wave', this.wave);
  }
  launch(kind) {
    const p = this.player;
    const a = makeAttack({ kind, food: this.food, outline: p.outline, px: p.x, pz: p.z, wave: this.wave, rng: this.rng });
    for (const g of a.groups) {
      Object.assign(g, {
        t: -g.delay, warn: a.warn, speed: a.speed, z: SPAWN_Z, 
        fired: false, resolved: false, done: false, graze: false, struck: false, reflected: false, warned: false,
      });
      this.groups.push(g);
    }
    this.wait = tuning(this.wave).gap;
    this.emit('attack', a);
  }

  moveGroup(g, dt) {
    const p = this.player;
    g.t += dt;
    if (g.t >= 0 && !g.warned) { g.warned = true; this.emit('warn', g); }
    if (g.t < 0) return;
    if (!g.fired) {
      if (g.gold) g.segs[0][0] = g.segs[0][2] = p.x;
      if (g.feint && g.t >= g.warn * .6) { g.resolved = g.done = true; this.emit('feint', g); return; }
      if (g.t >= g.warn) { g.fired = true; this.emit('fire', g); }
      return;
    }
    if (g.reflected) {
      g.z -= g.speed * 1.8 * dt;
      if (g.z <= SPAWN_Z) { g.done = true; this.stun = 2.4; this.emit('stun'); }
      return;
    }
    if (g.back) return this.moveBack(g, dt);
    const from = g.z; g.z += g.speed * dt;
    if (g.boomerang && g.z >= STICK_Z) { g.z = STICK_Z; if (g.resolved) return this.stick(g); }
    if (g.z > END_Z) g.done = true;
    if (g.resolved) return;

    // Swept in z, so a slow frame can never carry a slash through the player.
    const half = this.food.d / 2 * (p.tuck > 0 ? TUCK_SCALE : 1), near = p.z - half, far = p.z + half;
    if (g.gold && p.tuck > 0 && g.z >= near - g.speed * .1 && from <= far && this.inParryReach(g)) return this.parry(g);
    if (g.z >= near && from <= far) {
      const o = this.hitbox();
      if (!g.struck && p.invuln === 0 && hits(g.segs, o, p.x, p.y)) { this.strike(g); if (this.over) return; }
      else if (!g.graze) g.graze = [[-GRAZE, 0], [GRAZE, 0], [0, -GRAZE], [0, GRAZE]].some(([x, y]) => hits(g.segs, o, p.x + x, p.y + y));
    }
    if (from > far) this.resolve(g);
  }
  // The cleaver bites into the back edge, rattles for `warn` seconds, then `moveBack` takes over.
  stick(g) {
    g.done = true;
    this.groups.push({
      kind: 'boomerang', back: true, segs: returnWall(), x: g.segs[0][0], t: 0, warn: rattleTime(this.food, this.wave),
      speed: RETURN_SPEED, z: STICK_Z, fired: false, resolved: false, done: false, graze: false, struck: false, reflected: false, warned: false,
    });
  }
  moveBack(g, dt) {
    const p = this.player, half = this.food.d / 2 * (p.tuck > 0 ? TUCK_SCALE : 1), from = g.z;
    g.z = Math.max(RETURN_END, g.z - g.speed * dt);
    if (!g.struck && p.invuln === 0 && from >= p.z - half && g.z <= p.z + half && hits(g.segs, this.hitbox(), p.x, p.y)) { this.strike(g); if (this.over) return; }
    if (g.z > RETURN_END) return;
    g.done = true; g.graze = g.z - (p.z + half) < GRAZE;
    this.emit('spent', g); this.resolve(g);
  }
  inParryReach(g) {
    const e = extent(this.player.outline), dx = g.segs[0][0] - this.player.x;
    return dx > e.left - .7 && dx < e.right + .7;
  }
  parry(g) {
    g.reflected = g.resolved = true; g.z = this.player.z - this.food.d / 2;
    this.parries++; this.bumpCombo(3); this.addScore(1000);
    this.player.cooldown = 0; this.slow = .14;
    this.emit('parry', g);
  }
  resolve(g) {
    g.resolved = true;
    if (g.struck) return;
    this.addScore(100);
    if (g.graze) {
      this.closeCalls++; this.bumpCombo(1); this.addScore(50); this.slow = .1;
      this.emit('close', g);
    } else this.emit('dodge', g);
  }
  strike(g) {
    const p = this.player;
    g.struck = true; this.combo = 1;
    const o = this.hitbox(), k = p.tuck > 0 ? TUCK_SCALE : 1, seg = g.segs.find(q => hits([q], o, p.x, p.y));
    const cut = slice(p.outline, seg.map((v, i) => (v - (i % 2 ? p.y : p.x)) / k), this.food.maxLoss);
    const left = area(cut.outline) / area(this.food.outline);
    if (left < DEAD_BELOW) { this.over = true; this.emit('over', g); return; }
    p.cuts.push(p.outline); p.outline = cut.outline; p.left = left;
    p.x += cut.dx * k; p.y += cut.dy * k; if (p.y > 0) p.grounded = false;   // drop onto the new base
    p.invuln = 1.2; this.slow = .12;
    this.emit('cut', { ...cut, before: p.cuts.at(-1) });
  }
  bumpCombo(n) { this.combo = Math.min(MAX_COMBO, this.combo + n); this.comboTime = COMBO_HOLD; }
  addScore(n) { this.score += Math.round(n * this.food.mult * this.combo * this.nerve); }
}
