// Pooled visual effects. Everything is allocated once; gameplay only shows, hides and moves it.
import * as THREE from 'three';
import { BLADE, HALF_WIDTH, SPAWN_Z, STICK_Z, RETURN_END, FOODS } from './rules.js';
import * as T from './textures.js';

const POOL = 72;
const RED = new THREE.Color(2.8, .06, .07), HOT = new THREE.Color(4, 3, 2.6), ICE = new THREE.Color(.35, 1.7, 3.2), GOLD = new THREE.Color(3.6, 1.8, .16);
const flat = (color, o) => new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, ...o });
const isSweep = s => Math.abs(s[1] - s[3]) < 1e-6;

class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.i = 0; this.live = Array.from({ length: max }, () => ({ life: 0 }));
    const g = this.geo = new THREE.BufferGeometry();
    for (const [n, k] of [['position', 3], ['tint', 3], ['look', 2]]) g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(max * k), k).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { px: { value: 800 } },
      vertexShader: `attribute vec3 tint; attribute vec2 look; uniform float px; varying vec3 c; varying float a;
        void main(){ c=tint; a=look.y; vec4 m=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*m; gl_PointSize=look.x*px/max(-m.z,.1); }`,
      fragmentShader: `varying vec3 c; varying float a; void main(){ float d=length(gl_PointCoord-.5); float k=smoothstep(.5,${additive ? '.0' : '.38'},d)*a; if(k<.01) discard; gl_FragColor=vec4(c,k); }`,
    });
    const p = new THREE.Points(g, this.mat); p.frustumCulled = false; scene.add(p);
  }
  add(x, y, z, vx, vy, vz, color, size, life, gravity = 9, stick = false) {
    Object.assign(this.live[this.i = (this.i + 1) % this.max], { x, y, z, vx, vy, vz, r: color.r, g: color.g, b: color.b, size, life, full: life, gravity, stick });
  }
  burst(n, x, y, z, speed, color, size, life, gravity, up = .4, stick = false) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, e = Math.random() * 2 - 1 + up, s = speed * (.3 + Math.random() * .7);
      this.add(x, y, z, Math.cos(a) * s, e * s, Math.sin(a) * s, color, size * (.5 + Math.random()), life * (.5 + Math.random() * .5), gravity, stick);
    }
  }
  clear() { for (const p of this.live) p.life = 0; }
  update(dt, px) {
    this.mat.uniforms.px.value = px;
    const { position: P, tint: C, look: L } = this.geo.attributes;
    this.live.forEach((p, i) => {
      if (p.life <= 0) { L.array[i * 2] = L.array[i * 2 + 1] = 0; return; }
      p.life -= dt; p.vy -= p.gravity * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.stick && p.y < .02 && p.gravity && Math.abs(p.x) < HALF_WIDTH) { p.y = .01 + p.size * .4; p.vx = p.vy = p.vz = p.gravity = 0; }   // droplets and crumbs stay on the board
      else if (p.gravity && p.y < .02 && Math.abs(p.x) < HALF_WIDTH) { p.y = .02; p.vy *= -.35; p.vx *= .6; p.vz *= .6; }
      const u = Math.max(0, p.life / p.full);
      P.array.set([p.x, p.y, p.z], i * 3); C.array.set([p.r, p.g, p.b], i * 3); L.array[i * 2] = p.size; L.array[i * 2 + 1] = Math.min(1, u * 1.6);
    });
    P.needsUpdate = C.needsUpdate = L.needsUpdate = true;
  }
}

