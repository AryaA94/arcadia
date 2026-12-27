// Food meshes. Dimensions and silhouettes come straight from rules.js, so what you see is the hitbox.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { FOODS, GARLIC_PROFILE, cutEnds } from './rules.js';
import * as T from './textures.js';

const mats = {};
// Cheap subsurface look: light bleeds through thin edges and into the shadow side. No extra passes.
function translucent(mat, color, amount, wobble) {
  mat.onBeforeCompile = s => {
    s.uniforms.bleed = { value: new THREE.Color(color).multiplyScalar(amount) };
    s.fragmentShader = 'uniform vec3 bleed;\n' + s.fragmentShader.replace('#include <opaque_fragment>', `
      float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
      outgoingLight += bleed * diffuseColor.rgb * (0.35 + 1.5 * edge * edge);
      #include <opaque_fragment>`);
    if (wobble) {
      s.uniforms.wobble = wobble;
      s.vertexShader = 'uniform vec2 wobble;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float bend = pow(max(position.y, 0.0) / ${FOODS.tofu.h.toFixed(3)}, 1.6);
        transformed.xz += wobble * bend;
        transformed.y -= dot(wobble, wobble) * bend * 0.6;`);
    }
  };
  mat.customProgramCacheKey = () => wobble ? 'food-jiggle' : 'food';
  return mat;
}
export function foodMaterials() {
  if (mats.tofu) return mats;
  const phys = (maps, o) => new THREE.MeshPhysicalMaterial({ roughness: 1, ...maps, ...o });
  const sheen = (color, k) => ({ sheen: k, sheenColor: new THREE.Color(color), sheenRoughness: .35 });
  const tofuMaps = T.tofu(), butterMaps = T.butter(), fleshMaps = T.melonFlesh();
  mats.wobble = { value: new THREE.Vector2() };           // the top of the tofu lags behind its base
  const tofuLook = { bumpScale: 1.1, clearcoat: .22, clearcoatRoughness: .32 };
  mats.tofu = translucent(phys(tofuMaps, tofuLook), '#ffc98a', .3, mats.wobble);
  mats.tofuPiece = translucent(phys(tofuMaps, tofuLook), '#ffc98a', .3);
  mats.butter = translucent(phys(butterMaps, { bumpScale: .8, clearcoat: .8, clearcoatRoughness: .18 }), '#ff9d1e', .34);
  mats.wrapper = phys(T.wrapper(), { bumpScale: .35 });
  mats.watermelon = phys(T.melonRind(), { bumpScale: .4, clearcoat: .75, clearcoatRoughness: .2 });
  mats.flesh = translucent(phys(fleshMaps, { bumpScale: 1.2, clearcoat: .45, clearcoatRoughness: .5, envMapIntensity: .35, side: THREE.DoubleSide }), '#ff2a20', .15);
  mats.garlic = translucent(phys(T.garlic(), { bumpScale: .35, ...sheen('#ffe9cf', .6) }), '#ffb878', .28);
  mats.garlicFlesh = translucent(phys({}, { color: '#cdb985', roughness: .38, clearcoat: .7, clearcoatRoughness: .25, side: THREE.DoubleSide }), '#ffd38a', .2);
  mats.seed = new THREE.MeshStandardMaterial({ color: '#1a0d08', roughness: .35 });
  mats.flake = new THREE.MeshStandardMaterial({ map: mats.garlic.map, roughness: .8, side: THREE.DoubleSide });
  mats.outline = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 2.1, 2.4), side: THREE.BackSide, fog: false });
  return mats;
}
const insideOf = { tofu: 'tofu', butter: 'butter', watermelon: 'flesh', garlic: 'garlicFlesh' };

const base = {
  tofu: f => new RoundedBoxGeometry(f.w, f.h, f.d, 4, .06).translate(0, f.h / 2, 0),
  butter: f => new RoundedBoxGeometry(f.w, f.h, f.d, 4, .06).translate(0, f.h / 2, 0),
  watermelon: f => new THREE.SphereGeometry(.5, 48, 30).rotateZ(Math.PI / 2).scale(f.w, f.h, f.d).translate(0, f.h / 2, 0),
  garlic: f => {
    // Extra rows on each straight run: same silhouette, finer shading.
    const rows = GARLIC_PROFILE.flatMap(([y, r], i, p) => p[i + 1] ? [0, .5].map(t => [y + (p[i + 1][0] - y) * t, r + (p[i + 1][1] - r) * t]) : [[y, r]]);
    const pts = [new THREE.Vector2(0, 0), ...rows.map(([y, r]) => new THREE.Vector2(r * f.w, y * f.h)), new THREE.Vector2(0, f.h)];
    const g = new THREE.LatheGeometry(pts, 40);
    g.scale(1, 1, f.d / f.w); g.computeVertexNormals();
    return g;
  },
};
// ---------- slicing ----------
// Cut a non-indexed geometry by the plane nx*x + ny*y = d. Triangles crossing the plane are split on
// it. Everything beyond is projected onto the plane along x or y, which closes the solid with a flat
// face (material group 1) whose silhouette matches rules.js `clip()`. `ends` are the cut's end points
// on the silhouette; a projection that would overshoot snaps to the nearer one (on the midline if `round`).
function cutGeometry(geo, [nx, ny, d], keep, ends, round) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, U = geo.attributes.uv.array, tris = P.length / 9;
  const wasInner = geo.groups.length > 1 ? geo.groups[1].start / 3 : tris, alongX = Math.abs(nx) >= Math.abs(ny);
  const along = (x, y) => nx * y - ny * x, t0 = ends ? along(...ends[0]) : -Infinity, t1 = ends ? along(...ends[1]) : Infinity;
  // Output buffers: 0 outer skin, 1 earlier cut faces, 2 this cut. Sized for the worst case, trimmed below.
  const bufs = [0, 1, 2].map(() => ({ n: 0, v: new Float32Array(tris * 9 * 8) }));
  const add = (o, x, y, z, a, b, c, u, w) => { const v = o.v, i = o.n++ * 8; v[i] = x; v[i + 1] = y; v[i + 2] = z; v[i + 3] = a; v[i + 4] = b; v[i + 5] = c; v[i + 6] = u; v[i + 7] = w; };
  const copy = (o, v) => add(o, v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
  const read = i => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], U[i * 2], U[i * 2 + 1]];
  const side = i => (nx * P[i * 3] + ny * P[i * 3 + 1] - d) * keep;
  const project = (x, y, z) => {
    const s = nx * x + ny * y - d; if (alongX) x -= s / nx; else y -= s / ny;
    const at = along(x, y), end = at < t0 - 1e-6 ? ends[0] : at > t1 + 1e-6 ? ends[1] : null;
    if (end) { x = end[0]; y = end[1]; if (round) z = 0; }
    add(bufs[2], x, y, z, nx * keep, ny * keep, 0, 0, 0);
  };
  const fan = (poly, each) => { for (let i = 2; i < poly.length; i++) { each(poly[0]); each(poly[i - 1]); each(poly[i]); } };
  for (let t = 0; t < tris; t++) {
    const i = t * 3, s = [side(i), side(i + 1), side(i + 2)], into = bufs[t >= wasInner ? 1 : 0], hi = Math.max(s[0], s[1], s[2]), lo = Math.min(s[0], s[1], s[2]);
    if (hi <= 1e-6) { for (let v = i; v < i + 3; v++) add(into, P[v * 3], P[v * 3 + 1], P[v * 3 + 2], N[v * 3], N[v * 3 + 1], N[v * 3 + 2], U[v * 2], U[v * 2 + 1]); continue; }
    if (lo > 0) { for (let v = i; v < i + 3; v++) project(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); continue; }
    const tri = [read(i), read(i + 1), read(i + 2)], inside = [], beyond = [];
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3; (s[k] <= 0 ? inside : beyond).push(tri[k]);
      if (s[k] <= 0 !== s[j] <= 0) { const q = s[k] / (s[k] - s[j]), m = tri[k].map((x, c) => x + (tri[j][c] - x) * q); inside.push(m); beyond.push(m); }
    }
    fan(inside, v => copy(into, v)); fan(beyond, v => project(v[0], v[1], v[2]));
  }
  const cap = bufs[2], lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < cap.n * 8; i += 8) { const p = cap.v[i + 2], q = along(cap.v[i], cap.v[i + 1]); lo[0] = Math.min(lo[0], p); hi[0] = Math.max(hi[0], p); lo[1] = Math.min(lo[1], q); hi[1] = Math.max(hi[1], q); }
  for (let i = 0; i < cap.n * 8; i += 8) { cap.v[i + 6] = (cap.v[i + 2] - lo[0]) / Math.max(1e-6, hi[0] - lo[0]); cap.v[i + 7] = (along(cap.v[i], cap.v[i + 1]) - lo[1]) / Math.max(1e-6, hi[1] - lo[1]); }
  const [outer, old, fresh] = bufs.map(o => o.n), total = outer + old + fresh, all = new Float32Array(total * 8);
  let at = 0; for (const o of bufs) { all.set(o.v.subarray(0, o.n * 8), at); at += o.n * 8; }
  const g = new THREE.BufferGeometry();
  for (const [name, n, off] of [['position', 3, 0], ['normal', 3, 3], ['uv', 2, 6]]) {
    const a = new Float32Array(total * n); for (let i = 0; i < total; i++) for (let k = 0; k < n; k++) a[i * n + k] = all[i * 8 + off + k];
    g.setAttribute(name, new THREE.BufferAttribute(a, n));
  }
  g.addGroup(0, outer, 0); g.addGroup(outer, old + fresh, 1);
  g.userData.empty = outer + old === 0;      // nothing left on this side
  return g;
}

const shadow = m => { m.castShadow = m.receiveShadow = true; return m; };

export function buildFood(id) {
  const f = FOODS[id], m = foodMaterials(), root = new THREE.Group(), inner = m[insideOf[id]];
  const part = (geo, mat, inside = inner) => { const g = geo.index ? geo.toNonIndexed() : geo; g.clearGroups(); g.addGroup(0, g.attributes.position.count, 0); const o = shadow(new THREE.Mesh(g, [mat, inside])); root.add(o); return o; };
  const mesh = part(base[id](f), m[id]), parts = [mesh];
  if (id === 'butter') parts.push(part(new RoundedBoxGeometry(f.w * .42, f.h, f.d, 4, .06).translate(-f.w * .29, f.h / 2, 0).scale(1, 1.006, 1.012), m.wrapper));
  // Tuck cue: an inverted hull around the exact silhouette, pushed out from the centre.
  const outline = new THREE.Mesh(mesh.geometry, m.outline); outline.visible = false; root.add(outline);
  const fitHull = () => {
    const g = mesh.geometry; g.computeBoundingBox(); const h = g.boundingBox.max.y, w = g.boundingBox.max.x * 2;
    outline.geometry = g; outline.scale.set(1 + .08 / w, 1 + .08 / h, 1 + .08 / f.d); outline.position.y = -.04;
  };
  fitHull();
  const history = [], round = id === 'garlic' || id === 'watermelon';
  return {
    root, mesh, outline, id,
    // Applies a cut from the simulation and returns the piece that came off, placed relative to the
    // new origin.
    cut({ plane, dx, dy, before }) {
      const ends = cutEnds(before, plane);
      history.push(parts.map(p => p.geometry));
      const off = new THREE.Group();
      for (const p of parts) {
        const kept = cutGeometry(p.geometry, plane, 1, ends, round), lost = cutGeometry(p.geometry, plane, -1, ends, round);
        if (lost.userData.empty) lost.dispose(); else off.add(shadow(new THREE.Mesh(lost.translate(-dx, -dy, 0), pieceMats(p.material))));
        p.geometry = kept.translate(-dx, -dy, 0); p.visible = !kept.userData.empty;
      }
      fitHull();
      return asPiece(off, [-plane[0], -plane[1]]);
    },
    mend() {
      const last = history.pop(); if (!last) return;
      parts.forEach((p, i) => { p.geometry.dispose(); p.geometry = last[i]; p.visible = true; });
      parts.forEach(p => { p.visible = !p.geometry.userData.empty; }); fitHull();
    },
    // What is left falls into these pieces when the run ends.
    pieces(shape) { return buildPieces(id, parts, shape); },
    reset() { while (history.length) this.mend(); outline.visible = false; root.visible = true; },
  };
}
// Loose pieces must not share the player's jiggle.
const pieceMats = list => list.map(x => x === mats.tofu ? mats.tofuPiece : x);

// Turns a group of meshes into debris: re-centred, resting with its cut face tipped to the camera.
function asPiece(group, normal) {
  const box = new THREE.Box3().setFromObject(group), mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const rest = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...normal, 0).normalize(), new THREE.Vector3(0, .84, .54).normalize());
  let low = 0; const v = new THREE.Vector3();
  for (const o of group.children) { o.geometry.translate(-mid.x, -mid.y, -mid.z); const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i += 3) low = Math.min(low, v.fromBufferAttribute(p, i).applyQuaternion(rest).y); }
  return { obj: group, at: mid, rest, restY: -low, radius: Math.max(size.y, size.z) * .45, side: Math.sign(mid.x) || 1 };
}

function buildPieces(id, parts, shape) {
  const f = FOODS[id], m = foodMaterials(), out = [], body = parts[0].geometry;
  body.computeBoundingBox(); const w = body.boundingBox.max.x * 2, h = body.boundingBox.max.y;
  const block = (geo, mat, x, y, z, half, radius) => out.push({ obj: shadow(new THREE.Mesh(geo, mat)), at: new THREE.Vector3(x, y, z), rest: null, restY: half, radius, side: Math.sign(x) });
  if (id === 'tofu') {
    const c = [w, h, f.d].map(v => Math.max(1, Math.round(v / .3))), [sx, sy, sz] = [w / c[0], h / c[1], f.d / c[2]], g = new RoundedBoxGeometry(sx * .97, sy * .97, sz * .97, 2, .02);
    for (let i = 0; i < c[0]; i++) for (let j = 0; j < c[1]; j++) for (let k = 0; k < c[2]; k++)
      block(g, m.tofuPiece, (i + .5) * sx - w / 2, (j + .5) * sy, (k + .5) * sz - f.d / 2, sy / 2, Math.max(sx, sz) * .52);
  } else if (id === 'butter') {
    const n = Math.max(3, Math.round(w / .23)), s = w / n, g = new RoundedBoxGeometry(s * .95, h, f.d, 3, .03);
    parts[1].geometry.computeBoundingBox(); const paper = parts[1].visible ? parts[1].geometry.boundingBox.max.x : -9;
    for (let i = 0; i < n; i++) {
      const x = (i + .5) * s - w / 2;
      block(g, x < paper ? m.wrapper : m.butter, x, h / 2, 0, s / 2, h * .5);
      out.at(-1).rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
    }
  } else {
    for (const side of [1, -1]) {
      const g = new THREE.Group(); g.add(shadow(new THREE.Mesh(cutGeometry(body, [1, 0, 0], -side, cutEnds(shape, [1, 0, 0]), true), parts[0].material)));
      out.push(asPiece(g, [-side, 0]));
    }
    if (id === 'watermelon') {
      const chunk = new THREE.IcosahedronGeometry(.14, 0), seed = new THREE.SphereGeometry(.035, 8, 6).scale(1, .6, 1.6);
      for (let i = 0; i < 9; i++) block(chunk, m.flesh, Math.cos(i * 2.4) * .3, .3 + i * .06, Math.sin(i * 2.4) * .35, .1, .15);
      for (let i = 0; i < 18; i++) block(seed, m.seed, Math.cos(i * 2.4) * .25, .3 + i * .03, Math.sin(i * 2.4) * .3, .02, .05);
    } else {
      const flake = new THREE.PlaneGeometry(.2, .14, 3, 1), p = flake.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 15) * .03);
      flake.computeVertexNormals();
      for (let i = 0; i < 9; i++) {
        block(flake, m.flake, Math.cos(i * 2.4) * .2, .2 + i * .03, Math.sin(i * 2.4) * .2, .03, .08);
        out.at(-1).rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, i));
      }
    }
  }
  return out;
}
