// Wheelchair: you roll it, see it from behind, and it tilts with the ground. Measured curbs stop you going up. Going down, you drop off them.
// Limits: U.S. Access Board, Public Right-of-Way Accessibility Guidelines, chapter R3.
{
const w = window.walk, T = w.T, sv = w.survey, $ = i => document.getElementById(i), S = w.show, el = (t, p = {}, ...c) => { const x = Object.assign(document.createElement(t), p); x.append(...c); return x; };
const LIMIT = {side: 1 / 48, along: 1 / 20, ramp: 1 / 12}, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
// only ground past a limit gets a color, and only near the chair
const BANDS = [{min: LIMIT.along, max: LIMIT.ramp, name: 'Steeper than 5%, the walk limit', c: '#f0a02c', p: 'lines'}, {min: LIMIT.ramp, max: 9, name: 'Steeper than 8.3%, the ramp limit', c: '#e0447c', p: 'cross'}];
const EDGE = {curb: ['#ff6fae', 'Curb in the survey, stops the chair'], low: ['#ffffff', 'Low edge, check here'], hidden: ['#9aa3ab', 'Edge the survey couldn\'t measure']};
let on = false, layer = null, ground = null, last = 0, note = '', noteT = -1e5, target = null, busy = '', chair = null, tilt = null, pose = {y: null, p: 0, r: 0}, dist = 3.6;

// lines and colors fade out a few steps from the chair
const near = {value: new T.Vector3()};
const fade = (o, r) => new T.ShaderMaterial({transparent: true, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, uniforms: {at: near, far: {value: r}, ...o}, vertexShader: 'varying vec2 u;varying float d;uniform vec3 at;void main(){u=uv;d=distance(position.xz,at.xz);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: (o.map ? 'uniform sampler2D map;' : 'uniform vec3 tint;') + 'uniform float far,op;varying vec2 u;varying float d;void main(){float a=op*smoothstep(far,far*.45,d);if(a<.01)discard;gl_FragColor=vec4(' + (o.map ? 'texture2D(map,u).rgb' : 'tint') + ',a);}'});
const tex = b => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = b.c; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#000a'; g.lineWidth = 6; for (const o of [-64, 0, 64]) { g.beginPath(); g.moveTo(o - 8, 72); g.lineTo(o + 72, -8); g.stroke(); } if (b.p === 'cross') for (const o of [-64, 0, 64]) { g.beginPath(); g.moveTo(o - 8, -8); g.lineTo(o + 72, 72); g.stroke(); } b.url = c.toDataURL(); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; return t; };
const geo = (p, u) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('uv', new T.BufferAttribute(new Float32Array(u || new Array(p.length / 3 * 2).fill(0)), 2)); return g; };
function build() {
  layer = new T.Group(); ground = new T.Group(); layer.userData.skip = ground.userData.skip = true; const s = sv.slope, P = BANDS.map(() => []), U = BANDS.map(() => []), h = w.ground;
  for (let k = 0; k < s.nz; k++) for (let i = 0; i < s.nx; i++) { const n = k * s.nx + i; if (s.gx[n] === s.none) continue; const m = Math.hypot(s.gx[n], s.gz[n]) * s.unit, b = BANDS.findIndex(q => m > q.min && m <= q.max); if (b < 0) continue; const x = s.x0 + i * s.c, z = s.z0 + k * s.c, X = x + s.c, Z = z + s.c, L = .04; if (!w.free(x + .25, z + .25)) continue; const a = h(x, z) + L, c = h(X, z) + L, d = h(x, Z) + L, e = h(X, Z) + L; P[b].push(x, a, z, x, d, Z, X, c, z, X, c, z, x, d, Z, X, e, Z); U[b].push(x, z, x, Z, X, z, X, z, x, Z, X, Z); }
  BANDS.forEach((b, i) => { const m = new T.Mesh(geo(P[i], U[i]), fade({map: {value: tex(b)}, op: {value: .5}}, 9)); m.frustumCulled = false; ground.add(m); });
  for (const k in EDGE) { const p = []; for (const c of sv.curbs) for (let i = 0; i + 1 < c.p.length; i++) { const a = c.p[i], b = c.p[i + 1]; if (a.k !== k || (k === 'hidden' && i % 2)) continue; const y = h(a.x, a.z) + .05, Y = h(b.x, b.z) + .05, t = .03; p.push(a.x - a.nx * t, y, a.z - a.nz * t, b.x - b.nx * t, Y, b.z - b.nz * t, a.x + a.nx * t, y, a.z + a.nz * t, a.x + a.nx * t, y, a.z + a.nz * t, b.x - b.nx * t, Y, b.z - b.nz * t, b.x + b.nx * t, Y, b.z + b.nz * t); } const m = new T.Mesh(geo(p), fade({tint: {value: new T.Color(EDGE[k][0]).convertLinearToSRGB()}, op: {value: .75}}, 13)); m.frustumCulled = false; layer.add(m); }
  // the chair and a plain rider, at the size of a common manual chair: 25 in wide, 42 in long, 24 in wheels
  chair = new T.Group(); tilt = new T.Group(); chair.add(tilt); chair.userData.skip = true; tilt.rotation.order = 'XZY';
  const mt = (c, r = .6) => new T.MeshStandardMaterial({color: c, roughness: r}), add = (g, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); tilt.add(o); return o; };
  const dark = mt('#1d232a'), steel = mt('#aab4bd', .35), blue = mt('#2f6fb3'), shirt = mt('#e8b93c'), skin = mt('#f1ead9'), leg = mt('#38424c');
  for (const s of [-1, 1]) { add(new T.TorusGeometry(.285, .022, 8, 28), dark, s * .3, .305, .12, 0, Math.PI / 2); add(new T.TorusGeometry(.235, .01, 6, 24), steel, s * .335, .305, .12, 0, Math.PI / 2); for (let i = 0; i < 4; i++) add(new T.CylinderGeometry(.006, .006, .56, 6), steel, s * .3, .305, .12, i * Math.PI / 4); add(new T.TorusGeometry(.075, .022, 8, 16), dark, s * .24, .097, -.4, 0, Math.PI / 2); add(new T.CylinderGeometry(.013, .013, .36, 8), steel, s * .22, .3, -.36); add(new T.CylinderGeometry(.013, .013, .56, 8), steel, s * .22, .49, -.1, Math.PI / 2); add(new T.CylinderGeometry(.013, .013, .52, 8), steel, s * .21, .72, .2, .12); add(new T.CylinderGeometry(.018, .018, .14, 8), dark, s * .21, .97, .29, Math.PI / 2); add(new T.CylinderGeometry(.065, .06, .46, 12), leg, s * .1, .58, -.14, Math.PI / 2); add(new T.CylinderGeometry(.05, .05, .42, 12), leg, s * .1, .36, -.42, -.25); add(new T.BoxGeometry(.1, .06, .24), dark, s * .1, .15, -.52); add(new T.CylinderGeometry(.045, .04, .42, 10), shirt, s * .25, .84, .02, .7, 0, s * .12); }
  add(new T.BoxGeometry(.42, .05, .42), blue, 0, .49, -.05); add(new T.BoxGeometry(.42, .42, .03), blue, 0, .75, .21, .12); add(new T.CylinderGeometry(.16, .17, .52, 20), shirt, 0, .79, .0).scale.z = .68; add(new T.CylinderGeometry(.05, .055, .1, 12), skin, 0, 1.09, -.01); add(new T.SphereGeometry(.115, 20, 16), skin, 0, 1.23, -.02);
  w.S.add(layer, ground, chair);
}
// height under one wheel: the drawn ground, with the measured step kept sharp at the curb
function wheel(x, z) { if (w.room) return w.room.y; const f = w.fine?.(w.me.x, w.me.z); if (f !== undefined && w.fine(x, z) === undefined && w.ground(x, z) < f - .05) return f; /* past the ramp's edge: a wall holds the wheel */ const g = w.ground(x, z), c = sv.nearCurb(x, z); if (!c || c.d > .62 || !(c.edge.h > 0) || c.edge.k === 'hidden') return g; const e = c.edge, s = (x - e.x) * e.nx + (z - e.z) * e.nz, more = Math.max(0, e.h / 1000 - (w.ground(e.x + e.nx * .35, e.z + e.nz * .35) - w.ground(e.x - e.nx * .35, e.z - e.nz * .35))); return g + (s > 0 ? .5 : -.5) * more * Math.min(1, Math.max(0, (.62 - Math.abs(s)) / .25)); }
const W = [[-.3, .12], [.3, .12], [-.24, -.4], [.24, -.4]]; // left and right back wheels, left and right front wheels
function settle(dt) {
  const m = w.me, c = Math.cos(m.yaw), s = Math.sin(m.yaw), h = W.map(([x, z]) => wheel(m.x + x * c + z * s, m.z - x * s + z * c)), back = (h[0] + h[1]) / 2, front = (h[2] + h[3]) / 2;
  const p = Math.atan2(front - back, .52), r = Math.atan2((h[1] - h[0]) / .6 * .5 + (h[3] - h[2]) / .48 * .5, 1), y = back + (front - back) * (.12 / .52), q = pose.y === null || still ? 1 : 1 - Math.exp(-dt * 11), o = {...pose};
  pose.y = pose.y === null ? y : pose.y + (y - pose.y) * q; pose.p += (p - pose.p) * q; pose.r += (r - pose.r) * q; chair.position.set(m.x, pose.y, m.z); chair.rotation.y = m.yaw; tilt.rotation.x = pose.p; tilt.rotation.z = pose.r;
  if (Math.abs(pose.p - o.p) + Math.abs(pose.r - o.r) + Math.abs(pose.y - (o.y ?? 0)) > 2e-4) w.redraw();
}
function view(cam) {
  if (!on) return; const m = w.me; near.value.set(m.x, 0, m.z);
  if (!S.on.behind) { chair.visible = false; cam.position.y = pose.y + 1.2; if (!still) { cam.rotation.z = pose.r; cam.rotation.x = m.pitch + pose.p; } return; }
  chair.visible = true; const up = Math.max(.12, Math.min(1.1, .36 - m.pitch * .8)), sx = Math.sin(m.yaw) * Math.cos(up), sz = Math.cos(m.yaw) * Math.cos(up); let d = .8; const clear = w.room ? w.room.open : w.free; while (d < 3.6 && clear(m.x + Math.sin(m.yaw) * (d + .35), m.z + Math.cos(m.yaw) * (d + .35))) d += .2; dist = d < dist ? d : dist + (d - dist) * .08; if (d - dist > .02) w.redraw();
  // close to a wall the camera goes up instead of back, so the chair always shows whole
  const y = pose.y + .1 + .75, low = innerWidth < 700 ? -.55 : 0; cam.position.set(m.x + sx * dist, Math.max(y + Math.sin(up) * dist + (3.6 - dist) * .8, (w.room ? w.room.y : w.ground(m.x + sx * dist, m.z + sz * dist)) + .5), m.z + sz * dist); if (w.room) cam.position.y = Math.min(cam.position.y, w.room.top - .25); cam.lookAt(m.x - Math.sin(m.yaw) * .3, y - .1 + low, m.z - Math.cos(m.yaw) * .3);
}
const speak = (id, t, c = null) => { if (busy === id && performance.now() - noteT < 2500) { noteT = performance.now(); return; } busy = id; note = t; noteT = performance.now(); target = c; $('h-go').hidden = !c; $('h2').textContent = t; w.sr(t); w.lift(); };
// you can always go down. Going up, a measured curb stops the front wheels.
function block(x, z) {
  const m = w.me, dx = x - m.x, dz = z - m.z, l = Math.hypot(dx, dz) || 1, r = sv.cross(m.x, m.z, x + dx / l * .4, z + dz / l * .4);
  if (r?.up && r.edge.k === 'curb') { const c = r.edge, f = sv.lowNear(c); speak('curb' + c.id, (sv.sure(c) ? 'This curb is ' + sv.reads(c) + '. That\'s too high to roll over.' : 'The survey reads a step here, ' + sv.reads(c) + '. It\'s likely too high to roll over, so check here.') + (f ? ' The closest low edge is ' + sv.ft(Math.max(.5, f.d)) + ' ' + sv.dir(f.at.x - c.x, f.at.z - c.z) + '.' : ''), f && f.at); return true; }
  if (w.stepAt?.(x + dx / l * .5, z + dz / l * .5) && !w.stepAt(m.x, m.z)) { speak('steps', 'These are steps. The ramp starts ' + sv.ft(Math.hypot(m.x - 79.6, m.z + 145.9)) + ' ' + sv.dir(79.6 - m.x, -145.9 - m.z) + ', toward 10th Street.'); return true; }
  if (sv.unchecked(m.x, m.z) && w.ground(x + dx / l * .4, z + dz / l * .4) - w.ground(m.x, m.z) > .1) { speak('steps', 'There are steps here. Try another way round.'); return true; }
  const n = sv.cross(m.x, m.z, x, z); if (n) { const c = n.edge; if (c.k === 'hidden') speak('hid', 'The survey couldn\'t measure this edge, so the chair just rolls over it.'); else if (n.up) speak('low', 'You rolled up a low edge. The survey reads ' + sv.reads(c) + ', and half an inch is the limit, so check here.'); else speak('down', 'You dropped off an edge, ' + sv.reads(c) + '.' + (c.k === 'curb' ? ' In real life that can tip a chair.' : '')); }
  return false;
}
function hud() {
  if (!on) return; const m = w.me, a = (pose.p * 180 / Math.PI), b = (pose.r * 180 / Math.PI), r = w.room ? null : sv.run(m.x, m.z, m.yaw), A = Math.abs(a) < .6 ? 'Level front to back' : (a > 0 ? 'Nose up ' : 'Nose down ') + Math.abs(a).toFixed(0) + '°', B = Math.abs(b) < .6 ? 'level side to side' : 'tipping ' + (b > 0 ? 'left ' : 'right ') + Math.abs(b).toFixed(0) + '°';
  const t = A + ', ' + B; if ($('h1').textContent !== t) $('h1').textContent = t; if (performance.now() - noteT < 9000) return; target = null; $('h-go').hidden = true; busy = '';
  const v = w.room ? 'This is a plain, level floor.' : sv.unchecked(m.x, m.z) ? sv.unchecked(m.x, m.z) : !sv.inside(m.x, m.z) ? (w.city.pave?.(m.x, m.z) !== undefined ? 'Curbs here are measured and stop the chair. Slopes aren\'t checked this far out yet.' : 'Curbs and slopes weren\'t measured this far out.') : !r ? 'No slope was measured at this spot.' : Math.abs(r.along) > LIMIT.ramp ? 'This ground is steeper than a ramp may be, 8.3%.' : Math.abs(r.along) > LIMIT.along ? 'This ground is over the 5% walk limit, unless the street is this steep too.' : Math.abs(r.side) > LIMIT.side ? 'This ground leans ' + sv.pct(r.side) + ' sideways. The limit is 2.1%.' : 'This ground is within the limits.';
  if ($('h2').textContent !== v) { $('h2').textContent = v; w.lift(); }
}
function setup() {
  const v = el('button', {id: 'h-view'}), c = el('button', {id: 'h-color'}), go = el('button', {id: 'h-go', className: 'go', textContent: 'Take me there', hidden: true}), x = el('button', {id: 'h-x', textContent: 'Get out'}), key = el('div', {className: 'key', id: 'h-key'});
  const names = () => { v.textContent = S.on.behind ? 'See from the seat' : 'See from behind'; c.textContent = S.on.ground ? 'Hide steep ground' : 'Color steep ground'; c.hidden = !!w.room; key.hidden = !S.on.ground || !!w.room; ground.visible = on && !w.room && S.on.ground; w.lift(); };
  for (const b of BANDS) { const s = el('span'), d = el('i', {className: 'dot'}); d.style.background = 'url(' + b.url + ') center/20px'; s.append(d, b.name); key.append(s); }
  v.onclick = () => S.set('behind', !S.on.behind); c.onclick = () => S.set('ground', !S.on.ground); S.when('behind', names); S.when('ground', names); x.onclick = () => { toggle(false); w.cv.focus(); };
  go.onclick = () => { const t = target; if (!t) return; pose.y = null; w.goto(t.x - t.nx * 1.6, t.z - t.nz * 1.6, t.x, t.z); noteT = -1e5; hud(); w.cv.focus(); };
  $('hud').append(el('p', {className: 'big', id: 'h1'}), el('p', {id: 'h2'}), el('div', {}, go, v, c, x), key); names(); w.chair.names = names;
}
function toggle(v = !on, quiet) {
  if (v === on) return; if (v && w.guide) w.guide.stop(); on = v; if (on && !layer) build(); w.block = on ? block : null; w.eye = on ? 1.2 : 1.65; w.speed = 0; w.wheels = on; $('b-chair').setAttribute('aria-pressed', on); $('b-chair').textContent = on ? 'Get out of the wheelchair' : 'In a wheelchair';
  if (on && !$('h1')) setup(); if (layer) { chair.visible = on; layer.visible = on && !w.room; ground.visible = layer.visible && S.on.ground; }
  if (on) { pose.y = null; dist = 3.6; const c = sv.nearCurb(w.me.x, w.me.z); if (!w.room) if (Math.hypot(w.me.x - 45, w.me.z + 88.7) < 2 || (c && c.d < .5)) w.goto(52.5, -88.6, 58.5, -103); w.me.pitch = 0; w.panelBase = 'hud'; w.panel(null); noteT = -1e5; hud(); w.sr('You are in a wheelchair. W or up rolls forward, A and D or left and right turn, V changes the view.'); }
  else { w.panelBase = null; w.panel(null); w.me.pitch = 0; if (!quiet) w.sr('You are walking again.'); }
  w.redraw();
}
// going up to the third floor or back down: the chair starts level, with no curb lines indoors
const reset = () => { Object.assign(pose, {y: null, p: 0, r: 0}); dist = 3.6; if (!layer) return; layer.visible = on && !w.room; ground.visible = layer.visible && S.on.ground; w.chair.names?.(); if (on) { noteT = -1e5; hud(); } };
w.view = view; w.chair = {reset, on: () => on, toggle, pose, LIMIT, wheel};
$('b-chair').onclick = () => { if (sv.ok) { w.show.open(false); toggle(); w.cv.focus(); } };
addEventListener('keydown', e => { if (on && e.code === 'KeyV' && w.keyFor(e)) S.set('behind', !S.on.behind); });
const f0 = w.frame; w.frame = (t, d) => { f0?.(t, d); if (!on) return; settle(d); if (t - last > 200) { last = t; hud(); } };
}
