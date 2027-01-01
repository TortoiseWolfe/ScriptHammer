// The sky: a soft afternoon with clouds, a sun where the page's light comes from, and the real ridges round town.
// The clouds are worked out once, into a picture, so they cost nothing while you walk. ridges.js holds the land's measured outline.
{
const w = window.walk, T = w.T, HAZE = w.HAZE, small = w.small;
const dir = w.sun.position.clone().sub(w.sun.target.position).normalize();
const W = small ? 2048 : 3072, H = W / 4; // all the way round, and from just under the horizon to straight up
const shade = new T.ShaderMaterial({depthTest: false, depthWrite: false, fog: false, toneMapped: false, uniforms: {sun: {value: dir}, haze: {value: HAZE}, zen: {value: new T.Color().setRGB(.075, .19, .42)}, glow: {value: new T.Color().setRGB(1, .86, .62)}, top: {value: new T.Color().setRGB(.97, .955, .93)}, base: {value: new T.Color().setRGB(.50, .545, .61)}, warm: {value: 0}, lit: {value: 1}, disc: {value: 1}, moonlit: {value: 0}, moon: {value: new T.Vector3(0, 1, 0)}}, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: `varying vec2 u;uniform vec3 sun,haze,zen,glow,top,base;uniform float warm,lit,disc,moonlit;uniform vec3 moon;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float cloud(vec2 p){vec2 q=p+vec2(fb(p*.7+3.1),fb(p*.7+9.7))*.9;float big=fb(p*.32+21.);return smoothstep(.50,.80,fb(q*1.15+4.)*.72+big*.42);}
void main(){float el=(u.y*1.02-.02)*1.5708,az=u.x*6.2831853;vec3 d=vec3(sin(az)*cos(el),sin(el),-cos(az)*cos(el));float y=max(d.y,0.);
vec3 c=mix(haze,zen,pow(y,.52));c=mix(c,haze*1.03,exp(-y*9.)*.55);float to=dot(normalize(d.xz+1e-5),normalize(sun.xz))*.5+.5;c=mix(c,glow*lit,warm*(pow(to,2.5)*.62*exp(-y*4.5)+.10*exp(-y*7.)));
float s=max(dot(d,sun),0.);c+=glow*lit*(pow(s,6.)*.07+pow(s,48.)*.16+pow(s,420.)*.5);c=mix(c,mix(vec3(1.6,1.52,1.35),glow*1.7,warm)*lit,smoothstep(.99985,.99994,s)*disc);
if(moonlit>0.){float m=max(dot(d,moon),0.);c+=vec3(.55,.66,.85)*moonlit*(pow(m,900.)*.10+pow(m,60.)*.018);c=mix(c,vec3(.80,.84,.88)*moonlit*1.15,smoothstep(.999955,.999972,m));}
if(d.y>.012){vec2 p=d.xz/(d.y+.10)*1.05;float k=cloud(p);if(k>.003){vec2 t=normalize(sun.xz)*.16;float th=cloud(p+t)*.6+cloud(p+t*2.2)*.4;float li=exp(-th*1.5);vec3 cc=mix(base,top,clamp(li*.95+.12*(1.-k),0.,1.));cc+=glow*lit*pow(s,14.)*.25*(1.-k*.6);
float fade=smoothstep(.012,.17,d.y);cc=mix(mix(haze,vec3(1)*lit,.18),cc,fade);c=mix(c,cc,k*.92*smoothstep(.012,.10,d.y));}}
c+=(h(gl_FragCoord.xy)-.5)/200.;gl_FragColor=vec4(c,1.);
#include <colorspace_fragment>
}`});
// drawn as a picture that already holds screen colors
const pm = new T.PMREMGenerator(w.R), kept = pm.fromScene(new T.Scene()), Target = kept.constructor; kept.dispose(); pm.dispose(); // this page's small three.js has the class, but not its name
const rt = new Target(W, H, {depthBuffer: false, generateMipmaps: false, minFilter: 1006, magFilter: 1006, wrapS: 1000});
shade.fragmentShader = shade.fragmentShader.replace('#include <colorspace_fragment>', 'gl_FragColor.rgb=mix(gl_FragColor.rgb*12.92,1.055*pow(max(gl_FragColor.rgb,vec3(0)),vec3(1./2.4))-.055,step(.0031308,gl_FragColor.rgb));');
const bake = () => { const s = new T.Scene(), f = new T.BufferGeometry(), q = new T.Mesh(f, shade); f.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); f.setAttribute('uv', new T.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2)); q.frustumCulled = false; s.add(q); const old = w.R.getRenderTarget(); w.R.setRenderTarget(rt); w.R.render(s, new T.PerspectiveCamera()); w.R.setRenderTarget(old); f.dispose(); };
// what the walls and the glass see: this same sky above, and below it the lit street
const envScene = new T.Scene(), ground = {value: new T.Color(.2, .2, .19)}, walls = {value: new T.Color(.3, .27, .22)}, shaded = {value: new T.Color(.07, .075, .085)}, envMat = new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: {map: {value: rt.texture}, ground, sun: {value: dir}, lit: walls, dim: shaded}, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 p;uniform sampler2D map;uniform vec3 ground,sun,lit,dim;void main(){vec3 d=normalize(p);float a=atan(d.x,-d.z)/6.2831853;vec3 c=texture2D(map,vec2(fract(a),clamp((asin(clamp(d.y,-1.,1.))/1.5708+.02)/1.02,.001,.999))).rgb;c=pow(c,vec3(2.2));c=mix(c,vec3(dot(c,vec3(.3,.55,.15)))*vec3(1.03,1.,.96),.66);c=min(c,vec3(1.1));float to=dot(normalize(d.xz+1e-5),normalize(sun.xz));c=mix(c,mix(lit,dim,smoothstep(-.75,.35,to)),.72*(1.-smoothstep(.22,.52,d.y)));gl_FragColor=vec4(mix(ground,c,smoothstep(-.03,.03,d.y)),1.);}'});
envScene.add(new T.Mesh(new T.SphereGeometry(50, 32, 24), envMat)); let env = null; const flat = w.S.environment, HZ0 = HAZE.clone();
const reflect = () => { const g = new T.PMREMGenerator(w.R), r = g.fromScene(envScene, .008); w.S.environment = r.texture; env?.dispose(); env = r; g.dispose(); };
const C3 = (o, a, b, t) => o.setRGB(...a.map((v, i) => v + (b[i] - v) * t));
// the sky for one place of the sun: blue and high at noon, paler and gold toward the sun as it sinks
w.skyset = q => {
  const l = q.light, dn = l.night, bl = Math.max(l.dusk, dn), W = l.warm * (1 - dn), u = shade.uniforms; dir.copy(q.dir); if (dir.y < .012) { dir.y = .012; dir.normalize(); } u.warm.value = W * (1 - .45 * l.dusk); u.lit.value = l.sky; u.disc.value = q.el > -.9 ? 1 : 0; const M = w.clock.moon; u.moonlit.value = M && M.el > 0 ? dn * Math.min(1, M.el / 6) * Math.pow(M.lit, .4) : 0; if (M) u.moon.value.copy(M.dir);
  C3(HAZE, [.545, .625, .708], [.60, .56, .53], W * .75); C3(HAZE, [HAZE.r, HAZE.g, HAZE.b], [.44, .52, .72], l.dusk * .8); C3(HAZE, [HAZE.r, HAZE.g, HAZE.b], [.50, .53, .60], dn).multiplyScalar(l.sky); C3(u.zen.value, [.070, .185, .43], [.075, .155, .34], W); C3(u.zen.value, u.zen.value.toArray(), [.055, .135, .40], bl).multiplyScalar(l.sky); C3(u.glow.value, [1, .86, .62], [1, .62, .30], W); C3(u.top.value, [.97, .955, .93], [1, .80, .60], W * .8).multiplyScalar(l.sky); C3(u.base.value, [.50, .545, .61], [.42, .40, .47], W).multiplyScalar(l.sky);
  const k = Math.max(0, q.dir.y) * l.sun * .30; ground.value.setRGB(...l.color.map((c, i) => .20 * (c * k + [.42, .5, .62][i] * l.sky) + [.030, .025, .019][i] * dn));
  // what stands round a street: fronts in the sun on the side away from it, fronts in shade toward it. They fill the shade with warm light from one side, as they do in town
  walls.value.setRGB(...l.color.map((c, i) => [.40, .365, .315][i] * c * l.sun * .30 + [.05, .055, .065][i] * l.sky)); shaded.value.setRGB(.085 * l.sky, .09 * l.sky, .10 * l.sky);
  w.S.fog.color.copy(HAZE); for (const m of w.ridges?.children || []) m.material.color.setRGB(HAZE.r / HZ0.r, HAZE.g / HZ0.g, HAZE.b / HZ0.b); bake(); reflect();
};
bake(); w.cv.addEventListener('webglcontextrestored', () => setTimeout(() => { bake(); reflect(); w.redraw(); }));
w.sky.material = new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: {map: {value: rt.texture}, under: ground}, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 p;uniform sampler2D map;uniform vec3 under;void main(){vec3 d=normalize(p);float a=atan(d.x,-d.z)/6.2831853;gl_FragColor=vec4(textureGrad(map,vec2(fract(a),clamp((asin(clamp(d.y,-1.,1.))/1.5708+.02)/1.02,.001,.999)),vec2(0),vec2(0)).rgb,1.);gl_FragColor.rgb=mix(gl_FragColor.rgb,pow(under*.8,vec3(.4545)),smoothstep(.10,.17,-d.y));}'});
w.sky.renderOrder = -20;

