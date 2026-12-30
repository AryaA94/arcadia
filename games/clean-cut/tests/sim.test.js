import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../src/sim.js';
import { hits, extent, xRange, SPAWN_Z, Z_MAX, Z_MIN, REACTION, safeZ, FOODS, TUCK_SCALE } from '../src/rules.js';
import { bot, seeded } from './bot.js';
const idle = { x: 0, z: 0, jump: false, dash: false };

const withGroup = (id, g) => {
  const events = [], sim = new Sim(id, { emit: e => events.push(e) });
  sim.wave = 1; sim.wait = 99;
  sim.groups.push({ t: 0, warn: 0, speed: 15, z: SPAWN_Z, segs: [], kind: 'test', ...g });
  return { sim, events, run(input = idle, dt = 1 / 60) { for (let i = 0; i < 400 && sim.groups.length && !sim.over; i++) sim.step(dt, typeof input === 'function' ? input() : input); } };
};
const wall = x => [[x, 0, x, 3]];

const again = (t, segs) => { t.sim.player.invuln = 0; t.sim.groups.push({ t: 0, warn: 0, speed: 15, z: SPAWN_Z, segs, kind: 'test' }); t.run(); };

test('no slash passes through, even with 0.05s frames or a huge tab-switch delta', () => {
  for (const dt of [1 / 240, .05, 30]) { const t = withGroup('tofu', { segs: wall(0), speed: 24 }); t.run(idle, dt); assert.equal(t.sim.player.cuts.length, 1, `dt ${dt}`); }
});
test('dead-centre hits: three finish most foods, watermelon takes four, and one never kills', () => {
  for (const [id, n] of [['garlic', 3], ['tofu', 3], ['butter', 3], ['watermelon', 4]]) {
    const t = withGroup(id, { segs: wall(.02) }); t.run(); let hitsTaken = 1;
    while (!t.sim.over) { assert.ok(t.sim.player.left >= .3); again(t, wall(t.sim.player.x + .02)); hitsTaken++; assert.ok(hitsTaken < 9); }
    assert.equal(hitsTaken, n, id);
  }
});
test('a cut removes the struck side only, and an edge shave costs far less than a centre hit', () => {
  const t = withGroup('tofu', { segs: wall(.4) }); t.run();
  const p = t.sim.player, e = extent(p.outline);
  assert.ok(p.left > .85 && p.left < .95, `${p.left}`); assert.ok(p.x < 0);
  assert.ok(Math.abs(p.x + e.left + .475) < 1e-6, 'far edge has not moved'); assert.ok(p.x + e.right < .41);
});
test('a sweep takes the bottom off and the rest drops onto the wood', () => {
  const t = withGroup('watermelon', { segs: [[-3, .3, 3, .3]] }); t.run();
  assert.ok(extent(t.sim.player.outline).top < 1.2); for (let i = 0; i < 60; i++) t.sim.step(1 / 60, idle);
  assert.equal(t.sim.player.y, 0); assert.ok(t.sim.player.grounded);
});
test('going forward raises points up to double', () => {
  const at = z => { const t = withGroup('garlic', { segs: wall(2.5) }); t.sim.player.z = z; t.run(); return t.sim.score; };
  assert.equal(at(.4), 100); assert.equal(at(-5), 200);
});
test('garnish mends the last cut, or pays out when whole, or expires', () => {
  const t = withGroup('tofu', { segs: wall(.3) }); t.run(); const cut = t.sim.player.left;
  const put = () => { t.sim.garnish = { x: t.sim.player.x, z: t.sim.player.z, life: 5 }; t.sim.step(1 / 60, idle); };
  assert.ok(cut < 1); put(); assert.equal(t.sim.player.left, 1); assert.equal(t.sim.player.cuts.length, 0);
  const before = t.sim.score; put(); assert.ok(t.sim.score > before); assert.equal(t.sim.garnish, null);
  t.sim.garnish = { x: 2.5, z: -4, life: .1 }; for (let i = 0; i < 9; i++) t.sim.step(1 / 60, idle); assert.equal(t.sim.garnish, null);
});
test('near miss scores a close call and slow-mo; a wide miss does not', () => {
  const near = withGroup('tofu', { segs: wall(.7) }); near.run();
  assert.equal(near.sim.closeCalls, 1); assert.equal(near.sim.combo, 2);
  const wide = withGroup('tofu', { segs: wall(2) }); wide.run();
  assert.equal(wide.sim.closeCalls, 0); assert.equal(wide.sim.combo, 1);
});
test('tucking shrinks the hitbox by 35% and lets a slash miss that would have hit', () => {
  const segs = wall(.45);
  assert.ok(hits(segs, FOODS.tofu.outline, 0, 0));
  const t = withGroup('tofu', { segs });
  t.run(() => ({ ...idle, dash: t.sim.groups[0]?.z > -2 }));
  assert.equal(TUCK_SCALE, .65); assert.equal(t.sim.over, false); assert.equal(t.sim.closeCalls, 1);
});
test('gold slash: dash deflects it, stuns the chef and resets the dash; standing still gets cut', () => {
  for (const id of Object.keys(FOODS)) {
    const t = withGroup(id, { segs: wall(0), gold: true, speed: 13 });
    let used = false;
    t.run(() => { const dash = !used && t.sim.groups[0]?.z > -1.6; used ||= dash; return { ...idle, dash }; });
    assert.equal(t.sim.parries, 1, id); assert.ok(t.events.includes('stun')); assert.ok(t.sim.stun > 0);
    assert.equal(t.sim.player.cooldown, 0); assert.equal(t.sim.combo, 4);
  }
  const still = withGroup('tofu', { segs: wall(0), gold: true }); still.run(); assert.equal(still.sim.player.cuts.length, 1);
});
test('gold appears on every third wave only', () => {
  const sim = new Sim('garlic', { rng: seeded(9) }), seen = {};
  const launch = sim.launch.bind(sim); sim.launch = k => { if (k === 'gold') seen[sim.wave] = 1; launch(k); };
  while (sim.wave < 10) sim.step(1 / 60, bot(sim));
  assert.deepEqual(Object.keys(seen), ['3', '6', '9']);
});
test('holding a direction clamps at both edges', () => {
  for (const id of Object.keys(FOODS)) for (const x of [-1, 1]) {
    const sim = new Sim(id); sim.wait = 99;
    for (let i = 0; i < 200; i++) sim.step(.05, { ...idle, x, dash: i % 9 === 0 });
    assert.ok(Math.abs(sim.player.x - xRange(sim.player.outline)[x > 0 ? 1 : 0]) < 1e-9);
  }
});

