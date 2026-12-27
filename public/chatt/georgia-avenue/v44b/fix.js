// Fix this spot: tap a place, say what's wrong, see a pin. A note is words only and stays in this browser, on this device. Nothing is sent anywhere.
{
const w = window.walk, T = w.T, sv = w.survey, $ = i => document.getElementById(i), KEY = 'chatt-fix-notes-1', DRAFT = 'chatt-fix-draft-1';
const CITY = 'Streets, lights and signs', MODEL = 'Fixes for this model', FOOT = 'Crossings and sidewalks';
const KINDS = {
  street: {name: 'Street', list: CITY, color: '#ff8f6b', mark: 'R', issues: ['Pothole', 'Broken or sunken pavement', 'Flooding or a blocked drain', 'Worn-out paint', 'Something in the road']},
  cross: {name: 'Street crossing', list: FOOT, color: '#ffb454', mark: 'X', issues: ['No curb ramp', 'Nothing underfoot marks the street edge', 'No marked crosswalk', 'Not enough time to cross', 'Drivers don\'t stop', 'No sound at the signal']},
  walk: {name: 'Sidewalk', list: FOOT, color: '#e58ce0', mark: 'S', issues: ['Too steep', 'Tips sideways', 'Broken or uneven', 'Too narrow or blocked', 'Dark at night', 'Water or ice collects']},
  light: {name: 'Light or sign', list: CITY, color: '#f2d25c', mark: 'L', issues: ['Light is out', 'Sign is missing', 'Sign is bent or hard to read', 'Signal isn\'t working']},
  other: {name: 'Something else', list: CITY, color: '#c9ced4', mark: '?', issues: []},
  model: {name: 'The 3D model is wrong', list: MODEL, color: '#7fe3a0', mark: 'M', issues: ['Something is missing', 'Wrong shape or size', 'Wrong color or material', 'It changed since', 'It isn\'t really there']},
};
const LISTS = [[MODEL, ['model']], [CITY, ['street', 'light', 'other']], [FOOT, ['cross', 'walk']]];
let mine = [], stored = true, spot = null, editing = null;
try { mine = JSON.parse(localStorage.getItem(KEY) || '[]').filter(n => n && KINDS[n.kind] && isFinite(n.x) && isFinite(n.z)); } catch { stored = false; }
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)); stored = true; } catch { stored = false; } $('store').textContent = stored ? 'Your notes stay in this browser on this device. Nobody else can see them, and nothing goes to the city.' : 'This browser won\'t keep notes, so they go away when you close the page.'; };
const S = w.show, seen = () => S.on.mine ? mine : [];
const el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c); return e; };

// pins
const pins = new T.Group(); pins.userData.skip = true; w.S.add(pins); const mats = {};
const mat = k => mats[k] ||= (() => {
  const c = document.createElement('canvas'); c.width = 96; c.height = 128; const g = c.getContext('2d');
  g.beginPath(); g.moveTo(48, 124); g.bezierCurveTo(40, 98, 8, 78, 8, 46); g.arc(48, 46, 40, Math.PI, 0); g.bezierCurveTo(88, 78, 56, 98, 48, 124); g.closePath();
  g.fillStyle = KINDS[k].color; g.fill(); g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke();
  g.fillStyle = '#10131a'; g.font = '700 50px "Source Sans 3",system-ui,sans-serif'; g.textAlign = 'center'; g.fillText(KINDS[k].mark, 48, 63);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return new T.SpriteMaterial({map: t, fog: false, toneMapped: false});
})();
function draw() {
  pins.clear();
  for (const n of seen()) { const s = new T.Sprite(mat(n.kind).clone()); s.center.set(.5, 0); s.position.set(n.x, (n.y ?? w.ground(n.x, n.z)) + .15, n.z); s.userData.note = n; pins.add(s); }
  $('n-notes').textContent = mine.length; w.redraw();
}
// small on purpose: about as big as a hand-held sign up close, and they fade out down the street
const oldDraw = w.draw; w.draw = () => { oldDraw?.(); for (const s of pins.children) { const d = s.position.distanceTo(w.cam.position), h = Math.min(.95, Math.max(.2, d * .03)), a = Math.min(1, Math.max(0, (62 - d) / 24)); s.scale.set(h * .75, h, 1); s.material.opacity = a; s.visible = a > .02; } };
const pinAt = (px, py) => { let b = null, m = 34; const v = new T.Vector3(); for (const s of pins.children) { v.copy(s.position); v.y += s.scale.y * .6; const d = v.distanceTo(w.cam.position); v.project(w.cam); if (v.z > 1 || d > 90) continue; const q = Math.hypot((v.x + 1) / 2 * innerWidth - px, (1 - v.y) / 2 * innerHeight - py); if (q < m) { m = q; b = s.userData.note; } } return b; };

