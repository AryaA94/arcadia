// Pure game rules: no rendering, no DOM. Every hitbox and slash shape is defined here once,
// and both the collision test and the solvability proof use the same `blocked()` function.
// Cross-section space: x across the counter, y up. A slash is a shape in XY that travels along Z.

export const HALF_WIDTH = 3;        // counter edge
export const SPAWN_Z = -13;         // where slashes leave the chef's knife
export const END_Z = 7;             // where they fade out behind the camera
export const Z_MIN = -5, Z_MAX = 1.6; // how far you may advance on the chef, or back away
export const Z_SPEED = .7;            // fraction of a food's speed it keeps when moving along the counter
export const STICK_Z = 2.6, RETURN_END = -1.4, RETURN_SPEED = 6;   // boomerang: where it sticks, how far back up the counter it gets
export const BLADE = 0.05;          // slash half-thickness, also the rendered half-thickness
export const GRAVITY = 24;
export const TUCK_SCALE = 0.65;
export const TUCK_TIME = 0.25;
export const JUMP_CLEAR = 0.6;      // fraction of jump apex the solver may rely on

// Outlines are convex polygons with the base centre at (0,0).
const box = (w, h, c = 0.06) => [
  [-w / 2 + c, 0], [w / 2 - c, 0], [w / 2, c], [w / 2, h - c],
  [w / 2 - c, h], [-w / 2 + c, h], [-w / 2, h - c], [-w / 2, c]];
const ellipse = (w, h, n = 24) => Array.from({ length: n }, (_, i) => {
  const a = i / n * Math.PI * 2;
  return [Math.cos(a) * w / 2, h / 2 + Math.sin(a) * h / 2];
});
// Garlic silhouette: [height, radius], both as fractions. Also used to lathe the mesh.
export const GARLIC_PROFILE = [[0, .3], [.08, .42], [.22, .5], [.4, .47], [.6, .36], [.8, .2], [1, .02]];
const lathe = (w, h, p) => [...p.map(([y, r]) => [r * w, y * h]), ...p.map(([y, r]) => [-r * w, y * h]).reverse()];

export const FOODS = {
  garlic: {
    id: 'garlic', name: 'Garlic Clove', level: 'Easy', mult: 1, perk: 'Fastest dash recharge',
    w: .56, h: .68, d: .5, speed: 8.4, grip: 18, jump: 2.0, cooldown: 1.0, maxLoss: .4,
  },
  tofu: {
    id: 'tofu', name: 'Silken Tofu', level: 'Normal', mult: 1.5, perk: 'Balanced, no surprises',
    w: .95, h: .85, d: .95, speed: 7.2, grip: 14, jump: 1.7, cooldown: 1.5, maxLoss: .4,
  },
  butter: {
    id: 'butter', name: 'Stick of Butter', level: 'Hard', mult: 2, perk: 'Drifts on warm wood',
    w: 1.6, h: .6, d: .72, speed: 6.8, grip: 5, jump: 1.5, cooldown: 1.5, maxLoss: .4,
  },
  watermelon: {
    id: 'watermelon', name: 'Watermelon', level: 'Insane', mult: 3, perk: 'Thick rind, takes more cuts',
    w: 1.7, h: 1.4, d: 1.4, speed: 5.6, grip: 8, jump: 1.2, cooldown: 1.5, maxLoss: .28,
  },
};
FOODS.garlic.outline = lathe(FOODS.garlic.w, FOODS.garlic.h, GARLIC_PROFILE);
FOODS.tofu.outline = box(.95, .85);
FOODS.butter.outline = box(1.6, .6);
FOODS.watermelon.outline = ellipse(1.7, 1.4);

