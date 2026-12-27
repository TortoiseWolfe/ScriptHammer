// The open city: all of the measured downtown, from the river to Main Street. It loads round you as you go and drops what's far behind.
// city.json says where walls and water are, to half a metre. How high the ground and the bridges are comes from the drawn ground itself.
{
const w = window.walk, T = w.T, small = w.small, X0 = -704, Z0 = -1920, Q = 256, DROP = small ? 720 : 1150, NONE = new Set(['r11c04', 'r11c05', 'r11c06']);
const tiles = new Map(), busy = new Map(); let M = null, N = null, lev = NaN, onDeck = false, timer = 0, mid = [48, -78];
const pad = n => String(n).padStart(2, '0'), id = (r, c) => r < 0 || c < 0 || r > 11 || c > 6 || NONE.has('r' + pad(r) + 'c' + pad(c)) ? null : 'r' + pad(r) + 'c' + pad(c), at = (x, z) => id(Math.floor((z - Z0) / Q), Math.floor((x - X0) / Q));

// heights of a drawn surface, one a metre
function heights(o, x0, z0) {
  const g = new Float32Array(257 * 257).fill(NaN), v = [new T.Vector3(), new T.Vector3(), new T.Vector3()]; if (!o) return null;
  o.updateWorldMatrix(true, true);
  o.traverse(m => { if (!m.isMesh || m.material.name === 'water') return; const p = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : p.count;
    for (let t = 0; t < n; t += 3) { for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, ix ? ix.getX(t + k) : t + k).applyMatrix4(m.matrixWorld);
      const [a, b, c] = v, ex = b.x - a.x, ez = b.z - a.z, fx = c.x - a.x, fz = c.z - a.z, d = ex * fz - fx * ez; if (Math.abs(d) < 1e-9) continue;
      const i0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) - x0 - .001)), i1 = Math.min(256, Math.floor(Math.max(a.x, b.x, c.x) - x0 + .001)), k0 = Math.max(0, Math.ceil(Math.min(a.z, b.z, c.z) - z0 - .001)), k1 = Math.min(256, Math.floor(Math.max(a.z, b.z, c.z) - z0 + .001));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) { const u = x0 + i - a.x, q = z0 + k - a.z, s = (u * fz - fx * q) / d, r = (ex * q - u * ez) / d; if (s < -.001 || r < -.001 || s + r > 1.001) continue; const h = a.y + s * (b.y - a.y) + r * (c.y - a.y), n = k * 257 + i; if (!(g[n] >= h)) g[n] = h; } } });
  return g;
}
function read(g, x, z) { if (!g) return NaN; const i = Math.min(255, Math.floor(x)), k = Math.min(255, Math.floor(z)), a = x - i, b = z - k, n = k * 257 + i, p = g[n], q = g[n + 1], r = g[n + 257], s = g[n + 258], h = (p * (1 - a) + q * a) * (1 - b) + (r * (1 - a) + s * a) * b; return h === h ? h : g[(b < .5 ? n : n + 257) + (a < .5 ? 0 : 1)]; }
// the surface under a point: the ground, or a bridge you're already level with
function surf(x, z, l) { const t = tiles.get(at(x, z)); onDeck = false; if (!t) return NaN; const u = x - t.x, q = z - t.z, g = read(t.g, u, q), b = C.deck?.(x, z), d = b === undefined ? read(t.d, u, q) : b; if (d === d && (l === l ? d < l + .8 : g !== g || wet(x, z)) && !(g > d + (b === undefined ? 0 : C.firm?.(x, z) ? 9 : .5))) { onDeck = b !== undefined || d - g > 2.2 || g !== g || wet(x, z); return d; } return g; }
const bit = (o, x, z) => { if (!M) return 1; const i = Math.floor((x - M.x0) / M.c), k = Math.floor((z - M.z0) / M.c); return i < 0 || k < 0 || i >= M.nx || k >= M.nz ? (o ? 0 : 1) : M.b[o * M.half + k * M.row + (i >> 3)] >> (i & 7) & 1; };
const wet = (x, z) => bit(1, x, z);
const close = (x, z) => Math.abs(x - w.me.x) < 4 && Math.abs(z - w.me.z) < 4;

