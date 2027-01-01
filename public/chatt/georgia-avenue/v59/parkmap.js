// "Where to park": pick one of four garages for the Hack Session, and see its walk to the door on the map.
// parkroute.js holds the walk measured from the county garage, and parkroutes.js the walks laid out on the drawn sidewalks from the other three.
{
const w = window.walk, T = w.T, $ = i => document.getElementById(i), R = window.PARKROUTE, S = R.s, V3 = T.Vector3, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c); return e; }, NS = 'http://www.w3.org/2000/svg';
const svg = (t, a = {}, ...c) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); e.append(...c); return e; };
let P, D, LONG, STEPS, W;
const far = p => { const D = [0]; for (let i = 1; i < p.length; i++) D.push(D[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); return D; };
const ft = m => { const f = m / .3048; return f < 1000 ? Math.round(f / 10) * 10 + ' feet' : (m / 1609.34).toFixed(1) + ' miles'; };
// the walk in words: [text, what to look for there]
const COUNTY = [
  [S[0], 'Leave the garage on the Walnut Street side, across from the courthouse lawn, and turn right.'],
  [S[1] + 1, 'Walk downhill on Walnut Street for two blocks, ' + ft(S[2] - S[1]) + ', to where it meets Georgia Avenue at 8th Street. On the way you cross 7th Street. Its painted crosswalk is on the other side of Walnut.'],
  [S[2], 'Cross Georgia Avenue at the painted crosswalk, then turn right.'],
  [S[3], 'Cross 8th Street and follow Georgia Avenue for ' + ft(S[4] - S[3]) + ', with the buildings on your left, to M.L. King Boulevard.'],
  [S[4], 'Cross M.L. King Boulevard. Go straight on past the Federal Building for ' + ft(S[5] - S[4]) + ', to 10th Street.'],
  [S[5], 'Cross 10th Street at the painted crosswalk. The Lupton is the second building on your left, and its door is 1010 Georgia Avenue.'],
];
// corners of what gets marked, in metres, with the roof height the survey reads
const GARAGE = [[91.5, -637], [168, -637], [168, -595], [117, -595], [117, -543.5], [94, -543.5], [94, -596], [91.5, -596]], GY = 18, LUPTON = [[57.06, -94.94], [104.03, -74.3], [98.23, -61.12], [51.27, -81.76]], LY = 22;
const STREETS = [['Cherry St', 84, -585, -88], ['Walnut St', 181, -575, -92], ['7th St', 118, -538, 0], ['8th St', 122, -395, 0], ['Georgia Ave', 143, -337, 66], ['M.L. King Blvd', 62, -249, 0], ['10th St', 100, -112, 24], ['Market St', 11, -330, 90], ['Georgia Ave', 96, -196, 66]];
let mode = null, d = 0, run = false, n = 0, base = 0, drag = null, came = null, loaded = null, shown = -1;

// the four places. Costs are the garages' own posted prices, read December 26, 2026
const O = window.PARKROUTES, CARTA = 'The first hour is free. It\'s $4 for up to 2 hours, $8 for up to 3, and $12 after that. The session runs 3 hours, so plan on $12 if you stay for all of it.', RAMPS = 'Curb ramps, crosswalk paint and walk signals weren\'t checked on this walk. From the front of the block to the door, wheelchair view shows the measured curbs. Free accessible street spaces: any meter, any time, with a placard or tag.';
const LOTS = [
  {id: 'county', cls: 'free', sign: 'P', name: 'County garage', short: 'County', sub: 'Free', at: [128, -616], pin: ['FREE', 'County garage'], where: '615 Walnut Street or 625 Cherry Street', p: R.p, steps: COUNTY,
    cost: 'Free all day Saturday. The county approved free weekends in November 2025, for when it doesn\'t need the garage itself. Check the sign as you drive in.',
    wheels: ['The way there drops about 36 feet, and the way back climbs it. The steepest part is on Walnut Street just before 8th Street, about 1 foot down for every 12. The rest of the way from 8th Street is gentler.', 'Curb ramps weren\'t checked at 7th, 8th or M.L. King. From 10th Street to the door, wheelchair view shows the measured curbs. Free accessible street spaces: any meter, any time, with a placard or tag.']},
  {id: 'epb', cls: 'part', sign: '2h', name: 'EPB garage', short: 'EPB', sub: '2 hours free', at: [-33, -152], pin: ['EPB garage', '2 hours free, with a pass'], where: '10th Street at Broad, in EPB\'s building, near the Downtown Library', p: O.epb.p,
    cost: 'Free for 2 hours, then you pay the garage\'s own rate. The session runs 3 hours. To get the free hours, park, then give your plate number at the Downtown Library\'s front desk, open Saturday 9 AM to 6 PM. It gives out 40 parking passes a day, first come, first served, and doesn\'t say that you need a library card.',
    steps: [[0, 'Leave the garage on the 10th Street side and turn left, toward Market Street.'], [24, 'At the corner, cross 10th Street and walk one block down Market Street to 11th Street.'], [118, 'Cross Market Street at 11th Street, then bear left up Georgia Avenue. The door is on your right, at 1010 Georgia Avenue.']],
    wheels: ['Close to level. It climbs about 7 feet, and the steepest part is about 1 foot up for every 46.', RAMPS]},
  {id: 'south', cls: 'part', sign: '1h', name: 'CARTA South Garage', short: 'CARTA South', sub: '1 hour free', at: [250, 605], pin: ['CARTA South', 'First hour free'], where: '1362 Market Street, beside the Choo Choo', p: O.south.p, cost: CARTA,
    steps: [[0, 'Leave the garage on the Market Street side and turn right.'], [49, 'Cross Market Street at 14th Street, then turn right and keep going up Market.'], [180, 'Cross 13th Street and stay on Market.'], [289, 'Cross to the other side of Market Street near Cowart Street, and turn left.'], [462, 'Cross 12th Street. Stay on Market for ' + ft(685 - 462) + ', to 11th Street.'], [685, 'Cross 11th Street, then bear right up Georgia Avenue. The door is on your right, at 1010 Georgia Avenue.']],
    wheels: ['Close to level. It climbs about 12 feet over the whole walk, and the steepest part is about 1 foot up for every 48.', RAMPS]},
  {id: 'north', cls: 'part', sign: '1h', name: 'CARTA North Garage', short: 'CARTA North', sub: '1 hour free', at: [-178, -1134], pin: ['CARTA North', 'First hour free'], where: '211 Broad Street, between 2nd and 3rd', p: O.north.p, cost: CARTA,
    steps: [[0, 'Leave the garage on the Broad Street side and turn right.'], [29, 'Cross 3rd Street and walk one block down Broad to 4th Street.'], [162, 'Cross 4th Street, then cross Broad Street. Follow 4th for one block to Market Street.'], [285, 'Turn right on Market Street.'], [405, 'At 5th Street, cross 5th and cross to the other side of Market. Keep going down Market.'], [550, 'Cross 6th Street, and then 7th and 8th. Miller Plaza is on your left between 7th and 8th.'], [990, 'Cross M.L. King Boulevard and walk one block to 10th Street.'], [1085, 'Turn left on 10th Street and go to Georgia Avenue.'], [1127, 'Cross Georgia Avenue, then turn right and cross 10th Street at the painted crosswalk. The Lupton is the second building on your left, at 1010 Georgia Avenue.']],
    wheels: ['It\'s the longest of the four. It goes gently up and down, and the steepest part is about 1 foot up for every 20, on Market Street just before 10th.', RAMPS]},
];
for (const l of LOTS) { l.D = far(l.p); l.long = l.D.at(-1); l.min = Math.round(l.long / 72); l.way = l.long / 1609.34 < .15 ? ft(l.long) : (l.long / 1609.34).toFixed(1) + ' miles'; }

// the panel: the four choices, then the one you picked, with its walk
const wide = () => innerWidth > 760;
const pan = $('where'), one = el('div', {id: 'w-one'}), mark = (c, t) => el('span', {className: 'pk ' + c, textContent: t, ariaHidden: 'true'});
$('w-body').append(
  el('fieldset', {className: 'lots'}, el('legend', {textContent: 'Pick a garage to see its walk'}), ...LOTS.map((l, i) => { const q = el('input', {type: 'radio', name: 'lot', value: l.id, checked: !i}); q.onchange = () => use(i); l.q = q; return el('label', {}, q, mark(l.cls, l.sign), el('span', {}, el('b', {textContent: l.short}), el('br'), l.sub, el('br'), l.min + ' min walk')); })),
  one,
  el('p', {className: 'soft', textContent: 'Street meters aren\'t free. They charge until 6 PM on Saturdays, and 2 hours is the limit.'}),
  el('div', {className: 'row'}, el('button', {id: 'w-list', textContent: 'Other days, and sources'})));
function fill() {
  const go = el('button', {id: 'w-go', className: 'go', textContent: 'Walk it from this garage'}); go.onclick = () => stroll(0, true);
  const steps = el('ol', {className: 'way'}, ...STEPS.map(([m, t], i) => { const b = el('button', {textContent: 'See it'}); b.setAttribute('aria-label', 'See it: step ' + (i + 1)); b.onclick = () => stroll(i, false); return el('li', {}, el('p', {textContent: t}), b); }));
  one.replaceChildren(el('h3', {textContent: W.name}), el('p', {textContent: W.where + '. It\'s ' + W.way + ', about ' + W.min + ' minutes on foot, to the door at 1010 Georgia Avenue.'}), el('p', {textContent: W.cost}), el('div', {className: 'row'}, go),
    el('details', {}, el('summary', {textContent: 'The walk in ' + STEPS.length + ' steps'}), steps), el('details', {}, el('summary', {textContent: 'With a wheelchair or stroller'}), ...W.wheels.map(t => el('p', {textContent: t}))));
}
function use(i) {
  W = LOTS[i]; ({p: P, D, long: LONG, steps: STEPS} = W); W.q.checked = true; fit = null; d = 0; n = 0; FIT = null; names = null;
  if (ribbon) { w.S.remove(ribbon); ribbon.geometry.dispose(); ribbon.material.dispose(); ribbon = null; }
  len.lastChild.textContent = W.way + ', ' + W.min + ' minutes'; for (const l of LOTS) l.pin.g.classList.toggle('on', l === W); g3.append(W.pin.g);
  fill(); if (mode) { loaded = null; more(); w.redraw(); }
}

// the drawing over the map
const box = svg('svg', {id: 'pmap', 'aria-hidden': 'true'}); box.style.display = 'none'; document.body.insertBefore(box, $('top'));
const g1 = svg('g'), g2 = svg('g'), g3 = svg('g'); box.append(g1, g2, g3);
const shape = (pts, y, cls) => { const e = svg('polygon', {class: cls}); g1.append(e); return [e, pts.map(([x, z]) => new V3(x, y, z))]; };
const areas = [shape(GARAGE, GY, 'a-free'), shape(LUPTON, LY, 'a-here')];
const L1 = svg('polyline', {class: 'r0'}), L2 = svg('polyline', {class: 'r1'}); g1.append(L1, L2);
let names = null, FIT = null;
const label = () => { const N = w.city?.names; if (W.id !== 'county' && !N) return []; g2.replaceChildren(); const L = W.id === 'county' ? STREETS : N.l.map(([i, x, z, a]) => { let m = 1e9, k = 0; P.forEach((p, j) => { const q = Math.hypot(p[0] - x, p[1] - z); if (q < m) m = q, k = j; }); return [N.n[i], x, z, -a, m, P[k][2]]; }).filter(q => q[4] < 120).sort((a, b) => a[4] - b[4]);
  return names = L.map(([t, x, z, r, , h]) => { const e = svg('text', {class: 'st'}); e.textContent = t; g2.append(e); return [e, new V3(x, (h ?? Math.max(0, (-z - 390) * .045)) + 1, z), r * Math.PI / 180]; }); };
const pin = (cls, sign, t1, t2) => { const g = svg('g', {class: 'pin ' + cls}), r = svg('rect', {rx: 8, height: t2 ? 44 : 30}), a = svg('text', {class: 't1', y: t2 ? 19 : 20}), b = svg('text', {class: 't2', y: 36}), s = cls === 'part' ? svg('path', {d: 'M0-17L17 0L0 17L-17 0Z'}) : cls === 'here' ? svg('path', {d: 'M0-18L5-6L18-6L8 2L12 15L0 7L-12 15L-8 2L-18-6L-5-6Z'}) : svg('circle', {r: 17}), q = svg('text', {class: 'sg', y: 6}); a.textContent = t1; b.textContent = t2 || ''; q.textContent = sign; const lab = svg('g', {}, r, a, b); g.append(lab, s, q); g3.append(g); return {g, lab, r, a, b, wd: 0}; };
for (const l of LOTS) { l.sub2 = l.pin[1]; l.pin = pin(l.cls, l.sign, ...l.pin); l.pin.g.classList.add('pick'); l.pin.g.onclick = () => use(LOTS.indexOf(l)); }
const here = pin('here', '', 'Hack Session', '1010 Georgia Ave');
const len = svg('g', {class: 'len'}, svg('rect', {rx: 7, height: 26, y: -13}), svg('text', {y: 5})); g3.append(len);

// the same walk painted on the ground, for street level
let ribbon = null;
const lot = (x, z) => W.id === 'county' ? z > -203 : z > -150 && z < -30 && x > 30, gy = i => { const [x, z, h] = P[i]; if (!lot(x, z)) return h; const g = w.ground(x, z); return W.id === 'county' || Math.abs(g - h) < 1.2 ? g : h; };
function paint() { const v = [], ix = []; for (let i = 0; i < P.length; i++) { const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * .22, nz = (b[0] - a[0]) / l * .22, y = gy(i) + (lot(P[i][0], P[i][1]) ? .05 : .2); v.push(P[i][0] - nx, y, P[i][1] - nz, P[i][0] + nx, y, P[i][1] + nz); if (i) { const k = i * 2; ix.push(k - 2, k - 1, k, k - 1, k + 1, k); } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(v), 3)); g.setIndex(ix); ribbon = new T.Mesh(g, new T.MeshBasicMaterial({color: '#2f7bff', side: T.DoubleSide, fog: false, toneMapped: false, transparent: true, opacity: .85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2})); ribbon.raycast = () => {}; ribbon.visible = false; w.S.add(ribbon); }