export const MIN_LOSS = 0.1;         // even a shave costs something
export const DEAD_BELOW = 0.3;      // fraction of the food left at which it falls apart
export const area = poly => Math.abs(poly.reduce((s, [x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; return s + x * v - u * y; }, 0)) / 2;
// Part of a convex polygon where nx*x + ny*y <= d.
export function clip(poly, nx, ny, d) {
  const out = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], a = nx * p[0] + ny * p[1] - d, b = nx * q[0] + ny * q[1] - d;
    if (a <= 0) out.push(p);
    if (a < 0 !== b < 0 && a !== b) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  });
  return out;
}
// The two points where a cut line enters and leaves a convex outline.
export function cutEnds(poly, [nx, ny, d]) {
  const on = clip(poly, nx, ny, d).filter(([x, y]) => Math.abs(nx * x + ny * y - d) < 1e-6).sort((p, q) => (nx * p[1] - ny * p[0]) - (nx * q[1] - ny * q[0]));
  return on.length ? [on[0], on.at(-1)] : null;
}
// Cut an outline along a slash given in food-local coordinates. The larger side survives. The loss
// is held between MIN_LOSS and maxLoss by moving the cut parallel to the blade.
export function slice(outline, [x1, y1, x2, y2], maxLoss) {
  const l = Math.hypot(x2 - x1, y2 - y1), total = area(outline);
  let nx = (y2 - y1) / l, ny = (x1 - x2) / l, d = nx * x1 + ny * y1;
  if (area(clip(outline, nx, ny, d)) < total / 2) { nx = -nx; ny = -ny; d = -d; }
  const kept = v => area(clip(outline, nx, ny, v)) / total, want = Math.min(1 - MIN_LOSS, Math.max(1 - maxLoss, kept(d)));
  if (Math.abs(want - kept(d)) > 1e-9) {
    const proj = outline.map(([x, y]) => nx * x + ny * y);
    let lo = Math.min(...proj), hi = Math.max(...proj);
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (kept(m) < want) lo = m; else hi = m; }
    d = hi;
  }
  const poly = clip(outline, nx, ny, d), e = extent(poly);
  const dx = (e.left + e.right) / 2, dy = Math.min(...poly.map(p => p[1]));   // re-centre on the new base
  return { outline: poly.map(([x, y]) => [x - dx, y - dy]), plane: [nx, ny, d], dx, dy };
}
export const scaleOutline = (outline, s) => outline.map(([x, y]) => [x * s, y * s]);
export const extent = outline => {
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.max(...ys) };
};

// ---------- exact convex collision ----------
export function slashPoly([x1, y1, x2, y2]) {
  const l = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / l * BLADE, ny = (x2 - x1) / l * BLADE;
  return [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]];
}
function spanAt(poly, y) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    if (y < Math.min(ay, by) - 1e-9 || y > Math.max(ay, by) + 1e-9) continue;
    const flat = Math.abs(ay - by) < 1e-9;
    const x = flat ? ax : ax + (bx - ax) * (y - ay) / (by - ay);
    lo = Math.min(lo, x, flat ? bx : x); hi = Math.max(hi, x, flat ? bx : x);
  }
  return [lo, hi];
}
// The open interval of player x positions that touch this slash while the base is at height y.
// Both shapes are convex, so the extremes sit on a vertex height: checking those is exact.
export function blocked(seg, outline, y) {
  const s = slashPoly(seg), sy = s.map(p => p[1]), oy = outline.map(p => p[1] + y);
  const lo = Math.max(Math.min(...sy), Math.min(...oy)), hi = Math.min(Math.max(...sy), Math.max(...oy));
  if (lo >= hi) return null;
  let a = Infinity, b = -Infinity;
  for (const h of [lo, hi, ...sy, ...oy]) {
    if (h < lo || h > hi) continue;
    const [sl, sr] = spanAt(s, h), [pl, pr] = spanAt(outline, h - y);
    a = Math.min(a, sl - pr); b = Math.max(b, sr - pl);
  }
  return [a, b];
}
export const hits = (segs, outline, x, y) => segs.some(s => {
  const b = blocked(s, outline, y);
  return b !== null && x > b[0] && x < b[1];
});
export const xRange = outline => {
  const e = extent(outline);
  return [-HALF_WIDTH - e.left, HALF_WIDTH - e.right];
};
// All x intervals where the player is untouched at height y.
export function freeIntervals(segs, outline, y) {
  let free = [xRange(outline)];
  for (const s of segs) {
    const b = blocked(s, outline, y);
    if (!b) continue;
    free = free.flatMap(([l, r]) => [[l, Math.min(r, b[0])], [Math.max(l, b[1]), r]].filter(([p, q]) => q - p > 1e-6));
  }
  return free;
}