const C = w.city = {
  far: small ? 420 : 800,
  land: (x, z) => surf(x, z, close(x, z) ? lev : NaN),
  open(x, z) { if (!M || !tiles.has(at(x, z))) return false; const h = surf(x, z, lev), deck = onDeck; if (h !== h) return false; if (deck ? C.post?.(x, z) : bit(0, x, z) || wet(x, z)) return false; return !(lev === lev) || (h - lev < .45 && lev - h < 1.4); },
  solid: (x, z) => bit(0, x, z) || wet(x, z), stand(h) { lev = h; }, lost() { lev = NaN; },
  why: (x, z) => !at(x, z) ? 'This is as far as the measured city goes.' : !tiles.has(at(x, z)) ? 'The next blocks are still loading.' : wet(x, z) ? 'That\'s the river.' : surf(x, z, lev) !== surf(x, z, lev) ? 'This is as far as the measured city goes.' : '',
  level(x, z, deck) { const b = deck ? C.deck?.(x, z) : undefined; if (b === b && b !== undefined) return b; const t = tiles.get(at(x, z)); if (!t) return NaN; const u = x - t.x, q = z - t.z, g = read(t.g, u, q), d = read(t.d, u, q); return deck ? (d === d ? d : g) : (g === g ? g : d); }, // the drawn height there, on the bridge or under it
  tiles, get ready() { return !!M; }, get names() { return N; },
};

// what loads: the squares round you, nearest first, and the parts of the parking walk
const PARTS = [['street-walk-south', 160, -310, 260], ['street-walk-dome', 210, -412, 260], ['street-walk-north', 175, -500, 260], ['route-ground', 150, -420, 260], ['route-garage', 168, -615, 220], ['route-trees', 150, -450, 260], ['street-walnut-bridge', 172, -1590, 330], ['street-market-bridge', -8, -1600, 330], ['street-veterans-bridge', 590, -1490, 400], ['street-olgiati-bridge', -640, -1500, 460], ['street-aquarium', -120, -1360, 330], ['street-aquarium-trees', -165, -1365, 200], ['street-hunter', 270, -1365, 330], ['street-hunter-trees', 260, -1345, 180], ['street-courthouse', 228, -635, 260], ['street-courthouse-trees', 228, -635, 170], ['street-memorial', 346, -499, 260], ['street-memorial-trees', 346, -499, 170], ['street-tivoli', -150, -475, 240], ['street-tivoli-trees', -150, -480, 170], ['street-readhouse', -148, -273, 260], ['street-readhouse-trees', -148, -260, 170], ['street-library', -120, -82, 230], ['street-library-trees', -115, -82, 170], ['street-bessie', 267, -111, 220], ['street-bessie-trees', 267, -120, 170], ['street-waymark', -46, -403, 230], ['street-truist', 38, -416, 230], ['street-broad820', -57, -268, 200], ['street-garagenorth', -183, -1134, 260], ['street-garagesouth', 253, 595, 260], ['street-garagecounty', 125, -600, 220], ['street-chatt-ground', 895, 345, 90], ['street-chatt-foundation', 890, 325, 160], ['street-chatt-trees', 890, 325, 110], ['street-choo-choo', 320, 690, 260], ['street-choo-trees', 225, 700, 150], ['street-choo-yard', 370, 690, 240], ['street-choo-yard-trees', 360, 690, 170]];
C.parts = PARTS;
const near = (r, c, x, z) => Math.hypot(Math.max(X0 + c * Q - x, 0, x - X0 - (c + 1) * Q), Math.max(Z0 + r * Q - z, 0, z - Z0 - (r + 1) * Q));
function load(t) { return busy.get(t) || busy.set(t, w.more(t + '.json', true).then(() => { const o = w.S.getObjectByName('downtown_' + t), r = +t.slice(1, 3), c = +t.slice(4), x = X0 + c * Q, z = Z0 + r * Q; tiles.set(t, {o, x, z, r, c, g: heights(o?.getObjectByName('ground'), x, z), d: heights(o?.getObjectByName('bridge_decks'), x, z)}); C.loaded?.(t); w.redraw(); }).finally(() => busy.delete(t))).get(t); }
C.load = (x, z) => { const t = at(x, z); return !t ? Promise.reject(Error('off the map')) : tiles.has(t) ? Promise.resolve() : load(t); };
let going = false, failed = 0; const parts = new Set();
async function fill() {
  if (going || !M) return; going = true;
  try { for (;;) { const {x, z} = w.me, L = []; for (let r = 0; r < 12; r++) for (let c = 0; c < 7; c++) { const t = id(r, c), d = near(r, c, x, z); if (t && !tiles.has(t) && d < C.far) L.push([d, t]); }
    for (const [f, a, b, d] of PARTS) { const q = Math.hypot(a - x, b - z) - d; if (!parts.has(f) && q < (small ? 0 : 500)) L.push([Math.max(q, 5), f, 1]); }
    if (!L.length) break; L.sort((a, b) => a[0] - b[0]); const [, f, p] = L[0]; if (p) { await w.more(f + '.json'); parts.add(f); C.loaded?.(f); } else await load(f); failed = 0; await new Promise(r => setTimeout(r, small ? 60 : 10)); } }
  catch (e) { console.error(e); failed = Math.min(6, failed + 1); }
  going = false;
}
function trim() { if (w.where?.mode) return; const {x, z} = w.me; for (const [t, q] of tiles) if (near(q.r, q.c, x, z) > DROP) { tiles.delete(t); w.drop(t + '.json'); } }
// shadows follow you
function light() { const s = w.sun, {x, z, y} = w.me, home = Math.hypot(x - 48, z + 78) < 75, [a, b] = home ? [48, -78] : [x, z]; if (Math.hypot(a - mid[0], b - mid[1]) < (home ? 1 : 45)) return; mid = [a, b]; const h = home ? 0 : y; s.target.position.set(a, h, b); s.position.set(a - 212, 238 + h, b + 30); s.target.updateMatrixWorld(); s.updateMatrixWorld(); w.R.shadowMap.needsUpdate = true; w.redraw(); }
const f0 = w.frame; w.frame = (t, dt) => { f0?.(t, dt); if (!w.walking || w.room) return; if (t - timer < 400 * (1 + failed * 4)) return; timer = t; light(); fill(); trim(); };
const g0 = w.goto; w.goto = (...a) => { lev = NaN; g0(...a); };

