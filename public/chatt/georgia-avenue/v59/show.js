// What's on the street. Everything added to the walk starts off, except your own notes, and each thing has its own switch.
{
const w = window.walk, $ = i => document.getElementById(i), KEY = 'chatt-show-1', T = w.touch;
const on = {mine: true, bikes: true, ground: false, behind: true, pad: false, parking: false, mini: true}, subs = {};
try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); for (const k in on) if (typeof s[k] === 'boolean') on[k] = s[k]; } catch {}
w.show = {on, when: (k, f) => { (subs[k] ||= []).push(f); }, set: (k, v) => { if (on[k] === v) return; on[k] = v; try { localStorage.setItem(KEY, JSON.stringify(on)); } catch {} const c = $('s-' + k); if (c) c.checked = v; for (const f of subs[k] || []) f(v); w.redraw(); }};
for (const k in on) { const c = $('s-' + k); if (c) { c.checked = on[k]; c.onchange = () => w.show.set(k, c.checked); } }
const open = v => { $('show').hidden = !v; $('b-show').setAttribute('aria-expanded', v); if (v) { if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); } };
w.show.open = open; $('b-show').onclick = () => { open($('show').hidden); if (!$('show').hidden) $('show').querySelector('input,button').focus({preventScroll: true}); };
$('s-x').onclick = () => { open(false); $('b-show').focus(); };
$('show').addEventListener('keydown', e => { if (e.code === 'Escape') { open(false); $('b-show').focus(); } });
w.cv.addEventListener('pointerdown', () => { if (!$('show').hidden) open(false); }, true);
// single-key shortcuts only work while the street has focus, so they never fire from a button or a field
w.keyFor = e => w.walking && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (document.activeElement === w.cv || document.activeElement === document.body) && !document.querySelector('dialog[open]');

// walking buttons, for anyone who can't drag or hold keys
const pad = w.pad = {f: 0, t: 0}, B = {'p-f': [1, 0], 'p-b': [-1, 0], 'p-l': [0, 1], 'p-r': [0, -1]};
let left = 0; const f0 = w.frame; w.frame = (t, d) => { f0?.(t, d); if (left > 0 && (left -= d) <= 0) pad.f = pad.t = 0; }; // a press always counts, even on a slow computer
for (const id in B) { const [f, t] = B[id], b = $(id), go = v => { if (v) { pad.f = f; pad.t = t * .8; left = 1e9; } else left = Math.min(left, .001); w.redraw(); };
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); go(true); }); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) b.addEventListener(n, () => go(false));
  b.addEventListener('click', e => { if (e.detail === 0) { go(true); left = .45; } }); }
const showPad = v => { $('pad').hidden = !v; $('stick').hidden = v || !T; }; w.show.when('pad', showPad); const s0 = w.start; w.start = () => { s0?.(); showPad(on.pad); };

// F2 hides the buttons, and F2 or Escape brings them back. The mini map (M) and building info (I) have their own keys and stay as they are. A phone keeps one small button.
const clean = v => { document.body.classList.toggle('clean', v); $('b-back').hidden = !(v && T); if (v) { open(false); if (document.pointerLockElement === null) w.cv.focus(); w.sr('Buttons are hidden. Press F2 to bring them back.'); if (!T) w.say('Press F2 to bring the buttons back.', 2600); } else { w.sr('Buttons are back.'); w.lift?.(); } };
w.clean = clean; const isClean = () => document.body.classList.contains('clean');
// short messages sit under the buttons, however many rows those take
const under = () => document.documentElement.style.setProperty('--say', $('top').offsetHeight + 24 + 'px'); addEventListener('resize', under); const s1 = w.start; w.start = () => { s1?.(); under(); };
addEventListener('keydown', e => { if (!w.walking || document.querySelector('dialog[open]')) return; if (e.code === 'F2') { e.preventDefault(); if (!e.repeat) clean(!isClean()); } else if (e.code === 'Escape' && isClean() && !document.pointerLockElement && $('info').hidden) clean(false); });
$('s-hide').onclick = () => clean(true); $('b-back').onclick = () => { clean(false); $('b-show').focus(); };
// after a mouse or finger press the keys go straight back to walking. Keyboard users keep their place.
for (const id of ['show', 'hud', 'pad']) $(id).addEventListener('click', e => { if (e.detail > 0 || (e.pointerType && e.pointerType !== '')) setTimeout(() => { if (!document.querySelector('dialog[open]') && w.walking) w.cv.focus({preventScroll: true}); }); });
}
