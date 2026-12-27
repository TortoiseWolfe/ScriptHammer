// CARTA's Bike Chattanooga stations, and an e-bike to ride. B takes one and gets off.
// Where: each station's pin on Bike Chattanooga's own map (Dec 25, 2026), set on the row of docks the April 2025 laser shows beside it. Five pins with no row in the laser are only on the map.
// Sizes: docks 0.75 m apart and a bike reaching 1.8 m, from Bike Share Toronto's station guide (the same maker). The bike is measured off the maker's side view, the kiosk's 2 m off the laser. No names or logos are drawn.
{
const w = window.walk, T = w.T, C = w.city, S = w.show, $ = i => document.getElementById(i), small = w.small, TOP = 6.7, TAKE = 7; // 15 mph, Bike Chattanooga's own figure
const BK = {"at":[["500 Georgia Avenue",367.35,-799.3,-0.4336,0.9011,-1,15,4,0,4.32,0],["215 Broad Street",-145.4,-1145.04,0.0879,0.9961,-1,19,18,1,null,0],["Chestnut and 3rd",-231.8,-1029.3,0.0274,0.9996,1,11,6,1,null,1],["High and East 2nd",353.55,-1176.5,0.1087,0.9941,-1,15,5,1,null,0],["Pine and West 6th",-290.3,-620.7,0.0175,0.9998,-1,15,7,0,5.9,0],["Broad and West 6th",-90.4,-642.7,0.0156,0.9999,-1,15,0,0,-5.2,0],["Westin Chattanooga",-298.15,-429.4,0.0326,0.9995,1,10,5,0,4.08,0],["Broad and West 8th",-111.65,-400.6,0.0633,0.998,1,14,4,0,-4.71,0],["Oak and Houston",613.75,-450.5,0.9445,0.3285,-1,15,4,0,null,1],["M.L. King and Lindsay",228.6,-158.1,-0.3498,0.9368,-1,19,7,1,-7.45,0],["Broad and West 10th",-85.4,-93.0,0.0333,0.9994,1,15,5,1,-4.0,0],["Carter and West 12th",-298.47,33.23,-0.212,0.9773,-1,15,9,0,-5.02,1],["Market and West 12th",21.25,93.1,0.4206,0.9072,1,15,7,0,3.54,0],["Market and Cowart",111.2,309.3,-0.3748,0.9271,1,15,9,0,null,1],["1216 Broad Street",8.3,329.9,-0.4619,0.8869,-1,15,5,0,null,1],["M.L. King and University",703.9,28.05,0.9377,0.3476,-1,14,5,0,-5.19,1],["Market and East 14th",220.45,739.6,0.0862,0.9963,-1,19,5,0,-5.02,0],["1826 Carter Street",-494.5,696.8,-0.4042,0.9147,-1,13,4,0,-1.5,0],["Chestnut and Riverfront Parkway",-123.3,-1444.5,0.9676,-0.2524,1,19,9,1,1.47,0],["Power Alley and Riverfront Parkway",-319.35,-1330.2,0.4023,0.9155,-1,15,5,1,-0.8,0],["100 Walnut Street",117.9,-1332.7,0.9994,-0.0333,-1,23,18,0,null,1]],"only":[["500 Walnut Street",217.3,-769.3,4,7,0],["Market and East 4th",-21.8,-1031.6,9,9,1],["McCallie and Lindsay",326.0,-420.4,5,10,1],["Douglas Street",840.6,-539.6,9,6,0],["Miller Park",20.6,-149.5,10,5,0]]}/*DATA*/;
const st = BK.at.map(([n, x, z, dx, dz, s, N, b, e, k, less], i) => ({i, n, x, z, d: [dx, dz], o: [-dz * s, dx * s], N, b, e, k, less, L: N * .75 + (k === null ? 0 : 1.25), g: null}));
for (const q of st) { q.t = []; let a = -q.L / 2, did = q.k === null; for (let j = 0; j < q.N; j++) { if (!did && a + .625 >= q.k - .38) { q.kt = a + .625; a += 1.25; did = true; } q.t.push(a + .375); a += .75; } if (!did) q.kt = q.L / 2 - .625; q.has = q.t.map((_, j) => j < q.b); }
C.racks = [...st.map(q => [q.n, q.x + q.o[0] * 2.9, q.z + q.o[1] * 2.9, q.x, q.z]), ...BK.only.map(([n, x, z]) => [n, x, z])];

// one mesh, one color per corner
const QT = new T.Group().quaternion.constructor, EU = new T.Group().rotation.constructor, V = (x, y, z) => new T.Vector3(x, y, z), UP = V(0, 1, 0);
function join(parts) { const P = [], N = [], K = []; for (let [g, c, m] of parts) { g = g.index ? g.toNonIndexed() : g; if (m) g.applyMatrix4(m); P.push(...g.attributes.position.array); N.push(...g.attributes.normal.array); const k = new T.Color(c); for (let i = 0; i < g.attributes.position.count; i++) K.push(k.r, k.g, k.b); } const g = new T.BufferGeometry(); for (const [n, a] of [['position', P], ['normal', N], ['color', K]]) g.setAttribute(n, new T.BufferAttribute(new Float32Array(a), 3)); return g; }
const at = (x, y, z, rx = 0, ry = 0, rz = 0) => new T.Matrix4().makeRotationFromEuler(new EU(rx, ry, rz)).setPosition(x, y, z);
const tube = (a, b, r, c, n = 8, r2 = r) => { const d = b.clone().sub(a), l = d.length(); return [new T.CylinderGeometry(r2, r, l, n), c, new T.Matrix4().compose(a.clone().addScaledVector(d, .5), new QT().setFromUnitVectors(UP, d.divideScalar(l)), V(1, 1, 1))]; };
const box = (a, b, d, c, ...p) => [new T.BoxGeometry(a, b, d), c, at(...p)];
// the bike faces -z. px, py are places in the maker's side view, 4.125 mm to the pixel
const Q = (px, py, x = 0) => V(x, (386 - py) * .004125, (320 - px) * .004125), DARK = '#15181c', STEEL = '#b9c0c6', RB = Q(180, 305), FB = Q(460, 305), BBK = Q(290, 318);
const wheelGeo = () => { const p = [[new T.TorusGeometry(.312, .021, 7, 26), DARK, at(0, 0, 0, 0, Math.PI / 2)], [new T.TorusGeometry(.284, .009, 5, 26), STEEL, at(0, 0, 0, 0, Math.PI / 2)], [new T.CylinderGeometry(.045, .045, .09, 12), '#5d646b', at(0, 0, 0, 0, 0, Math.PI / 2)]]; for (let i = 0; i < 9; i++) p.push([new T.CylinderGeometry(.0022, .0022, .57, 3), STEEL, at(i % 2 ? .012 : -.012, 0, 0, i * Math.PI / 9)]); return join(p); };
function skirtGeo(c, r0, r1, a, b, x) { const v = [], n = [], N = 12; for (let i = 0; i < N; i++) { const p = a + (b - a) * i / N, q = a + (b - a) * (i + 1) / N, P = (r, t) => [x, c.y + Math.sin(t) * r, c.z + Math.cos(t) * r], A = P(r0, p), B = P(r1, p), D = P(r0, q), E = P(r1, q); v.push(...A, ...B, ...E, ...A, ...E, ...D); for (let k = 0; k < 6; k++) n.push(Math.sign(x), 0, 0); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(v), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(n), 3)); return g; }
function hoop(c, r, a, b, wd, x = 0) { const v = [], n = [], N = 14, P = (t, s) => [x + s * wd / 2, c.y + Math.sin(t) * r, c.z + Math.cos(t) * r]; for (let i = 0; i < N; i++) { const p = a + (b - a) * i / N, q = a + (b - a) * (i + 1) / N, A = P(p, -1), B = P(p, 1), D = P(q, -1), E = P(q, 1); v.push(...A, ...B, ...E, ...A, ...E, ...D); for (const t of [p, p, q, p, q, q]) n.push(0, Math.sin(t), Math.cos(t)); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(v), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(n), 3)); return g; }
function frameGeo(e) {
  const F = e ? '#2a9ade' : '#1c62a6', SK = e ? '#1d4d74' : '#a5d63f', p = [], head = Q(404, 178), t = (a, b, r, c = F, n) => p.push(tube(a, b, r, c, n));
  t(head, Q(330, 300), .042); t(Q(330, 300), BBK, .046); p.push([new T.SphereGeometry(.046, 10, 8), F, at(...Q(330, 300).toArray())]); t(BBK, Q(243, 194), .02); t(Q(243, 194), Q(235, 170), .013, STEEL); t(Q(409, 196), Q(398, 150), .034, F, 10);
  for (const s of [-1, 1]) { t(Q(290, 316, s * .03), Q(180, 305, s * .065), .014); t(Q(246, 226, s * .02), Q(180, 305, s * .065), .012); t(Q(412, 190, s * .055), Q(460, 305, s * .055), .015); p.push([skirtGeo(RB, .18, .342, .1, 2.25, s * .05), SK], [skirtGeo(FB, .2, .345, .25, 1.35, s * .043), e ? '#1d4d74' : DARK]); t(Q(388, 122, s * .05), Q(378, 106, s * .2), .014, DARK); t(Q(378, 106, s * .2), Q(352, 112, s * .31), .017, DARK); }
  p.push(tube(Q(412, 190, -.055), Q(412, 190, .055), .017, F), [hoop(RB, .345, -.15, 2.35, .1), DARK], [hoop(FB, .345, .1, 1.75, .086), DARK]);
  p.push(box(.11, .13, .1, DARK, ...Q(392, 132).toArray(), -.35)); // the head unit
  p.push([new T.SphereGeometry(.1, 14, 8), DARK, new T.Matrix4().makeScale(.95, .38, 1.5).setPosition(...Q(238, 172).toArray())]);
  const B = Q(444, 150); for (const s of [-1, 1]) p.push(box(.008, .2, .17, '#23282e', s * .14, B.y, B.z)); p.push(box(.28, .2, .008, '#23282e', 0, B.y, B.z - .085), box(.28, .12, .008, '#23282e', 0, B.y - .04, B.z + .085), box(.28, .008, .17, '#23282e', 0, B.y - .1, B.z)); t(Q(424, 178), Q(440, 175), .014, DARK);
  p.push([new T.CylinderGeometry(.075, .075, .02, 16), e ? '#3a4149' : STEEL, at(.055, BBK.y, BBK.z, 0, 0, Math.PI / 2)]); if (e) p.push([new T.CylinderGeometry(.085, .085, .11, 16), DARK, at(0, RB.y, RB.z, 0, 0, Math.PI / 2)]); // the motor sits in the back hub
  p.push(box(.05, .03, .02, '#c22b2b', 0, Q(212, 200).y, Q(212, 200).z));
  return join(p);
}
const crankGeo = () => join([tube(V(.075, 0, 0), V(.075, .165, 0), .011, STEEL), tube(V(-.075, 0, 0), V(-.075, -.165, 0), .011, STEEL), box(.1, .022, .07, DARK, .13, .165, 0), box(.1, .022, .07, DARK, -.13, -.165, 0)]);
const dockGeo = e => { const c = e ? '#33597a' : '#a4aaae', p = [box(.745, .035, .9, '#4b4f53', 0, .018, .12)]; for (const s of [-1, 1]) p.push(tube(V(s * .085, .03, -.1), V(s * .07, .86, -.06), .001, c, 4)); // a tapered post with a slot for the wheel
  for (const s of [-1, 1]) p.push(box(.055, .84, .27, c, s * .1, .45, -.08)); p.push(box(.255, .84, .07, c, 0, .45, -.2), box(.26, .07, .3, '#2b3036', 0, .885, -.07), box(.1, .02, .012, e ? '#7fd1ff' : '#8fd34a', 0, .89, .085)); return join(p); };
