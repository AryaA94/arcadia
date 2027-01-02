// Neon Harbour: buildings from scanned fronts with lit windows, shops you can see into, pavements, signs, and the light all of it throws on the wet street.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAMP_GLSL, NO_POINT } from './lamps.js';
// the fronts, as tiles of one picture: windows across, floors up, and the offset of the first window
const FRONTS = [[6, 6, .5, .5], [16, 12, 0, 0], [12, 12, 0, 0], [4, 8, 0, 0], [8, 12, 0, 0], [12, 12, 0, 0], [12, 12, 0, 0], [8, 20, 0, 0]], FLOOR = 3.3, WALL = 17.2, S0 = 200, SPAN = 8192, HIGH = 24, GAIN = 3;
const canvas = (w, h, f, read) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d', { willReadFrequently: !!read }), w, h); return c; };
const srgb = (c, o = {}) => Object.assign(new THREE.CanvasTexture(c), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8, ...o });

export async function cityAssets(dir, L) {
  const img = async n => { const i = new Image(); i.crossOrigin = 'anonymous'; i.src = dir + n + '.webp'; await i.decode(); return i; }, small = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700, N = small ? 512 : 1024;
  const [c, e, r, pave, paveN] = await Promise.all([img('city_c'), img('city_e'), img('city_r'), L('pave'), L('pave_n', false)]), g = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true });
  const stack = (pic, rough) => { const d = new Uint8Array(N * N * 4 * 8), cut = (p, i) => { const w = p.width / 4; g.drawImage(p, i % 4 * w, (i >> 2) * w, w, w, 0, 0, N, N); return g.getImageData(0, 0, N, N).data; }; for (let i = 0; i < 8; i++) { const o = i * N * N * 4; d.set(cut(pic, i), o); if (rough) { const q = cut(rough, i); for (let k = 0; k < q.length; k += 4) d[o + k + 3] = q[k]; } }
    return Object.assign(new THREE.DataArrayTexture(d, N, N, 8), { colorSpace: THREE.SRGBColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: small ? 1 : 4, needsUpdate: true }); };
  return { fronts: stack(c, r), lit: stack(e), pave, paveN };
}

// what stands along each side of the street, as two long pictures (2 m a dot along the road, 24 m high). Road and pavement mirror and catch its light
const STREET = `uniform sampler2D stL,stR;vec3 street(float sd,float s,float y,float l){vec2 u=vec2((s+${S0}.)/${SPAN}.,y/${HIGH}.);vec3 c=(sd<0.?textureLod(stL,u,l):textureLod(stR,u,l)).rgb;return c*${GAIN}.*smoothstep(1.,.75,u.y)*step(0.,u.y);}
uniform sampler2D spillT;vec3 streetSpill(float x,float s){return textureLod(spillT,vec2((s+${S0}.)/${SPAN}.,x/${2 * (WALL + 1.4)}+.5),0.).rgb*1.5;}
vec3 streetMirror(float x,float s,vec3 r,float l){float a=max(abs(r.x),.012),sd=sign(r.x),t=(${WALL}-sd*x)/a,y=t*max(r.y,.004),q=s+t*r.z;float k=exp(-t*.011);return (street(sd,q,y,l)*.6+street(sd,q,y*1.6,l+.6)*.4)*k;}
`;
export const cityRoad = (U, sh) => { sh.uniforms.stL = U.stL; sh.uniforms.stR = U.stR; sh.uniforms.spillT = U.spillT; };
export const CITY_GLSL = LAMP_GLSL + STREET;
// x: metres from the centre line, S: metres along it
export const cityLit = (x, S) => `{outgoingLight+=streetSpill(${x},${S})*diffuseColor.rgb;
#ifndef FLAT
vec3 up=nonPerturbedNormal,V=normalize(-vViewPosition),n2=normalize(mix(up,normal,mix(.35,.12,wet))),rv=reflect(V,n2);float F=.02+.98*pow(1.-max(dot(-V,n2),0.),5.);if(F*mix(.35,1.5,wet)>.012)outgoingLight+=streetMirror(${x},${S},vec3(dot(rv,normalize(tbn[0])),dot(rv,up),dot(rv,normalize(tbn[1]))),mix(3.4,2.,wet))*F*mix(.35,1.5,wet);
#endif
}`;

