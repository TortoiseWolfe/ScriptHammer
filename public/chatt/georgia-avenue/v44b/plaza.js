// Miller Plaza, M.L. King Boulevard and the north of Miller Park, and the raised walk in front of the Chatt Foundation: feet and wheels follow the drawn steps, ramps, seat rows and stage. plaza.json and chatt.json hold a height every quarter metre, and what stops you.
{
const w = window.walk, C = w.city; let G = null, lev = NaN; const GS = []; // G: the grid the last cell was found in
const cell = (x, z) => { for (const g of GS) { G = g; const n = at(x, z); if (n >= 0) return n; } return -1; };
const at = (x, z) => { const i = Math.floor((x - G.x0) / G.c), k = Math.floor((z - G.z0) / G.c); if (i < 0 || k < 0 || i >= G.nx || k >= G.nz) return -1; const n = k * G.nx + i; return G.h[n] === -32768 ? -1 : n; };
const stops = n => G.s[Math.floor(n / G.nx) * G.row + (n % G.nx >> 3)] >> (n % G.nx & 7) & 1;
const land = C.land, open = C.open, stand = C.stand, lost = C.lost;
C.stand = h => { lev = h; stand(h); }; C.lost = () => { lev = NaN; lost(); };
C.land = (x, z) => { const n = cell(x, z); return n < 0 ? land(x, z) : G.h[n] / 100; };
C.open = (x, z) => { const n = cell(x, z); if (n < 0) return open(x, z); if (stops(n) || !G.own && C.solid(x, z)) return false; const d = G.h[n] / 100 - lev, chair = w.chair?.on(); return !(d === d) || (chair ? d < .07 && d > -.1 : d < .45 && d > -.9); };
C.wait = Promise.all([C.wait, ...['plaza.json', 'chatt.json'].map(f => fetch(f).then(r => r.json()).then(async j => { const s = atob(j.data), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const b = await w.puff(u), n = j.nx * j.nz, d = new DataView(b.buffer, b.byteOffset, n * 2), h = new Int16Array(n); for (let k = 0, q = 0; k < j.nz; k++) for (let i = 0, a = 0; i < j.nx; i++, q++) h[q] = a = (a + d.getInt16(q * 2, true)) << 16 >> 16; GS.push({...j, h, s: b.subarray(n * 2), row: Math.ceil(j.nx / 8)}); w.redraw(); }).catch(e => console.error(f, e)))]);
// the corner map names the plaza, not the closest street
const name = C.street, TH = Math.atan2(-3.12, 73.68), inside = (x, z) => { const u = x - 74.2, v = z + 304, a = u * Math.cos(TH) + v * Math.sin(TH), b = v * Math.cos(TH) - u * Math.sin(TH); return a > -46 && a < 17.5 && b > -6 && b < 38.5; };
C.street = (x, z) => inside(x, z) ? 'Miller Plaza' : name(x, z);
// gone there before it has loaded: its own pieces come first
const NEED = ['street-plaza-ground.json', 'street-miller-plaza.json', 'street-plaza-trees.json']; let here = false;
document.getElementById('b-plaza').addEventListener('click', async () => { if (here) return; const t = setTimeout(() => w.say('Loading Miller Plaza', 6000), 300); try { for (const f of NEED) await w.more(f, true); here = true; } catch { } clearTimeout(t); w.redraw(); });
}