// aiming
const ray = new T.Raycaster(); ray.far = 140;
const hit = (px, py) => { ray.setFromCamera(new T.Vector2(px / innerWidth * 2 - 1, 1 - py / innerHeight * 2), w.cam); for (const h of ray.intersectObjects(w.S.children.filter(o => !o.userData.skip && o.visible && !o.isLight && o.frustumCulled), true)) if (h.object.isMesh) return h.point; return null; };
function aim(on) { w.aim = on; $('aim').hidden = $('ring').hidden = !on; if (on) { if (document.pointerLockElement) document.exitPointerLock(); w.panel?.('aim'); $('aim-t').textContent = w.touch ? 'Tap the spot. Drag to look around.' : 'Click the spot, or point the ring at it and press Enter.'; w.lift(); w.cv.focus(); w.sr($('aim-t').textContent); } else w.panel?.(null); }
const take = p => { if (!p) { w.tell('That was the sky. Tap the ground or a wall.'); return; } aim(false); const q = {x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2)}; again ? resume(q) : openForm(q); };
let down = null, again = false;
w.cv.addEventListener('pointerdown', e => { down = {x: e.clientX, y: e.clientY, t: performance.now(), lock: !!document.pointerLockElement}; if (w.walking && !w.aim && !down.lock) { const n = pinAt(e.clientX, e.clientY); if (n) { e.stopImmediatePropagation(); down = null; show(n); } } }, true);
w.cv.addEventListener('pointerup', e => { if (!w.walking || !down || !w.aim) return; if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10 && performance.now() - down.t < 700) take(hit(e.clientX, e.clientY)); down = null; });
addEventListener('keydown', e => {
  if (!w.walking || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyF' && w.keyFor(e)) { e.preventDefault(); aim(!w.aim); }
  else if (w.aim && e.code === 'Escape') $('aim-x').click();
  else if (w.aim && e.code === 'Enter' && document.activeElement === w.cv) { e.preventDefault(); take(hit(innerWidth / 2, innerHeight / 2)); }
});
$('b-fix').onclick = () => { again = false; aim(!w.aim); };
$('aim-x').onclick = () => { aim(false); if (again) return resume(null); w.cv.focus(); };
$('aim-here').onclick = () => { aim(false); again ? resume(null, 'stand') : openForm(null, null, null, 'stand'); };
$('aim-list').onclick = () => { aim(false); again ? resume(null) : openForm(null); };

// the form
for (const k in KINDS) $(k === 'model' ? 'f-model' : 'f-kinds').append(el('label', {className: 'opt'}, el('input', {type: 'radio', name: 'kind', value: k, id: 'k-' + k}), KINDS[k].name));
const kind = () => $('f').elements.kind.value;
function issues(on = []) { const k = kind(), l = k ? KINDS[k].issues : []; $('f-issues').hidden = !l.length; $('f-issues').lastElementChild.replaceChildren(...l.map((t, i) => el('label', {className: 'opt'}, el('input', {type: 'checkbox', name: 'issue', value: t, id: 'i-' + i, checked: on.includes(t)}), t))); }
const stand = () => ({x: +w.me.x.toFixed(2), z: +w.me.z.toFixed(2)});
const at = () => { const v = $('f-place').value; if (v === 'spot') return spot; if (v === 'stand') return stood; const p = sv.places.find(p => p.id === v); return p && {x: p.x, z: p.z}; };
let stood = null, place = '';
function measured() {
  const p = at(); if (!p || kind() === 'model') { $('f-meas').textContent = ''; return; } const s = sv.slopeAt(p.x, p.z), c = sv.nearCurb(p.x, p.z), o = [];
  if (s) o.push('steepest slope ' + sv.pct(Math.hypot(...s))); if (c && c.d < 4) o.push(sv.edgeText(c.edge) + ' ' + sv.ft(c.d) + ' away');
  $('f-meas').textContent = o.length ? 'The laser survey says: ' + o.join(', ') + '.' : '';
}
function places(v) {
  const o = [], add = (value, textContent) => o.push(el('option', {value, textContent})), n = p => sv.where(p.x, p.z);
  if (spot) add('spot', 'The spot you picked, ' + n(spot)); add('stand', 'Where you\'re standing, ' + n(stood));
  if (!o.length) add('', 'Choose a place'); add('aim', 'Point at it in the walk'); add('map', 'Pick it on the city map'); for (const q of sv.places) add(q.id, q.name);
  $('f-place').replaceChildren(...o); $('f-place').value = v && o.some(q => q.value === v) ? v : o[0].value; place = $('f-place').value;
}
function open() { places(place); measured(); $('f-send').textContent = editing ? 'Save the change' : 'Save it here'; if (document.querySelector('dialog[open]') !== $('form')) document.querySelector('dialog[open]')?.close(); if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); if (!$('form').open) $('form').showModal(); }
function openForm(p, note, pre, v) {
  spot = p; editing = note || null; again = false; stood = stand(); place = v || ''; $('f').reset(); $('f-err').textContent = ''; $('form-h').textContent = note ? 'Change this note' : 'What needs fixing?';
  let d = note; if (!note) try { d = JSON.parse(sessionStorage.getItem(DRAFT)); } catch {}
  if (d) { if (KINDS[d.kind]) $('k-' + d.kind).checked = true; $('f-text').value = d.text || ''; }
  if (pre && !kind()) $('k-' + pre).checked = true;
  issues(d?.issues);
  open(); (p || v ? $('k-' + (KINDS[kind()] ? kind() : 'street')) : $('f-place')).focus({preventScroll: !!v}); $('form').scrollTop = 0; $('form').querySelector('section').scrollTop = 0;
}
// back to a half-filled form after pointing at a spot
const resume = (p, v) => { again = false; if (p) { spot = p; place = 'spot'; } else if (v === 'stand') { stood = stand(); place = v; } open(); $('f-place').focus(); };
const read = () => ({kind: kind(), issues: [...document.querySelectorAll('[name=issue]:checked')].map(i => i.value), text: $('f-text').value.trim()});
$('f-place').onchange = e => {
  const v = e.target.value; if (v !== 'aim' && v !== 'map') { place = v; return measured(); } e.target.value = place;
  again = true; $('form').close();
  if (v === 'aim') { aim(true); return; }
  const c = at() || w.me; w.miniMap.pick(c.x, c.z, (x, z) => resume(x === undefined ? null : {x: +x.toFixed(1), z: +z.toFixed(1)}));
};
$('f').oninput = e => { if (e.target.name === 'kind') { issues(); measured(); } if (!editing) try { sessionStorage.setItem(DRAFT, JSON.stringify(read())); } catch {} };
const fail = (t, f) => { $('f-err').textContent = t; f.focus(); };
$('f').onsubmit = e => {
  e.preventDefault(); const p = at(), d = read(), old = editing;
  if (!p) return fail('Choose where the spot is.', $('f-place')); if (!d.kind) return fail('Pick what needs fixing.', $('k-street'));
  if (!d.issues.length && !d.text) return fail('Pick what\'s wrong, or write a few words.', $('i-0') || $('f-text'));
  const n = {id: old?.id || 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9), made: old?.made || new Date().toISOString(), ...d, ...p};
  mine = old ? mine.map(m => m.id === n.id ? n : m) : [...mine, n]; keep(); try { sessionStorage.removeItem(DRAFT); } catch {}
  $('form').close(); draw(); w.cv.focus(); w.tell('Saved on this device. ' + line(n) + (stored ? '.' : '. This browser won\'t keep it after you close the page.'), 7000);
};
const remove = n => { mine = mine.filter(m => m.id !== n.id); keep(); };