// ---------- solvability ----------
// Farthest anyone standing in `from` has to travel to reach `to`. Distance-to-set is piecewise
// linear, so the maximum is at an endpoint of `from` or midway between two `to` intervals.
export function worstShift(from, to) {
  const dist = x => Math.min(...to.map(([a, b]) => x < a ? a - x : x > b ? x - b : 0));
  const pts = from.flat();
  const sorted = [...to].sort((p, q) => p[0] - q[0]);
  for (let i = 1; i < sorted.length; i++) {
    const m = (sorted[i - 1][1] + sorted[i][0]) / 2;
    if (from.some(([a, b]) => m > a && m < b)) pts.push(m);
  }
  return Math.max(...pts.map(dist));
}
export const airTime = food => 2 * Math.sqrt(2 * food.jump / GRAVITY);
export const travelTime = (speed, z = 0, depth = 0) => (z - depth / 2 - SPAWN_Z) / speed;

// Nothing on screen marks a slash before it is thrown, so reading starts when it leaves the knife.
export const REACTION = 0.3;
// True only if a player at `px`, `pz` can survive the attack at 75% of top speed, reacting 0.3s after
// each slash is thrown, never dashing, with `margin` to spare beyond their own hitbox. Each move also
// pays for the food's acceleration lag (1/grip) and the time a slash takes to clear its depth.
export function solvable(attack, food, outline, px, margin, pz = 0) {
  let from = [[px, px]], prev = null;
  const lag = 1 / food.grip + food.d / attack.speed, seen = travelTime(attack.speed, pz, food.d) - REACTION;
  for (const g of attack.groups) {
    if (g.feint) { from = [xRange(outline)]; continue; }
    const free = freeIntervals(g.segs, outline, g.jump ? food.jump * JUMP_CLEAR : 0).filter(([a, b]) => b - a >= margin);
    if (!free.length) return false;
    const time = prev ? Math.min(seen, g.delay - prev.delay) : seen;
    if (prev?.jump && time < airTime(food) * .75 + .1) return false;
    if (worstShift(from, free) > food.speed * .75 * (time - lag)) return false;
    from = free; prev = g;
  }
  return true;
}

// ---------- difficulty ----------
export function tuning(wave) {
  const d = 1 - Math.exp(-(wave - 1) / 6);
  return {
    d, warn: 1.1 - .5 * d, speed: 9.5 + 6.5 * d, gap: .65 - .5 * d,
    attacks: Math.min(4 + Math.floor(wave / 2), 9), margin: .55 - .25 * d,
  };
}

// How long the boomerang rattles before it comes back. Long enough for someone at the very back to react, then
// reach the safe half at 75% speed without dashing, plus a cushion that shrinks with the waves.
export const safeZ = food => RETURN_END - food.d / 2;
export function rattleTime(food, wave) {
  const run = (Z_MAX - safeZ(food)) / (food.speed * Z_SPEED * .75), chase = (STICK_Z - RETURN_END) / RETURN_SPEED;
  return Math.max(.8, REACTION + 1 / food.grip + run - chase + .5 - .3 * tuning(wave).d);
}

