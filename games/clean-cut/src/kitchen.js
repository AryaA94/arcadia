// The room: counter, shelving, copper, bottles, lights, steam and dust.
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { HALF_WIDTH } from './rules.js';
import * as T from './textures.js';

export const FOG = new THREE.Color('#140c08');
const WARM = '#ffdcae';

// Small emissive room, prefiltered into the reflection map used by every material.
export function makeEnvironment(renderer) {
  const s = new THREE.Scene(), geo = new THREE.BoxGeometry();
  const add = (color, k, pos, scale) => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(...pos); m.scale.set(...scale); s.add(m);
  };
  add('#150d09', 1, [0, 4, 0], [30, 16, 40]);
  add('#ffe3bd', 26, [0, 9, -3], [1.2, .1, 24]);
  add('#ff9a4a', 5, [0, 4, -19], [16, .3, .2]);
  add('#ff8a3c', 4, [-13, 4, -6], [.2, .4, 16]);
  add('#ff8a3c', 4, [13, 4, -6], [.2, .4, 16]);
  add('#6f8fa8', 1.4, [0, 6, 19], [14, 5, .2]);
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s, .02);
  pm.dispose(); geo.dispose(); s.traverse(o => o.material?.dispose());
  return rt;
}

export function buildKitchen(scene) {
  RectAreaLightUniformsLib.init();
  scene.background = FOG; scene.fog = new THREE.FogExp2(FOG, .026);
  const std = (o, maps) => new THREE.MeshStandardMaterial({ roughness: 1, ...maps, ...o });
  const box = (w, h, d, mat, x, y, z, parent = scene) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z);
    m.receiveShadow = true; parent.add(m); return m;
  };

  // ---- counter ----
  const L = 24, top = new THREE.MeshPhysicalMaterial({ ...T.wood({ repeat: [1, 2] }), roughness: 1, bumpScale: 1.6, clearcoat: .45, clearcoatRoughness: .28, envMapIntensity: .8 });
  const edge = std({ color: '#a8754a' }, T.wood({ w: 256, h: 1024, staves: 1, scars: 0, repeat: [1, 4] }));
  const W = HALF_WIDTH * 2;
  box(W, .5, L, [edge, edge, top, edge, edge, edge], 0, -.25, -4);
  const dark = std({ color: '#1b1310', roughness: .6 });
  box(W - .5, 3, L - .4, dark, 0, -2, -4);
  const brass = std({ color: '#b98a4a', metalness: 1, roughness: .32 });
  for (const x of [-1, 1]) box(.05, .07, L, brass, x * (HALF_WIDTH + .03), -.12, -4);

  // ---- room shell ----
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshBasicMaterial({ color: '#080504' }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -4; scene.add(floor);
  box(40, 18, .4, std({ bumpScale: 2 }, T.tiles()), 0, 4, -23);
  const steel = std({ metalness: .95, bumpScale: .15, color: '#a9a49c', envMapIntensity: 1.5 }, T.steel({ repeat: [3, 1] }));
  box(24, 4.6, .3, steel, 0, .6, -22.6);
  box(24, .3, 2.6, steel, 0, .2, -21.2);           // back range
  box(24, 4, 2.4, dark, 0, -1.9, -21.2);

  // ---- shelving: back wall, then both side walls running with the counter ----
  const shelfMat = std({ color: '#7a4d2c', bumpScale: 1 }, T.wood({ w: 512, h: 512, staves: 2, scars: 0, repeat: [1, 1] }));
  const led = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffa655').multiplyScalar(1.5) });
  const glassBase = { roughness: .12, metalness: 0, transparent: true, opacity: .8, envMapIntensity: 1.3 };
  const glasses = [['#c86a12', '#7a3300'], ['#2f7a35', '#0d3b13'], ['#8a3d0c', '#4a1c02'], ['#5d8f3a', '#1b3d10']].map(([color, emissive]) => std({ ...glassBase, color, emissive, emissiveIntensity: .38 }));
  const v = (...p) => p.map(([x, y]) => new THREE.Vector2(x, y));
  const bottleGeos = [
    v([0, 0], [.2, 0], [.22, .05], [.22, .8], [.17, .95], [.07, 1.1], [.065, 1.4], [.08, 1.42], [.08, 1.48], [0, 1.48]),
    v([0, 0], [.26, 0], [.29, .06], [.29, .5], [.22, .72], [.08, .84], [.075, 1.02], [.1, 1.04], [.1, 1.1], [0, 1.1]),
    v([0, 0], [.15, 0], [.17, .04], [.17, 1.0], [.06, 1.25], [.055, 1.6], [.07, 1.66], [0, 1.66]),
  ].map(p => new THREE.LatheGeometry(p, 18));
  const labelMat = std({ color: '#d8c9a8', roughness: .9 }), jarMat = std({ color: '#3a2a22', roughness: .45 });
  const labelGeo = new THREE.CylinderGeometry(.226, .226, .36, 18, 1, true, -.9, 1.8);
  const jarGeo = new THREE.LatheGeometry(v([0, 0], [.24, 0], [.34, .2], [.34, .5], [.2, .66], [.22, .72], [0, .74]), 20);
  let k = 5; const rand = () => (k = (k * 16807) % 2147483647) / 2147483647;

  // Every bottle, jar and label is collected here, then drawn as a handful of instanced meshes.
  const batches = new Map(), dummy = new THREE.Object3D();
  const place = (geo, mat, parent, x, y, z, s = 1) => {
    parent.updateMatrixWorld(); dummy.position.set(x, y, z); dummy.scale.setScalar(s); dummy.updateMatrix();
    const key = geo.uuid + mat.uuid; if (!batches.has(key)) batches.set(key, { geo, mat, at: [] });
    batches.get(key).at.push(parent.matrixWorld.clone().multiply(dummy.matrix));
  };
  function stockShelf(len, parent) {              // shelf along local x, facing +z
    box(len, .12, .9, shelfMat, 0, 0, 0, parent);
    box(len - .3, .05, .05, led, 0, -.1, -.36, parent);
    for (let x = -len / 2 + .5; x < len / 2 - .3; x += .52 + rand() * .3) {
      const q = rand(), z = (rand() - .5) * .3, s = .9 + rand() * .2;
      if (q < .1) continue;
      if (q < .25) { place(jarGeo, jarMat, parent, x, .06, 0); continue; }
      const i = Math.floor(rand() * 3);
      place(bottleGeos[i], glasses[Math.floor(rand() * 4)], parent, x, .06, z, s);
      if (i === 0 && rand() < .7) place(labelGeo, labelMat, parent, x, .06 + .44 * s, z, s);
    }
  }
  for (const y of [4.4, 6.8, 9.2]) { const g = new THREE.Group(); g.position.set(0, y, -22.1); scene.add(g); stockShelf(22, g); }
  for (const side of [-1, 1]) {
    box(.4, 18, 34, std({ color: '#1d1410', roughness: .75 }), side * 11.4, 4, -8);
    for (const y of [1.6, 4.1, 6.6]) {
      const g = new THREE.Group(); g.position.set(side * 10.6, y, -9); g.rotation.y = -side * Math.PI / 2; scene.add(g); stockShelf(20, g);
    }
    box(2.4, .25, 22, steel, side * 8.7, -.4, -9);  // side prep benches
    box(2.2, 3.6, 21.8, dark, side * 8.7, -2.3, -9);
  }

  for (const { geo, mat, at } of batches.values()) {
    const m = new THREE.InstancedMesh(geo, mat, at.length); at.forEach((x, i) => m.setMatrixAt(i, x)); m.computeBoundingSphere(); scene.add(m);
  }

  // ---- copper and utensils hanging from rails ----
  const copper = std({ color: '#e8824a', metalness: 1, roughness: .3, envMapIntensity: 3.2 });
  const copperIn = std({ color: '#a0502a', metalness: .9, roughness: .45, envMapIntensity: 2.2, side: THREE.BackSide });
  const pan = new THREE.LatheGeometry(v([0, 0], [.52, 0], [.58, .05], [.6, .5], [.63, .52], [.63, .55]), 32);
  const handle = new THREE.BoxGeometry(.09, 1.1, .05), hook = new THREE.TorusGeometry(.08, .02, 6, 12);
  const spoon = new THREE.SphereGeometry(.2, 16, 8, 0, 7, 0, 1.6), rod = new THREE.CylinderGeometry(.025, .025, 1.5, 6), slat = new THREE.BoxGeometry(.34, .5, .03);
  const railMat = std({ color: '#8b8378', metalness: 1, roughness: .35 });
  const swing = [];
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, 15, 8), railMat);
    rail.rotation.x = Math.PI / 2; rail.position.set(side * 6.1, 7, -10); scene.add(rail);
    for (let i = 0; i < 10; i++) {
      const g = new THREE.Group(); g.position.set(side * 6.1, 7, -3.6 - i * 1.4); scene.add(g);
      const h = new THREE.Mesh(hook, railMat); h.position.y = -.08; g.add(h);
      if (i % 5 < 3) {
        const s = .75 + rand() * .55;
        const a = new THREE.Mesh(handle, railMat); a.position.y = -.65; g.add(a);
        for (const m of [copper, copperIn]) {
          const p = new THREE.Mesh(pan, m); p.scale.setScalar(s); p.rotation.set(Math.PI / 2 - .12, 0, side * .45, 'YXZ'); p.position.y = -1.1 - .55 * s; g.add(p);
        }
      } else {
        const r = new THREE.Mesh(rod, railMat); r.position.y = -.85; g.add(r);
        const e = new THREE.Mesh(i % 5 === 3 ? spoon : slat, railMat); e.position.y = -1.7; if (i % 5 === 3) e.rotation.x = Math.PI; g.add(e);
      }
      swing.push(g);
    }
  }

  // ---- stock pots on the back range, with burners ----
  const potGeo = new THREE.LatheGeometry(v([0, 0], [.8, 0], [.86, .06], [.86, 1.1], [.92, 1.14], [.86, 1.16], [.8, 1.1], [.8, .1]), 32);
  const flame = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff7a2a').multiplyScalar(2.5) });
  const pots = [[-7.6, copper], [-5.2, steel], [5.2, copper], [7.6, steel]];
  for (const [x, m] of pots) {
    const p = new THREE.Mesh(potGeo, m); p.position.set(x, .42, -20.9); scene.add(p);
    const r = new THREE.Mesh(new THREE.TorusGeometry(.66, .035, 6, 32), flame); r.rotation.x = Math.PI / 2; r.position.set(x, .4, -20.4); scene.add(r);
  }

  // ---- the bar light ----
  const fixture = new THREE.Group(); fixture.position.set(0, 7.6, -5.5); scene.add(fixture);
  box(.62, .22, 17, std({ color: '#15110e', metalness: .6, roughness: .4 }), 0, .14, 0, fixture);
  box(.34, .06, 16.6, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe2b8').multiplyScalar(2.6) }), 0, 0, 0, fixture);
  for (const z of [-7, 7]) box(.03, 8, .03, railMat, 0, 4, z, fixture);
  const area = new THREE.RectAreaLight(WARM, 2.6, .9, 17); area.position.set(0, 7.5, -5.5); area.lookAt(0, 0, -5.5); scene.add(area);
  // Warm pool on the board. A wide penumbra gives the soft edge; one tight map keeps shadows crisp.
  const spot = new THREE.SpotLight('#ffc48a', 185, 26, .62, .85, 1.7); spot.position.set(.9, 10.5, .2); spot.target.position.set(0, 0, -1.4);
  spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.camera.near = 4; spot.shadow.camera.far = 14;
  spot.shadow.bias = -.0006; spot.shadow.normalBias = .02; spot.shadow.radius = 6; scene.add(spot, spot.target);
  scene.add(new THREE.HemisphereLight('#6b4a33', '#120a06', .7));
  for (const x of [-1, 1]) { const p = new THREE.PointLight('#ff8b3d', 90, 16, 1.8); p.position.set(x * 6, 5.4, -18.6); scene.add(p); }
  const front = new THREE.PointLight('#ffe6cc', 17, 14, 1.8); front.position.set(-2.5, 3.4, 6); scene.add(front);

  // Visible shaft of light: one additive cone, brightest at its silhouette centre.
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.5, 4.6, 8.4, 40, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 n, e; varying float h; void main(){ h=uv.y; n=normalize(normalMatrix*normal); vec4 m=modelViewMatrix*vec4(position,1.); e=normalize(-m.xyz); gl_Position=projectionMatrix*m; }`,
    fragmentShader: `varying vec3 n, e; varying float h; void main(){ float k=pow(abs(dot(normalize(n),normalize(e))),2.2); gl_FragColor=vec4(vec3(1.,.66,.36)*k*(.012+.07*h*h),1.); }`,
  }));
  beam.position.set(0, 4.1, -2.6); beam.renderOrder = 5; scene.add(beam);

  // ---- steam ----
  const steamTex = T.glow([[0, .5], [.5, .18], [1, 0]]), steam = [];
  for (let i = 0; i < 20; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, color: '#ffd9b5', transparent: true, depthWrite: false, opacity: 0 }));
    s.userData = { x: pots[i % 4][0], phase: i / 20 + i * .37, rate: .1 + (i % 5) * .012 }; scene.add(s); steam.push(s);
  }

  // ---- dust under the light ----
  const N = 300, pos = new Float32Array(N * 3), off = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos.set([(rand() - .5) * 7, rand() * 6 + .3, 4 - rand() * 18], i * 3); off[i] = rand() * 100; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dg.setAttribute('off', new THREE.BufferAttribute(off, 1));
  const dust = new THREE.Points(dg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { t: { value: 0 }, px: { value: 1 } },
    vertexShader: `attribute float off; uniform float t, px; varying float a;
      void main(){ vec3 p=position; float s=t*.12+off;
        p+=vec3(sin(s*1.3),sin(s)*.7,cos(s*.9))*.7; a=.35+.65*pow(.5+.5*sin(s*5.),3.);
        a*=smoothstep(3.6,.4,abs(p.x));
        vec4 m=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m; gl_PointSize=min(px*26./-m.z,px*7.); }`,
    fragmentShader: `varying float a; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(1.,.8,.55,smoothstep(.5,.05,d)*a*.5); }`,
  }));
  dust.frustumCulled = false; scene.add(dust);

  // Static scenery never recomputes its matrix.
  const moving = new Set(swing.flatMap(g => { const all = []; g.traverse(o => all.push(o)); return all; }).concat(steam));
  scene.updateMatrixWorld(true); scene.traverse(o => { if (o !== scene && !moving.has(o)) o.matrixAutoUpdate = false; });

  return {
    spot,
    update(t, ratio) {
      dust.material.uniforms.t.value = t; dust.material.uniforms.px.value = ratio;
      for (const s of steam) {
        const u = (t * s.userData.rate + s.userData.phase) % 1;
        s.position.set(s.userData.x + Math.sin(u * 5 + s.userData.phase * 9) * .5, 1.5 + u * 5.5, -20.6);
        s.scale.setScalar(1.1 + u * 3.2); s.material.opacity = Math.sin(u * Math.PI) * .17; s.material.rotation = s.userData.phase * 7 + t * .06;
      }
      swing.forEach((g, i) => { g.rotation.z = Math.sin(t * .7 + i * 1.7) * .018; });
    },
  };
}
