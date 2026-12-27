// Cane guide: a robot with a white cane walks a crossing and stops at each edge the survey measured.
{
const w = window.walk, T = w.T, sv = w.survey, $ = i => document.getElementById(i);
const ROUTES = [
  {id: 'georgia', name: 'Lupton front door, across Georgia Avenue', why: 'The crossing toward Market Street.', p: [[52.7, -88.9], [63.3, -114.1], [62.8, -115.1], [55.4, -121.4], [54.4, -121.6]],
    mid: 'Map data shows a marked crosswalk near here. The cane can\'t feel paint.', },
  {id: 'tenth', name: 'Lupton front door, across 10th Street', why: 'The crossing toward the federal building.', p: [[52.7, -88.9], [64.5, -114.4], [65.6, -114.7], [71.8, -124.4], [72.4, -125.2]],
    mid: 'The stop sign on Georgia Avenue says cross traffic does not stop, so cars on 10th Street keep coming. The map data shows no marked crosswalk here.', end: 'You\'re across 10th Street.'},
];
const len = p => p.slice(1).reduce((s, a, i) => s + Math.hypot(a[0] - p[i][0], a[1] - p[i][1]), 0);
const along = (p, d) => { for (let i = 0; i + 1 < p.length; i++) { const l = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); if (d <= l || i + 2 === p.length) { const q = Math.min(1, d / l); return [p[i][0] + (p[i + 1][0] - p[i][0]) * q, p[i][1] + (p[i + 1][1] - p[i][1]) * q, Math.atan2(-(p[i + 1][0] - p[i][0]), -(p[i + 1][1] - p[i][1]))]; } d -= l; } };
function plan(r) {
  const L = len(r.p), o = []; let a = along(r.p, 0), out = null;
  for (let d = .1; d <= L; d += .1) {
    const b = along(r.p, d), c = sv.cross(a[0], a[1], b[0], b[1]); a = b; if (!c) continue; const e = c.edge, h = sv.reads(e), sure = sv.sure(e);
    if (!c.up) { out = d; o.push({d: d - .45, bad: e.k !== 'curb', t: 'Into the street. ' + (e.k === 'curb' ? 'The cane drops off a curb, ' + h + '. That\'s a clear sign the street starts, but it ' + (sure ? 'stops' : 'likely stops') + ' a wheelchair coming back.' : e.k === 'low' ? 'The cane finds almost no edge here, ' + h + '. That helps wheels, but only a bumpy strip underfoot would tell a cane user the street starts. The survey can\'t see whether there is one.' : 'The survey couldn\'t measure this edge, so someone has to check it on the spot.')}); }
    else { if (out !== null) o.push({d: (out + d) / 2, bad: true, t: 'In the street for ' + sv.ft(d - out) + '. ' + r.mid + ' Nothing we have shows a signal or a sound to follow.'}); o.push({d: d - .45, bad: e.k !== 'low', t: 'Back up to the sidewalk. ' + (e.k === 'curb' ? 'The cane hits a curb, ' + h + '. A cane user can step up, but a wheelchair ' + (sure ? 'is' : 'is likely') + ' stuck in the street.' + (sure ? '' : ' Check here.') : e.k === 'low' ? 'The edge is low, ' + h + ', so wheels may get up here. Check here for a ramp and a bumpy strip.' : 'The survey couldn\'t measure this edge, so someone has to check it on the spot.')}); }
  }
  const n = o.filter(q => q.bad).length; o.push({d: L, t: (r.end ? r.end + ' ' : 'You made it across. ') + (n ? 'This crossing has ' + n + (n > 1 ? ' things' : ' thing') + ' to check or fix.' : '')}); return {...r, L, stops: o};
}
let bot = null, arm = null, go = null;
function build() {
  bot = new T.Group(); bot.userData.skip = true; const m = c => new T.MeshStandardMaterial({color: c, roughness: .6}), add = (g, c, x, y, z, p = bot) => { const o = new T.Mesh(g, m(c)); o.position.set(x, y, z); o.castShadow = false; p.add(o); return o; };
  add(new T.CylinderGeometry(.2, .26, .62, 20), '#e8b93c', 0, 1.06, 0); add(new T.SphereGeometry(.2, 20, 14), '#f1ead9', 0, 1.56, 0); add(new T.BoxGeometry(.3, .09, .06), '#1c2733', 0, 1.58, -.17);
  for (const s of [-1, 1]) { add(new T.CylinderGeometry(.07, .07, .74, 12), '#38424c', s * .12, .37, 0); add(new T.BoxGeometry(.15, .08, .27), '#1c2733', s * .12, .04, -.05); }
  arm = new T.Group(); arm.position.set(.24, 1.02, -.12); bot.add(arm); const c1 = add(new T.CylinderGeometry(.016, .016, 1.02, 10), '#ffffff', 0, -.32, -.42, arm), c2 = add(new T.CylinderGeometry(.018, .018, .34, 10), '#d3222a', 0, -.79, -.9, arm); c1.rotation.x = c2.rotation.x = .795; c2.position.set(0, -.8, -.9); add(new T.SphereGeometry(.035, 10, 8), '#ffffff', 0, -.93, -1.03, arm);
  w.S.add(bot);
}
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function place(d, t = 0) { const [x, z, y] = along(go.r.p, d), k = go.yaw === undefined ? 1 : .12; go.yaw = (go.yaw ?? y) + Math.atan2(Math.sin(y - (go.yaw ?? y)), Math.cos(y - (go.yaw ?? y))) * k; bot.position.set(x, w.ground(x, z), z); bot.rotation.y = go.yaw; arm.rotation.y = Math.sin(t / 260) * .5; const a = go.yaw - .6, X = x + Math.sin(a) * 4.2, Z = z + Math.cos(a) * 4.2; w.goto(X, Z, x, z); w.me.y = w.ground(x, z); w.me.pitch = -.27; w.eye = 2.5; }
function start(r) {
  $('guide').close(); if (!bot) build(); w.chair.toggle(false, true); bot.visible = true; go = {r, d: 0, i: 0, run: true, x: w.me.x, z: w.me.z}; w.busy = true; w.keys.clear(); if (document.pointerLockElement) document.exitPointerLock();
  w.panel('cane'); $('c-t').textContent = 'Walking to the corner. ' + r.why; $('c-n').textContent = 'Skip to the next stop'; place(0); $('c-n').focus(); w.sr($('c-t').textContent); w.lift();
}
function reach() { const s = go.r.stops[go.i]; go.d = s.d; go.run = false; place(s.d); $('c-t').textContent = s.t; w.sr(s.t); w.lift(); $('c-n').textContent = go.i + 1 < go.r.stops.length ? 'Keep walking' : 'Done'; }
function stop() { if (!go) return; const [x, z, y] = along(go.r.p, go.d); go = null; bot.visible = false; w.busy = false; w.eye = 1.65; w.goto(x, z, x - Math.sin(y) * 5, z - Math.cos(y) * 5); w.panel(null); w.cv.focus(); w.sr('The cane guide has stopped.'); }
const e = (t, p = {}, ...c) => { const x = Object.assign(document.createElement(t), p); x.append(...c); return x; };
$('cane').append(e('p', {id: 'c-t'}), e('div', {}, e('button', {id: 'c-n', className: 'go'}), e('button', {id: 'c-f', textContent: 'Mark this spot'}), e('button', {id: 'c-x', textContent: 'Stop'})));
$('c-n').onclick = () => { if (go.run) return reach(); if (go.i + 1 >= go.r.stops.length) return stop(); go.i++; if (still) return reach(); go.run = true; $('c-t').textContent = 'Walking to the next stop.'; $('c-n').textContent = 'Skip to the next stop'; };
$('c-x').onclick = stop;
$('c-f').onclick = () => { const [x, z] = along(go.r.p, go.d); w.fix.openForm({x: +x.toFixed(2), z: +z.toFixed(2)}, null, 'cross'); };
const f0 = w.frame; w.frame = (t, dt) => { f0?.(t, dt); if (!go || !go.run) return; const s = go.r.stops[go.i]; go.d = Math.min(s.d, go.d + dt * (s.d - go.d > 6 ? 3.2 : 1.3)); place(go.d, t); if (go.d >= s.d) reach(); };
$('b-guide').onclick = () => {
  if (!sv.ok) return; if (go) stop(); const P = ROUTES.map(plan);
  $('g-list').replaceChildren(...P.flatMap(r => [e('h3', {textContent: r.name}), e('p', {className: 'soft', textContent: r.why}), (() => { const b = e('button', {className: 'go', textContent: 'Walk it'}); b.setAttribute('aria-label', 'Walk it: ' + r.name); b.onclick = () => start(r); return e('div', {className: 'row'}, b); })(), e('details', {}, e('summary', {textContent: 'Read the steps instead'}), e('ol', {}, ...r.stops.map(s => e('li', {textContent: s.t}))))]));
  document.querySelector('dialog[open]')?.close(); if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); $('guide').showModal();
};
w.guide = {plan: () => ROUTES.map(plan), stop};
}
