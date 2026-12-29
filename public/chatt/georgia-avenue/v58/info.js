// What building is that? Look at one and press I, or the Building info button. Every fact carries its source.
{
const w = window.walk, $ = i => document.getElementById(i), T = w.T, pan = $('info'); let D = null, cur = null, wait = null;
const get = () => D ? Promise.resolve(D) : wait ||= fetch('info.json').then(r => { if (!r.ok) throw Error(r.status); return r.json(); }).then(d => { D = d; $('in-pick').replaceChildren(...d.b.map(b => el('option', {value: b.id, textContent: b.name}))); return d; }).catch(e => { wait = null; throw e; });
const el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c); return e; };
const s0 = w.start; w.start = () => { s0?.(); get().catch(() => {}); };

// where a line on the ground first meets an outline, in metres from the eye. Inside it (under an awning or an arcade): 0, or nothing when looking out
const meets = (P, x, z, dx, dz) => { let t = 1e9, inside = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, az] = P[j], [bx, bz] = P[i], ex = bx - ax, ez = bz - az, k = dx * ez - dz * ex; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside; if (Math.abs(k) < 1e-9) continue; const s = ((ax - x) * ez - (az - z) * ex) / k, u = ((ax - x) * dz - (az - z) * dx) / k; if (s > 0 && u >= 0 && u <= 1) t = Math.min(t, s); } return inside ? (t < 4 ? 1e9 : 0) : t; };
const holds = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, az] = P[j], [bx, bz] = P[i]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c; };
const apart = (P, x, z) => { let m = 1e9; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, az] = P[j], [bx, bz] = P[i], ex = bx - ax, ez = bz - az, u = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez))); m = Math.min(m, Math.hypot(ax + ex * u - x, az + ez * u - z)); } return m; };
const ray = new T.Raycaster();
function look() {
  const o = w.cam.position, d = w.cam.getWorldDirection(new T.Vector3()), yaw = Math.atan2(d.x, d.z), up = d.y / Math.max(.05, Math.hypot(d.x, d.z));
  const along = a => { const dx = Math.sin(yaw + a), dz = Math.cos(yaw + a), L = []; for (const b of D.b) { let t = 1e9; for (const P of b.poly) t = Math.min(t, meets(P, o.x, o.z, dx, dz)); if (t < 450 && !(t === 0 && w.room)) L.push([t, b]); } return L.sort((p, q) => p[0] - q[0]); };
  const L = along(0), hit = L.find(([t, b]) => o.y + up * t < b.top + 1.5) || null;
  // a building we haven't drawn in detail can stand in front
  const plain = []; for (const g of w.S.children) if (g.visible && !g.userData.skip) g.traverse(q => { if (q.isMesh && /^building_/.test(q.name || q.parent?.name)) plain.push(q); });
  ray.far = hit ? Math.max(1, hit[0] - 3) : 300; ray.set(o, d); const n = plain.length ? ray.intersectObjects(plain, false)[0] : null;
  if (n && !D.b.some(b => b.poly.some(P => apart(P, n.point.x, n.point.z) < 3 || holds(P, n.point.x, n.point.z)))) return {none: true, near: (hit || L[0])?.[1], id: /^building_/.test(n.object.name) ? n.object.name : n.object.parent.name};
  const own = w.city?.isle(w.me.x, w.me.z)?.info; if (own) return {b: own}; // a place with an entry of its own
  const on = w.city?.street(w.me.x, w.me.z), under = !w.room && D.b.find(b => b.name === on); if (under && !hit) return {b: under}; // you're on it
  if (hit || L[0]) return {b: (hit || L[0])[1]};
  for (let a = .04; a < .7; a += .04) for (const s of [1, -1]) { const m = along(a * s)[0]; if (m) return {b: m[1]}; }
  return {none: true};
}
const src = k => { const [n, u] = D.src[k]; return el('a', {href: u, target: '_blank', rel: 'noopener noreferrer', textContent: n}); };
function show(b, focus = true) {
  cur = b; $('in-h').textContent = b.name; $('in-a').textContent = b.addr; $('in-pick').value = b.id;
  const f = el('ul', {className: 'facts'}, ...b.facts.map(([t, s]) => el('li', {}, t + ' ', el('span', {className: 'src'}, 'Source: ', src(s)))));
  $('in-b').replaceChildren(...(b.facts.length ? [f] : []), ...(b.note ? [el('p', {textContent: b.note})] : []), el('h3', {textContent: 'How close our model is'}), el('p', {textContent: b.close}), el('h3', {textContent: 'Still a guess, or never seen in a photo'}), el('ul', {className: 'facts'}, ...b.guess.map(t => el('li', {textContent: t}))));
  reveal(focus); w.info.changed?.(b);
}
function none(near, id) {
  const q = w.city?.names?.b[(id || '').replace('building_', '').replace(/_\d+$/, '')]; cur = null; $('in-h').textContent = q?.[0] || 'Nothing on this one yet';
  $('in-a').textContent = (q?.[1] ? 'About ' + Math.round(q[1] / .3048) + ' feet tall, from the ' + q[2] + ' laser survey. ' : 'It’s a plain shape from the laser survey. ') + (q?.[0] ? 'The name is from OpenStreetMap. ' : '') + 'We haven’t looked up its history yet.';
  const o = []; if (near) { const b = el('button', {textContent: 'Closest one we have: ' + near.name}); b.onclick = () => show(near); o.push(b); } $('in-b').replaceChildren(...o); $('in-pick').selectedIndex = -1; reveal(true); w.info.changed?.(null);
}
function reveal(focus) { pan.hidden = false; pan.scrollTop = 0; $('b-info').setAttribute('aria-expanded', true); w.lift?.(); if (focus) $('in-h').focus({preventScroll: true}); }
function shut(back) { if (pan.hidden) return; pan.hidden = true; cur = null; $('b-info').setAttribute('aria-expanded', false); w.lift?.(); if (back) ($('stroll').hidden ? w.cv : $('st-i')).focus(); }
async function press() {
  if (!pan.hidden) { shut(true); return; }
  try { await get(); } catch { w.tell('The building info didn’t load. Press I to try again.'); return; }
  if (!$('stroll').hidden) w.where?.pause?.();
  if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); w.show.open(false); if (w.aim) $('aim-x').click();
  w.redraw(); for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame); // the view may still be catching up
  w.cam.updateMatrixWorld(); const r = look(); r.b ? show(r.b) : none(r.near, r.id);
}
w.info = {add: (b, src) => get().then(() => { Object.assign(D.src, src); D.b.push(b); $('in-pick').append(el('option', {value: b.id, textContent: b.name})); }), press, look: () => get().then(look), show: id => get().then(() => show(D.b.find(b => b.id === id))), shut, get cur() { return cur; }};
$('b-info').onclick = () => { if (!pan.hidden) shut(false); else press(); };
$('st-i').onclick = () => { if (!pan.hidden) shut(false); else press(); };
$('in-x').onclick = () => shut(true);
$('in-pick').onchange = e => show(D.b.find(b => b.id === e.target.value), false);
$('in-see').onclick = () => { const b = cur; if (!b) return; if (w.wheels) { w.tell('Leave the wheelchair first to jump there.'); return; } const P = b.poly.flat(), x = P.reduce((s, p) => s + p[0], 0) / P.length, z = P.reduce((s, p) => s + p[1], 0) / P.length, o = w.cam.position; w.me.yaw = Math.atan2(-(x - o.x), -(z - o.z)); w.me.pitch = Math.min(.5, Math.atan2(Math.min(b.top, 14) - o.y, Math.max(6, Math.hypot(x - o.x, z - o.z)))); w.redraw(); w.sr('Turned to face ' + b.name + '.'); };
addEventListener('keydown', e => { if (e.defaultPrevented) return; if (e.code === 'KeyI' && (w.keyFor(e) || !$('stroll').hidden && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (document.activeElement === document.body || $('stroll').contains(document.activeElement)))) { e.preventDefault(); press(); } else if (e.code === 'Escape' && !pan.hidden && !document.querySelector('dialog[open]') && !w.aim && $('show').hidden && !e.defaultPrevented) shut(true); });
pan.addEventListener('keydown', e => { if (e.code === 'KeyI' && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.id !== 'in-pick') { e.preventDefault(); shut(true); } });
$('b-where').addEventListener('click', () => shut(false), true); $('b-fix').addEventListener('click', () => shut(false), true); 
}
