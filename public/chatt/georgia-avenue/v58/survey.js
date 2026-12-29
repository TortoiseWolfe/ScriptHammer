// Survey: curb steps and slopes measured from the 2025 laser, plus names for places. Used by every other added file.
{
const w = window.walk;
const sv = w.survey = {ok: false, curbs: [], stops: []};
const dec = s => Int8Array.from(atob(s), c => c.charCodeAt(0));
const ft = m => m * 3.28084;
sv.ft = m => { const f = ft(m); return f < 10 ? Math.max(1, Math.round(f)) + ' ft' : Math.round(f / 5) * 5 + ' ft'; };
sv.inch = mm => (Math.max(0, mm) / 25.4).toFixed(mm < 64 ? 1 : 0).replace(/\.0$/, '') + ' in';

// kinds of edge. "curb": surely more than the half inch a chair can roll over. "low": could be a ramp, the survey can't tell.
// "hidden": a parked car was in the way, or the points scatter too much to say.
const kind = (h, e) => h === null || e > 50 ? 'hidden' : (h >= 45 || h - e > 13) ? 'curb' : 'low';
const grid = new Map(), cell = 4, key = (a, b) => a * 4096 + b;

sv.load = async () => {
  const d = await (await fetch('survey.json')).json();
  const s = d.slope; s.gx = dec(s.gx); s.gz = dec(s.gz); sv.slope = s; sv.ll = d.ll;
  for (const id in d.curbs) {
    const c = d.curbs[id], seg = c.p.map(([x, z, nx, nz, h, e]) => ({x, z, nx, nz, h, e, k: kind(h, e), name: c.name, id}));
    sv.curbs.push({id, name: c.name, p: seg});
    for (let i = 0; i + 1 < seg.length; i++) {
      const q = {a: seg[i], b: seg[i + 1]}, k = key(Math.floor(seg[i].x / cell) + 512, Math.floor(seg[i].z / cell) + 512);
      grid.has(k) ? grid.get(k).push(q) : grid.set(k, [q]);
    }
  }
  sv.ok = true;
};
const near = (x, z, r = 1) => { const o = [], a = Math.floor(x / cell) + 512, b = Math.floor(z / cell) + 512; for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) { const g = grid.get(key(a + i, b + j)); if (g) o.push(...g); } return o; };

// does the move from (ax, az) to (bx, bz) cross an edge? Answers the edge and whether you go up or down it.
sv.cross = (ax, az, bx, bz) => {
  for (const {a, b} of near(ax, az)) {
    const rx = bx - ax, rz = bz - az, sx = b.x - a.x, sz = b.z - a.z, den = rx * sz - rz * sx; if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - ax) * sz - (a.z - az) * sx) / den, u = ((a.x - ax) * rz - (a.z - az) * rx) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return {edge: u < .5 ? a : b, up: rx * a.nx + rz * a.nz > 0};
  }
  return null;
};
// closest stretch of the same curb that is low for at least 5 ft, wide enough for the 4 ft clear width
sv.lowNear = c => { const p = sv.curbs.find(q => q.id === c.id).p, i = p.indexOf(c); let b = null; for (let a = 0; a < p.length;) { if (p[a].k !== 'low') { a++; continue; } let e = a; while (e + 1 < p.length && p[e + 1].k === 'low') e++; if (e - a >= 3) { const m = i < a ? a : i > e ? e : i, d = Math.abs(m - i) * .5; if (!b || d < b.d) b = {d, at: p[Math.round((a + e) / 2)]}; } a = e + 1; } return b; };
sv.nearCurb = (x, z) => { let m = null, d = 1e9; for (const {a} of near(x, z, 2)) { const q = Math.hypot(a.x - x, a.z - z); if (q < d) { d = q; m = a; } } return m && {edge: m, d}; };
// slope as rise over run toward east and south, or null where the survey has no clean ground
sv.slopeAt = (x, z) => { const s = sv.slope; if (!s) return null; const i = Math.floor((x - s.x0) / s.c), k = Math.floor((z - s.z0) / s.c); if (i < 0 || k < 0 || i >= s.nx || k >= s.nz) return null; const n = k * s.nx + i; return s.gx[n] === s.none ? null : [s.gx[n] * s.unit, s.gz[n] * s.unit]; };
sv.inside = (x, z) => { const s = sv.slope; return s && x > s.x0 && z > s.z0 && x < s.x0 + s.nx * s.c && z < s.z0 + s.nz * s.c; };
sv.latlon = (x, z) => { const l = sv.ll; return [l.o[1] + x * l.ex[1] + z * l.sz[1], l.o[0] + x * l.ex[0] + z * l.sz[0]].map(v => +v.toFixed(6)); };

// places with a name
sv.places = [
  {id: 'door', name: 'Lupton Building, front door', x: 52.4, z: -88.9},
  {id: 'cross-georgia', name: 'Crosswalk over Georgia Avenue at 10th Street', x: 60.3, z: -122.3},
  {id: 'corner-10-se', name: 'Corner by the Lupton, 10th Street and Georgia Avenue', x: 63.6, z: -115.2},
  {id: 'corner-10-sw', name: 'Corner across from the Lupton, 10th Street and Georgia Avenue', x: 55, z: -121.3},
  {id: 'corner-10-market', name: 'Corner of 10th Street and Market Street, east side', x: 23, z: -130},
  {id: 'park-stage', name: 'Miller Park stage', x: 57.5, z: -147},
  {id: 'tva', name: 'Plaza by TVA\'s offices', x: -3, z: -8},
  {id: 'fed-ramp', name: 'Solomon Federal Building, ramp', x: 78.6, z: -146.4},
  {id: 'corner-georgia-market', name: 'Point where Georgia Avenue meets Market Street', x: 28.5, z: -65},
];
sv.near = (x, z) => { let p = null, d = 1e9; for (const q of sv.places) { const e = Math.hypot(q.x - x, q.z - z); if (e < d) { d = e; p = q; } } return {p, d}; };
sv.where = (x, z) => { const {p, d} = sv.near(x, z); return !p ? '' : d < 5 ? p.name : sv.ft(d) + ' from ' + p.name; };

