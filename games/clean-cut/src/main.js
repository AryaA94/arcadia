// Wires simulation, visuals, audio, input and UI together. States: title, playing, paused, over.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FOODS, TUCK_SCALE, extent } from './rules.js';
import { Sim, MAX_DT } from './sim.js';
import { buildKitchen, makeEnvironment } from './kitchen.js';
import { buildChef } from './chef.js';
import { buildFood, foodMaterials } from './foods.js';
import { buildFx } from './fx.js';
import { buildAudio } from './audio.js';

const $ = id => document.getElementById(id);
const IDS = Object.keys(FOODS), calm = matchMedia('(prefers-reduced-motion: reduce)');
const lerp = (a, b, k) => a + (b - a) * k, damp = (r, dt) => 1 - Math.exp(-r * dt);

// ---------- storage: every read is type-checked, every access may throw ----------
const KEY = 'clean-cut:v1';
const save = (() => {
  const out = { best: Object.fromEntries(IDS.map(i => [i, 0])), muted: false, musicOn: true, sfxOn: true, music: .55, sfx: .8, food: 'tofu' };
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && typeof d === 'object') {
      for (const i of IDS) { const n = d.best?.[i]; if (Number.isSafeInteger(n) && n >= 0) out.best[i] = n; }
      for (const k of ['muted', 'musicOn', 'sfxOn']) if (typeof d[k] === 'boolean') out[k] = d[k];
      for (const k of ['music', 'sfx']) if (typeof d[k] === 'number' && d[k] >= 0 && d[k] <= 1) out[k] = d[k];
      if (IDS.includes(d.food)) out.food = d.food;
    }
  } catch { /* missing or corrupted: keep defaults */ }
  return out;
})();
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* private mode or full */ } };

// ---------- renderer ----------
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' }); }
catch (e) { $('fatal').hidden = false; $('fatal').textContent = 'Clean Cut needs WebGL 2. Turn on hardware acceleration or try another browser.'; throw e; }
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, .1, 80);
let env = makeEnvironment(renderer); scene.environment = env.texture; scene.environmentIntensity = .55;
const kitchen = buildKitchen(scene), chef = buildChef(scene), foods = Object.fromEntries(IDS.map(i => [i, buildFood(i)])), fx = buildFx(scene), audio = buildAudio();
const mats = foodMaterials();
for (const f of Object.values(foods)) scene.add(f.root);

const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: devicePixelRatio >= 1.5 ? 2 : 4 });
const composer = new EffectComposer(renderer, target);
const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .32, .5, 1.0);
composer.addPass(new RenderPass(scene, camera)); composer.addPass(bloom); composer.addPass(new OutputPass());

