// One clock and one sun for the whole page. The clock holds a moment in Chattanooga; the sun stands where it truly stands then.
// Place of the sun: the low-precision formulas of the Astronomical Almanac, the ones behind NOAA's solar calculator, good to about a hundredth of a degree in these years.
{
const w = window.walk, T = w.T, D = Math.PI / 180, LAT = 35.0452, LON = -85.3078, TURN = (LON + 87) * Math.sin(LAT * D); // the map's north leans this much from true north here
const zone = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'});
const local = t => { const o = {}; for (const p of zone.formatToParts(t)) o[p.type] = +p.value; return o; };
// the moment a wall clock in Chattanooga shows this, winter and summer time included
const at = (y, m, d, h) => { const want = Date.UTC(y, m - 1, d) + h * 36e5; let t = want + 5 * 36e5; for (let i = 0; i < 2; i++) { const o = local(t); t += want - Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second); } return t; };
function place(t) { // height over the horizon as seen, and compass direction, in degrees
  const j = t / 864e5 - 10957.5, c = j / 36525, L = 280.46646 + c * (36000.76983 + c * .0003032), M = (357.52911 + c * (35999.05029 - .0001537 * c)) * D, C = Math.sin(M) * (1.914602 - c * .004817) + Math.sin(2 * M) * .019993 + Math.sin(3 * M) * .000289, om = (125.04 - 1934.136 * c) * D;
  const l = (L + C - .00569 - .00478 * Math.sin(om)) * D, e = (23.4392911 - c * .0130042 + .00256 * Math.cos(om)) * D, dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), h = (280.46061837 + 360.98564736629 * j + LON) * D - ra, p = LAT * D;
  let el = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h)) / D; const az = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(h)) / D;
  if (el > -1) el += 1.02 / Math.tan((el + 10.3 / (el + 5.11)) * D) / 60; return {el, az: (az + 360) % 360};
}
// the moon, by the Almanac's short formulas: good to about a third of a degree. Its height, direction and how much of it is lit
function moonAt(t) {
  const j = t / 864e5 - 10957.5, c = j / 36525, S = (a, b) => Math.sin((a + b * c) * D), P = LAT * D, l = (218.32 + 481267.881 * c + 6.29 * S(135, 477198.87) - 1.27 * S(259.3, -413335.36) + .66 * S(235.7, 890534.22) + .21 * S(269.9, 954397.74) - .19 * S(357.5, 35999.05) - .11 * S(186.5, 966404.03)) * D, b = (5.13 * S(93.3, 483202.02) + .28 * S(228.2, 960400.89) - .28 * S(318.3, 6003.15) - .17 * S(217.6, -407332.21)) * D;
  const X = Math.cos(b) * Math.cos(l), Y = .9175 * Math.cos(b) * Math.sin(l) - .3978 * Math.sin(b), Z = .3978 * Math.cos(b) * Math.sin(l) + .9175 * Math.sin(b), dec = Math.asin(Z), h = (280.46061837 + 360.98564736629 * j + LON) * D - Math.atan2(Y, X), el = Math.asin(Math.sin(P) * Z + Math.cos(P) * Math.cos(dec) * Math.cos(h)) / D, az = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(P) - Math.sin(P) * Math.cos(h)) / D;
  const sl = (280.46646 + 36000.76983 * c + 1.914602 * Math.sin((357.52911 + 35999.05029 * c) * D)) * D; return {el: el - .95 * Math.cos(el * D), az: (az + 360) % 360, lit: (1 - Math.cos(b) * Math.cos(l - sl)) / 2};
}
const heard = new Set();
const K = w.clock = {t: Date.now(), at, local, place, moonAt, live: true, on: f => { heard.add(f); f(K); return f; }, p: performance.now(), tick: false, now: () => K.live ? Date.now() : K.t + performance.now() - K.p, // time runs on from where it was set, at its own pace
  set(t, live = false) { K.t = t; K.p = performance.now(); K.live = live; for (const f of heard) f(K); },
  say: (t = K.t) => new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'}).format(t)};
// the page opens on the real moment in Chattanooga and keeps up with it. The sun moves on once a minute, and at once when someone comes back to the tab
const tick = () => { if (document.visibilityState !== 'visible') return; const t = K.now(); K.tick = true; K.set(t, K.live); K.tick = false; }; setInterval(tick, 6e4); document.addEventListener('visibilitychange', tick); addEventListener('pageshow', e => { if (e.persisted) tick(); });

// ---- light. Key: the sun, through as much air as its height gives it. Fill: the sky itself, blue where the sun isn't, and what the street throws back.
const mix = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t)), ease = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const air = el => 1 / (Math.sin(Math.max(el, -.5) * D) + .50572 * Math.pow(Math.max(el, -.5) + 6.07995, -1.6364)); // Kasten and Young, 1989
// what a clear winter sky with a little haze lets through, for red, green and blue light: air itself, fine dust, ozone
const THIN = [.052 + .055 + .010, .100 + .066 + .021, .215 + .082 + .003], through = el => { const m = air(el); return THIN.map(k => Math.exp(-k * m)); };
const noon = through(50);
const dusk = el => ease(el, -11, -2) * (1 - ease(el, -2, 3)), lens = new T.Vector3(); let last = null; const NIGHT = K.after = {sky: .55, open: 1.62, moon: .2}; // after dark the camera opens up, as an eye does. The glow of the night sky over a city is a guess, set by eye so the way can be seen where no lamp is proven
K.light = el => { // in the page's own units: 50 degrees up is a full sun
  const g = through(el), up = ease(el, -.6, 2.5), top = Math.max(...g), k = g[1] / noon[1];
  return {el, sun: 3.35 * Math.pow(k, .8) * up, color: g.map(v => v / top), sky: mix(.30, 1, ease(el, -9, 13)) * mix(NIGHT.sky, 1, ease(el, -12, -1)), open: mix(1.75, 1, ease(el, 1, 24)) * mix(NIGHT.open, 1, ease(el, -11, -1.5)) * (1 + .32 * dusk(el)), dusk: dusk(el), night: 1 - ease(el, -9, -4), lamps: 1 - ease(el, -3.2, -1.6), warm: 1 - ease(el, 4, 30), low: 1 - ease(el, -1, 12)};
};
K.dir = (q = place(K.t)) => { const a = (q.az - TURN) * D, e = q.el * D; return new T.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); };
const s = w.sun, hemi = w.S.children.find(o => o.isHemisphereLight), FAR = 420;
Object.assign(s.shadow.camera, {left: -140, right: 140, top: 140, bottom: -140, near: 20, far: 900}); s.shadow.camera.updateProjectionMatrix(); s.shadow.normalBias = .09; s.shadow.bias = -.00035; w.R.shadowMap.autoUpdate = false;
// the open sky as a light of its own: high over the side away from the sun, wide and soft. Its shadow is the soft dark under ledges, in door frames and at the foot of a wall
const sky2 = K.fill = new s.constructor('#ffffff', 1); sky2.castShadow = !w.touch; // a phone goes by the open sky map alone, to stay quick
 { const m = w.touch ? 1024 : 2048; sky2.shadow.mapSize.set(m, m); }; Object.assign(sky2.shadow.camera, {left: -110, right: 110, top: 110, bottom: -110, near: 20, far: 700}); sky2.shadow.camera.updateProjectionMatrix(); sky2.shadow.normalBias = w.touch ? .2 : .11; sky2.shadow.bias = -.0005; w.S.add(sky2, sky2.target);