const kioskGeo = () => join([box(1.24, .035, .9, '#4b4f53', 0, .018, .12), box(.44, 1.97, .3, '#16191d', 0, 1.0, -.08), box(.34, .34, .012, '#1d6fb0', 0, 1.73, .078), box(.2, .14, .012, '#c9d3da', 0, 1.42, .078), box(.34, .72, .012, '#1d6fb0', 0, .94, .078), box(.16, .1, .014, '#9fd84a', 0, 1.02, .08)]);
let mat, G; const kit = () => { mat = new T.MeshStandardMaterial({vertexColors: true, roughness: .5, metalness: .12, side: T.DoubleSide}); const whole = e => { const f = frameGeo(e), a = wheelGeo(), k = crankGeo(), g = new T.BufferGeometry(), move = (q, c) => q.clone().translate(c.x, c.y, c.z), L = [f, move(a, RB), move(a, FB), move(k, BBK)]; for (const n of ['position', 'normal', 'color']) { const A = L.map(q => q.attributes[n].array), o = new Float32Array(A.reduce((s, q) => s + q.length, 0)); let i = 0; for (const q of A) { o.set(q, i); i += q.length; } g.setAttribute(n, new T.BufferAttribute(o, 3)); } return g; }; G = {e: whole(true), p: whole(false), de: dockGeo(true), dp: dockGeo(false), k: kioskGeo()}; };

