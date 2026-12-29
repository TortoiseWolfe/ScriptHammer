// After dark. Only street lamps a photo proves are drawn and lit (night.json), and the lamps on the bridges, which the laser measured. Nobody's window is lit, because nothing shows which ones are.
// Color: EPB's lighting guides (12/23) list its LED lamps at 3000 K; this is that white as a camera set to 4000 K sees it. Whether each of these is such a lamp isn't known. How bright each one is isn't in any source: set alike by kind, and the page says so.
{
const w = window.walk, T = w.T, U = w.openSky, MAX = w.touch ? 8 : 16, list = [], D = Math.PI / 180, small = w.small;
const COL = {g: [.055, .20, .13], d: [.03, .07, .05], r: [.20, .085, .05], k: [.02, .02, .022], s: [.42, .43, .44]}, LED = [1, .69, .41];
const pos = [], nor = [], col = [], lit = [], litN = [];
const ring = (x, y, z, r, k, s = 0) => Array.from({length: k}, (_, i) => { const a = (i + s) / k * 2 * Math.PI; return [x + Math.sin(a) * r, y, z + Math.cos(a) * r]; });
const tri = (P, N, a, b, c, q) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; for (const p of [a, b, c]) { P.push(...p); N.push(n[0] / l, n[1] / l, n[2] / l); if (q) col.push(...q); } };
// a stack of rings: [height, radius] from the bottom up
const turn = (x, y, z, L, k, q, P = pos, N = nor) => { for (let i = 0; i + 1 < L.length; i++) { const a = ring(x, y + L[i][0], z, L[i][1], k, .5), b = ring(x, y + L[i + 1][0], z, L[i + 1][1], k, .5); for (let j = 0; j < k; j++) { const m = (j + 1) % k; tri(P, N, a[j], a[m], b[m], q); if (L[i + 1][1] > 1e-4) tri(P, N, a[j], b[m], b[j], q); } } };
const tube = (A, r, q) => { for (let i = 0; i + 1 < A.length; i++) { const a = A[i], b = A[i + 1], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d), s = [d[2], 0, -d[0]], sl = Math.hypot(...s) || 1, u = s.map(v => v / sl), v = [(d[1] * u[2] - d[2] * u[1]) / l, (d[2] * u[0] - d[0] * u[2]) / l, (d[0] * u[1] - d[1] * u[0]) / l], R = p => [0, 1, 2, 3, 4, 5].map(k => { const c = Math.cos(k * Math.PI / 3) * r, e = Math.sin(k * Math.PI / 3) * r; return [p[0] + u[0] * c + v[0] * e, p[1] + u[1] * c + v[1] * e, p[2] + u[2] * c + v[2] * e]; }), g = R(a), h = R(b); for (let k = 0; k < 6; k++) { const m = (k + 1) % 6; tri(pos, nor, g[k], h[m], g[m], q); tri(pos, nor, g[k], h[k], h[m], q); } } };
function post([x, z, y, kind, h, az, c, drawn]) {
  const q = COL[c], a = az * D, dx = Math.sin(a), dz = -Math.cos(a);
  if (kind === 'arm' || kind === 'sig') {
    const R = az < 0 ? 0 : 2.7, X = x + dx * R, Z = z + dz * R; list.push({x: X, y: y + h - .12, z: Z, I: 149, t: 0});
    if (!drawn) { // an eight sided foot, a post that thins toward the top, an arm that rises to a flat head
      turn(x, y, z, [[-.3, .24], [.12, .24], [.18, .19], [.75, .17], [.85, .12], [h - 1.5, .075], [h - 1.45, 0]], 8, q); tube([[x, y + h - 1.6, z], [x + dx * .25, y + h - .75, z + dz * .25], [x + dx * .9, y + h - .25, z + dz * .9], [x + dx * (R - .35), y + h - .02, z + dz * (R - .35)]], .035, q);
      const s = [dz, 0, -dx], at = (f, g, v) => [X + dx * f + s[0] * g, y + h + v, Z + dz * f + s[2] * g], B = [[-.38, -.09], [.34, -.15], [.34, .15], [-.38, .09]], lo = B.map(([f, g]) => at(f, g, -.07)), hi = B.map(([f, g]) => at(f * .9, g * .7, .07)); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; tri(pos, nor, lo[i], lo[j], hi[j], q); tri(pos, nor, lo[i], hi[j], hi[i], q); } tri(pos, nor, hi[0], hi[1], hi[2], q); tri(pos, nor, hi[0], hi[2], hi[3], q); tri(pos, nor, lo[0], lo[2], lo[1], q); tri(pos, nor, lo[0], lo[3], lo[2], q);
    }
    if (az >= 0) { const s = [dz, 0, -dx], p = (f, g) => [X + dx * f + s[0] * g, y + h - .078, Z + dz * f + s[2] * g]; tri(lit, litN, p(-.2, -.07), p(.25, .1), p(.25, -.1)); tri(lit, litN, p(-.2, -.07), p(-.2, .07), p(.25, .1)); }
  } else if (kind === 'disc') { // a plain post under a flat round head
    turn(x, y, z, [[-.2, .11], [.05, .11], [.1, .06], [h - .12, .055], [h - .12, .36], [h - .03, .38], [h, .3], [h + .01, 0]], 14, q); turn(x, y, z, [[h - .125, .3], [h - .124, 0]].reverse(), 14, null, lit, litN); list.push({x, y: y + h - .16, z, I: 40, t: 0});
  } else { // a lantern: a fluted post, a glass that widens upward, a cone for a cap
    if (!drawn) turn(x, y, z, [[-.2, .2], [.1, .2], [.16, .16], [.5, .14], [.62, .085], [.7, .06], [h - .95, .05], [h - .9, .1], [h - .84, .1]], 10, q); const T0 = h - .84; if (!drawn) turn(x, y, z, [[h - .32, .25], [h - .28, .25], [h - .1, .07], [h - .06, .05], [h, 0]], 10, q);
    if (!drawn) turn(x, y, z, [[T0, .1], [h - .32, .2]], 10, null, lit, litN); list.push({x, y: y + h - .5, z, I: 32, t: 1});
  }
}
const mat = new T.MeshStandardMaterial({vertexColors: true, roughness: .55, metalness: .25}), bulb = new T.MeshStandardMaterial({color: '#d9dcd8', roughness: .4, side: T.DoubleSide, emissive: new T.Color().setRGB(...LED), emissiveIntensity: 0}); let glow = null;
const halo = () => { const c = Object.assign(document.createElement('canvas'), {width: 128, height: 128}), g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,232,196,1)'); r.addColorStop(.06, 'rgba(255,222,172,.55)'); r.addColorStop(.25, 'rgba(255,208,148,.12)'); r.addColorStop(1, 'rgba(255,205,145,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); };
const G = new T.Group(); G.userData.skip = true; w.S.add(G); let lastX = 1e9, lastZ = 0, on = 0; const pool = [];
const mesh = (P, N, C, m) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(N), 3)); if (C) g.setAttribute('color', new T.BufferAttribute(new Float32Array(C), 3)); const o = new T.Mesh(g, m); o.castShadow = !!C; o.receiveShadow = !!C; G.add(o); return o; };
// lamps that came with a bridge or a building: each patch of their glass is one lamp
const seen = new Set(); function gather() { let n = 0; w.S.traverse(m => { if (!m.isMesh || seen.has(m.uuid) || !/^(lamp|sx_lamp)$/.test(m.material.name || '')) return; seen.add(m.uuid); m.userData.lamp = {was: m.material.emissive.clone(), k: m.material.emissiveIntensity}; if (!/bridge/.test(m.name + (m.parent?.name || ''))) return; const q = m.geometry.attributes.position, v = new T.Vector3(), L = []; for (let i = 0; i < q.count; i++) { v.fromBufferAttribute(q, i); m.localToWorld(v); let o = L.find(o => Math.abs(o.x - v.x) < 1.6 && Math.abs(o.z - v.z) < 1.6 && Math.abs(o.y - v.y) < 1.6); if (!o) L.push(o = {x: v.x, y: v.y, z: v.z, I: 71, t: 0}); o.y = Math.min(o.y, v.y); } list.push(...L.map(o => ({...o, y: o.y - .05}))); n += L.length; }); if (n) lastX = 1e9; }
const beams = () => [];
// the closest lamps light the street. One that comes in or goes out does it far off and slowly
let had = 0; function near(force) {
  const m = w.cam.position; if (!on) { if (U.lampN.value) { U.lampN.value = 0; for (const s of pool) s.visible = false; } return; } const B = beams(); if (!force && !B.length && B.length === had && Math.hypot(m.x - lastX, m.z - lastZ) < 1.5) return; had = B.length; lastX = m.x; lastZ = m.z;
  const A = list.map(o => [Math.hypot(o.x - m.x, o.z - m.z), o]).sort((a, b) => a[0] - b[0]), room = MAX - B.length, edge = A[room]?.[0] ?? 1e9, k = Math.min(room, A.length); for (let i = 0; i < k; i++) { const [d, o] = A[i], f = Math.min(1, Math.max(0, (edge - d) / Math.max(12, edge * .2))) * on; U.lampAt.value.set([o.x, o.y, o.z, o.I * f], i * 4); U.lampHow.value.set([...LED, o.t], i * 4); } B.forEach(([d, b], i) => { const y = b.g.rotation.y, L = b.g.userData.L / 2 + .1; U.lampAt.value.set([b.at[0] - Math.sin(y) * L, b.g.position.y + .95, b.at[1] - Math.cos(y) * L, 210 * on], (k + i) * 4); U.lampHow.value.set([1, .95, .86, 10 + Math.atan2(Math.sin(y), Math.cos(y))], (k + i) * 4); }); U.lampN.value = k + B.length;
  for (let i = 0; i < Math.min(48, A.length) || i < pool.length; i++) { const o = A[i]?.[1]; if (o && !pool[i] && i < 48) { glow ||= halo(); const s = new T.Sprite(new T.SpriteMaterial({map: glow, transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending ?? 2})); s.scale.set(1.9, 1.9, 1); pool.push(s); G.add(s); } if (pool[i]) { pool[i].visible = !!o && A[i][0] < 420; if (o) { pool[i].position.set(o.x, o.y, o.z); pool[i].material.opacity = .62 * on; } } }
  w.redraw();
}
const dusk = () => { const v = w.clock.sun?.light.lamps ?? 0; on = v; bulb.emissiveIntensity = 2.6 * v; w.S.traverse(m => { const l = m.isMesh && m.userData.lamp; if (l) { m.material.emissive.copy(l.was); m.material.emissiveIntensity = l.k * (.25 + 1.6 * v); } }); near(true); };
fetch('night.json').then(r => r.json()).then(d => { w.night.from = d.from; d.lamps.forEach(post); mesh(pos, nor, col, mat); mesh(lit, litN, null, bulb); gather(); w.clock.on(dusk); w.redraw(); });
const f0 = w.frame; w.frame = (t, d) => { f0?.(t, d); near(); }; setInterval(() => { const n = list.length; gather(); if (list.length !== n) dusk(); }, 4000);
w.night = {from: null, list, near, gather, get on() { return on; }};
}
