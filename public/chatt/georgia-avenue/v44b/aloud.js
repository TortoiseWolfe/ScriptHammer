// Press P and a tour guide tells the building's story: one recorded voice for every building, the same on every device. The words show in the panel, with their sources, and the passage being told is marked.
// tour/record.py makes guide.json and guide/*.mp3. A recording loads only when someone asks for it.
{
const w = window.walk, $ = i => document.getElementById(i), pan = $('info'), b = $('in-p'), again = $('in-o'), A = new Audio(); A.preload = 'none';
let G = null, wait = null, on = false, turn = 0, cur = null, line = -1, held = null, blessed = false, url = '';
const get = () => G ? Promise.resolve(G) : wait ||= fetch('guide.json').then(r => { if (!r.ok) throw Error(r.status); return r.json(); }).then(d => G = d).catch(e => { wait = null; throw e; });
const el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c); return e; };
const rows = () => [...$('in-b').querySelectorAll('.tale p')];
function mark(n) { line = n; rows().forEach((e, i) => { const y = i === n; if (e.classList.contains('now') !== y) { e.classList.toggle('now', y); if (y) e.scrollIntoView({block: 'nearest'}); } }); }
function face(t) { b.textContent = t || (on ? 'Stop the guide' : held && held.id === cur ? 'Carry on' : 'Play the tour guide'); b.setAttribute('aria-pressed', on); again.hidden = on || !(held && held.id === cur); }
function stop(done) { turn++; if (on) { on = false; A.pause(); held = !done && line > 0 && cur ? {id: cur, n: line} : null; } mark(-1); face(); }
// the story, put above the facts, folded until it's told
function tale(c) {
  const g = G?.b[c.id], o = $('in-b').querySelector('.tale'); if (!g || o) return o;
  const d = el('details', {className: 'tale'}, el('summary', {textContent: 'The guide’s story, in words'}), ...g.p.map(p => el('p', {}, p.t + ' ', ...(p.src.length ? [el('span', {className: 'src'}, p.src.length > 1 ? 'Sources: ' : 'Source: ', ...p.src.flatMap(([n, u], i) => [i ? ', ' : '', el('a', {href: u, target: '_blank', rel: 'noopener noreferrer', textContent: n})]))] : []))), el('small', {textContent: 'The voice is made by a computer. The words are ours, and each passage names its sources.'}));
  $('in-b').prepend(d); return d;
}
async function play(from = 0) {
  if (on) stop(); const c = w.info.cur; if (!c) { w.tell('The guide has no story for this one yet.'); return; }
  const me = ++turn; let d; face('Loading…'); try { d = await get(); } catch { if (me === turn) { face(); w.tell('The guide didn’t load. Press P to try again.'); } return; }
  if (me !== turn) return; const g = d.b[c.id]; if (!g) { face(); w.tell('The guide has no story for this one yet.'); return; }
  const o = tale(c); o.open = true; cur = c.id; held = null; on = true; face('Loading…'); mark(from);
  const sorry = () => { if (me === turn) { stop(true); w.tell('The recording didn’t load, but the words are here to read.'); } };
  try { const r = await fetch('guide/' + c.id + '.mp3'); if (!r.ok) throw Error(r.status); const f = new Blob([await r.arrayBuffer()], {type: 'audio/mpeg'}); if (me !== turn) return; if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(f); } catch { sorry(); return; }   // whole file first, so it can start anywhere in it
  A.src = url; A.onerror = sorry;
  A.ontimeupdate = () => { if (me !== turn || !on || A.seeking) return; let n = 0; for (let i = 0; i < g.p.length; i++) if (g.p[i].at <= A.currentTime + .1) n = i; if (n !== line) mark(n); };
  A.onended = () => { if (me === turn) stop(true); };
  if (from) A.currentTime = g.p[from].at;
  try { await A.play(); if (me === turn) face(); } catch (e) { if (me === turn && e.name !== 'AbortError') { if (e.name === 'NotAllowedError') { stop(); w.tell('This browser held back the sound. Press the button to play it.'); } else sorry(); } }
}
// some phones only let a sound start in the moment of the tap, so the player makes a silent one right then
function bless() { if (blessed) return; blessed = true; A.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; A.play().catch(() => {}); }
// P with the info closed opens it first
async function press() { if (on) { stop(); return; } bless(); if (pan.hidden) { await w.info.press(); if (pan.hidden) return; } play(held && held.id === w.info.cur?.id ? held.n : 0); }
w.guide = {press, play, stop, get, A, get on() { return on; }, get line() { return line; }};
b.onclick = press; again.onclick = () => { bless(); held = null; b.focus(); play(0); };
// closing the panel stops it; picking another building while it talks goes on with that one
new MutationObserver(() => { if (pan.hidden) stop(); }).observe(pan, {attributes: true, attributeFilter: ['hidden']});
w.info.changed = c => { const was = on; if (on) stop(true); cur = c?.id || null; b.hidden = !c; face(); if (!c) return; if (was) play(); else get().then(() => { if (w.info.cur === c) { tale(c); b.hidden = !G.b[c.id]; } }).catch(() => {}); };
const plain = e => !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey;
addEventListener('keydown', e => { if (e.defaultPrevented || e.code !== 'KeyP' || !plain(e)) return; const a = document.activeElement; if (pan.contains(a) ? a.id !== 'in-pick' : w.keyFor(e) || !$('stroll').hidden && (a === document.body || $('stroll').contains(a))) { e.preventDefault(); press(); } });
addEventListener('pagehide', () => stop()); b.setAttribute('aria-keyshortcuts', 'P'); face();
}