// a station goes up when its square of the city is there, standing on the drawn ground
const tile = (x, z) => 'r' + String(Math.floor((z + 1920) / 256)).padStart(2, '0') + 'c' + String(Math.floor((x + 704) / 256)).padStart(2, '0');
const spot = (q, t, o = 0) => [q.x + q.d[0] * t + q.o[0] * o, q.z + q.d[1] * t + q.o[1] * o];
const g = (x, z) => { const h = w.ground(x, z); return h === h ? h : 0; };
// one odd height, where a bridge or a wall crosses the ground, doesn't sink a dock: the row follows its own slope
const med = a => a.sort((x, y) => x - y)[a.length >> 1], rake = q => { const h = q.t.map(t => deck(...spot(q, t, .12))), s = []; for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) s.push((h[j] - h[i]) / (q.t[j] - q.t[i])); q.sl = med(s); q.h0 = med(h.map((y, i) => y - q.sl * q.t[i])); };
// where a bridge deck lies just over the ground, the rack stands on the deck
const deck = (x, z) => { const y = g(x, z), t = C.tiles.get(tile(x, z)), d = t?.d?.[Math.round(z - t.z) * 257 + Math.round(x - t.x)]; return d > y && d < y + 1.2 ? d : y; };
const lay = (q, t, o) => { const y = q.h0 + q.sl * t, h = deck(...spot(q, t, o)); return Math.abs(h - y) > .18 ? y : h; };
const stand = (q, t, a = 0, b = 0, o = 0) => { const [px, pz] = spot(q, t, o), ha = lay(q, t, a), hb = a === b ? ha : lay(q, t, b), z = V(q.o[0] * (b - a || 1), hb - ha, q.o[1] * (b - a || 1)).normalize(), x = V(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x), k = b === a ? 0 : (o - a) / (b - a); return new T.Matrix4().makeBasis(x, y, z).setPosition(px, ha + (hb - ha) * k, pz); };
function fillBikes(q) { if (q.mb.length) q.g.remove(...q.mb); q.mb = q.t.flatMap((t, j) => { if (!q.has[j]) return []; const m = new T.Mesh(q.e ? G.e : G.p, mat); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.matrix.copy(stand(q, t, .12, 1.28, .7)); return [m]; }); if (q.mb.length) q.g.add(...q.mb); q.g.updateMatrixWorld(true); w.R.shadowMap.needsUpdate = true; w.redraw(); }
function put(q) {
  if (!mat) kit(); rake(q); q.g = new T.Group(); q.g.name = 'bike_station_' + q.i; q.mb = []; const base = q.e ? G.de : G.dp, P = q.t.map(t => [base, stand(q, t)]); if (q.k !== null) P.push([G.k, stand(q, q.kt)]);
  const out = {}; for (const n of ['position', 'normal', 'color']) out[n] = new Float32Array(P.reduce((s, [a]) => s + a.attributes[n].array.length, 0)); let o = 0; for (const [a, m] of P) { const b = a.clone().applyMatrix4(m); for (const n in out) out[n].set(b.attributes[n].array, o); o += a.attributes.position.array.length; b.dispose(); }
  const k = new T.BufferGeometry(); for (const n in out) k.setAttribute(n, new T.BufferAttribute(out[n], 3)); const m = q.dm = new T.Mesh(k, mat); m.castShadow = m.receiveShadow = true; q.g.add(m); w.S.add(q.g); fillBikes(q);
}
function drop(q) { w.S.remove(q.g); q.dm.geometry.dispose(); q.g = null; w.R.shadowMap.needsUpdate = true; w.redraw(); }
const FAR = small ? 150 : 280;
function racks() { for (const q of st) { const d = Math.hypot(q.x - w.me.x, q.z - w.me.z), v = S.on.bikes && !w.room && C.tiles.has(tile(q.x, q.z)); if (!q.g && v && d < FAR) { put(q); return; } if (q.g && (!v || d > FAR * 1.25)) drop(q); } }