// Runs [frames, input] steps on a calm board and reports how fast the food ever moved.
const dashRun = (id, steps, before = () => {}) => {
  const events = [], sim = new Sim(id, { emit: e => events.push(e) }); sim.wait = 99; before(sim); let top = 0;
  for (const [n, input] of steps) for (let i = 0; i < n; i++) { sim.step(1 / 60, { ...idle, ...input, dash: !!input.dash && i === 0 }); top = Math.max(top, Math.hypot(sim.player.vx, sim.player.vz)); }
  return { sim, top: top / sim.food.speed, dashes: events.filter(e => e === 'dash').length };
};
const press = { dash: true, dashHold: true }, hold = { dashHold: true };
test('dash: hold Shift first, pick the direction later, and it bursts that way', () => {
  for (const id of Object.keys(FOODS)) for (const wait of [2, 12, 200]) for (const x of [-1, 1]) {
    const r = dashRun(id, [[1, press], [wait, hold], [12, { ...hold, x }]]);
    assert.ok(r.top > 1.4, `${id} after ${wait} frames: ${r.top}`); assert.equal(Math.sign(r.sim.player.x), x);
  }
});
test('dash: a quick tap just before the direction still counts, but not long after', () => {
  assert.ok(dashRun('tofu', [[1, press], [5, {}], [12, { x: 1 }]]).top > 1.4);
  assert.ok(dashRun('tofu', [[1, press], [30, {}], [12, { x: 1 }]]).top < 1.05);
});
test('dash: one press gives one burst, however long Shift is held', () => {
  const r = dashRun('garlic', [[1, press], [10, hold], [300, { ...hold, x: 1 }]]);
  assert.equal(r.dashes, 2, 'the tuck, then a single burst'); assert.ok(r.sim.player.cooldown === 0);
});
test('dash: pressing during the cooldown waits, then fires as soon as it is ready', () => {
  const r = dashRun('tofu', [[1, press], [20, hold], [40, { ...hold, x: -1 }]], s => { s.player.cooldown = .5; });
  assert.equal(r.dashes, 1); assert.ok(r.top > 1.4);
});
test('dash: you can turn mid-burst', () => {
  const { sim } = dashRun('tofu', [[1, { ...press, x: 1 }], [4, { ...hold, x: 1 }], [8, { ...hold, x: -1 }]]);
  assert.ok(sim.player.vx < -sim.food.speed);
});

// Throws a boomerang wide of the food, then plays `input(sim, stuckFor)` until it is spent.
const boomerang = (id, wave, z, input) => {
  const t = withGroup(id, { segs: wall(2.9), boomerang: true }); t.sim.wave = wave; t.sim.player.z = z; t.sim.player.x = -1;
  t.run(() => { const b = t.sim.groups.find(g => g.back); return { ...idle, ...input(t.sim, b ? b.t : -1) }; }); return t;
};
test('boomerang: the back half is cut whatever you do there, and the front half never is', () => {
  for (const id of Object.keys(FOODS)) {
    for (const act of [{}, { x: -1 }, { jump: true }, { dash: true }, { jump: true, dash: true }]) for (const z of [Z_MAX, .4, safeZ(FOODS[id]) + .4])
      assert.equal(boomerang(id, 4, z, () => act).sim.player.cuts.length, 1, `${id} at ${z} ${JSON.stringify(act)}`);
    for (const z of [safeZ(FOODS[id]) - .01, Z_MIN]) assert.equal(boomerang(id, 4, z, () => ({})).sim.player.cuts.length, 0, `${id} at ${z}`);
  }
});
test('boomerang: from the very back, every food gets clear at 75% speed without dashing', () => {
  for (const id of Object.keys(FOODS)) for (const wave of [4, 12, 40]) {
    const t = boomerang(id, wave, Z_MAX, (s, stuck) => ({ z: stuck > REACTION && s.player.z > safeZ(s.food) - .1 ? -.75 : 0 }));
    assert.equal(t.sim.player.cuts.length, 0, `${id} wave ${wave}`);
  }
});
test('boomerang: nothing else is thrown until it is spent, and it starts at wave 4', () => {
  const sim = new Sim('tofu', { rng: seeded(3) }); let first = 0;
  const launch = sim.launch.bind(sim); sim.launch = k => { assert.ok(!sim.groups.some(g => g.back || g.boomerang)); if (k === 'boomerang') first ||= sim.wave; launch(k); };
  while (sim.wave < 9) sim.step(1 / 60, bot(sim));
  assert.equal(first, 4);
});
