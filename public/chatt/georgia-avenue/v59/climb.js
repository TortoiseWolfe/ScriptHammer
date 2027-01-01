// Steps, porches and ramps of the drawn landmarks under your feet. Every size is the model's own (cth, mem, hu build.py). A wheelchair can take the ramps, not the steps.
{
const w = window.walk, C = w.city; let lev = NaN;
// o: where the building's own measure starts, a: its angle. Parts: [along from, to, out from, out to, height at the first, height at the second, 's' for steps, 'r' ramp, 'f' floor, 'g' the ground just before the first step, 't' steps that go down along the front's own direction]
// stop: [along from, to, out from, out to] of rails, piers and lamps standing on them. ring: a half-round porch
const L = [
  {name: 'County Courthouse', o: [228.3, -613.5], a: -2.6, parts: [[-3.4, 4.1, -.75, 3.6, 15.15, 15.15, 'f'], [-3.4, 4.1, 3.6, 7.2, 15.15, 13.7, 's'], [-3.4, 4.1, 7.2, 8.6, 13.7, 13.7, 'g'],
    ...[1, -1].flatMap(e => { const A = (p, q) => e > 0 ? [23.95 + p, 23.95 + q] : [-22.95 - q, -22.95 - p]; return [[...A(.2, 5.65), -14.95, -10.71, 16.1, 16.1, 'f'], [...A(2.85, 5.65), -10.71, -6.6, 16.1, 13.8, 's'], [...A(2.85, 5.65), -19.05, -14.95, 13.8, 16.1, 's'], [...A(2.85, 5.65), -6.6, -4.8, 13.8, 13.85, 'g'], [...A(2.85, 5.65), -21, -19.05, 13.8, 13.8, 'g']]; })],
   stop: [1, -1].flatMap(e => { const A = (p, q) => e > 0 ? [23.95 + p, 23.95 + q] : [-22.95 - q, -22.95 - p]; return [[...A(5.65, 6), -19.4, -6.3], [...A(2.55, 2.85), -10.6, -6.3], [...A(2.55, 2.85), -19.4, -15.05], [...A(0, 2.6), -10.9, -10.6], [...A(0, 2.6), -15.05, -14.75]]; })},
  {name: 'Memorial Auditorium', o: [330, -458.5], a: 23.4, parts: [[-14.5, 13.2, -.2, 3.8, 13.95, 13.95, 'f'], ...[0, 1, 2, 3, 4].map(i => [-13.11 + 5.27 * i, -9.28 + 5.27 * i, 3.8, 6.3, 13.95, 12.45 + .16 * i, 's']), ...[0, 1, 2, 3, 4].map(i => [-13.11 + 5.27 * i, -9.28 + 5.27 * i, 6.3, 9.6, 12.45 + .15 * i, 12.45 + .15 * i, 'g']),
    [23.3, 26.1, -57.9, -50.9, 14, 14, 'f'], [23.3, 26.1, -50.9, -46.1, 14, 11.35, 's'], [23.3, 26.1, -64.3, -57.9, 10.5, 14, 's'], [23.5, 25.7, -46.1, -42.5, 11.35, 11.5, 'g'], [23.5, 25.7, -68, -64.3, 10.2, 10.5, 'g'], [-33.5, -27.2, -37.4, -14, 13.75, 11.6, 'r']],
   stop: [[25.75, 26.2, -65, -46], [-33.8, -33.4, -38, -14], [-27.3, -26.9, -38, -14], ...[0, 1, 2, 3, 4, 5].map(i => [-14.6 + 5.27 * i, -13.06 + 5.27 * i, 3.6, 6.3])]},
  {name: 'Hunter Museum', o: [283, -1355], a: 32.25, parts: [[-2.5, 3.6, 16.75, 18.6, 20.1, 20, 'g']], ring: {at: [.55, 9.75], t: 9.35, r: [7.05, 5.3], y: [20.05, 21.25], post: .62, posts: [-54, -19.3, 19.3, 54].map(q => [.55 + 4.1 * Math.sin(q * Math.PI / 180), 9.75 + 4.1 * Math.cos(q * Math.PI / 180)])}},
  {name: 'Public library', o: [-120, -82], a: -2.5, parts: [[8.4, 18.56, -11.78, -5.4, -2.05, -2.05, 'f'], [18.56, 20.36, -11.78, -5.4, -2.05, -3.02, 't'], [20.36, 26.5, -11.78, -5.4, -3.02, -3.05, 'g']], stop: [[19, 24.1, -12.5, -11.78]]},
  {name: 'Bessie Smith Cultural Center', o: [267, -111], a: 23.8, parts: [...[[-11, -6.5, .83], [5.4, 10, .6], [22, 25, .34]].flatMap(([p, q, y]) => [[p, q, -15.2, -12.6, y, 1.98, 's'], [p, q, -17, -15.2, y, y, 'g']]), [-30.8, 27.9, -15.2, -7.4, 1.98, 1.98, 'f'], [-6.4, 5.3, -18.6, -15.2, 1.98, 1.98, 'f']],
   stop: [[-23, -11.1, -15.4, -14.8], [-6.6, -3.9, -15.4, -14.8], [3.2, 5.5, -15.4, -14.8], [9.9, 22.2, -15.4, -14.8], [-11.2, -10.95, -15.3, -12.7], [-6.5, -6.3, -15.3, -12.7], ...[-22.4, -16.9, -11.4, -5.9, 5.1, 10.6, 16.1, 21.6].map(s => [s - .1, s + .1, -14.7, -14.5])]},
];
for (const b of L) { const r = b.a * Math.PI / 180; b.c = Math.cos(r); b.s = Math.sin(r); b.on = (x, z) => { const p = x - b.o[0], q = z - b.o[1]; return [p * b.c + q * b.s, q * b.c - p * b.s]; }; }
let hit = null;
const find = (x, z) => { for (const b of L) { if (Math.abs(x - b.o[0]) > 90 || Math.abs(z - b.o[1]) > 90) continue; const [s, t] = b.on(x, z); for (const p of b.parts) if (s > p[0] && s < p[1] && t > p[2] && t < p[3]) return hit = [b, p, s, t]; const g = b.ring; if (g && t > g.t) { const d = Math.hypot(s - g.at[0], t - g.at[1]); if (d < g.r[0]) return hit = [b, [0, 0, 0, 0, 0, 0, d < g.r[1] ? 'f' : 's'], s, t, d < g.r[1] ? g.y[1] : g.y[1] + (g.y[0] - g.y[1]) * (d - g.r[1]) / (g.r[0] - g.r[1])]; } } return hit = null; };
const deck0 = C.deck, post0 = C.post, why0 = C.why, stand = C.stand, lost = C.lost;
const chair = () => w.chair?.on();
C.deck = (x, z) => { const f = find(x, z); if (!f || chair() && !/r|g/.test(f[1][6])) return deck0?.(x, z); if (f[4] !== undefined) return f[4]; const [, p, , t] = f; if (p[6] === 'g') { const g = C.level(x, z); if (g === g && Math.abs(g - p[4]) < .3) return g; } return p[4] + (p[5] - p[4]) * (p[6] === 't' ? (f[2] - p[0]) / (p[1] - p[0]) : (t - p[2]) / (p[3] - p[2])); };
C.firm = (x, z) => !!find(x, z);
C.post = (x, z) => { const f = find(x, z); if (!f || chair() && !/r|g/.test(f[1][6])) return post0?.(x, z) || false; const b = f[0], s = f[2], t = f[3], e = .22; if (b.ring?.posts.some(([a, c]) => Math.hypot(a - s, c - t) < b.ring.post)) return true; return b.stop?.some(q => s > q[0] - e && s < q[1] + e && t > q[2] - e && t < q[3] + e) || false; };
C.stand = h => { lev = h; stand(h); }; C.lost = () => { lev = NaN; lost(); };
C.why = (x, z) => { const f = find(x, z); return f && chair() && !/r|g/.test(f[1][6]) ? 'Steps. A chair can\'t go up here.' : why0(x, z); };
}