sv.dir = (dx, dz) => sv.facing(Math.atan2(-dx, -dz));
const DIR = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
sv.facing = yaw => DIR[((Math.round(-yaw / (Math.PI / 4)) % 8) + 8) % 8];
// what the survey reads, with how far off it can be; "sure" only when even the low end is over half an inch
sv.reads = c => 'about ' + sv.inch(c.h) + ', give or take ' + sv.inch(c.e);
sv.sure = c => c.h - c.e > 13;
sv.edgeText = c => c.k === 'hidden' ? 'an edge the survey couldn\'t measure' : c.k === 'curb' ? (sv.sure(c) ? 'a curb, ' : 'a likely curb, ') + sv.reads(c) : 'a low edge, ' + sv.reads(c) + ', so check here';
sv.run = (x, z, yaw) => { const s = sv.slopeAt(x, z); if (!s) return null; const a = Math.sin(yaw), b = Math.cos(yaw); return {along: -s[0] * a - s[1] * b, side: s[0] * b - s[1] * a}; };
sv.pct = v => (Math.abs(v) * 100).toFixed(1).replace(/\.0$/, '') + '%';
// Miller Park's outline. Its rails, racks and tables aren't drawn, so nothing here may call it clear
const PARK = [[17.4,-229],[20.5,-233.2],[24,-234.4],[40,-236.3],[60,-238.8],[80,-240],[90,-239.6],[95.5,-236.5],[97.6,-231],[96.2,-224.5],[88.6,-207.5],[80.8,-190.5],[69.5,-166],[60,-145.2],[56.5,-138],[52,-133.6],[46,-136.2],[38,-139.8],[29,-143.8],[22,-147.2],[18,-150.5],[17.4,-156]];
const PLAZA = [[-14.9,-31.8],[-57.5,-30.1],[-61.6,-28.5],[-63.4,-25.7],[-62.0,15.1],[-58.9,26.3],[-57.9,39.3],[-60.1,52.8],[-59.7,56.0],[13.4,56.0],[11.6,38.2],[8.0,27.8],[6.9,15.9],[6.8,1.9],[9.5,-8.8],[8.7,-20.7],[5.3,-28.5],[2.4,-31.2]]; // TVA's plaza and offices, Market Street to Broad Street
const within = (P, x, z) => { let v = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [a, b] = P[i], [c, d] = P[j]; if ((b > z) !== (d > z) && x < (c - a) * (z - b) / (d - b) + a) v = !v; } return v; };
// places whose steps, rails or planters aren't all drawn: what to say there, or nothing
sv.unchecked = (x, z) => within(PARK, x, z) ? 'This is Miller Park. It hasn\'t been checked for steps, rails or other things in the way.' : within(PLAZA, x, z) ? 'This is the plaza by TVA\'s offices. It hasn\'t been checked for steps, planters or other things in the way.' : (sv.maybe || []).some(p => Math.hypot(p[0] - x, p[1] - z) < 1.6) ? 'The survey shows something low here, but not what it is. It isn\'t drawn, so check here.' : '';
sv.describe = () => {
  const {x, z, yaw} = w.me, r = sv.run(x, z, yaw), c = sv.nearCurb(x, z), o = ['You are ' + (sv.near(x, z).d < 5 ? 'at ' : '') + sv.where(x, z) + ', facing ' + sv.facing(yaw) + '.'];
  o.push(r ? (Math.abs(r.along) < .005 ? 'Flat ahead' : (r.along > 0 ? 'Uphill ' : 'Downhill ') + sv.pct(r.along) + ' ahead') + ', side slope ' + sv.pct(r.side) + '.' : 'No slope was measured here.');
  const u = sv.unchecked(x, z); if (u) o.push(u);
  if (c && c.d < 12) { const a = Math.atan2(-(c.edge.x - x), -(c.edge.z - z)) - yaw, t = Math.atan2(Math.sin(a), Math.cos(a)); o.push('Closest edge: ' + sv.edgeText(c.edge) + ', ' + sv.ft(c.d) + (Math.abs(t) < .8 ? ' ahead.' : Math.abs(t) > 2.35 ? ' behind you.' : t > 0 ? ' to your left.' : ' to your right.')); }
  return o.join(' ');
};
// one bottom panel at a time; wheelchair view's own panel comes back when the others close
w.panel = n => { for (const i of ['aim', 'hud', 'cane']) { const e = document.getElementById(i); if (e) e.hidden = i !== (n || w.panelBase); } lift(); };
// keep the thumb stick above the open panel
const lift = () => { const p = document.querySelector('.panel:not([hidden])'); document.documentElement.style.setProperty('--lift', (p ? p.offsetHeight + 28 : 32) + 'px'); document.getElementById('stick').style.visibility = w.busy ? 'hidden' : ''; };
addEventListener('resize', lift); w.lift = lift;
w.sr = s => { document.getElementById('sr').textContent = s; };
w.tell = (s, ms = 5000) => w.say(s, ms);
addEventListener('keydown', e => { if (e.code === 'KeyR' && w.keyFor?.(e)) w.tell(sv.describe(), 12000); });
sv.wait = sv.load().catch(e => console.error('survey', e));
}
