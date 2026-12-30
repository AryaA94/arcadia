// Stylised chef, animated by easing joints toward named poses.
import * as THREE from 'three';
import { SPAWN_Z } from './rules.js';
import * as T from './textures.js';

// arm = [shoulder pitch (forward/up), shoulder spread (outward), elbow bend, wrist]
// body = [lean, twist, head pitch]
const POSES = {
  idle:     { r: [-.75, .32, -1.15, .5], l: [-.75, .32, -1.15, .5], body: [.05, 0, .12] },
  single:   { r: [-2.85, .15, -.5, .5], l: [-.6, .5, -1.3, .4], body: [-.1, .25, .05] },
  boomerang:{ r: [-.6, .5, -1.3, .4], l: [-2.85, .15, -.5, .5], body: [-.1, -.25, .05] },
  sweep:    { r: [-1.25, 1.35, -.25, .1], l: [-1.1, .1, -1.5, .3], body: [.08, -.75, .05] },
  diagonal: { r: [-2.5, .95, -.35, .3], l: [-.7, .4, -1.3, .3], body: [-.05, -.35, .05] },
  xcut:     { r: [-2.6, -.4, -.75, .3], l: [-2.6, -.4, -.75, .3], body: [-.12, 0, .1] },
  grid:     { r: [-1.9, 1.5, -.45, .2], l: [-1.9, 1.5, -.45, .2], body: [-.18, 0, .16] },
  gold:     { r: [-3.05, .02, -.05, .05], l: [-1.2, .2, -1.7, .4], body: [-.2, 0, .2] },
  hitR:     { r: [-.55, -.15, -.12, .1], l: [-.4, .7, -.9, .3], body: [.34, -.35, -.1] },
  hitL:     { r: [-.4, .7, -.9, .3], l: [-.55, -.15, -.12, .1], body: [.34, .35, -.1] },
  hitSweep: { r: [-1.2, -.75, -.2, 0], l: [-.4, .8, -.9, .3], body: [.2, .85, -.05] },
  hitBoth:  { r: [-.5, .75, -.1, .1], l: [-.5, .75, -.1, .1], body: [.38, 0, -.15] },
  stun:     { r: [-.9, 1.75, -.5, -.5], l: [-.7, 1.6, -.7, -.5], body: [-.42, .3, -.45] },
  win:      { r: [-.35, .22, -.35, .2], l: [-.35, .22, -.35, .2], body: [-.06, 0, .3] },
};
const windFor = k => POSES[k] ? k : { double: 'xcut', triple: 'grid', cross: 'grid' }[k] ?? 'single';
const hitFor = k => k === 'boomerang' ? 'hitL' : k === 'sweep' ? 'hitSweep' : ['xcut', 'grid', 'double', 'triple', 'cross'].includes(k) ? 'hitBoth' : 'hitR';