// the lists
const line = n => { const t = sv.where(n.x, n.z); return (n.kind === 'model' ? 'Model' : KINDS[n.kind].name) + ', ' + t; };
const asText = (title, ns) => title + '\n' + ns.map((n, i) => { const [a, b] = sv.latlon(n.x, n.z), s = n.kind !== 'model' && sv.slopeAt(n.x, n.z); return (i + 1) + '. ' + line(n) + (n.issues.length ? '. ' + n.issues.join('; ') : '') + (n.text ? '. "' + n.text + '"' : '') + '. Map point ' + a + ', ' + b + (s ? '. Measured slope ' + sv.pct(Math.hypot(...s)) : ''); }).join('\n');
const date = t => new Date(t).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
const again2 = (b, t, f) => { b.onclick = () => { if (b.dataset.sure) { f(); draw(); lists(); $('notes-h').focus(); } else { b.dataset.sure = 1; b.textContent = t; b.setAttribute('aria-label', t + ': ' + b.dataset.of); } }; };
const btn = (t, n, f) => { const b = el('button', {type: 'button', textContent: t, onclick: f}); b.dataset.of = line(n); b.setAttribute('aria-label', t + ': ' + line(n)); return b; };
function item(n) {
  const dot = el('span', {className: 'dot'}); dot.style.background = KINDS[n.kind].color; dot.setAttribute('aria-hidden', 'true');
  const li = el('li', {id: 'n-' + n.id}, el('p', {}, dot, el('b', {textContent: line(n)})));
  if (n.issues.length) li.append(el('p', {textContent: n.issues.join(', ')})); if (n.text) li.append(el('p', {textContent: n.text})); if (n.made) li.append(el('p', {className: 'soft', textContent: 'Saved ' + date(n.made) + ', only on this device.'}));
  const rm = btn('Delete', n); again2(rm, 'Press again to delete', () => remove(n));
  const row = el('div', {className: 'row'}, btn('Go there', n, () => { $('notes').close(); there(n); }), btn('Change', n, () => { $('notes').close(); openForm({x: n.x, z: n.z, ...(n.y !== undefined && {y: n.y})}, n); }), rm); row.style.margin = 0; li.append(row); return li;
}
function lists(open) {
  keep(); const out = [];
  for (const [title, ks] of LISTS) {
    const ns = mine.filter(n => ks.includes(n.kind)), h = el('h3', {textContent: title + (ns.length ? ' (' + ns.length + ')' : '')});
    if (!ns.length) continue;
    const box = el('textarea', {rows: 4, readOnly: true, hidden: true}); box.setAttribute('aria-label', 'List as text');
    const cp = el('button', {textContent: 'Copy this list'}); cp.onclick = async () => { const t = asText(title, ns); try { await navigator.clipboard.writeText(t); cp.textContent = 'Copied'; w.tell('Copied the list.'); } catch { box.value = t; box.hidden = false; box.focus(); box.select(); } };
    out.push(h, el('ul', {className: 'notes'}, ...ns.map(n => item(n))), el('div', {className: 'row'}, cp), box);
  }
  if (!mine.length) out.unshift(el('p', {textContent: 'Nothing here yet. Press Fix this spot to add the first one.'}));
  $('n-lists').replaceChildren(...out);
  if (open) { document.querySelector('dialog[open]')?.close(); if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); $('notes').showModal(); }
}
const show = n => { lists(true); const li = $('n-' + n.id); li?.scrollIntoView({block: 'center'}); li?.querySelector('button').focus({preventScroll: true}); };
$('b-notes').onclick = () => lists(true);
S.when('mine', draw);