// racks stop you, on foot or on wheels
const near = (x, z, r) => { let b = null, m = r; for (const q of st) { const a = x - q.x, c = z - q.z; if (Math.abs(a) > 30 || Math.abs(c) > 30) continue; const t = a * q.d[0] + c * q.d[1], o = a * q.o[0] + c * q.o[1], e = Math.hypot(Math.max(0, Math.abs(t) - q.L / 2), Math.max(0, Math.abs(o - .6) - 1)); if (e < m) { m = e; b = q; } } return b; };
const hit = (x, z) => { if (!S.on.bikes) return false; for (const q of st) { if (!q.g) continue; const a = x - q.x, c = z - q.z, t = a * q.d[0] + c * q.d[1], o = a * q.o[0] + c * q.o[1]; if (Math.abs(t) > q.L / 2 + .15 || o < -.4 || o > 1.75) continue; if (o < .5) return true; const j = q.t.findIndex(k => Math.abs(k - t) < .38); if (j >= 0 && q.has[j]) return true; } return false; };
let inner = w.block || null, on = false, told = 0, mine = null; // mine: where you left the bike you were riding
Object.defineProperty(w, 'block', {set: f => { inner = f; }, get: () => (x, z) => { if (inner?.(x, z)) return true; if (w.room) return false; const m = w.me; if (hit(x, z) && !hit(m.x, m.z)) return true; if (!on) return false;
  const dx = x - m.x, dz = z - m.z, l = Math.hypot(dx, dz) || 1, a = x + dx / l * .55, b = z + dz / l * .55; if (!w.free(a, b) || hit(a, b)) return true; if (g(a, b) - g(x, z) > .2) { const t = performance.now(); if (t - told > 5000) { told = t; w.say('Those are steps. Get off the bike to climb them.', 3000); } return true; } return false; }});

