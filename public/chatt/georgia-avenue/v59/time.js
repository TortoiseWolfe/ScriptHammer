// The time of day: one slider moves the sun. The page opens on the real time in Chattanooga and keeps up with it. A time picked here runs on from there, until someone goes back to now.
{
const w = window.walk, $ = i => document.getElementById(i), K = w.clock, S = w.show, pad = n => String(n).padStart(2, '0'), hm = t => new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit'}).format(t);
const key = t => { const o = K.local(t); return [o.year, pad(o.month), pad(o.day)].join('-'); }, mins = t => { const o = K.local(t); return o.hour * 60 + o.minute; };
// when the sun's upper edge meets the horizon that day
const rise = {}; const edges = d => rise[d] ||= (() => { const [y, m, q] = d.split('-').map(Number), o = []; for (const [a, b, up] of [[3, 13, true], [13, 23, false]]) { let l = K.at(y, m, q, a), h = K.at(y, m, q, b); for (let i = 0; i < 24; i++) { const c = (l + h) / 2; (K.place(c).el > -.27) === up ? h = c : l = c; } o.push((l + h) / 2); } return o; })();
// which photo stands behind each lit lamp, for anyone who asks
const lamps = on => { const D = $('t-lamps'), F = w.night?.from; D.hidden = !on || !F; if (D.hidden || D.dataset.full) return; D.dataset.full = 1; const box = D.lastElementChild, add = (p, tag, s, q = {}) => { const e = Object.assign(document.createElement(tag), q); e.textContent = s; p.append(e); return e; };
  add(box, 'p', F.reduce((n, s) => n + s[3], 0) + ' street lamps stand where these photos show them. Each place is good to about 2.3 m (8 ft).'); const ul = add(box, 'ul', '');
  for (const [name, date, url, n, what, note] of F) { const li = add(ul, 'li', ''); add(li, 'a', name, {href: url, target: '_blank', rel: 'noopener'}); add(li, 'span', ', ' + date + '. ' + n + (n > 1 ? ' lamps: ' : ' lamp: ') + what + '.' + (note ? ' ' + note : '')); }
  add(box, 'p', 'The lamps on the bridges come from the April 2025 laser survey.'); const c = add(box, 'p', 'Color: '); add(c, 'a', 'EPB\'s lighting guide', {href: 'https://static.epb.com/media/documents/Outdoor_Lighting-Developer_Guide.pdf', target: '_blank', rel: 'noopener'}); c.append(' lists its LED lamps as warm white, 3000 K, so all of them are lit in that color. Nothing found says which of these lamps are that kind.');
  add(box, 'p', 'Brightness: a guess. No night photo of these lamps was found, so whether each one works isn\'t known either.'); };
let drag = false; const draw = () => {
  const t = K.now(), d = key(t), [a, b] = edges(d), m = mins(t); $('b-time').textContent = hm(t); $('b-time').setAttribute('aria-label', 'Time of day, ' + K.say(t) + (K.live ? ', right now' : ', picked')); if ($('time').hidden) return;
  $('t-now').textContent = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'}).format(t) + ', ' + hm(t); if (!drag) $('t-at').value = m; $('t-at').setAttribute('aria-valuetext', hm(t)); $('t-day').value = d;
  $('t-sun').textContent = 'Sunrise ' + hm(a) + ', sunset ' + hm(b) + '.' + (K.sun?.light.lamps > .5 ? ' Only street lamps that a photo or the laser survey shows are lit here. How bright they are is a guess. A dark spot may have a lamp in real life. The glow of the night sky is a guess too, set so you can see your way.' : ''); lamps(K.sun?.light.lamps > .5); const p = x => (mins(x) / 1439 * 100).toFixed(1) + '%'; $('t-at').style.setProperty('--a', p(a)); $('t-at').style.setProperty('--b', p(b));
  $('t-live').hidden = K.live; $('t-real').textContent = K.live ? 'This is the time in Chattanooga right now.' : 'You picked this time.';
};
const go = m => { const [y, o, d] = key(K.now()).split('-').map(Number); K.set(K.at(y, o, d, m / 60)); w.redraw(); };
let next = null, busy = 0; const slide = () => { if (next === null) return; const m = next; next = null; go(m); busy = performance.now(); requestAnimationFrame(slide); };
$('t-at').oninput = e => { drag = true; const run = next === null; next = +e.target.value; if (run) requestAnimationFrame(slide); }; $('t-at').onchange = () => { if (next !== null) { const m = next; next = null; go(m); } drag = false; draw(); w.sr?.(hm(K.now())); };
$('t-day').onchange = e => { const v = e.target.value; if (!/^\d{4}-\d\d-\d\d$/.test(v)) return draw(); const [y, m, d] = v.split('-').map(Number); if (y < 2020 || y > 2035) return draw(); K.set(K.at(y, m, d, mins(K.now()) / 60)); };
$('t-live').onclick = () => { K.set(Date.now(), true); $('t-at').focus({preventScroll: true}); w.sr?.('Back to now, ' + hm(K.now())); };
const open = v => { if (v) { S.open(false); if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); for (const i of ['where', 'info']) if (!$(i).hidden) $(i).querySelector('header button').click(); } $('time').hidden = !v; $('b-time').setAttribute('aria-expanded', v); draw(); w.lift?.(); };
const flip = () => { open($('time').hidden); if (!$('time').hidden) $('t-at').focus({preventScroll: true}); }; $('b-time').onclick = flip; $('t-x').onclick = () => { open(false); $('b-time').focus(); };
$('time').addEventListener('keydown', e => { if (e.code === 'Escape' || (e.code === 'KeyT' && !e.ctrlKey && !e.metaKey && !e.altKey)) { e.preventDefault(); e.stopPropagation(); open(false); w.cv.focus({preventScroll: true}); } });
addEventListener('keydown', e => { if (e.code === 'KeyT' && !e.defaultPrevented && w.keyFor(e)) { e.preventDefault(); flip(); } });
K.on(draw); setInterval(() => { if (w.walking && !drag) draw(); }, 5000); w.time = {open, draw, edges};
}
