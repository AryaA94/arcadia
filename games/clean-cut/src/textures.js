// Canvas-generated PBR texture sets. No image files are loaded anywhere in the game.
import * as THREE from 'three';

let seed = 1;
const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const r = (a, b) => a + rnd() * (b - a);

function canvas(w, h, fill) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, w, h);
  return g;
}
function tex(g, { srgb = false, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(g.canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const set = (map, rough, bump, repeat) => ({
  map: tex(map, { srgb: true, repeat }), roughnessMap: tex(rough, { repeat }), bumpMap: tex(bump, { repeat }),
});
function speckle(g, n, colors, r0, r1, alpha = 1) {
  g.globalAlpha = alpha;
  const { width: w, height: h } = g.canvas;
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[i % colors.length];
    g.beginPath(); g.arc(rnd() * w, rnd() * h, r(r0, r1), 0, 7); g.fill();
  }
  g.globalAlpha = 1;
}

// Staves run lengthwise (canvas y = counter length).
export function wood({ w = 1024, h = 2048, staves = 9, tone = [30, 46, 44], scars = 60, repeat = [1, 1] } = {}) {
  seed = 11;
  const c = canvas(w, h, '#000'), ro = canvas(w, h, '#666'), b = canvas(w, h, '#999');
  const sw = w / staves;
  for (let s = 0; s < staves; s++) {
    let y = -r(0, 600);
    while (y < h) {
      const len = r(700, 1300), hue = tone[0] + r(-4, 4), sat = tone[1] + r(-6, 6), lit = tone[2] + r(-8, 7);
      c.save(); c.beginPath(); c.rect(s * sw, y, sw, len); c.clip();
      c.fillStyle = `hsl(${hue} ${sat}% ${lit}%)`; c.fillRect(s * sw, y, sw, len);
      const cx = s * sw + r(-.3, 1.3) * sw, bend = r(-26, 26), ph = r(0, 6);
      for (let i = 0; i < 46; i++) {
        const x = s * sw + i / 46 * sw * 1.1 + r(-2, 2), dark = rnd() < .6;
        c.strokeStyle = dark ? `hsl(${hue - 6} ${sat + 6}% ${lit - r(6, 17)}% / ${r(.15, .55)})` : `hsl(${hue + 4} ${sat}% ${lit + 9}% / .25)`;
        c.lineWidth = r(.6, 2.6); c.beginPath();
        for (let q = 0; q <= 12; q++) {
          const yy = y + q / 12 * len, pull = Math.exp(-((q / 12 - .5) ** 2) * 9) * bend * Math.sign(x - cx);
          c.lineTo(x + pull + Math.sin(q * .8 + ph) * 3, yy);
        }
        c.stroke();
      }
      c.restore();
      ro.fillStyle = `rgb(0 ${r(74, 104)} 0)`; ro.fillRect(s * sw, y, sw, len);
      c.fillStyle = '#1a0c05'; c.fillRect(s * sw, y, sw, 2.5);
      b.fillStyle = '#333'; b.fillRect(s * sw, y, sw, 3);
      y += len;
    }
    c.fillStyle = 'rgb(20 9 4 / .8)'; c.fillRect(s * sw - 1.2, 0, 2.4, h);
    b.fillStyle = '#333'; b.fillRect(s * sw - 1.5, 0, 3, h);
  }
  for (let i = 0; i < 9000; i++) {                    // pores
    const x = rnd() * w, y = rnd() * h, l = r(5, 26);
    c.fillStyle = `rgb(40 20 8 / ${r(.1, .4)})`; c.fillRect(x, y, 1, l);
    b.fillStyle = 'rgb(90 90 90 / .5)'; b.fillRect(x, y, 1, l);
  }
  for (let i = 0; i < scars; i++) {                   // knife scars, mostly crosswise
    const x = r(0, w), y = r(0, h), l = r(40, 260), a = r(-.35, .35) + (rnd() < .2 ? 1.4 : 0);
    const dx = Math.cos(a) * l, dy = Math.sin(a) * l;
    for (const [g, col, lw] of [[c, `rgb(255 222 176 / ${r(.15, .4)})`, 1.2], [ro, 'rgb(0 190 0 / .7)', 2], [b, '#222', 1.6]]) {
      g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx, y + dy); g.stroke();
    }
  }
  speckle(ro, 60, ['rgb(0 150 0)', 'rgb(0 60 0)'], 30, 130, .1);
  return set(c, ro, b, repeat);
}

export function tofu() {
  seed = 21;
  const c = canvas(512, 512, '#f1e8d6'), ro = canvas(512, 512, 'rgb(0 120 0)'), b = canvas(512, 512, '#bbb');
  speckle(c, 90, ['#fff8ea', '#e5d8bf'], 20, 70, .12);
  for (let i = 0; i < 900; i++) {
    const x = rnd() * 512, y = rnd() * 512, s = rnd() ** 3 * 5 + .7;
    c.fillStyle = `rgb(178 156 118 / ${r(.2, .6)})`; c.beginPath(); c.ellipse(x, y, s, s * r(.6, 1), rnd() * 3, 0, 7); c.fill();
    b.fillStyle = `rgb(40 40 40 / ${r(.4, .9)})`; b.beginPath(); b.arc(x, y, s, 0, 7); b.fill();
    ro.fillStyle = 'rgb(0 210 0 / .5)'; ro.beginPath(); ro.arc(x, y, s, 0, 7); ro.fill();
  }
  // press-cloth weave
  b.globalAlpha = .07; b.fillStyle = '#000';
  for (let i = 0; i < 512; i += 8) { b.fillRect(i, 0, 3, 512); b.fillRect(0, i, 512, 3); }
  return set(c, ro, b);
}

export function butter() {
  seed = 31;
  const c = canvas(512, 512, '#f3bd3a'), ro = canvas(512, 512, 'rgb(0 74 0)'), b = canvas(512, 512, '#aaa');
  speckle(c, 70, ['#ffd566', '#e0a52c'], 30, 90, .16);
  for (let i = 0; i < 70; i++) {                     // spreading streaks
    const y = rnd() * 512;
    c.strokeStyle = `rgb(255 224 130 / ${r(.1, .4)})`; b.strokeStyle = `rgb(60 60 60 / ${r(.1, .35)})`;
    for (const g of [c, b]) { g.lineWidth = r(1, 5); g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(170, y + r(-9, 9), 340, y + r(-9, 9), 512, y); g.stroke(); }
    ro.fillStyle = `rgb(0 ${r(50, 130)} 0 / .3)`; ro.fillRect(0, y, 512, r(2, 12));
  }
  return set(c, ro, b);
}
// Waxed paper sleeve with tablespoon marks.
export function wrapper() {
  seed = 33;
  const c = canvas(512, 256, '#ece7da'), ro = canvas(512, 256, 'rgb(0 130 0)'), b = canvas(512, 256, '#999');
  c.fillStyle = '#1f4f8f'; c.fillRect(0, 0, 512, 22); c.fillRect(0, 234, 512, 22);
  for (let i = 1; i < 8; i++) c.fillRect(i * 64 - 1.5, 60, 3, 136);
  for (let i = 0; i < 60; i++) {
    b.strokeStyle = rnd() < .5 ? '#ddd' : '#555'; b.lineWidth = r(.5, 2);
    b.beginPath(); b.moveTo(rnd() * 512, rnd() * 256); b.lineTo(rnd() * 512, rnd() * 256); b.stroke();
  }
  return set(c, ro, b);
}

export function melonRind() {
  seed = 41;
  const c = canvas(1024, 512, '#6fa544'), ro = canvas(1024, 512, 'rgb(0 82 0)'), b = canvas(1024, 512, '#888');
  speckle(c, 1600, ['#86b957', '#5b9138', '#a0c86a'], 2, 9, .35);
  for (let i = 0; i < 11; i++) {                     // jagged stripes from pole to pole
    const x = (i + .5) / 11 * 1024;
    for (let pass = 0; pass < 3; pass++) {
      c.strokeStyle = ['#17401f', '#0f3018', '#245a2a'][pass]; c.globalAlpha = [.95, .7, .5][pass];
      c.lineWidth = [30, 14, 6][pass]; c.lineJoin = 'round'; c.beginPath();
      for (let y = -10; y <= 522; y += 13) c.lineTo(x + r(-13, 13) * (pass ? 1.6 : 1), y);
      c.stroke();
    }
  }
  c.globalAlpha = 1;
  for (const y of [0, 512]) {
    const g = c.createLinearGradient(0, y, 0, y ? 440 : 72); g.addColorStop(0, '#c9c76f'); g.addColorStop(1, 'rgb(150 180 80 / 0)');
    c.fillStyle = g; c.fillRect(0, y ? 440 : 0, 1024, 72);
  }
  speckle(ro, 300, ['rgb(0 120 0)', 'rgb(0 50 0)'], 4, 22, .2);
  return set(c, ro, b);
}
export function melonFlesh() {
  seed = 43;
  const c = canvas(512, 512, '#1c4a22'), ro = canvas(512, 512, 'rgb(0 150 0)'), b = canvas(512, 512, '#999');
  const g = c.createRadialGradient(256, 256, 0, 256, 256, 256);
  for (const [o, k] of [[0, '#e01f2c'], [.55, '#d3172a'], [.8, '#dc3440'], [.86, '#f7c9b4'], [.91, '#e9efc8'], [.95, '#7fae52'], [1, '#1b4a22']]) g.addColorStop(o, k);
  c.fillStyle = g; c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 1500; i++) {
    const a = rnd() * 7, q = Math.sqrt(rnd()) * 200;
    c.fillStyle = `rgb(255 ${r(70, 130)} ${r(70, 110)} / .16)`; c.fillRect(256 + Math.cos(a) * q, 256 + Math.sin(a) * q, r(1, 4), r(1, 4));
    b.fillStyle = `rgb(60 60 60 / .3)`; b.fillRect(256 + Math.cos(a) * q, 256 + Math.sin(a) * q, 3, 3);
  }
  for (let ring = 0; ring < 2; ring++) for (let i = 0; i < 13 + ring * 5; i++) {
    const a = i / (13 + ring * 5) * Math.PI * 2 + r(-.1, .1), q = 95 + ring * 62 + r(-10, 10);
    c.save(); c.translate(256 + Math.cos(a) * q, 256 + Math.sin(a) * q); c.rotate(a + Math.PI / 2);
    c.fillStyle = '#1d0f0b'; c.beginPath(); c.ellipse(0, 0, 5, 10, 0, 0, 7); c.fill();
    c.fillStyle = 'rgb(255 255 255 / .35)'; c.fillRect(-2, -5, 1.5, 5); c.restore();
  }
  return set(c, ro, b);
}

