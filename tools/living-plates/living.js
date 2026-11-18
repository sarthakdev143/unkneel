// Living plates: renders a still key-art plate as a seamless loop (a cinemagraph).
//
// The plate's own pixels stay still where the people and hard objects are. Painted smoke moves
// through a two-phase flow map; fog and light shafts drift through a looped noise field; fires
// flicker and shimmer; embers, dust or rain move on top as GPU particles. Every term is periodic in
// the loop length (integer cycles, or an equal-power crossfade of the field with itself one loop
// earlier), so frame N is frame 0 and the clip plays forever without a seam.
//
// The page exposes window.LP = { setup(cfg, plateDataUrl), frame(i), mask() }; render.mjs drives it.
'use strict';
(() => {
  const canvas = document.getElementById('c');
  let gl = null;
  let S = null;

  const NOISE = `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float gnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = dot(hash22(i) * 2. - 1., f);
  float b = dot(hash22(i + vec2(1., 0.)) * 2. - 1., f - vec2(1., 0.));
  float c = dot(hash22(i + vec2(0., 1.)) * 2. - 1., f - vec2(0., 1.));
  float d = dot(hash22(i + vec2(1., 1.)) * 2. - 1., f - vec2(1., 1.));
  return 1.4 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p){
  float s = 0., a = .5;
  mat2 r = mat2(.8, .6, -.6, .8);
  for (int o = 0; o < 5; o++) { s += a * gnoise(p); p = r * p * 2.03 + 17.1; a *= .5; }
  return s;
}
`;

  const VS_QUAD = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0., 1.); }`;

  // Fog: two drifting, domain-warped fbm layers (far banks, near wisps) at half resolution.
  const FS_FOG = `#version 300 es