let quality = 1, ratio = 1, needsResize = true;
function resize() {
  needsResize = false;
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
  ratio = Math.min(devicePixelRatio || 1, 2) * quality;
  renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
  composer.setPixelRatio(ratio); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', () => { needsResize = needsPaint = true; });

// ---------- state ----------
let state = 'loading', selected = save.food, sim = null, time = 0, overAge = 0, shake = 0, punch = 0, flash = 0;
const view = { squash: 1, squashV: 0, tuck: 1, lean: 0, pitch: 0, roll: 0, wob: new THREE.Vector2(), wobV: new THREE.Vector2(), px: 0, pz: 0 };
const cam = { pos: new THREE.Vector3(0, 3, 7), look: new THREE.Vector3(0, 1, -4), ox: 0, oy: 0 };
const input = { keys: new Set(), jump: false, dash: false, dashHold: false, drag: null, x: 0, z: 0 };

function setState(s) {
  state = document.body.dataset.state = s;
  input.jump = input.dash = input.dashHold = false; input.keys.clear(); input.drag = null;
  audio.muffle(s === 'paused' || s === 'settings');
  if (s === 'playing') audio.resume(); else audio.slide(0);
  const focus = { title: 'play', paused: 'resume', settings: 'resume', over: 'retry' }[s];
  // Held back after a loss, so a player still mashing Space does not skip the result.
  if (s === 'over') setTimeout(() => { if (state === 'over') $(focus).focus({ preventScroll: true }); }, 900);
  if (focus && s !== 'over') $(focus).focus({ preventScroll: true }); else document.activeElement?.blur();
}
function clearRun() {
  fx.reset(); chef.reset(); audio.stop(); for (const f of Object.values(foods)) f.reset();
  shake = punch = flash = overAge = 0;
  Object.assign(view, { squash: 1, squashV: 0, tuck: 1, lean: 0, pitch: 0, roll: 0, px: 0, pz: .4 }); view.wob.set(0, 0); view.wobV.set(0, 0);
  const t = $('toast'); t.className = ''; t.textContent = '';
}
function start() {
  clearRun(); audio.unlock();
  sim = new Sim(selected, { emit: onEvent });
  for (const i of IDS) { foods[i].root.visible = i === selected; foods[i].root.rotation.set(0, 0, 0); foods[i].root.scale.setScalar(1); }
  shown.score = shown.left = shown.nerve = -1; $('hints').classList.remove('gone');
  setState('playing');
}
function toTitle() {
  clearRun(); sim = null; setState('title'); audio.resume(); refreshCards();
}
function pause(note = '') {
  if (state !== 'playing') return;
  $('pauseNote').textContent = note; $('pauseTitle').textContent = 'Paused'; $('resume').textContent = 'Resume'; setState('paused');
}
function settings() { audio.unlock(); $('pauseNote').textContent = ''; $('pauseTitle').textContent = 'Sound'; $('resume').textContent = 'Done'; setState('settings'); }
function resume() { if (state === 'settings') return setState('title'); if (state === 'paused' && !lost) { audio.unlock(); setState('playing'); } }

// ---------- simulation events ----------
function onEvent(type, g) {
  const p = sim.player, f = sim.food;
  switch (type) {
    case 'wave':
      toast(g > 1 ? `Wave ${g - 1} cleared` : 'Wave 1'); audio.wave(g); chef.idle();
      if (g === 2) $('hints').classList.add('gone');
      break;
    case 'attack': if (g.kind === 'gold') toast('Gold slash. Dash into it', 'gold', 1.9); break;
    case 'warn': chef.windup(g.kind, g.warn); audio.warn(g.warn, g.gold); break;
    case 'feint': audio.feint(); break;
    case 'fire': fx.fire(g); chef.slash(g.kind); audio.slash(sim.combo, g.gold); flash = .8; shake = Math.max(shake, .22); break;
    case 'close': fx.graze(g, p, f.h); audio.close(sim.combo); punch = 1; shake = Math.max(shake, .3); if (sim.combo >= 3) chef.annoyed(sim.combo); toast(`Close call x${sim.combo}`, '', .8); break;
    case 'parry': fx.parry(p); audio.parry(); punch = 1.6; shake = .5; flash = 1.4; toast(`Parried x${sim.combo}`, 'gold', 1.2); break;
    case 'stun': chef.stun(true); fx.stun(chef.headPosition(new THREE.Vector3())); audio.land(9); shake = .45; break;
    case 'jump': audio.jump(); view.squashV = 5; break;
    case 'land': audio.land(g); view.squashV = -Math.min(6, g * .6); view.wobV.y -= 1.2; fx.dustPuff(p.x, p.z, 8, 1.4); break;
    case 'dash': audio.dash(); fx.dustPuff(p.x, p.z, 10, 2); break;
    case 'cut':
      fx.cut(selected, foods[selected].cut(g), p); audio.cut(); chef.pleased(); shake = .75; punch = 1.2; view.wobV.x += 2;
      toast(p.left < .45 ? 'One more and you are done' : `Sliced. ${Math.round(p.left * 100)}% left`, '', 1.2); break;
    case 'mend': foods[selected].mend(); fx.collected(p.x, p.y, p.z, true); audio.mend(); view.squashV = 5; toast(p.left === 1 ? 'Good as new' : 'Patched up', '', .9); break;
    case 'bonus': fx.collected(p.x, p.y, p.z, false); audio.bonus(); toast(`Garnish x${sim.combo}`, 'gold', .8); break;
    case 'over': gameOver(g); break;
  }
}
function gameOver() {
  const p = sim.player, id = selected;
  foods[id].root.visible = false; fx.ground(0, 0, 0, 1, 1, false); fx.keepScraps(); fx.shatter(id, foods[id].pieces(p.outline), p, extent(p.outline).top);
  audio.over(); chef.win(); shake = 1; overAge = 0; $('toast').className = '';
  const best = save.best[id], record = sim.score > best;
  if (record) { save.best[id] = sim.score; persist(); }
  $('overTitle').textContent = { tofu: 'Diced', butter: 'Sliced', watermelon: 'Split', garlic: 'Minced' }[id];
  $('oScore').textContent = sim.score.toLocaleString('en'); $('oNew').hidden = !record;
  $('oBestLabel').textContent = `Best, ${FOODS[id].name}`; $('oBest').textContent = save.best[id].toLocaleString('en');
  $('oWave').textContent = sim.wave; $('oClose').textContent = sim.closeCalls; $('oParry').textContent = sim.parries;
  window.Arcadia?.submitScore(sim.score, { food: id, wave: sim.wave });   // only present inside the Arcadia hub
  setState('over');
}

// ---------- UI ----------
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const SIZE = { garlic: 22, tofu: 48, butter: 72, watermelon: 100 };
for (const id of IDS) {
  const f = FOODS[id], b = el('button', 'card'), top = el('span', 'top');
  b.dataset.food = id; b.setAttribute('role', 'radio');
  top.append(el('span', 'name', f.name), el('span', 'mult', `x${f.mult.toFixed(1)}`)); b.append(top, el('span', 'level', f.level));
  for (const [n, v] of [['Size', SIZE[id]], ['Speed', f.speed / FOODS.garlic.speed * 100]]) { const s = el('span', 'stat', n), i = el('i'); i.style.setProperty('--v', `${v}%`); s.append(i); b.append(s); }
  b.append(el('span', 'perk', f.perk)); b.onclick = () => select(id); $('cards').append(b);
}
function refreshCards() {
  for (const b of $('cards').children) { const on = b.dataset.food === selected; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
  $('titleBest').textContent = Math.max(...Object.values(save.best)).toLocaleString('en');
}
function select(id, focus) {
  if (id !== selected) { selected = save.food = id; persist(); audio.unlock(); audio.click(); view.squashV = 4; }
  refreshCards(); if (focus) $('cards').querySelector(`[data-food=${id}]`).focus();
}
function toast(text, cls = '', secs = 1.1) {
  const t = $('toast'); t.className = ''; void t.offsetWidth; t.textContent = text; t.style.setProperty('--t', `${secs}s`); t.className = `show ${cls}`;
}
const shown = { left: -1, nerve: -1, score: -1, combo: 1, wave: 0, phase: '' };
function pop(e) { e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); }
function updateHud() {
  const p = sim.player;
  if (shown.score !== sim.score) $('score').textContent = (shown.score = sim.score).toLocaleString('en');
  if (shown.combo !== sim.combo) { const up = sim.combo > shown.combo; shown.combo = sim.combo; $('combo').textContent = `x${sim.combo}`; $('combo').classList.toggle('on', sim.combo > 1); if (up) pop($('combo')); }
  if (shown.wave !== sim.wave) { shown.wave = sim.wave; $('wave').textContent = Math.max(1, sim.wave); pop($('wave')); }
  if (shown.phase !== sim.phase) $('hud').dataset.phase = $('phase').textContent = shown.phase = sim.phase;
  const near = Math.round(sim.nerve * 10) / 10;
  if (shown.nerve !== near) { shown.nerve = near; $('nerve').textContent = `Front line x${near.toFixed(1)}`; $('nerve').classList.toggle('on', near > 1); }
  if (shown.left !== p.left) {
    shown.left = p.left; const pts = o => o.map(([x, y]) => `${(x * 20).toFixed(1)},${(-y * 20).toFixed(1)}`).join(' ');
    $('whole').setAttribute('points', pts(sim.food.outline)); $('remains').setAttribute('points', pts(p.outline));
    $('leftText').textContent = `${Math.round(p.left * 100)}%`; $('body').classList.toggle('low', p.left < .45);
  }
  $('dashArc').style.strokeDashoffset = 100 * p.cooldown / sim.food.cooldown; $('dash').classList.toggle('ready', p.cooldown === 0); $('dash').classList.toggle('armed', p.armed > 0 && input.dashHold);
}
function applySound(change) {
  Object.assign(save, change); persist(); audio.setMix(save);
  $('muteBtn').setAttribute('aria-pressed', save.muted);
  for (const k of ['music', 'sfx']) { $(`${k}On`).setAttribute('aria-pressed', save[`${k}On`]); $(k).value = Math.round(save[k] * 100); $(k).style.setProperty('--v', `${save[k] * 100}%`); $(`${k}Out`).textContent = $(k).value; }
}
applySound({});
const setMuted = muted => applySound({ muted });
$('muteBtn').onclick = e => { audio.unlock(); setMuted(!save.muted); if (e.detail) $('muteBtn').blur(); };
for (const k of ['music', 'sfx']) {
  $(k).oninput = () => { audio.unlock(); applySound({ [k]: $(k).value / 100, [`${k}On`]: true }); };
  $(k).onchange = () => { if (k === 'sfx') audio.click(); };
  $(`${k}On`).onclick = () => { audio.unlock(); applySound({ [`${k}On`]: !save[`${k}On`] }); };
}
const BUILT_IN = 'Playing the built-in beat.';
$('trackNote').textContent = BUILT_IN;
$('upload').onclick = () => $('file').click();
$('file').onchange = async () => {
  const f = $('file').files[0]; $('file').value = ''; if (!f) return;
  if (!/^audio\//.test(f.type) && !/\.(mp3|m4a|aac|ogg|wav|flac)$/i.test(f.name)) { $('trackNote').textContent = 'That is not an audio file. Try an MP3.'; return; }
  $('trackNote').textContent = 'Loading your track.';
  try { await audio.loadTrack(f); applySound({ musicOn: true }); $('trackNote').textContent = `Playing ${f.name}. It stays on this device.`; $('builtIn').hidden = false; }
  catch { $('trackNote').textContent = 'This browser could not play that file. Try another MP3.'; }
};
$('builtIn').onclick = () => { audio.useBeat(); $('builtIn').hidden = true; $('trackNote').textContent = BUILT_IN; $('upload').focus(); };
$('soundBtn').onclick = settings;
$('play').onclick = $('retry').onclick = $('pRetry').onclick = start;
$('switch').onclick = $('pQuit').onclick = toTitle;
$('resume').onclick = resume; $('pauseBtn').onclick = () => pause();

// ---------- input ----------
const MOVE = { KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0], KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1] };
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const c = e.code;
  if (c === 'KeyM' && !e.repeat) return setMuted(!save.muted);
  if (state === 'playing') {
    if (c in MOVE || c === 'Space') e.preventDefault();
    if (c in MOVE) input.keys.add(c);
    if (e.repeat) return;
    if (c === 'Space') input.jump = true;
    if (c.startsWith('Shift')) input.dash = input.dashHold = true;
    if (c === 'Escape' || c === 'KeyP') pause();
  } else if (e.repeat) return;
  else if (state === 'paused' || state === 'settings') {
    if (c === 'Escape' || c === 'KeyP') resume(); else if (c === 'KeyR' && state === 'paused') start();
  } else if (state === 'over' && c === 'KeyR') start();
  else if (state === 'title' && c in MOVE) {
    const d = MOVE[c][0] || MOVE[c][1]; e.preventDefault();
    select(IDS[(IDS.indexOf(selected) + d + IDS.length) % IDS.length], document.activeElement?.classList.contains('card'));
  } else if (state === 'title' && c === 'Enter' && !(document.activeElement instanceof HTMLButtonElement && document.activeElement.id !== 'play' && !document.activeElement.classList.contains('card'))) { e.preventDefault(); start(); }
});
addEventListener('keyup', e => { input.keys.delete(e.code); if (e.key === 'Shift') input.dashHold = false; });
addEventListener('blur', () => { input.keys.clear(); input.dashHold = false; input.drag = null; });
// Drag anywhere to steer, relative to where the drag began. A quick tap jumps.
$('view').addEventListener('pointerdown', e => {
  if (state !== 'playing' || input.drag) return;
  input.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, at: performance.now(), moved: false };
  try { $('view').setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
});
$('view').addEventListener('pointermove', e => {
  const d = input.drag; if (!d || d.id !== e.pointerId) return;
  d.dx = THREE.MathUtils.clamp((e.clientX - d.x) / 55, -1, 1); d.dy = THREE.MathUtils.clamp((e.clientY - d.y) / 55, -1, 1);
  if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) d.moved = true;
});
for (const t of ['pointerup', 'pointercancel']) $('view').addEventListener(t, e => {
  const d = input.drag; if (!d || d.id !== e.pointerId) return;
  if (t === 'pointerup' && !d.moved && performance.now() - d.at < 250) input.jump = true;
  input.drag = null;
});
$('tJump').addEventListener('pointerdown', e => { e.preventDefault(); input.jump = true; });
$('tDash').addEventListener('pointerdown', e => { e.preventDefault(); input.dash = input.dashHold = true; try { $('tDash').setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } });
for (const t of ['pointerup', 'pointercancel']) $('tDash').addEventListener(t, () => { input.dashHold = false; });
addEventListener('contextmenu', e => { if (state === 'playing') e.preventDefault(); });
function readInput() {
  let x = 0, z = 0;
  for (const k of input.keys) { x += MOVE[k][0]; z += MOVE[k][1]; }
  if (input.drag?.moved) { x += Math.abs(input.drag.dx) > .15 ? input.drag.dx : 0; z += Math.abs(input.drag.dy) > .35 ? input.drag.dy : 0; }
  const out = { x: THREE.MathUtils.clamp(x, -1, 1), z: THREE.MathUtils.clamp(z, -1, 1), jump: input.jump, dash: input.dash, dashHold: input.dashHold };
  input.jump = input.dash = false;
  return out;
}