// where the shaded fronts face: the four ways the downtown blocks face, each counted by how far it is turned from the sun
const FACE = [[-.917, -.4], [.917, .4], [.4, -.917], [-.4, .917]], away = d => { const h = Math.hypot(d.x, d.z) || 1; let x = 0, z = 0; for (const [a, b] of FACE) { const k = 1 - ease((a * d.x + b * d.z) / h, -.1, .35); x += a * k; z += b * k; } const n = Math.hypot(x, z) || 1; return [x / n, z / n]; };
// the light stands on the sun's line, over the place the shadows are drawn round
K.aim = (x, y, z) => { const d = last?.dir; if (!d) return; s.target.position.set(x, y, z); s.position.set(x, y, z).addScaledVector(d, FAR); s.target.updateMatrixWorld(); s.updateMatrixWorld(); const [fx, fz] = away(d), a = G.tilt; sky2.target.position.set(x, y, z); sky2.position.set(x + fx * Math.sin(a) * 330, y + Math.cos(a) * 330, z + fz * Math.sin(a) * 330); sky2.target.updateMatrixWorld(); sky2.updateMatrixWorld(); w.R.shadowMap.needsUpdate = true; };
const GLOW = [.86, .90, 1]; // blue at twilight, closer to gray once it's dark: a city's own light on the haze
const G = K.grade = {sun: 1.28, sky: 1.5, hemi: .55, side: 1.5, fill: 3.4, tilt: .5};
function shine() {
  const q = place(K.t), d = K.dir(q), l = K.light(q.el); last = {...q, dir: d, light: l}; K.sun = last;
  // once the sun is down, the moon has its place, when it's up: the same light, faint and cool, and its shadows are true
  const m = K.moon = moonAt(K.t); m.dir = K.dir(m); m.up = l.night * ease(m.el, 1, 12) * Math.pow(m.lit, 1.2); if (l.night > 0 && m.up > 0) { d.copy(m.dir); s.color.setRGB(.70, .82, 1); s.intensity = NIGHT.moon * m.up; } else {
  s.color.setRGB(...l.color); s.intensity = l.sun * G.sun; } const t = s.target.position; K.aim(t.x, t.y, t.z);
  w.skyset?.(last); if (hemi) { // what comes back off the sunlit fronts across the street and off the pavement: it reaches a wall from the side away from the sun, so ledges and door frames keep their shape in the shade
    const [fx, fz] = away(d), y = Math.max(0, d.y), k = l.color.map((c, i) => mix(c, mix([.70, .82, 1][i], GLOW[i], l.night), 1 - ease(q.el, -3.5, 3.5))), low = Math.max(0, 1 - y); hemi.position.set(fx * G.side * low, 1, fz * G.side * low).normalize(); hemi.color.setRGB(...k.map((c, i) => [1, .945, .86][i] * (.55 + .45 * c))); hemi.groundColor.setRGB(...k.map((c, i) => [.40, .375, .345][i] * c)); hemi.intensity = G.hemi * (.22 * l.sky + 1.1 * l.sky * Math.sqrt(y)); }
  sky2.color.setRGB(...l.color.map((c, i) => mix([.93, .97, 1][i] * (.6 + .4 * c), mix([.66, .79, 1][i], GLOW[i], l.night), 1 - ease(q.el, -3.5, 3.5)))); sky2.intensity = G.fill * l.sky;
  w.R.toneMappingExposure = l.open; // the camera's opening for this hour: it moves with the clock only, never while you walk
  w.S.environmentIntensity = G.sky * l.sky; w.redraw();
}
K.on(shine); w.sunny = shine;
}
// how much of the open sky each spot sees: measured from the heights of what is drawn, one dot a metre. It dims the sky's light at the foot of a wall and in a narrow court, at any hour
{ const w = window.walk, T = w.T, B = {x: -624, z: -1836, w: 1792, h: 2816, lo: -47, hi: 31}, tex = () => { const t = new T.CanvasTexture(Object.assign(document.createElement('canvas'), {width: 1, height: 1})); t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = T.LinearFilter ?? 1006; return t; };
  const U = w.openSky = {openMap: {value: tex()}, openLow: {value: tex()}, openBox: {value: {x: B.x, y: B.z, z: B.w, w: B.h, isVector4: true}}, openY: {value: new T.Vector3(B.lo, B.hi - B.lo, 0)}, lampN: {value: 0}, lampAt: {value: new Float32Array(64)}, lampHow: {value: new Float32Array(64)}, busN: {value: 0}, busAt: {value: new Float32Array(16)}, busBox: {value: new Float32Array(12)}, sunWay: {value: new T.Vector3(0, 1, 0)}};
  w.clock.on(() => U.sunWay.value.copy(w.clock.sun.dir));
  w.lit = h => { Object.assign(h.uniforms, U); }; Object.getPrototypeOf(T.MeshStandardMaterial.prototype).onBeforeCompile = w.lit;
  // a tree's leaf stands on a laser point as a flat card. The same spray of nine leaves is cut out of every card, by rule; far away the card is drawn whole and a little smaller
  w.leafy = m => { m.alphaToCoverage = true; m.onBeforeCompile = h => { w.lit(h);
    h.vertexShader = h.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vCard;').replace('#include <begin_vertex>', '#include <begin_vertex>\n{ int k = gl_VertexID & 3; vec2 c = k == 0 ? vec2(-1., 0.) : k == 1 ? vec2(0., -1.) : k == 2 ? vec2(1., 0.) : vec2(0., 1.); vCard = vec2(c.x + c.y, c.x - c.y); }');
    h.fragmentShader = h.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vCard;
float leafAt(vec2 p, vec2 c, vec2 d){ p -= c; float u = dot(p, d) / .37, v = abs(d.x * p.y - d.y * p.x) / .24; return 1. - u * u - v; }
float spray(vec2 p){ p.x = abs(p.x); float a = max(leafAt(p, vec2(0., .62), vec2(0., 1.)), leafAt(p, vec2(0., .02), vec2(0., 1.))); a = max(a, leafAt(p, vec2(.44, .46), vec2(.76, .65))); a = max(a, leafAt(p, vec2(.55, -.06), vec2(.97, .24))); a = max(a, leafAt(p, vec2(.44, -.56), vec2(.87, -.49))); return max(a, leafAt(p, vec2(0., -.56), vec2(0., 1.))); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{ float w1 = fwidth(vCard.x) + fwidth(vCard.y), far = smoothstep(.4, .9, w1), e = spray(vCard), a = clamp(e / max(fwidth(e), 1e-4) + .5, 0., 1.), b = step(max(abs(vCard.x), abs(vCard.y)), .84); a = mix(a, b, far); if (a < .06) discard; diffuseColor.a = a; diffuseColor.rgb *= mix(.82 + .3 * clamp(e, 0., 1.), 1., far); }`); }; };
  const get = f => new Promise((y, n) => { const i = new Image(); i.onload = () => y(i); i.onerror = n; i.src = f; });
  w.openReady = Promise.all([get('open.webp'), get('openy.webp')]).then(([a, b]) => { U.openMap.value.image = a; U.openLow.value.image = b; U.openMap.value.needsUpdate = U.openLow.value.needsUpdate = true; U.openY.value.z = 1; w.redraw(); }).catch(() => 0); }
