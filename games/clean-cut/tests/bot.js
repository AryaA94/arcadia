// A scripted player and the long play-throughs, split across two files so they run in parallel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../src/sim.js';
import { freeIntervals, extent, safeZ, HALF_WIDTH, FOODS } from '../src/rules.js';
export const seeded = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const idle = { x: 0, z: 0, jump: false, dash: false };

const plans = new WeakMap();
// Knows nothing until a slash leaves the knife, then takes 0.25s to react. Never dashes.
export function bot(sim, z = .4) {
  const p = sim.player, f = sim.food;
  const eta = g => (p.z - f.d / 2 - g.z) / g.speed;
  const back = sim.groups.find(g => g.back && (g.fired || g.t > .25));
  if (back) z = Math.min(z, safeZ(f) - .25);
  const g = sim.groups.filter(g => !g.back && !g.resolved && g.fired && g.t > g.warn + .25).sort((a, b) => eta(a) - eta(b))[0];
  const hold = Math.max(-1, Math.min(1, (z - p.z) * 2));
  if (!g) return { ...idle, z: hold };
  if (plans.get(g)?.outline !== p.outline) plans.set(g, { outline: p.outline, free: null });
  const plan = plans.get(g);
  // Gold tracks the player, so it is the one slash that must be re-read every frame.
  const free = !g.gold && plan.free || (plan.free = freeIntervals(g.segs, p.outline, g.jump ? f.jump * .6 : 0).filter(([a, b]) => b - a > .2));
  const aim = free.map(([a, b]) => { const m = Math.min(.25, (b - a) / 2); return Math.max(a + m, Math.min(b - m, p.x)); })
    .sort((a, b) => Math.abs(a - p.x) - Math.abs(b - p.x))[0] ?? p.x;
  const stop = p.vx / f.grip, dx = aim - p.x - stop;
  return { x: Math.max(-1, Math.min(1, dx * 6)), z: hold, dash: false, jump: !!g.jump && eta(g) < Math.sqrt(2 * f.jump / 24) * .8 };
}

export function playThroughs(z) {
  for (const id of Object.keys(FOODS)) test(`${id} at the ${z > 0 ? 'back' : 'front'}: reacting only to slashes in flight, never dashing, takes no cuts for 15 waves`, () => {
  const deaths = [];
  for (let s = 0; s < 24; s++) {
    let killer; const sim = new Sim(id, { rng: seeded(s * 31 + 5), emit: (e, g) => { if (e === 'over' || e === 'cut') killer = sim.groups.find(q => q.struck)?.kind; } });
    const dt = [1 / 60, 1 / 144, 1 / 30][s % 3];
    for (let i = 0; i < 4e5 && sim.wave < 16 && !sim.over; i++) {
      sim.step(dt, bot(sim, z));
      const p = sim.player, e = extent(p.outline);
      assert.ok(p.x + e.left >= -HALF_WIDTH - 1e-9 && p.x + e.right <= HALF_WIDTH + 1e-9 && p.y >= 0, 'left the counter');
    }
    if (killer) deaths.push(`${killer}@w${sim.wave} dt${dt.toFixed(3)}`);
  }
  assert.deepEqual(deaths, []);
});
}