export function garlic() {
  seed = 51;
  const c = canvas(512, 512, '#efe4d0'), ro = canvas(512, 512, 'rgb(0 150 0)'), b = canvas(512, 512, '#888');
  for (let i = 0; i < 130; i++) {                    // papery veins, root to tip
    const x = rnd() * 512, purple = rnd() < .3;
    c.strokeStyle = purple ? `rgb(150 92 128 / ${r(.1, .4)})` : `rgb(${rnd() < .5 ? '255 252 240' : '200 178 142'} / ${r(.08, .3)})`;
    b.strokeStyle = rnd() < .5 ? '#eee' : '#333';
    for (const g of [c, b]) { g.lineWidth = r(.7, 4); g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + r(-18, 18), 170, x + r(-18, 18), 340, x + r(-8, 8), 512); g.stroke(); }
  }
  const root = c.createLinearGradient(0, 512, 0, 400); root.addColorStop(0, '#8d6b45'); root.addColorStop(1, 'rgb(180 150 110 / 0)');
  c.fillStyle = root; c.fillRect(0, 400, 512, 112);
  const tip = c.createLinearGradient(0, 0, 0, 110); tip.addColorStop(0, '#9a7748'); tip.addColorStop(1, 'rgb(190 160 110 / 0)');
  c.fillStyle = tip; c.fillRect(0, 0, 512, 110);
  return set(c, ro, b);
}