// ---------- patterns ----------
const TOP = 3.3, WIDE = HALF_WIDTH + .15;
const vert = x => [x, 0, x, TOP];
const sweepSeg = () => [-WIDE, .3, WIDE, .3];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const makers = {
  single: c => ({ segs: [vert(c.px + c.jit(.3))] }),
  double: c => ({ segs: [vert(c.px + c.jit(.3)), vert(c.any())] }),
  triple: c => { const o = c.jit(.5), s = 1.9 + c.rng() * .3; return { segs: [-s, 0, s].map(x => vert(x + o)) }; },
  sweep: () => ({ segs: [sweepSeg()], jump: true }),
  diagonal: c => {
    const lean = (c.rng() < .5 ? -1 : 1) * (1.2 + c.rng() * 1.2), x = c.px - lean * (c.h / 2 / TOP - .5);
    return { segs: [[x - lean / 2, 0, x + lean / 2, TOP]] };
  },
  xcut: c => {
    // Two crossing lines: safe under the arch, or outside either leg.
    const cy = Math.max(1.8, c.h * 1.75), a = (c.w + .5 + c.margin) / 2 / (1 - c.h / cy) * (.9 + c.rng() * .25);
    const cx = clamp(c.px + c.jit(1.6), -1.4, 1.4), k = TOP / cy;
    return { segs: [[cx - a, 0, cx - a + a * k, TOP], [cx + a, 0, cx + a - a * k, TOP]] };
  },
  grid: c => {
    const pw = c.w + BLADE * 2 + c.margin + .12, ph = c.h + .3;
    const pockets = [], n = c.wave < 7 && c.w < 1.2 ? 2 : 1;
    for (let i = 0; i < 20 && pockets.length < n; i++) {
      const x = c.jit(HALF_WIDTH - pw / 2 - .05);
      if (pockets.every(([a, b]) => x - pw / 2 > b + .3 || x + pw / 2 < a - .3)) pockets.push([x - pw / 2, x + pw / 2]);
    }
    pockets.sort((p, q) => p[0] - q[0]);
    const segs = [], step = Math.max(.44, Math.min(c.w * .8, .9));
    const edges = [-WIDE, ...pockets.flat(), WIDE];
    for (let i = 0; i < edges.length; i += 2) {      // solid regions between pockets
      const a = edges[i], b = edges[i + 1], cells = Math.max(1, Math.ceil((b - a) / step));
      for (let k = 0; k <= cells; k++) segs.push(vert(a + (b - a) * k / cells));
      segs.push([a, c.h * .5, b, c.h * .5]);
    }
    for (let y = ph; y < TOP; y += .75) segs.push([-WIDE, y, WIDE, y]);
    return { segs, pockets };
  },
  boomerang: c => ({ segs: [vert(c.px + c.jit(.3))], boomerang: true }),
  cross: c => ({ segs: [sweepSeg(), vert(c.px + c.jit(.3))], jump: true }),
};
// The way back: edge to edge, rungs closer than the smallest tucked food, higher than the best jump.
export const returnWall = () => Array.from({ length: 7 }, (_, i) => [-WIDE, .2 + i * .4, WIDE, .2 + i * .4]);
export const KINDS = Object.keys(makers);

export function kindsFor(wave) {
  const k = ['single', 'double', 'sweep'];
  if (wave >= 2) k.push('diagonal', 'xcut');
  if (wave >= 3) k.push('grid', 'triple');
  if (wave >= 4) k.push('boomerang');
  if (wave >= 6) k.push('cross');
  return k;
}
export function finaleFor(wave) {
  return wave % 3 === 0 ? 'gold' : wave === 1 ? null : wave % 2 ? 'flurry' : 'feint';
}

export function makeAttack({ kind, food, outline = food.outline, px, pz = 0, wave, rng = Math.random }) {
  const t = tuning(wave), e = extent(outline), range = xRange(outline);
  px = clamp(px, ...range);
  const ctx = x => ({
    px: x, wave, rng, w: e.right - e.left, h: e.top, margin: t.margin,
    jit: r => (rng() * 2 - 1) * r, any: () => (rng() * 2 - 1) * (HALF_WIDTH - .3),
  });
  // Up close the chef throws slower, so there is always time to react to what you can see.
  const nearest = (pz - food.d / 2 - SPAWN_Z) / (REACTION + 1 / food.grip + .42);
  const speed = Math.min(t.speed, nearest), base = { kind, warn: t.warn, speed };
  const one = (k, x, extra) => ({ kind: k, delay: 0, ...makers[k](ctx(x)), ...extra });
  const pick = list => list[Math.floor(rng() * list.length)];

  // Tracks the player until it is thrown, so the simulation locks it in.
  if (kind === 'gold') return { ...base, warn: t.warn + .25, speed: speed * .85, groups: [{ kind, delay: 0, gold: true, segs: [vert(px)] }] };

  for (let tries = 0; tries < 80; tries++) {
    let groups;
    if (kind === 'feint') {
      const second = pick(['single', 'diagonal', 'sweep', 'xcut']);
      groups = [one('single', px, { feint: true }), one(second, px, { delay: t.warn * .75 })];
    } else if (kind === 'flurry') {
      const step = .56 - .14 * t.d + 1.2 / food.grip + food.d / speed, n = 3 + Math.round(t.d * 2);
      groups = Array.from({ length: n }, (_, i) => one(pick(['single', 'single', 'diagonal']), i ? ctx(0).any() : px, { delay: i * step }));
    } else groups = [one(kind, px)];
    const attack = { ...base, groups };
    if (solvable(attack, food, outline, px, t.margin, pz)) return attack;
  }
  // A lone vertical is always dodgeable; reached only if every random layout was rejected.
  const fallback = { ...base, kind: 'single', groups: [{ kind: 'single', delay: 0, segs: [vert(px)] }] };
  return fallback;
}