export function buildChef(scene) {
  const root = new THREE.Group(); root.position.set(0, -2.2, SPAWN_Z - 4.2); root.scale.setScalar(1.32); scene.add(root);
  const std = (o, maps) => new THREE.MeshStandardMaterial({ roughness: 1, ...maps, ...o });
  const coat = std({ bumpScale: .8 }, T.cloth({ base: '#d9d2c6', line: '#8c8374' }));
  const apron = std({ bumpScale: 1 }, T.cloth({ base: '#1d1b1e', line: '#000', repeat: [3, 3] }));
  const skin = std({ color: '#a56a48', roughness: .55 }), hair = std({ color: '#15100e', roughness: .8 });
  const red = std({ color: '#a3121f', roughness: .8 });
  const mesh = (g, m, x = 0, y = 0, z = 0, p) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; p.add(o); return o; };
  const v = p => p.map(([x, y]) => new THREE.Vector2(x, y));

  const torso = new THREE.Group(); torso.position.y = 1.2; root.add(torso);
  const spline = (p, n) => new THREE.SplineCurve(v(p)).getPoints(n);
  const body = mesh(new THREE.LatheGeometry(spline([[1.0, -.4], [1.06, .1], [1.04, .7], [1.02, 1.2], [1.12, 1.8], [1.2, 2.3], [1.06, 2.7], [.7, 2.98], [.42, 3.12], [.36, 3.3]], 44), 48), coat, 0, 0, 0, torso);
  body.scale.z = .7;
  apron.side = THREE.DoubleSide;
  const bib = mesh(new THREE.LatheGeometry(spline([[1.05, -.42], [1.1, .1], [1.08, .7], [1.07, 1.2], [1.15, 1.7], [1.19, 2.0]], 24), 32, -.72, 1.44), apron, 0, 0, .03, torso); bib.scale.z = .72;
  const band = mesh(new THREE.LatheGeometry(spline([[1.09, .62], [1.11, .7], [1.1, .8]], 6), 48), apron, 0, 0, 0, torso); band.scale.z = .715;
  for (const s of [-1, 1]) mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[.62, 1.92, .74], [.58, 2.4, .77], [.48, 2.78, .62], [.36, 3.06, .3]].map(([x, y, z]) => new THREE.Vector3(x * s, y, z))), 16, .055, 8), apron, 0, 0, 0, torso);
  const button = new THREE.SphereGeometry(.05, 12, 8), buttonMat = std({ color: '#1a1614', roughness: .3 });
  for (let i = 0; i < 2; i++) for (const s of [-1, 1]) mesh(button, buttonMat, s * .2, 2.22 + i * .32, .82 - i * .08, torso);
  const scarf = mesh(new THREE.TorusGeometry(.4, .13, 14, 36), red, 0, 3.12, .02, torso); scarf.rotation.x = Math.PI / 2 + .12; scarf.scale.y = .92;
  mesh(new THREE.SphereGeometry(.12, 14, 10), red, 0, 2.98, .46, torso);
  for (const s of [-1, 1]) { const k = mesh(new THREE.SphereGeometry(.13, 14, 10), red, s * .1, 2.8, .52, torso); k.scale.set(.7, 1.6, .4); k.rotation.z = s * .35; }

  // Head: one sculpted form. The sphere is pushed into a brow, cheeks and jaw instead of stacking parts.
  const head = new THREE.Group(); head.position.y = 3.3; torso.add(head);
  const skull = new THREE.SphereGeometry(.56, 48, 36), sp = skull.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    let x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i); const low = Math.max(0, -y / .56), front = Math.max(0, z / .56);
    x *= .94 - low * low * .16; y *= 1.16; z *= .96 + low * front * .16;
    x *= 1 + .1 * Math.exp(-(((y + .12) / .16) ** 2)) * front;                    // cheeks
    z += .05 * Math.exp(-(((y - .16) / .07) ** 2)) * front;                       // brow
    sp.setXYZ(i, x, y, z);
  }
  skull.computeVertexNormals(); mesh(skull, skin, 0, .52, 0, head);
  mesh(new THREE.SphereGeometry(.115, 18, 14), skin, 0, .42, .58, head).scale.set(1.05, .95, 1.05);
  mesh(new THREE.CapsuleGeometry(.07, .18, 6, 12), skin, 0, .55, .54, head).rotation.x = -.3;
  const brows = [], lids = [], tache = [];
  const eyeWhite = std({ color: '#f3e6d2', roughness: .25 }), pupilMat = new THREE.MeshBasicMaterial({ color: '#120805' });
  const eyeGeo = new THREE.SphereGeometry(.1, 20, 14), lidGeo = new THREE.SphereGeometry(.112, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  for (const s of [-1, 1]) {
    mesh(new THREE.SphereGeometry(.12, 14, 10), skin, s * .54, .48, 0, head).scale.set(.55, 1.1, .8);
    const e = mesh(eyeGeo, eyeWhite, s * .2, .6, .47, head); e.scale.z = .7;
    mesh(new THREE.SphereGeometry(.045, 12, 10), pupilMat, s * -.012, -.012, .085, e);
    const lid = new THREE.Group(); lid.position.copy(e.position); head.add(lid); mesh(lidGeo, skin, 0, 0, 0, lid); lids.push(lid);
    const curve = pts => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x * s, y, z))), 14, .05, 8);
    const brow = new THREE.Group(); brow.position.set(s * .21, .78, .53); head.add(brow); mesh(curve([[-.15, -.02, .03], [-.03, .03, .03], [.09, .025, 0], [.17, -.02, -.06]]), hair, 0, 0, 0, brow); brows.push(brow);
    const t = new THREE.Group(); t.position.set(s * .02, .31, .6); head.add(t);
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, .01, .02], [.13, 0, .01], [.26, -.07, -.06], [.36, -.03, -.13], [.4, .05, -.17]].map(([x, y, z]) => new THREE.Vector3(x * s, y, z))), 20, .062, 10), hair, 0, 0, 0, t);
    mesh(new THREE.SphereGeometry(.085, 12, 10), hair, s * .09, -.005, .02, t).scale.set(1.4, .9, .9); tache.push(t);
  }
  mesh(new THREE.CylinderGeometry(.555, .535, .42, 40), coat, 0, 1.08, 0, head);
  const puff = mesh(new THREE.LatheGeometry(spline([[.53, 0], [.6, .25], [.78, .58], [.84, .85], [.7, 1.04], [.35, 1.12], [.001, 1.13]], 26), 66), coat, 0, 1.26, 0, head);
  const pa = puff.geometry.attributes.position;       // pleats
  for (let i = 0; i < pa.count; i++) { const a = Math.atan2(pa.getZ(i), pa.getX(i)), q = 1 + Math.sin(a * 11) * .04; pa.setX(i, pa.getX(i) * q); pa.setZ(i, pa.getZ(i) * q); }
  puff.geometry.computeVertexNormals();

  const bladeMaps = T.steel({ base: '#d5d8da', vertical: true });
  const blade = std({ metalness: 1, bumpScale: .1, envMapIntensity: .7, emissive: '#ffffff', emissiveIntensity: 0, side: THREE.DoubleSide }, bladeMaps);
  const grip = std({ color: '#2b1710', roughness: .5 });
  const knifeShape = {
    gyuto: s => { s.moveTo(-.02, 0); s.lineTo(-.02, -2.5); s.quadraticCurveTo(.34, -1.9, .4, -.2); s.lineTo(.4, 0); },
    cleaver: s => { s.moveTo(-.04, 0); s.lineTo(-.04, -1.6); s.lineTo(.74, -1.6); s.lineTo(.74, -.1); s.lineTo(.6, 0); },
  };
  const starTex = T.star();
  // Each sleeve is a single tube re-bent along shoulder, elbow and wrist every frame, so there are
  // no visible joints: 26 rings of 16 points per arm.
  const RINGS = 26, SIDES = 16;
  function sleeve() {
    const g = new THREE.BufferGeometry(), n = RINGS * (SIDES + 1), idx = [], uv = new Float32Array(n * 2);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < RINGS; i++) for (let j = 0; j <= SIDES; j++) {
      uv.set([j / SIDES, i / RINGS * 2], (i * (SIDES + 1) + j) * 2);
      if (i < RINGS - 1 && j < SIDES) { const a = i * (SIDES + 1) + j, b = a + SIDES + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = mesh(g, coat, 0, 0, 0, torso); m.frustumCulled = false; return g;
  }
  const RADII = [.46, .5, .47, .41, .37, .35, .33, .31, .31, .35], pts = [0, 1, 2, 3].map(() => new THREE.Vector3()), path = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const P = new THREE.Vector3(), Tn = new THREE.Vector3(), U = new THREE.Vector3(), V = new THREE.Vector3();
  function bend(A) {
    A.shoulder.updateMatrix(); A.elbow.updateMatrix();
    pts[0].set(A.side * .62, 2.42, 0); pts[1].copy(A.shoulder.position);
    pts[2].copy(A.elbow.position).applyMatrix4(A.shoulder.matrix); pts[3].set(0, -1.14, 0).applyMatrix4(A.elbow.matrix).applyMatrix4(A.shoulder.matrix);
    const pos = A.geo.attributes.position, nor = A.geo.attributes.normal; U.set(0, .3, 1);
    for (let i = 0; i < RINGS; i++) {
      const u = i / (RINGS - 1), k = u * (RADII.length - 1), q = Math.min(RADII.length - 2, Math.floor(k)), rad = RADII[q] + (RADII[q + 1] - RADII[q]) * (k - q);
      path.getPoint(u, P); path.getTangent(u, Tn); U.addScaledVector(Tn, -U.dot(Tn)).normalize(); V.crossVectors(Tn, U);
      for (let j = 0; j <= SIDES; j++) {
        const a = -j / SIDES * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), at = i * (SIDES + 1) + j, nx = U.x * c + V.x * s, ny = U.y * c + V.y * s, nz = U.z * c + V.z * s;
        pos.setXYZ(at, P.x + nx * rad, P.y + ny * rad, P.z + nz * rad); nor.setXYZ(at, nx, ny, nz);
      }
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
  function arm(side, kind) {                          // chef's right hand is at -x (screen left)
    const shoulder = new THREE.Group(); shoulder.position.set(side * 1.12, 2.42, 0); torso.add(shoulder);
    const elbow = new THREE.Group(); elbow.position.y = -1.4; shoulder.add(elbow);
    const wrist = new THREE.Group(); wrist.position.y = -1.32; elbow.add(wrist);
    const cuff = mesh(new THREE.TorusGeometry(.3, .07, 10, 28), coat, 0, .16, 0, wrist); cuff.rotation.x = Math.PI / 2;
    const palm = mesh(new THREE.SphereGeometry(.22, 20, 16), skin, 0, -.04, .02, wrist); palm.scale.set(.85, 1.15, 1);
    for (let i = 0; i < 4; i++) { const f = mesh(new THREE.CapsuleGeometry(.062, .16, 4, 10), skin, 0, -.2 + i * .1, .19, wrist); f.rotation.z = Math.PI / 2; }
    mesh(new THREE.CapsuleGeometry(.065, .15, 4, 10), skin, side * -.12, -.12, .1, wrist).rotation.set(.5, 0, side * .5);
    mesh(new THREE.CapsuleGeometry(.085, .5, 6, 12), grip, 0, -.14, .12, wrist);
    const s = new THREE.Shape(); knifeShape[kind](s); s.closePath();
    const k = mesh(new THREE.ExtrudeGeometry(s, { depth: .035, bevelEnabled: true, bevelSize: .02, bevelThickness: .012, bevelSegments: 1 }), blade, 0, -.4, .1, wrist);
    k.rotation.y = side > 0 ? 0 : Math.PI;
    const glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex, color: new THREE.Color(2, 1.9, 1.7), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    glint.position.set(0, kind === 'gyuto' ? -2.5 : -1.8, .2); glint.scale.setScalar(0); wrist.add(glint);
    return { shoulder, elbow, wrist, glint, knife: k, side, geo: sleeve() };
  }
  const R = arm(-1, 'gyuto'), L = arm(1, 'cleaver');

  const rim = new THREE.PointLight('#ff9a55', 90, 14, 1.8); rim.position.set(0, 7.5, SPAWN_Z - 7); scene.add(rim);
  const face = new THREE.SpotLight('#ffd3a0', 110, 16, .5, .8, 1.6); face.position.set(1.5, 7.4, SPAWN_Z + 3); face.target = head; scene.add(face);

  const cur = structuredClone(POSES.idle);
  // [brow angle, brow height, eyelid closed 0..1, moustache lift]
  const MOODS = { calm: [.16, 0, .34, 0], angry: [.62, -.07, .42, -.16], smug: [-.12, .07, .58, .3], shock: [-.4, .13, 0, -.25] };
  const face_ = [...MOODS.calm]; let mood = 'calm', moodT = 0, blinkT = 2, laugh = 0;
  let pose = 'idle', speed = 6, glintT = 9, gold = 0, goldTarget = 0, stunned = false;
  const set = (p, s) => { pose = p; speed = s; };
  const feel = (m, secs) => { mood = m; moodT = secs; };
  return {
    root,
    windup(kind, warn) { if (!stunned) { set(windFor(kind), 4.5 / warn); glintT = -warn * .45; goldTarget = kind === 'gold' ? 1 : 0; } },
    slash(kind) { set(hitFor(kind), 26); goldTarget = 0; },
    holdCleaver(on) { L.knife.visible = on; },                                  // out of hand while it is in the air
    idle() { if (!stunned) set('idle', 4); },
    stun(on) { stunned = on; goldTarget = 0; set(on ? 'stun' : 'idle', on ? 14 : 4); feel(on ? 'shock' : 'angry', on ? 9 : 2.5); },
    win() { set('win', 3); feel('smug', 99); laugh = 1.6; },
    annoyed(combo) { if (!stunned) feel('angry', 1 + combo * .25); },           // you are building a combo
    pleased() { if (!stunned) { feel('smug', 2); laugh = .8; } },               // the blade landed
    reset() { stunned = false; goldTarget = gold = 0; glintT = 9; laugh = 0; feel('calm', 0); set('idle', 6); },
    get pose() { return pose; }, get mood() { return mood; },
    headPosition: out => head.getWorldPosition(out),
    update(dt, t) {
      const q = 1 - Math.exp(-speed * dt), P = POSES[pose];
      for (const part of ['r', 'l', 'body']) P[part].forEach((x, i) => { cur[part][i] += (x - cur[part][i]) * q; });
      for (const [A, a] of [[R, cur.r], [L, cur.l]]) {
        const idle = Math.sin(t * 1.5 + A.side) * .025;
        A.shoulder.rotation.set(a[0] + idle, 0, A.side * a[1], 'ZXY'); A.elbow.rotation.x = a[2] - idle; A.wrist.rotation.x = a[3];
      }
      const breath = Math.sin(t * 1.5), shake = stunned ? Math.sin(t * 17) * .05 : 0;
      laugh = Math.max(0, laugh - dt); const chuckle = laugh > 0 ? Math.sin(t * 22) * .035 * Math.min(1, laugh * 2) : 0;
      torso.rotation.set(cur.body[0] + breath * .012 + chuckle * .5, cur.body[1] + Math.sin(t * .43) * .025, shake);
      body.scale.set(1 + breath * .008, 1, .7 * (1 + breath * .022));
      head.rotation.set(cur.body[2] + Math.sin(t * 1.5 - .7) * .022 + chuckle, -cur.body[1] * .7 + Math.sin(t * .37) * .06, shake * 2 + Math.sin(t * .29) * .025);
      root.position.y = -2.2 + breath * .025;
      bend(R); bend(L);

      if ((moodT -= dt) <= 0 && mood !== 'calm') mood = 'calm';
      MOODS[mood].forEach((x, i) => { face_[i] += (x - face_[i]) * (1 - Math.exp(-11 * dt)); });
      if ((blinkT -= dt) < -.13) blinkT = 1.8 + Math.random() * 3.2;
      const closed = blinkT < 0 && mood !== 'shock' ? Math.sin(-blinkT / .13 * Math.PI) : 0, lid = Math.max(face_[2], closed);
      for (let i = 0; i < 2; i++) {
        const s = i ? 1 : -1;
        brows[i].rotation.z = s * face_[0]; brows[i].position.y = .78 + face_[1];
        lids[i].rotation.set(-1.1 + lid * 1.85, 0, s * face_[0] * .35); tache[i].rotation.z = s * face_[3];
      }

      glintT += dt;
      const g = glintT > 0 && glintT < .4 && !pose.startsWith('hit') ? Math.sin(glintT / .4 * Math.PI) : 0;
      for (const A of [R, L]) { A.glint.scale.setScalar(g * (A === R ? 2.6 : 1.6)); A.glint.material.rotation = glintT * 2; }
      gold += (goldTarget - gold) * (1 - Math.exp(-7 * dt));
      blade.emissive.setRGB(1, 1 - gold * .32, 1 - gold * .85); blade.emissiveIntensity = .03 + g * .5 + gold * 2.2;
    },
  };
}