export function cloth({ base, line, repeat = [2, 2] }) {
  seed = 61;
  const c = canvas(256, 256, base), ro = canvas(256, 256, 'rgb(0 215 0)'), b = canvas(256, 256, '#888');
  for (let i = 0; i < 256; i += 4) for (const g of [c, b]) {
    g.globalAlpha = g === c ? .12 : .35; g.fillStyle = line;
    g.fillRect(i, 0, 1.6, 256); g.fillRect(0, i, 256, 1.6); g.globalAlpha = 1;
  }
  return set(c, ro, b, repeat);
}

export function steel({ base = '#b9b4ac', vertical = false, repeat = [1, 1] } = {}) {
  seed = 71;
  const c = canvas(512, 512, base), ro = canvas(512, 512, 'rgb(0 90 0)'), b = canvas(512, 512, '#888');
  for (let i = 0; i < 1500; i++) {
    const p = rnd() * 512, q = rnd() * 512, l = r(60, 400), box = vertical ? [p, q, 1, l] : [q, p, l, 1];
    c.fillStyle = rnd() < .5 ? 'rgb(255 255 255 / .06)' : 'rgb(0 0 0 / .07)'; c.fillRect(...box);
    ro.fillStyle = `rgb(0 ${r(60, 150)} 0 / .3)`; ro.fillRect(...box);
    b.fillStyle = rnd() < .5 ? 'rgb(255 255 255 / .1)' : 'rgb(0 0 0 / .1)'; b.fillRect(...box);
  }
  speckle(ro, 40, ['rgb(0 170 0)'], 10, 50, .12);
  return set(c, ro, b, repeat);
}
export function tiles() {
  seed = 81;
  const c = canvas(512, 512, '#0c0a09'), ro = canvas(512, 512, 'rgb(0 220 0)'), b = canvas(512, 512, '#111');
  for (let y = 0; y < 8; y++) for (let x = -1; x < 4; x++) {
    const px = x * 128 + (y % 2) * 64 + 2, py = y * 64 + 2, l = r(11, 18);
    c.fillStyle = `hsl(20 16% ${l}%)`; c.fillRect(px, py, 124, 60);
    ro.fillStyle = `rgb(0 ${r(40, 90)} 0)`; ro.fillRect(px, py, 124, 60);
    b.fillStyle = '#bbb'; b.fillRect(px, py, 124, 60);
  }
  return set(c, ro, b, [5, 2.5]);
}