// ---------- safety ----------
let lost = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pause(); audio.suspend(); } else { last = performance.now(); audio.resume(); }
});
$('view').addEventListener('webglcontextlost', e => {
  e.preventDefault(); lost = true; pause();
  $('fatal').textContent = 'The graphics driver reset. Restoring the kitchen.'; $('fatal').hidden = false;
});
$('view').addEventListener('webglcontextrestored', () => {
  lost = false; env = makeEnvironment(renderer); scene.environment = env.texture; needsResize = needsPaint = true; $('fatal').hidden = true;
});

// ---------- per-frame visuals ----------
const TITLE_SLOTS = [[-2.25, -2.8], [-1.1, -4], [2.05, -2.6]];   // the three foods not selected
function animateTitle(dt) {
  const narrow = camera.aspect < 1.05, k = damp(7, dt);
  let slot = 0;
  IDS.forEach((id, i) => {
    const r = foods[id].root, on = id === selected, [sx, sz] = on ? [0, 0] : TITLE_SLOTS[slot++];
    const x = on ? (narrow ? 0 : .4) : sx, z = on ? -.5 : sz, far = Math.hypot(r.position.x - x, r.position.z - z);
    r.visible = true; r.position.x = lerp(r.position.x, x, k); r.position.z = lerp(r.position.z, z, k);
    r.position.y = Math.min(1, far * .4) * (far > .02 ? 1 : 0);
    r.rotation.set(0, on ? r.rotation.y + dt * .6 : lerp(r.rotation.y % 6.2832, .35 * (i - 1.5), k), 0);
    const s = on ? view.squash : 1; r.scale.set(2 - s, s, 2 - s);
  });
}
function springs(dt) {
  view.squashV += (-(view.squash - 1) * 320 - view.squashV * 20) * dt; view.squash = THREE.MathUtils.clamp(view.squash + view.squashV * dt, .84, 1.14);
  view.wobV.addScaledVector(view.wob, -260 * dt).multiplyScalar(Math.exp(-6 * dt)); view.wob.addScaledVector(view.wobV, dt).clampLength(0, .16);
  mats.wobble.value.copy(view.wob);
}
function animatePlayer(dt) {
  const p = sim.player, food = foods[selected], r = food.root;
  view.wobV.x -= (p.vx - view.px) * .16; view.wobV.y -= (p.vz - view.pz) * .16; view.px = p.vx; view.pz = p.vz;
  // The tuck is instant in the hitbox, so the mesh shrinks within a frame or two.
  view.tuck = lerp(view.tuck, p.tuck > 0 ? TUCK_SCALE : 1, damp(45, dt));
  const s = view.squash * view.tuck, w = (2 - view.squash) * view.tuck;
  view.lean = lerp(view.lean, -p.vx * .012, damp(12, dt)); view.pitch = lerp(view.pitch, p.vz * .012, damp(12, dt));
  r.position.set(p.x, p.y, p.z); r.scale.set(w, s, w); r.rotation.set(view.pitch, 0, view.lean);
  food.outline.visible = p.tuck > 0;
  const e = extent(p.outline); fx.ground(p.x, p.y, p.z, (e.right - e.left) * view.tuck, sim.food.d * view.tuck);
  r.visible = p.invuln === 0 || Math.floor(p.invuln * 14) % 2 === 0;
  if (selected === 'butter' && p.grounded && Math.hypot(p.vx, p.vz) > 1) fx.smear(p.x, p.z);
  audio.slide(p.grounded ? Math.hypot(p.vx, p.vz) : 0);
}
function animateCamera(dt) {
  const narrow = Math.max(0, 1.25 - camera.aspect), sway = calm.matches ? 0 : 1, a = camera.aspect;
  let px, py, pz, lx, ly, lz, fov = 48;
  if (state === 'title' || state === 'settings' || state === 'loading') {
    [px, py, pz, lx, ly, lz] = a < 1.05 ? [0, 2.5, 7.4, 0, 1.4, -4] : [-.1, 1.75, 5.6, .15, 1.55, -5];
    px += Math.sin(time * .23) * .3 * sway; py += Math.sin(time * .31) * .1 * sway; fov = 46 + narrow * 22;
  } else if (state === 'over') {
    const p = sim.player, u = Math.min(1, overAge / 1.4), side = a < 1.05 ? 0 : -1.9;
    [px, py, pz, lx, ly, lz] = [p.x * .8 + side * .6, lerp(3, 2.6, u), p.z + (a < 1.05 ? 6 : 5.5), p.x + side, a < 1.05 ? -1.1 : .6, p.z - 1.2]; fov = 46 + narrow * 14;
  } else {
    const p = sim.player;
    [px, py, pz, lx, ly, lz] = [p.x * .5, 2.75 + p.y * .12, 6.4 + p.z * .82 + narrow * 3, p.x * .32, .45, -7 + p.z * .5]; fov = 50 + narrow * 20;
    px += Math.sin(time * .7) * .05 * sway; py += Math.sin(time * 1.1) * .035 * sway;
  }
  const k = damp(state === 'over' ? 2.6 : state === 'playing' ? 9 : 3.2, dt);
  cam.pos.x = lerp(cam.pos.x, px, k); cam.pos.y = lerp(cam.pos.y, py, k); cam.pos.z = lerp(cam.pos.z, pz, k);
  cam.look.x = lerp(cam.look.x, lx, k); cam.look.y = lerp(cam.look.y, ly, k); cam.look.z = lerp(cam.look.z, lz, k);
  camera.position.copy(cam.pos);
  shake = Math.max(0, shake - dt * 2.2); punch = Math.max(0, punch - dt * 6);
  const q = shake * shake * .22 * sway;
  camera.position.x += Math.sin(time * 71) * q; camera.position.y += Math.sin(time * 83 + 1) * q;
  camera.lookAt(cam.look);
  // Title: slide the picture right and up so the chef and food sit clear of the type and the menu.
  const on = state === 'title' || state === 'settings', nx = on && a >= 1.05 ? -.13 : 0, ny = on ? (a < 1.05 ? .16 : .15) : 0;
  cam.ox = lerp(cam.ox, nx, k); cam.oy = lerp(cam.oy, ny, k);
  if (Math.abs(cam.ox) + Math.abs(cam.oy) > .001) camera.setViewOffset(innerWidth, innerHeight, cam.ox * innerWidth, cam.oy * innerHeight, innerWidth, innerHeight);
  else if (camera.view?.enabled) camera.clearViewOffset();
  const f = lerp(camera.fov, fov, k) - punch * dt * 26 * sway;
  if (Math.abs(f - camera.fov) > .001) { camera.fov = f; camera.updateProjectionMatrix(); }
}