// the ridges, far to near. Each point sits in its real direction, at its real height above the horizon, paler the farther it is
const R = window.RIDGES, bin = (s, A) => new A(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer), up = bin(R.data, Int16Array), far = bin(R.far, Uint8Array), N = 360 / R.step, near = new T.Color('#46584a'), blue = new T.Color('#a3b7ca');
w.ridges = new T.Group();
for (let b = R.bands.length - 1; b >= 0; b--) {
  const pos = [], col = [], idx = [], c = new T.Color(), low = new T.Color();
  for (let i = 0; i <= N; i++) { const k = b * N + i % N, z = i * R.step * Math.PI / 180, top = up[k] / 500 * Math.PI / 180, d = far[k] * 200; c.copy(near).lerp(blue, 1 - Math.exp(-d / 8500)); low.copy(c).lerp(HAZE, .35);
    for (const [e, q] of [[top, c], [Math.min(top, 0) - .006, low], [-.045, HAZE]]) { pos.push(Math.sin(z) * Math.cos(e) * 1900, Math.sin(e) * 1900, -Math.cos(z) * Math.cos(e) * 1900); col.push(q.r, q.g, q.b); }
    if (i < N) for (const r of [0, 1]) { const a = i * 3 + r; idx.push(a, a + 1, a + 4, a, a + 4, a + 3); } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('color', new T.BufferAttribute(new Float32Array(col), 3)); g.setIndex(idx);
  const m = new T.Mesh(g, new T.MeshBasicMaterial({vertexColors: true, side: T.DoubleSide, depthWrite: false, fog: false, toneMapped: false})); m.frustumCulled = false; m.renderOrder = -10 - b; w.ridges.add(m);
}
w.sky.add(w.ridges); w.sunny?.(); w.redraw();
}