// Soft round sprite for steam, glows and dust.
export function glow(stops = [[0, 1], [.4, .35], [1, 0]]) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), k = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [o, a] of stops) k.addColorStop(o, `rgb(255 255 255 / ${a})`);
  g.fillStyle = k; g.fillRect(0, 0, 128, 128);
  return tex(g, { srgb: true });
}
// Trail behind a slash: bright at the blade, fading back.
export function trail() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 128;
  const g = c.getContext('2d'), k = g.createLinearGradient(0, 128, 0, 0);
  k.addColorStop(0, 'rgb(255 255 255 / 1)'); k.addColorStop(.05, 'rgb(255 255 255 / .5)'); k.addColorStop(.3, 'rgb(255 255 255 / .14)'); k.addColorStop(1, 'rgb(255 255 255 / 0)');
  g.fillStyle = k; g.fillRect(0, 0, 4, 128);
  const t = tex(g, { srgb: true }); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
export function star() {
  const g = canvas(128, 128, '#000'); g.clearRect(0, 0, 128, 128); g.translate(64, 64);
  for (let i = 0; i < 4; i++) {
    g.rotate(Math.PI / 2);
    const k = g.createLinearGradient(0, 0, 62, 0); k.addColorStop(0, '#fff'); k.addColorStop(1, 'rgb(255 255 255 / 0)');
    g.fillStyle = k; g.beginPath(); g.moveTo(0, -5); g.lineTo(62, 0); g.lineTo(0, 5); g.fill();
  }
  return tex(g, { srgb: true });
}