export function buildFx(scene) {
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const trailGeo = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(0, 0, -.5);   // extends back toward the chef
  const floorGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const trailTex = T.trail();
  const slots = Array.from({ length: POOL }, () => {
    const s = { group: null };
    s.core = new THREE.Mesh(unit, flat(HOT, { blending: THREE.NormalBlending, transparent: false, depthWrite: true }));
    s.trail = new THREE.Mesh(trailGeo, flat(RED, { map: trailTex }));
    s.line = new THREE.Mesh(floorGeo, flat(RED));
    s.pivot = new THREE.Group(); s.pivot.add(s.core, s.trail); scene.add(s.pivot, s.line);
    s.hide = () => { s.group = null; s.pivot.visible = s.line.visible = false; };
    s.hide(); return s;
  });

  // Soft contact shadow: darkens the board right under the food, tighter than the spotlight's shadow.
  const contact = new THREE.Mesh(floorGeo, new THREE.MeshBasicMaterial({ map: T.glow([[0, 1], [.45, .8], [.75, .22], [1, 0]]), color: '#120602', transparent: true, depthWrite: false, fog: false }));
  contact.renderOrder = 2; scene.add(contact);

  // Garnish: a sprig of shiso, green when it can mend you, gold when it is worth points.
  const leaf = new THREE.Shape(); leaf.moveTo(0, 0); leaf.quadraticCurveTo(.2, .16, 0, .5); leaf.quadraticCurveTo(-.2, .16, 0, 0);
  const leafGeo = new THREE.ExtrudeGeometry(leaf, { depth: .015, bevelEnabled: true, bevelSize: .012, bevelThickness: .01, bevelSegments: 2 }).rotateX(-.75);
  const leafMat = new THREE.MeshStandardMaterial({ roughness: .5, emissiveIntensity: .55 }), sprig = new THREE.Group();
  for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(leafGeo, leafMat); l.rotation.y = i * 1.257; l.castShadow = true; sprig.add(l); }
  const halo = new THREE.Mesh(new THREE.RingGeometry(.5, .56, 48).rotateX(-Math.PI / 2), flat(GOLD)); sprig.visible = halo.visible = false; scene.add(sprig, halo);

  // The boomerang cleaver itself: one is ever in play.
  const cleaver = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: '#dfe3e8', metalness: .75, roughness: .3, emissive: '#ff2a12', emissiveIntensity: 0 });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(.72, 1.15, .05), steel), grip = new THREE.Mesh(new THREE.CylinderGeometry(.07, .08, .62, 12), new THREE.MeshStandardMaterial({ color: '#2a1610', roughness: .6 }));
  slab.position.y = -.35; grip.position.set(-.2, .52, 0); slab.castShadow = grip.castShadow = true; cleaver.add(slab, grip); cleaver.visible = false; scene.add(cleaver);

  const sparks = new Particles(scene, 420, true), juice = new Particles(scene, 260, false);
  const slashLight = new THREE.PointLight('#ff5a3c', 0, 9, 1.6); scene.add(slashLight);

  const smearMat = () => new THREE.MeshPhysicalMaterial({ color: '#f7d978', transparent: true, opacity: 0, roughness: .18, clearcoat: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const smears = Array.from({ length: 36 }, () => { const m = new THREE.Mesh(floorGeo, smearMat()); m.visible = false; m.receiveShadow = true; scene.add(m); return { m, life: 0 }; });
  let smearI = 0, smearX = 99, smearZ = 0;

  const ring = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 64).rotateX(-Math.PI / 2), flat(GOLD)); ring.visible = false; scene.add(ring);
  let ringLife = 0;

  let pieces = [];
  const tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), WHITE = new THREE.Color(4, 3.4, 2.4), LEAF = new THREE.Color(.5, 3, .8);
  const CRUMB = Object.fromEntries(Object.entries({ tofu: '#efe0c4', butter: '#f0bd45', watermelon: '#c4121f', garlic: '#e3d3a8' }).map(([k, v]) => [k, new THREE.Color(v)]));
  const colorOf = g => g.gold ? GOLD : g.kind === 'sweep' ? ICE : RED;

  function addPiece(p, x, y, z, vx, vy, vz) {
    p.obj.position.set(x + p.at.x, y + p.at.y, z + p.at.z);
    const f = () => (Math.random() - .5) * 9;
    pieces.push(Object.assign(p, { v: new THREE.Vector3(vx, vy, vz), spin: new THREE.Vector3(f(), f(), f()), down: false, age: 0 }));
    if (!p.rest) p.rest = new THREE.Quaternion().setFromEuler(tmpE.set(0, Math.random() * 1.2 - .6, 0));
    scene.add(p.obj);
  }
  function dropPiece(p) { scene.remove(p.obj); p.obj.traverse(o => o.geometry?.dispose()); }
  function clearPieces() {
    pieces.forEach(dropPiece); pieces = [];
  }

  return {
    sparks, juice, colorOf,
    get activeSlots() { return slots.filter(s => s.group).length; },
    get pieceCount() { return pieces.length; },

    /** End of a run: scraps on the board stay put. */
    keepScraps() { for (const p of pieces) p.fades = 0; },
    fire(g) {
      const color = colorOf(g), dim = g.back ? .3 : Math.min(1, 2.2 / Math.sqrt(g.segs.length + 2)), thick = g.back ? .35 : 1;   // dense grids must not bloom into fog
      for (const seg of g.segs) {
        const s = slots.find(q => !q.group); if (!s) break;
        const col = g.gold ? GOLD : isSweep(seg) && g.jump ? ICE : RED;
        const [x1, y1, x2, y2] = seg, len = Math.hypot(x2 - x1, y2 - y1);
        s.group = g; s.seg = seg; s.thick = BLADE * 2 * thick; s.fade = 1; s.ground = Math.min(y1, y2) < .01;
        for (const m of [s.trail, s.line]) m.material.color.copy(col).multiplyScalar(dim);
        s.core.material.color.copy(col).lerp(HOT, g.gold || g.back ? .15 : .3).multiplyScalar(dim);
        s.core.scale.set(len, s.thick, .07); s.trail.scale.set(len, 1, 2.6);
        s.pivot.rotation.z = Math.atan2(y2 - y1, x2 - x1); s.pivot.position.set((x1 + x2) / 2, (y1 + y2) / 2, g.z);
        s.line.position.set(y1 <= y2 ? x1 : x2, .012, SPAWN_Z); s.line.scale.set(.06, 1, .01);
        s.pivot.visible = true; s.line.visible = s.ground;
        if (s.ground) sparks.burst(8, s.line.position.x, .05, SPAWN_Z + .5, 5, WHITE, .08, .5, 8);
      }
    },

    // The piece that came off, plus crumbs or juice that settle on the board.
    cut(id, piece, p) {
      addPiece(piece, p.x, p.y, p.z, piece.side * 2.6, 2.6, 1.2); piece.fades = 5;
      this.spray(id, p.x + piece.at.x * .6, p.y + .35, p.z, 46);
      sparks.burst(26, p.x + piece.at.x * .5, p.y + .4, p.z, 7, WHITE, .06, .4, 6);
    },
    spray(id, x, y, z, n) {
      const wet = id === 'watermelon';
      juice.burst(n, x, y, z, wet ? 5 : 3.8, CRUMB[id], wet ? .1 : .06, 3.6, 13, .5, true);
      juice.burst(n / 2 | 0, x, y, z, wet ? 6.5 : 5, CRUMB[id], .035, 3, 13, .5, true);
    },
    shatter(id, list, p, h) {
      for (const q of list) {
        const k = .45 + q.at.y / h;
        addPiece(q, p.x, p.y, p.z, (q.at.x * 3.4 + q.side * .5) * k + (Math.random() - .5), 1.6 + q.at.y * 3 + Math.random(), q.at.z * 4.2 * k + (Math.random() - .5) + .4);
      }
      this.spray(id, p.x, p.y + h / 2, p.z, 80);
      sparks.burst(40, p.x, p.y + h / 2, p.z, 7, WHITE, .07, .5, 6);
    },
    collected(x, y, z, mended) { sparks.burst(36, x, y + .3, z, 4, mended ? LEAF : GOLD, .1, .7, 2, .9); },
    ground(x, y, z, w, d, on = true) {
      contact.visible = on; const lift = Math.min(1, y / 1.6);
      contact.position.set(x, .005, z); contact.scale.set(w * (1.45 + lift * .8), 1, d * (1.5 + lift * .8)); contact.material.opacity = .78 * (1 - lift * .8);
    },
    graze(g, p, h) {
      const s = slots.find(q => q.group === g), x = s && !isSweep(s.seg) ? s.seg[0] + (s.seg[2] - s.seg[0]) * .15 : p.x;
      sparks.burst(34, (x + p.x) / 2, isSweep(g.segs[0]) ? .3 : p.y + h * .5, p.z, 6, colorOf(g).clone().lerp(WHITE, .5), .08, .5, 7);
    },
    spent(g) { for (let x = -2.8; x <= 2.8; x += .7) sparks.burst(6, x, .1, g.z, 3, WHITE, .07, .5, 8); },
    parry(p) {
      sparks.burst(110, p.x, p.y + .5, p.z - .5, 10, GOLD, .12, .9, 7);
      ring.position.set(p.x, .05, p.z); ring.visible = true; ringLife = 1;
    },
    stun(pos) { sparks.burst(80, pos.x, pos.y - 1.5, pos.z + 1.2, 8, GOLD, .22, 1, 6); },
    dustPuff(x, z, n, v) { sparks.burst(n, x, .05, z, v, new THREE.Color(.5, .36, .2), .06, .4, 2, .7); },
    smear(x, z) {
      if (Math.hypot(x - smearX, z - smearZ) < .28) return;
      const s = smears[smearI = (smearI + 1) % smears.length], a = Math.atan2(x - smearX, z - smearZ), fresh = smearX > 50;
      smearX = x; smearZ = z; if (fresh) return;
      s.life = 3.5; s.m.visible = true; s.m.position.set(x, .006 + smearI * .0001, z); s.m.rotation.y = a; s.m.scale.set(.5, 1, .42);
      s.along = Math.abs(Math.sin(a));
      s.m.scale.x = .6 * s.along + 1.4 * (1 - s.along);
    },

    reset() {
      for (const s of slots) s.hide();
      sprig.visible = halo.visible = contact.visible = cleaver.visible = false;
      for (const s of smears) { s.life = 0; s.m.visible = false; }
      smearX = 99; ringLife = 0; ring.visible = false; slashLight.intensity = 0;
      sparks.clear(); juice.clear(); clearPieces();
    },

    update(dt, t, px, { garnish = null, mends = false, passed = 0, cleaver: thrown = null } = {}) {
      let lit = null;
      for (const s of slots) {
        const g = s.group; if (!g) continue;
        if (g.done) { s.pivot.visible = false; s.fade -= dt * 3; s.line.material.opacity = Math.max(0, s.fade) * .5; if (s.fade <= 0) s.hide(); continue; }
        s.pivot.position.z = g.z; s.trail.scale.z = (g.reflected || g.back ? -1 : 1) * Math.min(g.back ? 1.2 : 2.6, Math.abs(g.z - (g.back ? STICK_Z : SPAWN_Z)) + .3);
        const past = g.back ? .45 + .55 * Math.min(1, (g.z - RETURN_END) / 1.5) : g.resolved && !g.reflected ? Math.max(0, 1 - (g.z - passed) / 3) : 1;
        s.trail.material.opacity = past * .9; s.core.scale.y = s.thick * past;
        // The scorch on the wood trails behind the blade. Nothing is drawn ahead of it.
        const burn = Math.min(2.4, Math.abs(g.z - SPAWN_Z)); s.line.scale.z = burn; s.line.position.z = g.z + (g.reflected ? burn : -burn) / 2; s.line.material.opacity = .7 * past;
        if (past <= 0) s.pivot.visible = false;
        if (s.ground && past > .4 && Math.random() < dt * 90 / Math.sqrt(g.segs.length)) sparks.add(s.line.position.x, .05, g.z, (Math.random() - .5) * 3, 1 + Math.random() * 3, 3 + Math.random() * 5, WHITE, .06, .35);
        if (past > .4 && (!lit || g.z > lit.z)) lit = g;
      }
      cleaver.visible = !!thrown;
      if (thrown) {
        const g = thrown, u = Math.min(1, g.t / g.warn), out = g.back && g.fired;
        steel.emissiveIntensity = g.back ? .04 + u * u * .22 : 0; cleaver.scale.setScalar(out ? 1.5 : 1.15);
        if (!g.back) { cleaver.position.set(g.segs[0][0], .95, g.z); cleaver.rotation.set(t * 22, Math.PI / 2, 0, 'YXZ'); }
        else if (!out) { const a = .04 + u * u * .2; cleaver.position.set(g.x, .62, STICK_Z); cleaver.rotation.set(Math.sin(t * 61) * a - .25, .35, Math.sin(t * 47) * a, 'YXZ'); if (Math.random() < dt * 40 * u) sparks.burst(2, g.x, .08, STICK_Z, 3, WHITE, .06, .35, 8); }
        else { const k = (STICK_Z - g.z) / (STICK_Z - RETURN_END); cleaver.position.set(g.x * (1 - k), .7, g.z); cleaver.rotation.set(Math.PI / 2, 0, t * 26); sparks.add((Math.random() - .5) * 6, .06, g.z, 0, 2, -3, WHITE, .06, .3); }
      }
      slashLight.intensity = lit ? 20 : 0;
      if (lit) { const s = lit.segs[0]; slashLight.color.copy(colorOf(lit)).multiplyScalar(.2); slashLight.position.set(lit.segs.length === 1 && !isSweep(s) ? (s[0] + s[2]) / 2 : 0, 1.1, lit.z); }
      sprig.visible = halo.visible = !!garnish;
      if (garnish) {
        const going = garnish.life < 3 && Math.sin(t * 16) < 0; sprig.visible = !going;
        leafMat.color.set(mends ? '#3f8f3a' : '#d99a1f'); leafMat.emissive.set(mends ? '#1f6b22' : '#8a5200');
        sprig.position.set(garnish.x, .16 + Math.sin(t * 2.6) * .06, garnish.z); sprig.rotation.y = t * 1.2;
        halo.position.set(garnish.x, .02, garnish.z); halo.scale.setScalar(1 + Math.sin(t * 3.4) * .07); halo.material.color.copy(mends ? LEAF : GOLD).multiplyScalar(.4);
      }
      for (const s of smears) if (s.life > 0) { s.life -= dt; s.m.material.opacity = Math.max(0, Math.min(1, s.life / 2)) * .3; if (s.life <= 0) s.m.visible = false; }
      if (ringLife > 0) { ringLife -= dt * 2.2; ring.scale.setScalar(1 + (1 - ringLife) * 5); ring.material.opacity = Math.max(0, ringLife); if (ringLife <= 0) ring.visible = false; }

      for (const p of pieces) {
        p.age += dt;
        if (p.fades && p.age > p.fades) p.obj.scale.setScalar(Math.max(.001, 1 - (p.age - p.fades) * 2)); p.v.y -= 16 * dt; p.obj.position.addScaledVector(p.v, dt);
        const lim = HALF_WIDTH - p.radius;
        if (Math.abs(p.obj.position.x) > lim) { p.obj.position.x = Math.sign(p.obj.position.x) * lim; p.v.x *= -.3; }
        if (p.obj.position.y < p.restY) {
          p.obj.position.y = p.restY; p.v.y = p.v.y < -2 ? -p.v.y * .22 : 0; p.down = true;
        }
        if (p.down) { const k = Math.exp(-5 * dt); p.v.x *= k; p.v.z *= k; p.obj.quaternion.slerp(p.rest, 1 - Math.exp(-13 * dt)); }
        else { tmpQ.setFromEuler(tmpE.set(p.spin.x * dt, p.spin.y * dt, p.spin.z * dt)); p.obj.quaternion.multiply(tmpQ); }
      }
      const spent = pieces.filter(p => p.fades && p.age > p.fades + .5);
      if (spent.length) { spent.forEach(dropPiece); pieces = pieces.filter(p => !spent.includes(p)); }
      for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {   // landed pieces do not overlap
        const a = pieces[i], b = pieces[j]; if (!a.down || !b.down) continue;
        const dx = b.obj.position.x - a.obj.position.x, dz = b.obj.position.z - a.obj.position.z, d = Math.hypot(dx, dz) || .001, o = a.radius + b.radius - d;
        if (o > 0) { const k = o / d * Math.min(.5, dt * 9); a.obj.position.x -= dx * k; a.obj.position.z -= dz * k; b.obj.position.x += dx * k; b.obj.position.z += dz * k; }
      }
      sparks.update(dt, px); juice.update(dt, px);
    },
  };
}
