import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/rules.js';

export const seeded = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const foods = Object.values(R.FOODS);

// Independent oracle: separating axis test on the two real polygons.
function sat(a, b) {
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], n = [q[1] - p[1], p[0] - q[0]];
    const A = a.map(v => v[0] * n[0] + v[1] * n[1]), B = b.map(v => v[0] * n[0] + v[1] * n[1]);
    if (Math.max(...A) <= Math.min(...B) || Math.max(...B) <= Math.min(...A)) return false;
  }
  return true;
}
test('collision agrees with an independent separating-axis test', () => {
  const rng = seeded(1), r = (a, b) => a + rng() * (b - a);
  let touching = 0;
  for (let i = 0; i < 40000; i++) {
    const f = foods[i % 4], seg = [r(-3, 3), r(0, 3), r(-3, 3), r(0, 3)], x = r(-2, 2), y = r(0, 1.5);
    const expected = sat(R.slashPoly(seg), f.outline.map(([a, b]) => [a + x, b + y]));
    touching += expected;
    assert.equal(R.hits([seg], f.outline, x, y), expected, `${f.id} ${seg} @${x},${y}`);
  }
  assert.ok(touching > 5000);
});

test('outlines are convex and match the stated food dimensions', () => {
  for (const f of foods) {
    const e = R.extent(f.outline);
    assert.ok(Math.abs(e.right - e.left - f.w) < 1e-6 && Math.abs(e.top - f.h) < 1e-6, f.id);
    f.outline.forEach((p, i, o) => {
      const q = o[(i + 1) % o.length], s = o[(i + 2) % o.length];
      assert.ok((q[0] - p[0]) * (s[1] - q[1]) - (q[1] - p[1]) * (s[0] - q[0]) >= -1e-9, `${f.id} vertex ${i}`);
    });
  }
});

// Whole food, then food cut from the side, below, and on a slant.
const states = f => [f.outline, ...[[.2, 0, .2, 3], [-3, .3, 3, .3], [-.6, 0, .5, 1.5]].map(c => R.slice(f.outline, c, f.maxLoss).outline)];
test('every generated attack is solvable from where you stand, whole or cut, front or back', () => {
  const rng = seeded(7); let n = 0, fell = 0;
  for (const f of foods) for (const outline of states(f)) for (const pz of [R.Z_MIN, -2, 1]) for (const wave of [1, 3, 8, 20]) for (const kind of [...R.KINDS, 'feint', 'flurry']) for (let i = 0; i < 12; i++) {
    const [lo, hi] = R.xRange(outline), px = lo + rng() * (hi - lo);
    const a = R.makeAttack({ kind, food: f, outline, px, pz, wave, rng });
    assert.ok(R.solvable(a, f, outline, px, R.tuning(wave).margin * .999, pz), `${f.id} ${kind}->${a.kind} w${wave} z${pz}`);
    n++; fell += a.kind !== kind;
  }
  assert.ok(fell / n < .02, `fallback rate ${fell / n}`);
});

test('a slice keeps the bigger side, loses a bounded amount, and stays a valid hitbox', () => {
  const rng = seeded(5), v = s => (rng() * 2 - 1) * s;
  for (let i = 0; i < 4000; i++) {
    const f = foods[i % 4]; let o = f.outline;
    for (let k = 0; k < 3; k++) {
      const x = v(f.w / 2), y = rng() * f.h, a = rng() * Math.PI, c = R.slice(o, [x - Math.cos(a) * 3, y - Math.sin(a) * 3, x + Math.cos(a) * 3, y + Math.sin(a) * 3], f.maxLoss);
      const kept = R.area(c.outline) / R.area(o), e = R.extent(c.outline);
      assert.ok(kept <= 1 - R.MIN_LOSS + 1e-6 && kept >= 1 - f.maxLoss - 1e-6, `${kept}`);
      assert.ok(Math.abs(e.left + e.right) < 1e-9 && Math.abs(Math.min(...c.outline.map(p => p[1]))) < 1e-9);
      o = c.outline;
    }
  }
});

test('every food stays above a sweep far longer than the slash needs to pass', () => {
  for (const f of foods) {
    const clear = 2 * Math.sqrt(2 * (f.jump - .35) / R.GRAVITY);
    assert.ok(f.jump * R.JUMP_CLEAR > .35, f.id);
    assert.ok(clear > f.d / R.tuning(1).speed + .25, `${f.id} ${clear}`);
  }
});

test('grids cannot be survived outside a marked pocket', () => {
  const rng = seeded(3);
  for (const f of foods) for (let i = 0; i < 200; i++) {
    const a = R.makeAttack({ kind: 'grid', food: f, px: 0, wave: 3 + i % 12, rng });
    if (a.kind !== 'grid') continue;
    const [g] = a.groups;
    for (let y = 0; y <= f.jump; y += .1) for (const [l, r] of R.freeIntervals(g.segs, f.outline, y))
      assert.ok(g.pockets.some(([p, q]) => l > p && r < q), `${f.id} leak at y=${y}`);
  }
});

test('wind-up time stays within 0.6 to 1.1 seconds', () => {
  for (let w = 1; w < 200; w++) assert.ok(R.tuning(w).warn >= .6 && R.tuning(w).warn <= 1.1);
});