// a street's name for a spot: "Walnut St by 7th St"
const off = (L, x, z) => { let m = 1e9; for (let i = 1; i + 3 < L.length; i += 2) { const a = L[i], b = L[i + 1], ex = L[i + 2] - a, ez = L[i + 3] - b, u = Math.max(0, Math.min(1, ((x - a) * ex + (z - b) * ez) / (ex * ex + ez * ez || 1))); m = Math.min(m, Math.hypot(a + ex * u - x, b + ez * u - z)); } return m; };
C.street = (x, z) => { if (!N) return ''; const d = {}; for (const L of N.w) d[L[0]] = Math.min(d[L[0]] ?? 1e9, off(L, x, z)); const o = Object.entries(d).sort((a, b) => a[1] - b[1]), [a, b] = o; if (!a || a[1] > 60) return ''; const n = k => N.n[k[0]]; return n(a) + (/Bridge/.test(n(a)) || !b ? '' : b[1] < 20 ? ' at ' + n(b) : b[1] < 110 ? ' near ' + n(b) : ''); };
const sv = w.survey, w0 = sv.where; sv.where = (x, z) => { const {d} = sv.near(x, z), s = d > 30 && C.street(x, z); return s || w0(x, z); };

// go anywhere on the map: load the square, then stand on the closest open ground
C.go = async (x, z) => { w.guide?.stop?.(); await C.load(x, z); let b = null; for (let r = 0; r < 60 && !b; r += .5) for (let a = 0, n = Math.max(1, Math.ceil(r * 6)); a < n && !b; a++) { const X = x + r * Math.cos(a / n * 6.2832), Z = z + r * Math.sin(a / n * 6.2832); lev = NaN; if (w.free(X, Z) && w.free(X + .5, Z) && w.free(X - .5, Z) && w.free(X, Z + .5) && w.free(X, Z - .5)) b = [X, Z]; } if (!b) throw Error('no open ground there'); w.goto(b[0], b[1]); w.me.pitch = 0; light(); fill(); w.redraw(); return b; };

C.wait = Promise.all([fetch('city.json').then(r => r.json()).then(async j => { const s = atob(j.data), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const b = await w.puff(u), row = j.nx >> 3, half = row * j.nz; for (const o of [0, half]) for (let i = o + row; i < o + half; i++) b[i] ^= b[i - row]; M = {...j, row, half, b}; }), fetch('streets.json').then(r => r.json()).then(j => { N = j; })]).then(fill).catch(e => { console.error('city', e); });
}