// go and stand by a note
async function there(n) {
  const c = n; w.panel?.(null); const far = Math.hypot(c.x - 48, c.z + 78) > 60; let b = [c.x, c.z];
  try { if (!far) w.visit(n.x, n.z); else b = await w.city.go(c.x, c.z); } catch { w.tell('There\'s no open ground close to that spot.'); return; }
  if (far) { if (Math.hypot(n.x - b[0], n.z - b[1]) > .6) w.me.yaw = Math.atan2(-(n.x - b[0]), -(n.z - b[1])); } w.me.pitch = 0; w.redraw(); w.cv.focus(); w.tell(line(n));
}
// stand a few steps from a place and look at it
w.visit = (x, z) => { let best = null; for (let r = 3; r <= 9 && !best; r += 1.5) for (let a = 0; a < 16; a++) { const px = x + r * Math.cos(a * Math.PI / 8), pz = z + r * Math.sin(a * Math.PI / 8); let ok = w.free(px, pz); for (let q = .15; ok && q < .9; q += .15) ok = w.free(px + (x - px) * q, pz + (z - pz) * q); if (ok) { best = [px, pz]; break; } } const [px, pz] = best || [x, z]; w.goto(px, pz, x, z); };
w.fix = {there, openForm, hit, pinAt, get mine() { return mine; }, draw};
w.ready.push(() => { sv.wait.then(() => { draw(); keep(); }); });
}
