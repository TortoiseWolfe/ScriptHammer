// The sky: a soft afternoon with clouds, a sun where the page's light comes from, and the real ridges round town.
// The clouds are worked out once, into a picture, so they cost nothing while you walk. ridges.js holds the land's measured outline.
{
const w = window.walk, T = w.T, HAZE = w.HAZE, small = w.small;
const dir = w.sun.position.clone().sub(w.sun.target.position).normalize();
const W = small ? 2048 : 3072, H = W / 4; // all the way round, and from just under the horizon to straight up
const shade = new T.ShaderMaterial({depthTest: false, depthWrite: false, fog: false, toneMapped: false, uniforms: {sun: {value: dir}, haze: {value: HAZE}}, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: `varying vec2 u;uniform vec3 sun,haze;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float cloud(vec2 p){vec2 q=p+vec2(fb(p*.7+3.1),fb(p*.7+9.7))*.9;float big=fb(p*.32+21.);return smoothstep(.50,.80,fb(q*1.15+4.)*.72+big*.42);}
void main(){float el=(u.y*1.02-.02)*1.5708,az=u.x*6.2831853;vec3 d=vec3(sin(az)*cos(el),sin(el),-cos(az)*cos(el));float y=max(d.y,0.);
vec3 c=mix(haze,vec3(.075,.19,.42),pow(y,.52));c=mix(c,haze*1.03,exp(-y*9.)*.55);
float s=max(dot(d,sun),0.);c+=vec3(1.,.86,.62)*(pow(s,6.)*.07+pow(s,48.)*.16+pow(s,420.)*.5);c=mix(c,vec3(1.6,1.52,1.35),smoothstep(.99985,.99994,s));
if(d.y>.012){vec2 p=d.xz/(d.y+.10)*1.05;float k=cloud(p);if(k>.003){vec2 t=normalize(sun.xz)*.16;float th=cloud(p+t)*.6+cloud(p+t*2.2)*.4;float lit=exp(-th*1.5);vec3 top=vec3(.97,.955,.93),base=vec3(.50,.545,.61);vec3 cc=mix(base,top,clamp(lit*.95+.12*(1.-k),0.,1.));cc+=vec3(1.,.9,.7)*pow(s,14.)*.25*(1.-k*.6);
float fade=smoothstep(.012,.17,d.y);cc=mix(mix(haze,vec3(1),.18),cc,fade);c=mix(c,cc,k*.92*smoothstep(.012,.10,d.y));}}
c+=(h(gl_FragCoord.xy)-.5)/200.;gl_FragColor=vec4(c,1.);
#include <colorspace_fragment>
}`});
// drawn as a picture that already holds screen colors
const pm = new T.PMREMGenerator(w.R), kept = pm.fromScene(new T.Scene()), Target = kept.constructor; kept.dispose(); pm.dispose(); // this page's small three.js has the class, but not its name
const rt = new Target(W, H, {depthBuffer: false, generateMipmaps: false, minFilter: 1006, magFilter: 1006, wrapS: 1000});
shade.fragmentShader = shade.fragmentShader.replace('#include <colorspace_fragment>', 'gl_FragColor.rgb=mix(gl_FragColor.rgb*12.92,1.055*pow(max(gl_FragColor.rgb,vec3(0)),vec3(1./2.4))-.055,step(.0031308,gl_FragColor.rgb));');
const bake = () => { const s = new T.Scene(), f = new T.BufferGeometry(), q = new T.Mesh(f, shade); f.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); f.setAttribute('uv', new T.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2)); q.frustumCulled = false; s.add(q); const old = w.R.getRenderTarget(); w.R.setRenderTarget(rt); w.R.render(s, new T.PerspectiveCamera()); w.R.setRenderTarget(old); f.dispose(); };
bake(); w.cv.addEventListener('webglcontextrestored', () => setTimeout(() => { bake(); w.redraw(); }));
w.sky.material = new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: {map: {value: rt.texture}}, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 p;uniform sampler2D map;void main(){vec3 d=normalize(p);float a=atan(d.x,-d.z)/6.2831853;gl_FragColor=vec4(textureGrad(map,vec2(fract(a),clamp((asin(clamp(d.y,-1.,1.))/1.5708+.02)/1.02,.001,.999)),vec2(0),vec2(0)).rgb,1.);}'});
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
w.sky.add(w.ridges); w.redraw();
}