// where the map can be seen beside the panel
const room = () => { const top = $('top').getBoundingClientRect().bottom + 8, b = pan.getBoundingClientRect(); return wide() ? [b.right + 12, top, innerWidth - 12, innerHeight - 12] : [8, top, innerWidth - 8, b.top - 8]; };
const frame = () => FIT ||= [...areas[1][1], ...(W.id === 'county' ? areas[0][1] : [new V3(W.at[0], 6, W.at[1])]), ...P.filter((_, i) => i % 12 === 0).map(p => new V3(p[0], p[2], p[1]))], v = new V3(); let fit = null;
const TILT = 64 * Math.PI / 180;
function aim(cam) { // stand back until the garage, the walk and the Lupton all fit, with space left for their labels
  const W = innerWidth, H = innerHeight, [x0, y0, x1, y1] = room(), key = [W, H, x0, y0, x1, y1].map(Math.round).join(); cam.fov = wide() ? 34 : 48; cam.near = 5; cam.setViewOffset(W, H, W / 2 - (x0 + x1) / 2, H / 2 - (y0 + y1) / 2, W, H);
  const put = () => { cam.position.set(fit.x, 5 + Math.sin(TILT) * fit.r, fit.z + Math.cos(TILT) * fit.r); cam.rotation.set(-TILT, 0, 0); cam.updateMatrixWorld(); };
  if (fit?.key !== key) { fit = {key, x: P[P.length >> 1][0], z: P[P.length >> 1][1], r: 1000}; const side = Math.min(150, (x1 - x0) * .3), ax0 = x0 + (wide() ? 170 : 24), ax1 = x1 - (wide() ? 190 : 24), ay0 = y0 + (wide() ? 44 : 74), ay1 = y1 - (wide() ? 48 : 64);
    for (let k = 0; k < 14; k++) { put(); let a = 1e9, b = 1e9, c = -1e9, e = -1e9; for (const p of frame()) { v.copy(p).project(cam); const X = (v.x + 1) / 2 * W, Y = (1 - v.y) / 2 * H; a = Math.min(a, X); c = Math.max(c, X); b = Math.min(b, Y); e = Math.max(e, Y); }
      const z = Math.max((c - a) / Math.max(60, ax1 - ax0), (e - b) / Math.max(60, ay1 - ay0)), m = 2 * Math.tan(cam.fov * Math.PI / 360) * fit.r / H; fit.x += ((a + c) / 2 - (ax0 + ax1) / 2) * m; fit.z += ((b + e) / 2 - (ay0 + ay1) / 2) * m / Math.sin(TILT); fit.r = Math.max(320, Math.min(2350, fit.r * z)); } }
  put();
}
const spot = p => { v.copy(p).project(w.cam); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; };
function draw() {
  box.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`); const s = q => q.map(p => p.map(a => a.toFixed(1)).join()).join(' '), [x0, y0, x1, y1] = room();
  for (const [e, q] of areas) e.setAttribute('points', s(q.map(spot)));
  const line = s(P.filter((_, i) => i % 3 === 0 || i === P.length - 1).map(p => spot(new V3(p[0], p[2] + .5, p[1])))); L1.setAttribute('points', line); L2.setAttribute('points', line);
  const small = x1 - x0 < 480, on = [];
  const put = (p, X, Y, side) => { if (!p.wd) { p.wd = Math.max(p.a.getComputedTextLength(), p.b.getComputedTextLength()) + 34; p.r.setAttribute('width', p.wd); } const l = side < 0 ? -p.wd : 0; p.r.setAttribute('x', l); p.r.setAttribute('y', 0); for (const t of [p.a, p.b]) t.setAttribute('x', side < 0 ? l + 10 : 24); p.lab.setAttribute('transform', `translate(0,-22)`); p.g.setAttribute('transform', `translate(${X.toFixed(1)},${Y.toFixed(1)})`); on.push([X + l - 18, Y - 24, X + l + p.wd + 18, Y + 24]); };
  // a sign stands on its garage. One that's off the map waits at the edge, with how far it is. None may cover another
  const free = q => on.every(o => q[2] <= o[0] || q[0] >= o[2] || q[3] <= o[1] || q[1] >= o[3]), clamp = (a, l, h) => Math.max(l, Math.min(h, a));
  const place = (p, at, sub, must) => { const [X, Y] = spot(at), out = X < x0 - 6 || X > x1 + 6 || Y < y0 - 6 || Y > y1 + 6, t = out ? sub[1] : sub[0]; if (p.b.textContent !== t) { p.b.textContent = t; p.wd = 0; } if (!p.wd) p.wd = Math.max(p.a.getComputedTextLength(), p.b.getComputedTextLength()) + 34, p.r.setAttribute('width', p.wd);
    const cx = clamp(X, x0 + 20, x1 - 20), cy = clamp(Y, y0 + 26, y1 - 26); p.g.style.display = ''; for (const dy of [0, 50, -50, 100, -100, 150, -150]) for (const side of cx > (x0 + x1) / 2 ? [1, -1] : [-1, 1]) { const y = cy + dy, l = side < 0 ? cx - p.wd : cx, q = [l - 18, y - 24, l + p.wd + 18, y + 24]; if (y < y0 + 24 || y > y1 - 24 || l < x0 || l + p.wd > x1 || !free(q)) continue; return put(p, cx, y, side); } if (must) put(p, clamp(cx, x0 + 20, x1 - p.wd), cy, 1); else p.g.style.display = 'none'; };
  const LUP = new V3(58, 8, -86), up = l => new V3(l.at[0], 6, l.at[1]), tell2 = l => { const x = l.at[0] - fit.x, z = l.at[1] - fit.z; return [l.sub2, l.way + (Math.abs(z) > Math.abs(x) ? z > 0 ? ' south ↓' : ' north ↑' : x > 0 ? ' east →' : ' west ←')]; };
  place(W.pin, up(W), tell2(W), true); place(here, LUP, ['1010 Georgia Ave', '1010 Georgia Ave'], true);
  const [mx, my] = spot(new V3(P[P.length >> 1][0], P[P.length >> 1][2], P[P.length >> 1][1])); { const t = len.lastChild, W = t.getComputedTextLength() + 20; len.firstChild.setAttribute('width', W); t.setAttribute('x', 10); let q = null; for (const [dx, dy] of [[16, 0], [-16 - W, 0], [16, 44], [-16 - W, 44], [16, -44], [-16 - W, -44], [16, 90], [16, -90]]) { const a = clamp(mx + dx, x0, x1 - W), b = my + dy, z = [a, b - 14, a + W, b + 14]; if (b > y0 + 14 && b < y1 - 14 && free(z)) { q = z; break; } } len.style.display = q ? '' : 'none'; if (q) { len.setAttribute('transform', `translate(${q[0].toFixed(1)},${(q[1] + 14).toFixed(1)})`); on.push(q); } }
  for (const l of LOTS) if (l !== W) place(l.pin, up(l), tell2(l), false);
  for (const [e, p, r] of names || label()) { const [a, b] = spot(p), f = e.getComputedTextLength() / 2 + 4, c = Math.abs(Math.cos(r)) * f + 8, h = Math.abs(Math.sin(r)) * f + 8, hit = a - c < x0 || a + c > x1 || b - h < y0 || b + h > y1 || on.some(q => a + c > q[0] && a - c < q[2] && b + h > q[1] && b - h < q[3]); e.style.display = hit ? 'none' : ''; if (!hit) on.push([a - c, b - h, a + c, b + h]); e.setAttribute('transform', `translate(${a.toFixed(1)},${b.toFixed(1)}) rotate(${(-r * 180 / Math.PI).toFixed(1)})`); }
}

const pos = m => { m = Math.min(Math.max(m, 0), LONG); let i = 1; while (i < D.length - 1 && D[i] < m) i++; const f = (m - D[i - 1]) / (D[i] - D[i - 1] || 1), a = P[i - 1], b = P[i]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, gy(i - 1) + (gy(i) - gy(i - 1)) * f]; };
const head = m => { const a = pos(m), b = pos(m + 9), c = m > LONG - 9 ? [54, -88.5] : b; return Math.atan2(-(c[0] - a[0]), -(c[1] - a[1])); };
const turn = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a)); let yaw = 0;
const view0 = w.view; w.view = cam => { if (!mode) return view0?.(cam); if (mode === 'map') return cam.updateProjectionMatrix(), aim(cam); const [x, z, y] = pos(d); cam.position.set(x, y + 1.65, z); cam.rotation.set(w.me.pitch, yaw + w.me.yaw - base, 0); };
const draw0 = w.draw; w.draw = () => { draw0?.(); if (mode === 'map') draw(); };
const f0 = w.frame; w.frame = (t, dt) => { f0?.(t, dt); if (mode !== 'walk') return; const y = head(d), k = turn(yaw, y); if (Math.abs(k) > .002) { yaw += k * (1 - Math.exp(-dt * 2.6)); w.redraw(); } if (!run) return; d = Math.min(LONG, d + dt * 6); w.redraw(); while (n + 1 < STEPS.length && d >= STEPS[n + 1][0]) { n++; tell(); } if (d >= LONG) arrive(); };

const fog = [w.S.fog.near, w.S.fog.far], full = v => { w.S.fog.near = v ? 6000 : fog[0]; w.S.fog.far = v ? 9000 : fog[1]; };
const lens = () => { const c = w.cam; c.clearViewOffset(); c.near = .12; c.fov = innerWidth < innerHeight ? 74 : 60; c.updateProjectionMatrix(); };
const more = async () => { loaded ||= (async () => { if (W.id !== 'county') return others(W); for (const f of ['r05c03', 'r06c03', 'street-walk-north', 'street-walk-south', 'street-walk-dome', 'route-ground', 'route-garage', 'route-trees', 'r06c02', 'r05c02', 'r04c03', 'r04c02', 'r07c02', 'r07c03', 'r04c04', 'r05c04', 'r06c04', 'r07c04', 'r04c01', 'r05c01', 'r06c01', 'r07c01'].slice(0, w.small ? 14 : 22)) { await w.more(f + '.json'); if (f === 'r06c03') $('w-load').hidden = true; } })().catch(e => { console.error(e); loaded = null; $('w-load').hidden = false; $('w-load').textContent = 'Some of the map didn\'t load.'; }); };
// the blocks along one of the other walks, nearest first, then the detailed buildings beside it
async function others(me) {
  const L = new Map(), C = w.city, away = (x, z) => Math.min(...me.p.filter((_, i) => i % 8 === 0).map(p => Math.hypot(Math.max(x - p[0], p[0] - x - 256, 0), Math.max(z - p[1], p[1] - z - 256, 0))));
  for (let x = -704; x < 1088; x += 256) for (let z = -1920; z < 1152; z += 256) { const a = away(x, z); if (a < (w.small ? 60 : 260)) L.set([x + 128, z + 128], a); }
  await C.wait; $('w-load').hidden = false; $('w-load').textContent = 'Loading the blocks along the walk'; let k = 0;
  for (const [[x, z]] of [...L].sort((a, b) => a[1] - b[1])) { if (W !== me || !mode) return; await C.load(x, z).catch(() => {}); if (++k === 5) $('w-load').hidden = true; } $('w-load').hidden = true;
  for (const [f, x, z] of C.parts || []) { if (W !== me || !mode) return; if (Math.min(...me.p.filter((_, i) => i % 20 === 0).map(p => Math.hypot(p[0] - x, p[1] - z))) < (w.small ? 70 : 170)) await w.more(f + '.json'); }
}
const hold = v => { w.busy = v; w.keys.clear(); if (document.pointerLockElement) document.exitPointerLock(); w.lift(); };
function open() { if (mode === 'walk') run = false; else if (!mode) { came = document.activeElement; w.guide?.stop?.(); if (w.room) w.leave(); w.chair?.toggle(false, true); w.show.open(false); w.panel(null); }
  mode = 'map'; fit = null; if (ribbon) ribbon.visible = false; $('stroll').hidden = true; pan.hidden = false; pan.scrollTop = 0; box.style.display = ''; document.body.classList.add('mapping'); $('b-where').setAttribute('aria-expanded', true); full(true); hold(true); w.redraw(); more(); $('w-h').focus({preventScroll: true}); }
function quit(back) { if (!mode) return; const at = mode === 'walk' ? pos(d) : null; mode = null; run = false; pan.hidden = true; $('stroll').hidden = true; box.style.display = 'none'; if (ribbon) ribbon.visible = false; document.body.classList.remove('mapping'); $('b-where').setAttribute('aria-expanded', false); full(false); lens(); w.busy = false; loaded = null; w.panel(null);
  if (back) { if (at && (w.city?.lost(), w.free(at[0], at[1]))) goto0(at[0], at[1], at[0] - Math.sin(yaw) * 5, at[1] - Math.cos(yaw) * 5); (came?.isConnected && came !== document.body ? came : w.cv).focus(); } w.redraw(); }
const goto0 = w.goto; w.goto = (...q) => { quit(false); goto0(...q); }; const leave0 = w.leave; w.leave = () => { quit(false); leave0?.(); };
for (const i of ['b-fix', 'b-chair', 'b-guide', 'b-notes']) $(i)?.addEventListener('click', () => quit(false), true);

// street level: a slow glide along the walk, six metres a second, or one step at a time
function tell() { const t = STEPS[n][1]; $('st-n').textContent = 'Step ' + (n + 1) + ' of ' + STEPS.length; $('st-t').textContent = t; if (shown !== n) w.sr('Step ' + (n + 1) + '. ' + t); shown = n; $('st-b').disabled = n === 0; $('st-f').textContent = n + 1 < STEPS.length ? 'Next step' : 'To the door'; w.lift(); }
const play = v => { run = v; $('st-p').textContent = v ? 'Pause' : 'Keep walking'; w.redraw(); };
async function stroll(i, go) { more(); if (!ribbon) paint(); mode = 'walk'; full(false); lens(); pan.hidden = true; box.style.display = 'none'; ribbon.visible = true; $('stroll').hidden = false; document.body.classList.add('mapping'); hold(true); base = w.me.yaw; w.me.pitch = -.06; shown = -1; step(i); play(go && !still); $('st-p').focus({preventScroll: true}); }
function step(i) { n = i; d = STEPS[i][0] + (i ? 0 : 1.5); yaw = head(d); base = w.me.yaw; tell(); w.redraw(); }
function arrive() { play(false); const [x, z] = pos(LONG); quit(false); goto0(x, z, 54, -88.5); w.me.pitch = .1; w.cv.focus(); const t = 'You\'re at the Lupton\'s door, 1010 Georgia Avenue.'; w.tell(t, 6000); w.sr(t); }
$('st-p').onclick = () => play(!run); $('st-f').onclick = () => { if (n + 1 >= STEPS.length) return arrive(); const r = run; step(n + 1); play(r); }; $('st-b').onclick = () => { const r = run; step(Math.max(0, n - 1)); play(r); }; $('st-m').onclick = open; $('st-x').onclick = () => quit(true);
$('b-where').onclick = () => mode === 'map' ? quit(true) : open(); $('w-x').onclick = () => quit(true); $('w-list').onclick = () => w.parking.open('6,13');
for (const p of [pan, $('stroll')]) p.addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); mode === 'walk' ? open() : quit(true); } });
pan.addEventListener('toggle', () => w.redraw(), true); addEventListener('resize', () => { fit = null; if (mode) w.redraw(); });
// on the street part a drag looks around, and on the map the canvas does nothing
w.cv.addEventListener('pointerdown', e => { if (!mode) return; e.stopImmediatePropagation(); if (mode === 'walk') { drag = [e.pointerId, e.clientX, e.clientY]; w.cv.setPointerCapture(e.pointerId); } }, true);
w.cv.addEventListener('pointermove', e => { if (!mode) return; e.stopImmediatePropagation(); if (drag?.[0] !== e.pointerId) return; w.me.yaw -= (e.clientX - drag[1]) * -.0045; w.me.pitch = Math.max(-1.2, Math.min(1.2, w.me.pitch + (e.clientY - drag[2]) * .0045)); drag = [e.pointerId, e.clientX, e.clientY]; w.redraw(); }, true);
for (const t of ['pointerup', 'pointercancel']) w.cv.addEventListener(t, () => { drag = null; });
addEventListener('keydown', e => { if (!mode || document.querySelector('dialog[open]')) return; if (e.code === 'Escape' && !e.defaultPrevented) { e.preventDefault(); mode === 'walk' ? open() : quit(true); } }, false);
// from the first screen, straight to the answer
$('go-park').onclick = () => { $('go').click(); setTimeout(open, 0); }; w.ready.push(() => { $('go-park').disabled = false; });
use(0);
w.where = {use, LOTS, get lot() { return W.id; },open, quit, stroll, pause: () => play(false), get STEPS() { return STEPS; }, get LONG() { return LONG; }, get P() { return P; }, pos, gy, get mode() { return mode; }, get d() { return d; }, set d(v) { d = v; w.redraw(); }, get fit() { return fit; }};
}
