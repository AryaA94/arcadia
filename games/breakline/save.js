// Everything read from localStorage goes through here. Anything unknown, missing or out of range falls back to a default.
export const COLORS = { Blue: 0x1450c8, Red: 0xc01a1f, Orange: 0xe0560c, Yellow: 0xe8b000, Green: 0x2f7d4f, Purple: 0x5a2aa8, Silver: 0xdfe3e6, Black: 0x15161c };
export const FLAMES = { Blue: 0x3c8cff, Violet: 0xa04bff, Green: 0x2cff7a, Orange: 0xff7a1a, Red: 0xff2a3c };
export const LEVEL_NAMES = ['Very easy', 'Easy', 'Normal', 'Hard', 'Very hard']; // the difficulty bar, 1 to 5
export const CHOICES = { rivals: [1, 2, 3, 4, 5], map: ['coast', 'fuji', 'snow', 'city'], car: ['r34', 'p930', 'f458', 'supra', 'concept'], color: Object.values(COLORS), finish: ['gloss', 'metallic', 'matte'], rims: ['stock', 'five', 'mesh', 'turbine'], flame: Object.values(FLAMES), aero: [false, true], mute: [false, true], gfx: ['auto', 'low', 'high'] };
export const DEFAULTS = { rivals: 3, map: 'coast', car: 'r34', color: COLORS.Blue, finish: 'metallic', rims: 'stock', flame: FLAMES.Blue, aero: false, mute: false, gfx: 'auto' };
export const TUNE = ['speed', 'grip', 'nitro'], TUNE_MAX = 5, TUNE_POINTS = 9;
const own = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined, parse = t => { try { return JSON.parse(t); } catch { return null; } };

export function cleanOptions(raw) { const out = {}; for (const k in CHOICES) out[k] = CHOICES[k].includes(own(raw, k)) ? raw[k] : DEFAULTS[k];
  const t = own(raw, 'tune'), v = TUNE.map(k => own(t, k)), ok = v.every(n => Number.isInteger(n) && n >= 0 && n <= TUNE_MAX) && v[0] + v[1] + v[2] <= TUNE_POINTS; out.tune = Object.fromEntries(TUNE.map((k, i) => [k, ok ? v[i] : 3])); return out; }
export function cleanBest(raw) { const num = (v, a, b) => typeof v === 'number' && v >= a && v <= b ? v : null; return typeof raw === 'number' ? { time: num(raw, 30, 3600), drift: null } : { time: num(own(raw, 'time'), 30, 3600), drift: num(own(raw, 'drift'), 0, 1e7) }; }
export const cleanLevel = raw => Number.isInteger(raw) && raw >= 0 && raw <= 5 ? raw : null;

const get = k => { try { return parse(localStorage.getItem('breakline.' + k) ?? localStorage.getItem('railjump.' + k)); } catch { return null; } }; // railjump: the game's first name
const set = (k, v) => { try { localStorage.setItem('breakline.' + k, JSON.stringify(v)); } catch { /* private window or full disk: nothing is remembered */ } };
export const save = { options: () => cleanOptions(get('opt')), setOptions: o => set('opt', o), best: map => cleanBest(get('best.' + map)), setBest: (map, b) => set('best.' + map, b), level: () => cleanLevel(get('level2')), setLevel: n => set('level2', n) };