precision highp float; precision highp int;
uniform vec2 uOut; uniform float uT, uLoop, uAspect;
uniform vec4 uFar, uNear; // cells per screen height, drift x, drift y (cells/s), warp
out vec4 o;
${NOISE}
float layer(vec2 uv, vec4 L, float t, float seed){
  vec2 p = vec2(uv.x * uAspect, uv.y) * L.x + seed;
  vec2 dr = L.yz * t;
  vec2 w = vec2(fbm(p * .55 + dr * .6 + 3.1), fbm(p * .55 - dr * .45 + 9.7));
  return fbm(p + dr + L.w * w);
}
float looped(vec2 uv, vec4 L, float seed){
  float w = uT / uLoop;
  return cos(1.5707963 * w) * layer(uv, L, uT, seed) + sin(1.5707963 * w) * layer(uv, L, uT - uLoop, seed);
}
void main(){
  vec2 uv = vec2(gl_FragCoord.x / uOut.x, 1. - gl_FragCoord.y / uOut.y);
  o = vec4(looped(uv, uFar, 0.) * .5 + .5, looped(uv, uNear, 41.) * .5 + .5, 0., 1.);
}`;

  const FS_COMP = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uPlate, uMask, uFog;
uniform vec2 uOut, uRes;
uniform float uT, uLoop, uP, uFrame;
uniform vec2 uWind; uniform float uDisp, uTurn;
uniform vec3 uCam;            // drift px, zoom amount, overscan
uniform vec3 uFogTint; uniform vec4 uFogBand; uniform float uFogAmt, uNearAmt, uFogOverPeople;
uniform vec4 uLight[4]; uniform vec3 uLightCol[4]; uniform int uNLights; uniform float uRayAmt;
uniform float uFlick, uBloom, uFireFlick, uHaze, uGrain;
out vec4 o;
${NOISE}
float loopNoise(vec2 p, vec2 vel){
  float w = uT / uLoop;
  return cos(1.5707963 * w) * gnoise(p + vel * uT) + sin(1.5707963 * w) * gnoise(p + vel * (uT - uLoop));
}
void main(){
  vec2 uv = vec2(gl_FragCoord.x / uOut.x, 1. - gl_FragCoord.y / uOut.y);
  float ang = 6.2831853 * uT / uLoop;
  vec2 drift = vec2(sin(ang), .6 * sin(2. * ang + 1.3)) * uCam.x / uRes;
  float zoom = 1. / (uCam.z + uCam.y * (.5 - .5 * cos(ang)));
  vec2 cuv = (uv - .5) * zoom + .5 + drift;
  vec2 px = cuv * uRes;
  vec4 m = texture(uMask, cuv);

  // Heat shimmer over fire.
  float fire = m.a;
  vec2 hz = vec2(loopNoise(px / 14., vec2(0., -2.6)), loopNoise(px / 14. + 31.7, vec2(0., -2.6))) * uHaze * fire / uRes;

  // Flow map: the painted smoke drifts along a gently turning wind.
  float a = gnoise(px / 260.) * uTurn;
  vec2 dir = mat2(cos(a), sin(a), -sin(a), cos(a)) * uWind;
  vec2 flow = dir * (.6 + .8 * (gnoise(px / 170. + 7.3) * .5 + .5)) * m.r;
  float offs = gnoise(px / 120. + 3.1) * .5 + .5;
  float ph0 = fract(uT / uP + offs), ph1 = fract(uT / uP + offs + .5);
  float wgt = abs(.5 - ph0) * 2.;
  vec2 base = cuv + hz;
  vec3 c0 = texture(uPlate, base - flow * (ph0 - .5) * uDisp / uRes).rgb;
  vec3 c1 = texture(uPlate, base - flow * (ph1 - .5) * uDisp / uRes).rgb;
  vec3 col = mix(c0, c1, wgt);

  // Fire breathes; lamps hum.
  float fl = loopNoise(px / 42., vec2(0., -18.)) * .7 + loopNoise(px / 160. + 5., vec2(0., -6.)) * .5;
  col *= 1. + fire * uFireFlick * fl;
  float fk = sin(ang * 23.) * .5 + sin(ang * 37. + 1.) * .3 + sin(ang * 61. + 2.) * .2;
  col *= 1. + m.b * uFlick * fk;
  vec3 bl = textureLod(uPlate, cuv, 4.5).rgb;
  float bm = max(bl.r, max(bl.g, bl.b));
  col += bl * smoothstep(.45, .95, bm) * uBloom * (1. + .6 * fk);

  // Fog banks and wisps, lit by the scene around them.
  vec2 fv = texture(uFog, cuv).rg - .5;
  float band = mix(uFogBand.z, uFogBand.w, smoothstep(uFogBand.x, uFogBand.y, cuv.y));
  float farD = smoothstep(-.12, .32, fv.r) * band;
  float nearD = smoothstep(.06, .38, fv.g);
  vec3 env = textureLod(uPlate, cuv, 6.).rgb;
  vec3 fogCol = mix(uFogTint, env * 1.8 + uFogTint * .25, .6);
  float people = smoothstep(.2, .8, m.g);
  float fogA = (farD * uFogAmt + nearD * uNearAmt) * mix(1., uFogOverPeople, people);
  col += fogCol * fogA * (1. - .5 * col);

  // Light shafts: the fog near each lamp, smeared toward it.
  float j = hash12(gl_FragCoord.xy);
  for (int i = 0; i < 4; i++) {
    if (i >= uNLights) break;
    vec4 L = uLight[i];
    vec2 d = L.xy / uRes - cuv;
    float dist = length(d * uRes) / L.z;
    if (dist > 3.) continue;
    float acc = 0.;
    for (int s = 0; s < 14; s++) {
      vec2 sp = cuv + d * ((float(s) + j) / 14.);
      acc += smoothstep(-.08, .36, texture(uFog, sp).r - .5);
    }
    acc /= 14.;
    // Shafts start a little way out, so the lamp itself stays crisp.
    col += uLightCol[i] * acc * L.w * uRayAmt * exp(-dist * dist) * smoothstep(.06, .35, dist) * (1. + .4 * fk);
  }

  float g = hash12(gl_FragCoord.xy + uFrame * 13.37) - .5;
  col += g * uGrain * (.6 + .4 * (1. - dot(col, vec3(.333))));
  o = vec4(clamp(col, 0., 1.), 1.);
}`;

  // Particles: embers and dust (mode 0) or rain (mode 1), as instanced, motion-blurred quads.
  const VS_PART = `#version 300 es
precision highp float; precision highp int;
in vec2 aCorner; in vec4 aS0; in vec4 aS1;
uniform vec2 uRes; uniform float uT, uLoop;
uniform vec4 uSpawn[4]; uniform vec4 uCdf;
uniform vec2 uVel; uniform float uSpread; uniform vec2 uCycles, uSize; uniform float uNear;
uniform float uWobble, uShutter; uniform vec2 uFade; uniform int uMode;
out vec2 vQ; out float vLen; out float vSize; out float vA; out float vHeat; out vec2 vScreen;
float h1(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
void main(){
  float k = floor(mix(uCycles.x, uCycles.y + .999, aS0.x));
  float cyc = uT / uLoop * k + aS0.y;
  float age = fract(cyc);
  float idx = mod(floor(cyc), k);
  float r1 = h1(aS0.z * 7.13 + idx * 1.37), r2 = h1(aS0.w * 3.71 + idx * 2.91), r3 = h1(aS1.x * 5.17 + idx * .73);
  float depth = aS1.y;
  float life = uLoop / k;
  vec2 pos; vec2 vel;
  if (uMode == 0) {
    vec4 Sp = r3 < uCdf.x ? uSpawn[0] : (r3 < uCdf.y ? uSpawn[1] : (r3 < uCdf.z ? uSpawn[2] : uSpawn[3]));
    float an = r1 * 6.2831853, rad = sqrt(r2);
    vec2 p0 = Sp.xy + vec2(cos(an), sin(an)) * rad * Sp.zw;
    vel = uVel * mix(.6, 1.5, depth) * mix(1. - uSpread, 1. + uSpread, aS1.z);
    float f1 = mix(.6, 2.2, aS1.w), f2 = mix(.5, 1.7, aS0.w);
    float A = uWobble * mix(.4, 1.2, aS1.w);
    float e1 = 6.2831853 * age * f1 + aS0.z * 6.28, e2 = 6.2831853 * age * f2 + aS0.y * 6.28;
    pos = p0 + vel * age * life + vec2(sin(e1), cos(e2)) * A;
    vel += vec2(cos(e1) * f1, -sin(e2) * f2) * 6.2831853 * A / life;
  } else {
    vec2 dir = normalize(uVel);
    float H = uRes.y * 1.3 / dir.y;
    vel = dir * H / life;
    pos = vec2(r1 * (uRes.x + 400.) - 200. - dir.x * H * .5, -.15 * uRes.y) + vel * age * life;
  }
  float size = mix(uSize.x, uSize.y, aS1.x * aS1.x) * mix(1., uNear, depth * depth);
  float len = length(vel) * uShutter;
  vec2 dv = normalize(vel + vec2(1e-5));
  vec2 nv = vec2(-dv.y, dv.x);
  vec2 q = vec2(aCorner.x * (len * .5 + size * 2.), aCorner.y * size * 2.);
  vec2 P = pos + dv * q.x + nv * q.y;
  gl_Position = vec4(P.x / uRes.x * 2. - 1., 1. - P.y / uRes.y * 2., 0., 1.);
  vQ = q; vLen = len * .5; vSize = size;
  float fade = smoothstep(0., uFade.x, age) * (1. - smoothstep(uFade.y, 1., age));
  float tw = .7 + .3 * sin(6.2831853 * age * mix(3., 9., r2) + r1 * 6.28);
  vA = fade * (uMode == 0 ? tw : 1.) * mix(.5, 1., depth);
  vHeat = 1. - age * .65;
  vScreen = P / uRes;
}`;

  const FS_PART = `#version 300 es
precision highp float; precision highp int;
in vec2 vQ; in float vLen; in float vSize; in float vA; in float vHeat; in vec2 vScreen;
uniform vec3 uColHot, uColCool; uniform float uAlpha; uniform int uMode; uniform sampler2D uPlate;
out vec4 o;
void main(){
  vec2 d = vec2(max(abs(vQ.x) - vLen, 0.), vQ.y) / vSize;
  float core = exp(-dot(d, d) * 2.2);
  float energy = 1. / (1. + vLen / vSize * .6);
  vec3 c;
  if (uMode == 0) {
    c = mix(uColCool, uColHot, clamp(vHeat * core * 1.3, 0., 1.)) * core;
  } else {
    vec3 env = textureLod(uPlate, vScreen, 3.5).rgb;
    float lum = dot(env, vec3(.2126, .7152, .0722));
    c = uColHot * core * (.08 + 1.2 * lum + 2.6 * lum * lum);
  }
  o = vec4(c * vA * uAlpha * energy, 1.);
}`;

  function shader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const name = info.name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  // Deterministic random numbers (mulberry32).
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

  function boxBlur(src, W, H, r, passes = 2) {
    if (r < 1) return src;
    let a = Float32Array.from(src);
    const b = new Float32Array(W * H);
    const n = 2 * r + 1;
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < H; y++) {
        const row = y * W;
        let acc = 0;
        for (let x = -r; x <= r; x++) acc += a[row + Math.min(W - 1, Math.max(0, x))];
        for (let x = 0; x < W; x++) {
          b[row + x] = acc / n;
          acc += a[row + Math.min(W - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < W; x++) {
        let acc = 0;
        for (let y = -r; y <= r; y++) acc += b[Math.min(H - 1, Math.max(0, y)) * W + x];
        for (let y = 0; y < H; y++) {
          a[y * W + x] = acc / n;
          acc += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
        }
      }
    }
    return a;
  }

  // Rasterizes shapes ([x0,y0,x1,y1] rects or [[x,y],...] polygons) with a gain, feathered.
  function rasterize(W, H, items, feather, dilate = 0) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.lineJoin = 'round';
    for (const it of items) {
      const shape = it.shape || it;
      const gain = it.gain ?? 1;
      const v = Math.round(255 * gain);
      x.fillStyle = x.strokeStyle = `rgb(${v},${v},${v})`;
      x.globalCompositeOperation = 'lighten';
      x.beginPath();
      if (typeof shape[0] === 'number') x.rect(shape[0], shape[1], shape[2] - shape[0], shape[3] - shape[1]);
      else shape.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
      x.closePath();
      x.fill();
      if (dilate > 0) { x.lineWidth = dilate * 2; x.stroke(); }
    }
    const d = x.getImageData(0, 0, W, H).data;
    const out = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) out[i] = d[i * 4] / 255;
    return boxBlur(out, W, H, Math.round(feather / 2), 2);
  }

  function buildMask(img, cfg) {
    const W = img.width, H = img.height;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const src = x.getImageData(0, 0, W, H).data;
    const L = new Float32Array(W * H);
    const fire = new Float32Array(W * H);
    const lights = new Float32Array(W * H);
    const fc = cfg.fire || {};
    for (let i = 0; i < W * H; i++) {
      const r = src[i * 4] / 255, g = src[i * 4 + 1] / 255, b = src[i * 4 + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      L[i] = l;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx > 0 ? (mx - mn) / mx : 0;
      const warm = r > g * 1.15 && g >= b * 0.95 ? 1 : 0;
      fire[i] = warm * smooth(fc.sat ?? 0.35, (fc.sat ?? 0.35) + 0.25, sat) * smooth(fc.lum ?? 0.3, (fc.lum ?? 0.3) + 0.3, mx);
      lights[i] = smooth(cfg.lightsThreshold ?? 0.72, (cfg.lightsThreshold ?? 0.72) + 0.2, l);
    }
    const G = new Float32Array(W * H);
    for (let y = 1; y < H - 1; y++) {
      for (let xx = 1; xx < W - 1; xx++) {
        const i = y * W + xx;
        G[i] = Math.abs(L[i + 1] - L[i - 1]) + Math.abs(L[i + W] - L[i - W]);
      }
    }
    const Gb = boxBlur(G, W, H, 3, 2);
    const fl = cfg.flow;
    const frozen = rasterize(W, H, cfg.frozen.shapes, cfg.frozen.feather, cfg.frozen.dilate);
    const regions = rasterize(W, H, fl.regions, fl.regionFeather ?? 40);
    let flow = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) flow[i] = (1 - smooth(fl.edge[0], fl.edge[1], Gb[i])) * regions[i] * (1 - frozen[i]);
    flow = boxBlur(flow, W, H, 3, 2);
    const fireB = boxBlur(fire, W, H, 5, 2);
    const fireExtra = fc.shapes ? rasterize(W, H, fc.shapes, fc.feather ?? 30) : null;
    const lightsB = boxBlur(lights, W, H, 4, 2);
    const out = new Uint8Array(W * H * 4);
    let sf = 0, sz = 0, sr = 0;
    for (let i = 0; i < W * H; i++) {
      const f = Math.min(1, fireB[i] * (fc.gain ?? 2.5) + (fireExtra ? fireExtra[i] : 0));
      out[i * 4] = Math.round(255 * flow[i]);
      out[i * 4 + 1] = Math.round(255 * frozen[i]);
      out[i * 4 + 2] = Math.round(255 * Math.min(1, lightsB[i] * 1.5));
      out[i * 4 + 3] = Math.round(255 * f);
      sf += flow[i]; sz += frozen[i]; sr += f;
    }
    return { W, H, data: out, stats: { flow: sf / (W * H), frozen: sz / (W * H), fire: sr / (W * H) } };
  }

  function texture(src, w, h, mip) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (src instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function particles(cfgP, seed) {
    const r = rng(seed);
    const n = cfgP.count;
    const inst = new Float32Array(n * 8);
    for (let i = 0; i < n * 8; i++) inst[i] = r();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    const P = S.part;
    const lc = gl.getAttribLocation(P.p, 'aCorner');
    gl.enableVertexAttribArray(lc);
    gl.vertexAttribPointer(lc, 2, gl.FLOAT, false, 0, 0);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ib);
    gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW);
    for (const [name, off] of [['aS0', 0], ['aS1', 16]]) {
      const l = gl.getAttribLocation(P.p, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, off);
      gl.vertexAttribDivisor(l, 1);
    }
    gl.bindVertexArray(null);
    const spawn = new Float32Array(16);
    const cdf = [1, 1, 1, 1];
    const sp = cfgP.spawn || [[0, 0, 1, 1, 1]];
    const tot = sp.reduce((s, e) => s + (e[4] ?? 1), 0);
    let acc = 0;
    sp.slice(0, 4).forEach((e, i) => {
      spawn.set([e[0], e[1], e[2], e[3]], i * 4);
      acc += (e[4] ?? 1) / tot;
      cdf[i] = i === sp.length - 1 ? 1.01 : acc;
    });
    return { vao, n, spawn, cdf, c: cfgP };
  }

  window.LP = {
    async setup(cfg, plateUrl) {
      const img = new Image();
      img.src = plateUrl;
      await img.decode();
      const W = img.width, H = img.height;
      const [OW, OH] = cfg.out || [W, H];
      canvas.width = OW; canvas.height = OH;
      gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: false, premultipliedAlpha: false });
      if (!gl) throw new Error('no webgl2');
      S = { cfg, W, H, OW, OH };
      S.plate = texture(img, W, H, true);
      const mask = buildMask(img, cfg);
      S.maskData = mask;
      S.mask = texture(mask.data, W, H, false);
      S.fogW = Math.round(OW / 2); S.fogH = Math.round(OH / 2);
      S.fogTex = texture(new Uint8Array(S.fogW * S.fogH * 4), S.fogW, S.fogH, false);
      S.fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, S.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, S.fogTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      S.fog = program(VS_QUAD, FS_FOG);
      S.comp = program(VS_QUAD, FS_COMP);
      S.part = program(VS_PART, FS_PART);
      S.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, S.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      S.systems = (cfg.motes || []).map((m, i) => particles(m, 1000 + i * 77));
      return { W, H, OW, OH, stats: mask.stats };
    },

    frame(i) {
      const { cfg } = S;
      const loop = cfg.seconds;
      const N = Math.round(loop * cfg.fps);
      const t = ((i % N) / N) * loop;
      const quad = (prog) => {
        const l = gl.getAttribLocation(prog.p, 'aPos');
        gl.bindBuffer(gl.ARRAY_BUFFER, S.quad);
        gl.enableVertexAttribArray(l);
        gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disableVertexAttribArray(l);
      };
      const f = cfg.fog;
      // Fog field.
      gl.bindFramebuffer(gl.FRAMEBUFFER, S.fbo);
      gl.viewport(0, 0, S.fogW, S.fogH);
      gl.disable(gl.BLEND);
      gl.useProgram(S.fog.p);
      gl.uniform2f(S.fog.u.uOut, S.fogW, S.fogH);
      gl.uniform1f(S.fog.u.uT, t);
      gl.uniform1f(S.fog.u.uLoop, loop);
      gl.uniform1f(S.fog.u.uAspect, S.OW / S.OH);
      gl.uniform4fv(S.fog.u.uFar, f.far);
      gl.uniform4fv(S.fog.u.uNear, f.near);
      quad(S.fog);
      // Composite.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, S.OW, S.OH);
      const C = S.comp;
      gl.useProgram(C.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.plate); gl.uniform1i(C.u.uPlate, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, S.mask); gl.uniform1i(C.u.uMask, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, S.fogTex); gl.uniform1i(C.u.uFog, 2);
      gl.uniform2f(C.u.uOut, S.OW, S.OH);
      gl.uniform2f(C.u.uRes, S.W, S.H);
      gl.uniform1f(C.u.uT, t);
      gl.uniform1f(C.u.uLoop, loop);
      gl.uniform1f(C.u.uP, loop / cfg.flow.cycles);
      gl.uniform1f(C.u.uFrame, i % N);
      const wl = Math.hypot(...cfg.flow.wind);
      gl.uniform2f(C.u.uWind, cfg.flow.wind[0] / wl, cfg.flow.wind[1] / wl);
      gl.uniform1f(C.u.uDisp, cfg.flow.disp);
      gl.uniform1f(C.u.uTurn, cfg.flow.turn ?? 1);
      gl.uniform3fv(C.u.uCam, cfg.cam);
      gl.uniform3fv(C.u.uFogTint, f.tint);
      gl.uniform4fv(C.u.uFogBand, f.band);
      gl.uniform1f(C.u.uFogAmt, f.amt);
      gl.uniform1f(C.u.uNearAmt, f.nearAmt);
      gl.uniform1f(C.u.uFogOverPeople, f.overPeople);
      const lights = (cfg.lights || []).slice(0, 4);
      const L = new Float32Array(16), LC = new Float32Array(12);
      lights.forEach((l, k) => { L.set([l.at[0], l.at[1], l.radius, l.strength], k * 4); LC.set(l.color, k * 3); });
      gl.uniform4fv(C.u.uLight, L);
      gl.uniform3fv(C.u.uLightCol, LC);
      gl.uniform1i(C.u.uNLights, lights.length);
      gl.uniform1f(C.u.uRayAmt, cfg.rays ?? 0);
      gl.uniform1f(C.u.uFlick, cfg.flick ?? 0);
      gl.uniform1f(C.u.uBloom, cfg.bloom ?? 0);
      gl.uniform1f(C.u.uFireFlick, cfg.fireFlick ?? 0);
      gl.uniform1f(C.u.uHaze, cfg.haze ?? 0);
      gl.uniform1f(C.u.uGrain, cfg.grain ?? 0);
      quad(C);
      // Particles on top, additive.
      if (S.systems.length) {
        const P = S.part;
        gl.useProgram(P.p);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.plate); gl.uniform1i(P.u.uPlate, 0);
        gl.uniform2f(P.u.uRes, S.OW, S.OH);
        gl.uniform1f(P.u.uT, t);
        gl.uniform1f(P.u.uLoop, loop);
        for (const s of S.systems) {
          const c = s.c;
          gl.uniform4fv(P.u.uSpawn, s.spawn);
          gl.uniform4fv(P.u.uCdf, s.cdf);
          gl.uniform2fv(P.u.uVel, c.vel);
          gl.uniform1f(P.u.uSpread, c.spread ?? 0.3);
          gl.uniform2fv(P.u.uCycles, c.cycles);
          gl.uniform2fv(P.u.uSize, c.size);
          gl.uniform1f(P.u.uNear, c.near ?? 1);
          gl.uniform1f(P.u.uWobble, c.wobble ?? 0);
          gl.uniform1f(P.u.uShutter, c.shutter ?? 0.02);
          gl.uniform2fv(P.u.uFade, c.fade ?? [0.1, 0.7]);
          gl.uniform1i(P.u.uMode, c.kind === 'rain' ? 1 : 0);
          gl.uniform3fv(P.u.uColHot, c.hot);
          gl.uniform3fv(P.u.uColCool, c.cool ?? c.hot);
          gl.uniform1f(P.u.uAlpha, c.alpha ?? 1);
          gl.bindVertexArray(s.vao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, s.n);
          gl.bindVertexArray(null);
        }
        gl.disable(gl.BLEND);
      }
      return canvas.toDataURL('image/png');
    },

    // The masks as an image: red = flow, green = frozen, blue = fire.
    mask() {
      const { W, H, data } = S.maskData;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const x = c.getContext('2d');
      const im = x.createImageData(W, H);
      for (let i = 0; i < W * H; i++) {
        im.data[i * 4] = data[i * 4];
        im.data[i * 4 + 1] = data[i * 4 + 1] * 0.6;
        im.data[i * 4 + 2] = Math.max(data[i * 4 + 3], data[i * 4 + 2] * 0.5);
        im.data[i * 4 + 3] = 255;
      }
      x.putImageData(im, 0, 0);
      return c.toDataURL('image/png');
    },
  };
})();