export function buildCity({ track, R, U, A, scatter, add, std, glow, sweep, kept, C, LEN, GAP0, GAP1, conc, steel }) {
  const v = new THREE.Vector3(), rows = [-1, 1].map(() => canvas(SPAN / 2, 32, (g, W, H) => { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'lighter'; }, true));
  const mark = (sd, s, len, y0, y1, c, k) => { const g = rows[sd < 0 ? 0 : 1].getContext('2d'), q = C(c).multiplyScalar(k / GAIN); g.fillStyle = `rgb(${q.clone().convertLinearToSRGB().toArray().map(a => Math.min(255, a * 255) | 0).join()})`; g.fillRect((s - len / 2 + S0) / 2, y0 / HIGH * 32, Math.max(.6, len / 2), (y1 - y0) / HIGH * 32); };
  // no overhead things where cars fly or the road splits
  const calm = (s, k = 60) => (s < GAP0 - 260 || s > GAP1 + 260) && !track.routes.some(r => s > r.a - k && s < r.b + k) && !track.twists.some(t => s > t.a - k && s < t.b + k) && !track.jumps.some(j => s > j.s - 50 && s < j.s + 170);
  const TINT = [0xffc27a, 0xfff1d8, 0xff8f6b, 0x9fe3ff, 0xff9fd2, 0xc8ffd9, 0xffd76b, 0xbfc8ff];
  const signs = srgb(canvas(1024, 1024, (g, W) => { const T = [['MIDNIGHT RAMEN', '#ffb14a'], ['HARBOUR MART 24H', '#8dffcf'], ['PACHINKO PALACE', '#ff5fa8'], ['SOBA HOUSE', '#ffe0a8'], ['CAFE LATE', '#ffd08a'], ['RECORDS & TAPES', '#9fc4ff'], ['PHARMACY +', '#7dffa0'], ['TYRES & TUNING', '#ff7a4a'], ['LUCKY ARCADE', '#c79bff'], ['BAR NEPTUNE', '#6fd6ff'], ['DRY CLEANING', '#eef4ff'], ['GYOZA STAND', '#ffcf5c'], ['CAMERA HOUSE', '#ffffff'], ['FLOWERS', '#ff9ec2'], ['NOODLE BAR', '#ff8a5c'], ['BOOKS', '#ffeec2']]; T.forEach(([t, c], i) => { const y = i * 64; g.fillStyle = i % 3 === 1 ? c : '#0b0d12'; g.fillRect(0, y, W, 64); g.fillStyle = i % 3 === 1 ? '#10131a' : c; g.font = '800 46px "Barlow Condensed",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, W / 2, y + 34, W - 80); g.globalAlpha = .5; g.fillRect(0, y, W, 3); g.fillRect(0, y + 61, W, 3); g.globalAlpha = 1; }); }), { flipY: false });

  const wall = std({ color: 0xffffff, roughness: .6, metalness: 0, envMapIntensity: 1.1 }); wall.onBeforeCompile = sh => { Object.assign(sh.uniforms, { fr: { value: A.fronts }, li: { value: A.lit }, sg: { value: signs } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL,vE;flat varying vec3 vNn,vB,vSz;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 c0=instanceMatrix[0].xyz,c1=instanceMatrix[1].xyz,c2=instanceMatrix[2].xyz;vSz=vec3(length(c0),length(c1),length(c2));vL=position*vSz;vNn=normal;vB=instanceColor;vec3 e=(instanceMatrix*vec4(position,1.)).xyz-cameraPosition;vE=vec3(dot(c0,e),dot(c1,e),dot(c2,e))/vSz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vL,vE;flat varying vec3 vNn,vB,vSz;precision highp sampler2DArray;uniform sampler2DArray fr,li;uniform sampler2D sg;float roughF;vec3 glowF;
      float h1(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*7.7);}
      const vec4 FR[8]=vec4[8](${FRONTS.map(f => `vec4(${f.map(a => a.toFixed(2)).join()})`).join()});const vec3 TN[8]=vec3[8](${TINT.map(t => `vec3(${C(t).toArray().map(a => a.toFixed(3)).join()})`).join()});`)
      .replace('#include <color_fragment>', `roughF=.9;glowF=vec3(0.);diffuseColor.rgb=vec3(.045,.05,.06);
      if(abs(vNn.y)<.5){bool ax=abs(vNn.x)>.5;float W=ax?vSz.z:vSz.x,px=(ax?vL.z:vL.x)+W*.5;int id=int(vB.x*16.+.5);vec4 f=FR[id];float sd=vB.y;
        vec2 g=vec2(px/W*max(1.,floor(W/(f.y*${FLOOR}/f.x)+.5)),vL.y/${FLOOR});vec2 t=(g+f.zw+floor(vec2(sd*371.,sd*97.)))/f.xy;
        vec4 al=texture(fr,vec3(t.x,-t.y,vB.x*16.));diffuseColor.rgb=al.rgb*.55;roughF=max(al.a,.12);float on=h1(floor(g)*1.37+sd*91.);
        glowF=texture(li,vec3(t.x,-t.y,vB.x*16.)).rgb*mix(vec3(1.25,.86,.55),vec3(.8,.95,1.15),step(.55,fract(sd*53.)))*(.15+1.5*on*on)*smoothstep(.12,.2,on);glowF+=al.rgb*al.rgb*(vec3(1.,.66,.40)*.42*exp(-vL.y*.075)+vec3(.018,.026,.045)); // the street's own light climbing the walls
        if(vB.z>.5&&vL.y<4.95){float n=max(1.,floor(W/5.6+.5)),q=px/W*n,i=floor(q),w=W/n,x=(fract(q)-.5)*w,y=vL.y,sh=h1(vec2(i*1.7+vNn.x*3.+vNn.z*5.,sd*77.)),hw=w*.5-.3;vec3 tn=mix(vec3(1.,.82,.6),TN[int(fract(sd*13.+i*.37)*8.)],.45);
          diffuseColor.rgb=vec3(.10,.095,.09)*(.8+.2*step(.03,fract(y/.6)));roughF=.5;glowF=vec3(0.);
          if(y>3.62&&y<4.66){diffuseColor.rgb=vec3(.03);glowF=texture2D(sg,vec2(.5+x/w*((ax?vNn.x:-vNn.z)>.5?-1.:1.),(floor(h1(vec2(sh*31.,7.))*16.)+1.-(y-3.62)/1.04)/16.)).rgb*1.5;}
          else if(abs(x)<hw&&y>.42&&y<3.5){
            if(sh<.2){diffuseColor.rgb=vec3(.16,.17,.19)*(.7+.3*sin(y*44.));roughF=.45;}
            else{diffuseColor.rgb=vec3(.02);roughF=.08;
#ifdef FLAT
              glowF=tn*.5;
#else
              vec3 d=normalize(vE);float dh=ax?d.z:d.x,dn=max(-dot(d,vNn),.02),tx=((dh>0.?hw:-hw)-x)/(abs(dh)<.001?.001:dh),ty=((d.y>0.?3.5:0.)-y)/(abs(d.y)<.001?.001:d.y),tz=4.6/dn,T=min(tz,min(tx,ty));vec3 p=vec3(x+dh*T,y+d.y*T,dn*T);vec3 c;
              if(T==tz){float ro=floor(p.y/.48),fy=fract(p.y/.48),kx=p.x*(3.+4.*h1(vec2(ro,sh*40.))),r=h1(vec2(floor(kx),ro)+sh*50.);float it=step(fy,.35+.5*r)*step(.1,fract(kx))*step(.1,fy)*step(p.y,2.5);vec3 pc=mix(vec3(.75,.6,.45),vec3(.35+.6*fract(r*7.),.3+.5*fract(r*13.),.25+.5*fract(r*29.)),.7);c=mix(tn*.42*(1.-.5*step(fy,.08)),pc*.62,it);}
              else if(T==ty)c=d.y>0.?mix(tn*.35,vec3(2.6),step(.4,abs(fract(p.z*.6+.5)-.5))*step(abs(abs(p.x)-1.1),.5)):tn*.22;
              else c=tn*.34;
              float tm=(1.2+sh*1.8)/dn;if(tm<T){vec2 m=vec2(x+dh*tm-(fract(sh*17.)-.5)*w*.7,y+d.y*tm);float b=min(length(vec2(m.x,m.y-1.58))-.13,max(abs(m.x)-.2+.04*m.y,m.y-1.4));c*=smoothstep(-.02,.03,b)*.94+.06;}
              c*=.55+.5*smoothstep(0.,3.,p.y);float fw=fwidth(x);c*=smoothstep(.02,.02+fw*1.5,abs(fract(x/1.45)-.5)*1.45)*.9+.1;glowF=c*(.6+.5*sh);
#endif
            }}}
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=roughF;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=glowF;').replace('#include <lights_fragment_begin>', NO_POINT); };

  // ---------- where things stand ----------
  const dots = track.routes.flatMap(r => { const L = []; for (let s = r.a + 20; s < r.b - 20; s += 6) L.push(track.pos(s, r.c(s), 0, new THREE.Vector3())); return L; }), blocks = (s, x, d, w) => { track.pos(s, track.squash(s, x), 0, v); const h = track.head(s), S = Math.sin(h), K = Math.cos(h); return dots.some(q => { const a = q.x - v.x, b = q.z - v.z; return Math.abs(a * K - b * S) < d / 2 + 8 && Math.abs(a * S + b * K) < w / 2 + 8; }); }; // would this building stand on a shortcut?
  const clear = (s, x, d, w) => { for (let i = 0; i < 40 && blocks(s, x, d, w); i++) x += Math.sign(x) * 4; return blocks(s, x, d, w) ? null : x; };
  const B = [], roofs = [], kit = [], tanks = [], masts = [], tips = [], neon = [], units = [], NC = [0xffb765, 0xff3d6e, 0xff5a3c, 0x46d9ff, 0xa66bff, 0x3dffb0], up = h => Math.round(h / FLOOR) * FLOOR, pick = L => L[R() * L.length | 0];
  const block = (o, d, h, w, front, shop) => { const seed = R(), r = track.head(o.s), put = (L, x, y, k, e) => L.push({ s: o.s, x: o.x + x, r, k, y, ...e }); let top = h, D = d, W = w; B.push({ s: o.s, x: o.x, r, k: [d, h, w], y: 0, f: front, seed, shop }); put(roofs, 0, h, [d + .5, .7, w + .5]);
    if (h > 42 && R() < .8) { const h2 = up(h * (.25 + R() * .4)); D = d * .72; W = w * .74; put(B, 0, h, [D, h2, W], { f: front, seed, shop: 0 }); top = h + h2; put(roofs, 0, top, [D + .4, .6, W + .4]); }
    if (top < 90) for (let i = 0; i < 2; i++) put(kit, (R() - .5) * D * .5, top + .4, [2 + R() * 4, 1.5 + R() * 2.5, 2 + R() * 4]); if (top < 50 && R() < .4) put(tanks, 0, top + .5, 1); if (top > 60) { put(masts, 0, top, [.3, 9, .3]); put(tips, 0, top + 9, 1); } return { seed, top }; };
  for (const sd of [-1, 1]) for (let s = -140; s < LEN + 700;) { const w = 18 + R() * 16; s += w + .6 + (R() < .15 ? 7 : R() * 1.5); if (s > GAP0 - 210 && s < GAP1 + 210) continue; const h = up(16 + R() ** 2 * 80), d = 16 + R() * 12, at = s - w / 2, x0 = sd * (WALL + d / 2 + (R() < .3 ? 1.2 : 0)), x = clear(at, x0, d, w);
    if (x !== null) { const near = Math.abs(x - x0) < 1, front = h < 34 ? pick([0, 0, 2, 5, 6]) : pick([1, 2, 3, 4, 5, 6, 3]), q = block({ s: at, x }, d, h, w, front, 1), face = x - sd * (d / 2 + .12), r = track.head(at);
      if (near) { mark(sd, at, w, .4, 3.5, TINT[q.seed * 8 | 0], .55); mark(sd, at, w * .9, 3.6, 4.7, pick(NC), .9); mark(sd, at, w, 5, Math.min(h, HIGH), front === 6 || front === 0 ? 0xffb060 : 0xb8c4d0, .14); }
      if (R() < .2) { const c = pick(NC), y = 6, k = Math.min(h - 7, 8 + R() * 22), z = (R() < .5 ? -1 : 1) * w * .46; neon.push({ s: at + z, x: face, r, k: [.2, k, .2], y, c }); if (near) mark(sd, at + z, 2, y, y + k, c, 2); }
      if (R() < .45) { const c = pick(NC), y = 5.1 + (R() * 3 | 0) * FLOOR; neon.push({ s: at, x: face, r, k: [.2, .16, w * .94], y, c }); if (near) mark(sd, at, w * .94, y - .3, y + .5, c, 1.6); }
      if (front === 0 || front === 2 || front === 5) for (let i = 0; i < 5; i++) units.push({ s: at + (R() - .5) * (w - 3), x: face - sd * .22, r: r + (sd > 0 ? -Math.PI / 2 : Math.PI / 2), k: 1, y: 5.3 + (1 + (R() * Math.max(1, h / FLOOR - 4) | 0)) * FLOOR }); }
    if (R() < .75) { const d2 = 26 + R() * 14, w2 = 26 + R() * 14, x2 = clear(s, sd * (62 + R() * 45), d2, w2); if (x2 !== null) block({ s, x: x2 }, d2, up(50 + R() ** 1.5 * 130), w2, pick([1, 3, 4, 7, 7, 2]), 0); } }
  for (let s = GAP0 - 200; s < GAP1 + 200; s += 34) for (const [a, b] of [[190, 260], [280, 420]]) { const x = -(a + (b - a) * R()); B.push({ s, x, r: R(), k: [26 + R() * 14, up(40 + R() ** 1.5 * 170), 26], y: -1, f: pick([1, 3, 4, 7]), seed: R(), shop: 0 }); }
  // skybridges between the blocks, with lights underneath
  const under = []; for (let s = 120; s < LEN + 500; s += 330 + R() * 160) if (calm(s)) { const y = 14.4 + R() * 3; B.push({ s, x: 0, r: track.head(s), k: [WALL * 2 + 2, FLOOR * 2, 6], y, f: 3, seed: R(), shop: 0 }); for (const k of [-2.6, 2.6]) under.push({ s: s + k, x: 0, r: track.head(s), k: [WALL * 2, .12, .14], y: y - .1, c: pick(NC) }); }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0), plain = new THREE.MeshBasicMaterial(), tint = k => (o, c) => c.set(o.c).multiplyScalar(k);
  scatter(box, wall, B, (o, c) => c.setRGB(o.f / 16, o.seed, o.shop), false); scatter(box, conc, [...roofs, ...kit], null, false); scatter(box, steel, masts, null, false); scatter(box, glow(0xff2214, 3), tips, null, false); scatter(box, plain, neon, tint(1.9), false); scatter(box, plain, under, tint(1.5), false);
  scatter(mergeGeometries([new THREE.CylinderGeometry(1.5, 1.5, 2.6, 12).translate(0, 3, 0), new THREE.ConeGeometry(1.7, .9, 12).translate(0, 4.7, 0), ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => new THREE.CylinderGeometry(.1, .1, 1.8, 5).translate(x, .9, z))]), conc, tanks, null, false);
  const fan = srgb(canvas(128, 96, (g, W, H) => { g.fillStyle = '#8b8f92'; g.fillRect(0, 0, W, H); g.fillStyle = '#26292c'; g.beginPath(); g.arc(50, 48, 38, 0, 7); g.fill(); g.strokeStyle = '#70757a'; g.lineWidth = 2; for (let r = 8; r < 40; r += 7) { g.beginPath(); g.arc(50, 48, r, 0, 7); g.stroke(); } g.fillStyle = '#6a6e72'; for (let y = 14; y < 84; y += 8) g.fillRect(98, y, 22, 3); })); scatter(new THREE.BoxGeometry(.95, .7, .42), std({ map: fan, roughness: .7, color: 0x9a9a9a }), units, null, false);

  // shop signs that stick out over the pavement, and big screens on the blocks
  [['HOTEL', '#ff2d78'], ['RAMEN', '#ff8a1f'], ['24H', '#19ffd9'], ['ARCADE', '#8f5bff'], ['GARAGE', '#ffd23f'], ['KARAOKE', '#ff4fd8'], ['NOODLES', '#4fd1ff'], ['CINEMA', '#ff4b3a']].forEach(([w, c], i) => { const n = w.length, H = 100 + n * 92, t = srgb(canvas(160, H, g => { g.fillStyle = 'rgb(9,8,16)'; g.fillRect(0, 0, 160, H); g.strokeStyle = c; g.shadowColor = c; g.shadowBlur = 18; g.lineWidth = 6; g.strokeRect(12, 12, 136, H - 24); g.fillStyle = i % 2 ? c : '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 98px "Barlow Condensed",sans-serif'; for (let k = 0; k < 2; k++) [...w].forEach((q, j) => g.fillText(q, 80, 98 + j * 92)); })), h = H / 92, L = [];
    for (let s = -60 + i * 47; s < LEN + 600; s += 300 + R() * 140) { if (s > GAP0 - 220 && s < GAP1 + 220) continue; const sd = R() < .5 ? -1 : 1; if (!kept(sd, s - 6, s + 6).length || track.routes.some(r => r.side === sd && s > r.a - 10 && s < r.b + 10)) continue; const y = 6 + R() * 4; L.push({ s, x: sd * (WALL - 1.3), r: track.head(s) + Math.PI, k: 1, y: y + h / 2 }); mark(sd, s, 2.5, y, y + h, c, 2.2); }
    scatter(mergeGeometries([new THREE.PlaneGeometry(160 / 92, h), new THREE.PlaneGeometry(160 / 92, h).rotateY(Math.PI).translate(0, 0, -.25)]), new THREE.MeshBasicMaterial({ map: t, color: C(0xffffff).multiplyScalar(1.5) }), L, null, false); scatter(new THREE.BoxGeometry(160 / 92 + .1, h + .1, .2).translate(0, 0, -.125), steel, L, null, false); });
  const ads = [['#ff2a6d', '#ffb199', 'BREAKLINE', 'TONIGHT'], ['#05d9e8', '#02536b', 'TIDE', 'COLD BREW'], ['#7a2cff', '#ff8ad8', 'NOVA', 'NEW ALBUM']].map(([a, b, t, u]) => { const m = srgb(canvas(512, 512, (g, W, H) => { const q = g.createLinearGradient(0, 0, W, H); q.addColorStop(0, a); q.addColorStop(.5, b); q.addColorStop(1, a); g.fillStyle = q; g.fillRect(0, 0, W, H); g.globalAlpha = .35; for (let i = -6; i < 14; i++) { g.fillStyle = i % 2 ? '#fff' : '#000'; g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64 + 22, 0); g.lineTo(i * 64 + 22 + 256, H); g.lineTo(i * 64 + 256, H); g.fill(); } g.globalAlpha = 1; g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '800 128px "Barlow Condensed",sans-serif'; g.fillText(t, W / 2, 250, W - 40); g.font = '700 62px "Barlow Condensed",sans-serif'; g.fillText(u, W / 2, 330); g.fillStyle = 'rgba(0,0,0,.28)'; for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 2); }), { wrapS: THREE.RepeatWrapping }); return { m, L: [] }; });
  for (let s = 260, i = 0; s < LEN + 400; s += 290 + R() * 160, i++) { const sd = i % 2 ? 1 : -1; if (s > GAP0 - 230 && s < GAP1 + 230 || track.routes.some(r => s > r.a - 30 && s < r.b + 30)) continue; ads[i % 3].L.push({ s, x: sd * (WALL - .9), r: track.head(s) + Math.PI + sd * .62, k: 1, y: 13 }); mark(sd, s, 9, 8, 18, ['#ff5a80', '#1bb9cc', '#a050f0'][i % 3], 2.4); }
  ads.forEach(({ m, L }, i) => { scatter(new THREE.PlaneGeometry(9.5, 9.5), new THREE.MeshBasicMaterial({ map: m, color: C(0xffffff).multiplyScalar(1.15) }), L, null, false); scatter(new THREE.BoxGeometry(10, 10, .5).translate(0, 0, -.3), steel, L, null, false); });
  // strings of bulbs over the street
  const bulbs = []; { const G = []; for (let i = 0; i <= 16; i++) { const x = (i / 16 - .5) * 2, g = new THREE.IcosahedronGeometry(.085); G.push(g.translate(x * 16.5, x * x * 2.2, 0)); } for (const [a, b] of [[20, 340], [900, 1180], [2560, 2980], [5300, 5560], [6100, 6400], [6900, 7200]]) for (let s = a; s < b; s += 17) if (calm(s, 20)) { bulbs.push({ s, x: 0, r: track.head(s), k: 1, y: 9.6, c: [0xffc27a, 0xff7a5c][(s / 17 | 0) % 2] }); for (const sd of [-1, 1]) mark(sd, s, 2, 9, 11.5, 0xffb070, .8); } scatter(mergeGeometries(G), plain, bulbs, tint(2.6), false); }

  // pavements
  A.pave.repeat.set(.5, .5); A.paveN.repeat.set(.5, .5); const pave = std({ map: A.pave, normalMap: A.paveN, normalScale: new THREE.Vector2(.8, .8), roughness: .75 }); pave.onBeforeCompile = sh => { cityRoad(U, sh); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nfloat wet;${CITY_GLSL}`).replace('#include <color_fragment>', 'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.33))),.55)*.5;wet=.5;').replace('#include <roughnessmap_fragment>', 'float roughnessFactor=.55;').replace('#include <lights_fragment_begin>', NO_POINT)
    .replace('#include <opaque_fragment>', `{float X=vMapUv.x*2.,S=vMapUv.y*2.,k=floor((S+${S0}.)/34.+.5);for(int i=-1;i<2;i++){float j=k+float(i);outgoingLight+=lampPool(vec3((mod(j,2.)<.5?-1.:1.)*7.-X,8.1,j*34.-${S0}.-S),diffuseColor.rgb*1.4);}}${cityLit('(vMapUv.x*2.)', '(vMapUv.y*2.)')}\n#include <opaque_fragment>`); };
  for (const sd of [-1, 1]) for (const [a, b] of [[-S0, GAP0 - 215], [GAP1 + 215, LEN + 600]]) for (const [p, q] of kept(sd, a, b)) for (let s = p; s < q; s += 400) { const e = Math.min(q, s + 400), P = sd < 0 ? [-WALL - 1.4, .12, -9.5, .12] : [9.5, .12, WALL + 1.4, .12], g = sweep(track, P, s, e, { step: 6, tile: 1 }), u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setX(i, P[0] + u.getX(i) * (P[2] - P[0])); add(g, pave); }
  { // the glow of both sides on the ground, worked out once: it only depends on the place
    const W = SPAN / 8, H = 32, L = new THREE.Color(), lin = rows.map(c => { const d = c.getContext('2d').getImageData(0, 0, SPAN / 2, 32).data, band = (x, a, b) => { const o = [0, 0, 0]; for (let y = a; y < b; y++) for (let i = -4; i < 8; i++) { const q = (y * SPAN / 2 + Math.min(SPAN / 2 - 1, Math.max(0, x * 4 + i))) * 4; L.setRGB(d[q] / 255, d[q + 1] / 255, d[q + 2] / 255, THREE.SRGBColorSpace).toArray().forEach((v, k) => o[k] += v / (b - a) / 12); } return o; }; return Array.from({ length: W }, (_, x) => [band(x, 1, 7), band(x, 7, 17)]); }), px = new Uint8Array(W * H * 4).fill(255);
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) { const X = ((y + .5) / H - .5) * 2 * (WALL + 1.4); L.setRGB(0, 0, 0); const o = [0, 0, 0]; lin.forEach((q, i) => { const d = Math.max(WALL - (i ? X : -X), .8); for (let k = 0; k < 3; k++) o[k] += GAIN * (q[x][0][k] * .55 / (1 + d * .42) + q[x][1][k] * .5 / (1 + d * .12)); }); L.setRGB(...o.map(v => Math.min(1, v / 1.5))).convertLinearToSRGB().toArray().forEach((v, k) => px[(y * W + x) * 4 + k] = v * 255); }
    U.spillT.value = Object.assign(new THREE.DataTexture(px, W, H), { colorSpace: THREE.SRGBColorSpace, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true }); }
  [U.stL.value, U.stR.value] = rows.map(c => srgb(c, { flipY: false }));
  return { wall, pave, tick: T => ads.forEach(({ m }, i) => { m.offset.x = Math.round(T * (i + 2) * 1.5) % 8 === 0 ? .5 : 0; }) };
}