// you on the bike
let me = null, body, lean, wheels, crank, legs = [], sp = 0, spin = 0, turnd = 0, yaw0 = 0, dist = 4, pose = {y: 0, p: 0, r: 0}, rider, hintAt = null;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function build() {
  if (!mat) kit(); me = new T.Group(); lean = new T.Group(); me.add(lean); me.userData.skip = true; lean.rotation.order = 'XZY'; const mk = (q, p = lean) => { const m = new T.Mesh(q, mat); m.castShadow = true; p.add(m); return m; };
  body = mk(frameGeo(true)); const a = wheelGeo(); wheels = [RB, FB].map(c => { const m = mk(a); m.position.copy(c); return m; }); crank = mk(crankGeo()); crank.position.copy(BBK);
  rider = new T.Group(); lean.add(rider); const hip = V(0, .98, .3), neck = V(0, 1.5, .1), SH = '#e8b93c', SKIN = '#f1ead9';
  mk(join([[new T.CylinderGeometry(.165, .15, .5, 18), SH, new T.Matrix4().compose(hip.clone().lerp(neck, .5), new QT().setFromUnitVectors(UP, neck.clone().sub(hip).normalize()), V(1, 1, .7))], [new T.SphereGeometry(.15, 14, 10), '#38424c', new T.Matrix4().makeScale(1.05, .8, .95).setPosition(0, .97, .31)], tube(neck, V(0, 1.6, .06), .05, SKIN, 10), [new T.SphereGeometry(.112, 18, 14), SKIN, at(0, 1.7, .03)], [new T.SphereGeometry(.13, 18, 10, 0, 6.2832, 0, 1.5), '#2f6fb3', new T.Matrix4().makeScale(1, .95, 1.15).setPosition(0, 1.72, .04)], ...[-1, 1].flatMap(s => [tube(V(s * .19, 1.44, .12), V(s * .29, 1.24, .0), .045, SH), tube(V(s * .29, 1.24, .0), Q(356, 114, s * .3), .034, SKIN)])]), rider);
  for (const s of [1, -1]) { const th = mk(join([[new T.CylinderGeometry(.055, .072, 1, 10), '#38424c']]), rider), sh = mk(join([[new T.CylinderGeometry(.042, .054, 1, 10), '#38424c']]), rider), ft = mk(join([box(.09, .07, .25, DARK, 0, .03, -.05)]), rider); legs.push({s, th, sh, ft}); }
  w.S.add(me);
}
const limb = (m, a, b) => { const d = b.clone().sub(a), l = d.length(); m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(UP, d.divideScalar(l)); m.scale.set(1, l, 1); };
function pedal() { crank.rotation.x = -turnd; wheels.forEach(q => { q.rotation.x = -spin; }); for (const {s, th, sh, ft} of legs) { const a = -turnd + (s > 0 ? 0 : Math.PI), foot = V(s * .13, BBK.y + Math.cos(a) * .165 + .03, BBK.z + Math.sin(a) * .165), hip = V(s * .09, .95, .3), d = foot.clone().sub(hip), l = Math.min(.86, d.length()), n = d.clone().normalize(), up = Math.sqrt(Math.max(0, .44 * .44 - l * l / 4)), k = V(0, -n.z, n.y); if (k.z > 0) k.negate(); const knee = hip.clone().addScaledVector(n, l / 2).addScaledVector(k, up); limb(th, hip, knee); limb(sh, knee, foot); ft.position.copy(foot); } }
function settle(dt) {
  const m = w.me, c = Math.cos(m.yaw), s = Math.sin(m.yaw), v = -(m.vx * s + m.vz * c), h = z => g(m.x + z * s, m.z + z * c), b = h(RB.z), f = h(FB.z), q = still ? 1 : 1 - Math.exp(-dt * 12), o = {...pose};
  let turn = (m.yaw - yaw0) / Math.max(dt, .001); yaw0 = m.yaw; const p = Math.atan2(f - b, RB.z - FB.z), y = (b + f) / 2, r = still ? 0 : Math.max(-.28, Math.min(.28, turn * v * .035));
  pose.y += (y - pose.y) * (Math.abs(y - pose.y) > 2 ? 1 : q); pose.p += (p - pose.p) * q; pose.r += (r - pose.r) * (1 - Math.exp(-dt * 6)); spin += v * dt / .333; turnd += Math.max(0, v) * dt / .333 / 2.1;
  sp = v < -.1 ? 1.4 : v > .3 ? Math.min(TOP, sp + dt * 2.4) : 2; w.speed = sp;
  me.position.set(m.x, pose.y, m.z); me.rotation.y = m.yaw; lean.rotation.x = pose.p; lean.rotation.z = pose.r; pedal(); if (Math.abs(v) > .02 || Math.abs(pose.p - o.p) + Math.abs(pose.r - o.r) + Math.abs(pose.y - o.y) > 3e-4) w.redraw();
}
const v0 = w.view; w.view = cam => { if (!on) return v0?.(cam); const m = w.me, sn = Math.sin(m.yaw), cs = Math.cos(m.yaw); rider.visible = S.on.behind; if (!S.on.behind) { cam.position.set(m.x + sn * .22, pose.y + 1.66, m.z + cs * .22); if (!still) cam.rotation.x = m.pitch + pose.p * .6; return; }
  const up = Math.max(.1, Math.min(1.1, .3 - m.pitch * .8)); let d = .9; while (d < 4.2 && w.free(m.x + sn * (d + .4), m.z + cs * (d + .4))) d += .2; dist = d < dist ? d : dist + (d - dist) * .1; if (d - dist > .02) w.redraw();
  const y = pose.y + 1.15, k = Math.cos(up) * dist, X = m.x + sn * k, Z = m.z + cs * k, low = innerWidth < 700 ? -.35 : 0; cam.position.set(X, Math.max(y + Math.sin(up) * dist + (4.2 - dist) * .6, g(X, Z) + .5), Z); cam.lookAt(m.x - sn * .8, y + low, m.z - cs * .8); };

