// Free parking: only what a named source says, with its hours. Off until it's turned on under Show. Sources read December 24, 2026.
{
const w = window.walk, T = w.T, $ = i => document.getElementById(i), DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SRC = {meters: ['Parking Authority, meters', 'https://chattanoogaparking.org/meters-1'], placard: ['Parking Authority, accessible parking', 'https://chattanoogaparking.org/accissible-parking'], county: ['Local 3 News, November 2025', 'https://www.local3news.com/local-news/update-hamilton-co-commission-approves-free-parking-at-walnut-street-garage/article_51398cf1-2c30-45a4-a853-87f19713a366.html'], library: ['Chattanooga Public Library', 'https://chattlibrary.org/downtown-parking/'], carta: ['Parking Authority, garages', 'https://chattanoogaparking.org/locations']};
// state for a day (0 is Sunday) and an hour: free, part (first hour, or with a pass), pay, or ask when the source doesn't cover it
const SPOTS = [
  {name: 'Street meters downtown', src: 'meters', at: (d, h) => d === 0 || h < 8 || h >= 18 ? 'free' : 'pay', text: 'Free on Sundays, and before 8 AM and after 6 PM on other days, unless a sign says otherwise. While meters run, the longest stay is 2 hours.'},
  {name: 'County garage, 615 Walnut and 625 Cherry Street', src: 'county', at: (d, h) => d === 0 || d === 6 || h >= 17 ? 'free' : h < 5 ? 'ask' : 'pay', text: '0.4 miles on foot from the Lupton. Free on weekends and after 5 PM on weekdays, when the county and the courts don\'t need it. The county approved this in November 2025, and no later check was found, so look at the sign.'},
  {name: 'Any street meter, with an accessible placard or tag', src: 'placard', at: () => 'free', text: 'Free at any time. Parking Authority garages and lots also have free accessible spaces for placard holders.'},
  {name: 'EPB garage, near the Downtown Library', src: 'library', at: () => 'part', spot: [-33, -127, -33, -145], text: 'Free for 2 hours with a parking pass from the library\'s front desk, 40 a day, first come. Drive in from 10th Street, then give your plate number at the desk, open Monday to Saturday, 9 AM to 6 PM. After that you pay.'},
  {name: 'CARTA South Garage, 1362 Market Street', src: 'carta', at: () => 'part', text: 'First hour free, then $4 for up to 2 hours, $8 for up to 3, and $12 for longer. About half a mile south of the Lupton.'},
  {name: 'CARTA North Garage, 211 Broad Street', src: 'carta', at: () => 'part', text: 'First hour free, then $4 for up to 2 hours, $8 for up to 3, and $12 for longer. About 0.8 miles north of the Lupton.'},
];
const WHEN = [['Now', null], ['Hack Session, Sat Jan 16, 1 PM', [6, 13]], ['A weekday at noon', [3, 12]], ['A weekday at 7 PM', [3, 19]], ['A Sunday at noon', [0, 12]]];
const now = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'}).formatToParts(new Date()).map(q => [q.type, q.value])); return [DAY.indexOf(p.weekday), +p.hour + p.minute / 60]; };
const HEAD = [['free', 'Free then'], ['part', 'Free for the first hour, or with a pass'], ['ask', 'Not confirmed for that time'], ['pay', 'You pay then']];
const el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c); return e; };
w.parking = {SPOTS, now, state: (d, h) => SPOTS.map(s => s.at(d, h))};
for (const [n, v] of WHEN) $('k-when').append(el('option', {textContent: n, value: v ? v.join() : ''}));
function list() {
  const v = $('k-when').value, [d, h] = v ? v.split(',').map(Number) : now(), o = [];
  for (const [k, t] of HEAD) { const L = SPOTS.filter(s => s.at(d, h) === k); if (!L.length) continue;
    o.push(el('h3', {textContent: v ? t : t.replace('Free then', 'Free now').replace('You pay then', 'You pay now').replace('that time', 'right now')}), el('ul', {className: 'notes'}, ...L.map(s => { const [n, u] = SRC[s.src], li = el('li', {}, el('p', {}, el('b', {textContent: s.name})), el('p', {textContent: s.text}), el('p', {className: 'soft'}, 'Source: ', el('a', {href: u, target: '_blank', rel: 'noopener', textContent: n})));
      if (s.spot) { const b = el('button', {textContent: 'Go to its 10th Street side'}); b.onclick = () => { $('park').close(); w.show.open(false); w.show.set('parking', true); if (w.room) w.leave(); w.where?.quit(false); w.goto(s.spot[2], s.spot[3], s.spot[0], s.spot[1]); w.cv.focus(); w.tell('The garage entrance is somewhere along this side. Its exact spot isn\'t measured.', 7000); }; li.append(b); }
      return li; }))); }
  $('k-list').replaceChildren(...o, el('p', {className: 'soft', textContent: 'The meter page doesn\'t mention holidays, so a holiday may count as a normal day.'}));
}
$('k-when').onchange = list;
const open = v => { if (typeof v === 'string') $('k-when').value = v; document.querySelector('dialog[open]')?.close(); if (document.pointerLockElement) document.exitPointerLock(); w.keys.clear(); list(); $('park').showModal(); };
$('b-park').onclick = open; w.parking.open = open; $('park').querySelector('[data-x]').onclick = () => $('park').close();
// one small sign where a spot is in the walk
const G = new T.Group(); G.userData.skip = true; G.visible = false; w.S.add(G);
w.ready.push(() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#1f5fbf'; g.beginPath(); g.roundRect(6, 6, 116, 116, 22); g.fill(); g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 96px "Source Sans 3",system-ui,sans-serif'; g.fillText('P', 64, 97);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; for (const s of SPOTS) if (s.spot) { const o = new T.Sprite(new T.SpriteMaterial({map: t, fog: false, toneMapped: false})); o.position.set(s.spot[0], w.ground(s.spot[0], s.spot[1]) + 2.6, s.spot[1]); G.add(o); } });
const d0 = w.draw; w.draw = () => { d0?.(); if (G.visible) for (const o of G.children) { const d = o.position.distanceTo(w.cam.position), h = Math.min(2, Math.max(.45, d * .035)); o.scale.set(h, h, 1); } };
const set = v => { G.visible = v && !w.room; w.redraw(); }; w.ready.push(() => set(w.show.on.parking));
w.show.when('parking', v => { set(v); if (v && w.walking && !$('show').hidden) w.tell('One garage with free passes is marked, on 10th Street west of Market. The Free parking list has the rest.', 7000); });
// tap the sign to read about it
w.cv.addEventListener('pointerdown', e => { if (!w.walking || w.aim || !G.visible || document.pointerLockElement) return; const v = new T.Vector3(); for (const o of G.children) { v.copy(o.position).project(w.cam); if (v.z < 1 && o.position.distanceTo(w.cam.position) < 120 && Math.hypot((v.x + 1) / 2 * innerWidth - e.clientX, (1 - v.y) / 2 * innerHeight - e.clientY) < 30) { e.stopImmediatePropagation(); open(); return; } } }, true);
}