function advance(real) {
  let dt = real;
  if (state === 'playing') { dt = sim.step(real, readInput()); if (state === 'playing') updateHud(); }
  else if (state === 'over') { overAge += real; dt = real * (overAge < .12 ? .02 : overAge < .8 ? .35 : 1); if (overAge > .9 && sim) for (const g of sim.groups) g.done = true; }
  time += dt;
  if (state === 'title' || state === 'settings') { springs(real); animateTitle(real); const q = foods[selected].root.position; fx.ground(q.x, q.y, q.z, FOODS[selected].w, FOODS[selected].d); }
  if (state === 'playing') { springs(dt); animatePlayer(dt); if (sim.stun === 0 && chef.pose === 'stun') chef.stun(false); }
  chef.update(dt, time); kitchen.update(time, ratio);
  flash = Math.max(0, flash - real * 7); renderer.toneMappingExposure = 1 + flash * .18;
  fx.update(dt, time, innerHeight * ratio / (2 * Math.tan(camera.fov * Math.PI / 360)), sim ? { garnish: sim.garnish, mends: sim.player.cuts.length > 0, passed: sim.player.z } : {});
  animateCamera(real);
}

let needsPaint = true, last = performance.now(), slowFrames = 0, frames = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.max(0, (now - last) / 1000); last = now;
  if (lost || (qa && window.cleanCut.manual)) return;
  if (needsResize) resize();
  if (state === 'paused') { if (!needsPaint) return; needsPaint = false; } else needsPaint = true;
  if (state !== 'paused') advance(Math.min(raw, MAX_DT));
  composer.render();
  // Lower internal resolution if the GPU cannot hold 60 fps; never raise it again mid-session.
  if (!qa && raw < .25 && state !== 'paused') {
    frames++; if (raw > .0215) slowFrames++;
    if (frames >= 90) { if (slowFrames > 45 && quality > .5) { quality *= .82; needsResize = true; } frames = slowFrames = 0; }
  }
}

// Test hook, only present at #qa: `manual` stops the loop so tests can step and render on demand.
const qa = location.hash === '#qa';
if (qa) window.cleanCut = { get sim() { return sim; }, get state() { return state; }, fx, chef, foods, renderer, scene, camera, audio, save, advance, select, input, manual: false, render() { if (needsResize) resize(); composer.render(); } };
resize(); IDS.forEach((id, i) => foods[id].root.position.set(i - 1.5, 0, -3));
toTitle();
renderer.compile(scene, camera);
requestAnimationFrame(frame);