// getting on and off
const btn = $('b-bike'), key = w.touch ? '' : ' Press B to get off.';
const name = () => { btn.textContent = on ? 'Get off the bike' : 'Ride an e-bike'; btn.setAttribute('aria-pressed', on); w.lift?.(); };
const clear = (x, z, a, b) => { let d = 0; while (d < 24 && w.free(x + a * (d + 1), z + b * (d + 1)) && !hit(x + a * (d + 1), z + b * (d + 1))) d++; return d; };
function ride(v, quiet) {
  if (v === on) return; on = v; w.riding = v; name(); w.speed = 0; w.me.vx = w.me.vz = 0;
  if (v) { if (!me) build(); mine = null; me.visible = true; rider.visible = true; sp = 2; yaw0 = w.me.yaw; pose = {y: g(w.me.x, w.me.z), p: 0, r: 0}; dist = 4.2; w.me.pitch = 0; settle(.016); }
  else { const q = !w.room && near(w.me.x, w.me.z, 5), j = q ? q.has.indexOf(false) : -1; if (q?.g && j >= 0) { q.has[j] = true; fillBikes(q); me.visible = false; if (!quiet) w.tell('You put the e-bike back at ' + q.n + '.', 3500); } else if (!w.room && !w.where?.mode && !w.wheels && !quiet) { mine = [w.me.x, w.me.z]; rider.visible = false; lean.rotation.z = .09; const c = Math.cos(w.me.yaw), s = Math.sin(w.me.yaw); for (const k of [-.75, .75]) if (w.free(w.me.x + c * k, w.me.z - s * k)) { w.me.x += c * k; w.me.z -= s * k; break; } w.tell('You got off. Your e-bike waits here. A real one has to go back to a station.', 4500); } else me.visible = false; w.me.pitch = 0; }
  w.R.shadowMap.needsUpdate = true; w.redraw();
}
const got = t => w.tell(t + ' It goes up to 15 mph.' + (w.touch ? ' Get off the bike with the same button.' : key), 5000);
async function press() {
  if (on) return ride(false); if (w.wheels) w.chair.toggle(false, true); w.guide?.stop?.();
  if (!w.room && mine && Math.hypot(mine[0] - w.me.x, mine[1] - w.me.z) < TAKE) { w.goto(...mine); ride(true); return got('You\'re back on your e-bike.'); }
  if (w.room) w.leave(); w.where?.quit?.(false); S.set('bikes', true);
  const by = q => Math.hypot(q.x - w.me.x, q.z - w.me.z), q = near(w.me.x, w.me.z, TAKE) || st.filter(q => q.b > 1).sort((a, b) => by(a) - by(b))[0], j = q.has.lastIndexOf(true); btn.disabled = true;
  try { const [x, z] = spot(q, q.t[Math.max(0, j)], 2.9), b = await C.go(x, z); if (!q.g) put(q); if (j >= 0) { q.has[j] = false; fillBikes(q); } let m = -1, a = null; for (const [u, v] of [q.d, q.d.map(k => -k), q.o]) { const d = clear(...b, u, v); if (d > m) { m = d; a = [u, v]; } } w.goto(b[0], b[1], b[0] + a[0], b[1] + a[1]); ride(true); got('You took an e-bike at ' + q.n + '.'); } catch (e) { console.error(e); w.tell('That station didn\'t load. Press the button to try again.', 4000); }
  btn.disabled = false; w.cv.focus({preventScroll: true});
}
btn.onclick = press; name(); w.bike = {press, ride, on: () => on, st, hit, near, get speed() { return sp; }, get mine() { return mine; }};
addEventListener('keydown', e => { if (!w.keyFor(e)) return; if (e.code === 'KeyB') { e.preventDefault(); press(); } else if (e.code === 'KeyV' && on) S.set('behind', !S.on.behind); });
for (const i of ['b-guide', 'b-chair']) $(i).addEventListener('click', () => ride(false, true), true);
S.when('bikes', v => { if (!v && on) ride(false, true); for (const q of st) if (q.g && !v) drop(q); });
const g0 = w.goto; w.goto = (...a) => { g0(...a); if (on) { yaw0 = w.me.yaw; pose.y = g(w.me.x, w.me.z); } };
let last = 0; const f0 = w.frame; w.frame = (t, dt) => { f0?.(t, dt); if (on) { if (w.room || w.wheels || w.where?.mode) ride(false, true); else settle(dt); } if (!w.walking || t - last < 350) return; last = t; racks(); if (w.room || on) return;
  if (mine && me.visible && Math.hypot(mine[0] - w.me.x, mine[1] - w.me.z) > 400) { mine = null; me.visible = false; }
  const q = S.on.bikes && !w.wheels && near(w.me.x, w.me.z, 3); if (q && q !== hintAt) { hintAt = q; w.say(w.touch ? 'Press Ride an e-bike to take one from here.' : 'Press B to take an e-bike.', 3500); } else if (!q && hintAt && !near(w.me.x, w.me.z, 12)) hintAt = null; };
}
