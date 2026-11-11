// GLSL of the sprite batch: camera-facing or velocity-stretched quads from one
// atlas, lit by the sun / sky / lamps per instance, with a fire ramp for hot
// sprites. Output is premultiplied, so smoke (alpha), flame (emissive but
// thick) and sparks (purely additive) share one draw call and one depth sort.
//
// There is no scene depth to fade against (the engine owns the targets), so
// sprites soften where they meet the ground they were spawned over instead:
// every instance carries that ground height.

import { CELL_COUNT } from './atlas.js';

export const SPRITE_VERTEX = /* glsl */ `
attribute vec4 iPosSize;   // world position, size (metres)
attribute vec4 iColor;     // albedo (linear), alpha
attribute vec4 iParams;    // rotation, atlas cell, heat, volume
attribute vec4 iAxis;      // stretch axis in world space (tail -> head, length = streak); w: pull toward the eye in sprite radii,
                           // -1: exempt from the near fade, -2: lying flat on the floor (a pool), also exempt
attribute vec4 iLight;     // sun visibility, sky visibility, ground height, lamp light

uniform vec4 uCells[${CELL_COUNT}];
uniform vec2 uViewport;
uniform float uMinPx;
uniform vec2 uNearFade;
uniform float uGroundBand;
uniform vec3 uSunDir;

varying vec2 vUv;
varying vec2 vDisc;
varying vec4 vColor;
varying vec4 vLight;
varying vec4 vMisc;
varying float vWrap;
varying float vStreak;
#ifdef DEPTH_ONLY
varying vec4 vBall;        // sprite radius (metres), pull, projection terms for the depth
#endif

void main() {
  vec2 corner = position.xy;
  float size = iPosSize.w;
  vec4 mv = viewMatrix * vec4(iPosSize.xyz, 1.0);
  vec3 offsetV;
  float axisLen = length(iAxis.xyz);
  vDisc = corner * 2.0;
  vWrap = -1.0;
  vStreak = 0.0;
  float pull = 1.0;
  float endOn = 1.0;
  if (axisLen > 1e-5) {
    vStreak = 1.0;
    vec3 dirV = mat3(viewMatrix) * (iAxis.xyz / axisLen);
    vec3 side = cross(dirV, normalize(mv.xyz));
    float sl = length(side);
    side = sl > 1e-3 ? side / sl : vec3(1.0, 0.0, 0.0);
    // Never thinner than uMinPx on screen, so distant streaks do not shimmer away.
    float pxWorld = max(-mv.z, 0.05) * 2.0 / (projectionMatrix[1][1] * uViewport.y);
    float w = max(size, uMinPx * pxWorld);
    offsetV = dirV * (corner.y * (axisLen + w)) + side * (corner.x * w);
    mv.xyz += offsetV;
    // Seen dead end-on a streak has no length left to draw: let it go instead of showing a speck.
    endOn = smoothstep(0.012, 0.05, sl);
  } else if (iAxis.w < -1.5) {
    // A pool lying on the floor: lit as a surface that faces up.
    float c = cos(iParams.x);
    float s = sin(iParams.x);
    vec2 r = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
    vDisc = r * 2.0;
    offsetV = mat3(viewMatrix) * vec3(r.x * size, 0.0, r.y * size);
    mv.xyz += offsetV;
    vWrap = clamp(dot(viewMatrix[1].xyz, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
  } else {
    float c = cos(iParams.x);
    float s = sin(iParams.x);
    vec2 r = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
    vDisc = r * 2.0;
    offsetV = vec3(r * size, 0.0);
    // A puff stands for a ball of smoke: the quad is drawn at the ball's near
    // side (same place and size on screen), so whatever is inside is hidden.
    float d = max(-mv.z, 1e-3);
    float nd = max(d - max(iAxis.w, 0.0) * size * 0.5, min(d, 0.3));
    pull = nd / d;
    mv.xyz = (mv.xyz + offsetV) * pull;
  }
  float depth = -mv.z;
  float nearFade = iAxis.w < 0.0 ? 1.0 : smoothstep(uNearFade.x, uNearFade.y, depth);
  vec4 cell = uCells[int(iParams.y + 0.5)];
  vUv = cell.xy + (corner + 0.5) * cell.zw;
  vColor = vec4(iColor.rgb, iColor.a * nearFade * endOn);
  vLight = vec4(iLight.x, iLight.y, iLight.w, depth);
  // Height above the ground under the sprite of the point that is really drawn
  // (a pulled puff is scaled toward the eye), and the band it softens over.
  // Glowing sprites soften too, or a blast's bloom would be cut by the floor.
  float drawnY = cameraPosition.y + (iPosSize.y + dot(offsetV, viewMatrix[1].xyz) - cameraPosition.y) * pull;
  float soft = max(iParams.w, iParams.z > 0.0 ? 0.6 : 0.0);
  vMisc = vec4(iParams.z, iParams.w, drawnY - iLight.z, max(size * uGroundBand * soft, 1e-4));
  gl_Position = projectionMatrix * mv;
#ifdef DEPTH_ONLY
  vBall = vec4(size * 0.5, max(iAxis.w, 0.0), projectionMatrix[2][2], projectionMatrix[3][2]);
  // Only the body of a cloud (pulled at least half a radius), its pool and the layer that closes
  // the view from inside go into the depth buffer; loose wisps would only pit it.
  if (iAxis.w > -0.5 && iAxis.w < 0.5) vColor.a = 0.0;
#endif
}
`;

export const SPRITE_FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uAtlasSize;  // texels along an edge of the atlas
uniform vec3 uSunDir;      // toward the sun, view space
uniform vec3 uSunColor;    // radiance of a white surface facing the sun
uniform vec3 uAmbient;     // radiance of a white surface under the open sky
uniform vec3 uLamp;        // radiance per unit of baked lamp light
uniform float uGain;
uniform vec3 fogColor;
uniform float fogDensity;

varying vec2 vUv;
varying vec2 vDisc;
varying vec4 vColor;
varying vec4 vLight;
varying vec4 vMisc;
varying float vWrap;
varying float vStreak;
#ifdef DEPTH_ONLY
varying vec4 vBall;
#endif

// Black body, roughly: dull red embers, orange, yellow, then white. Brightness climbs steeply with heat.
vec3 fireRamp(float h) {
  float r = smoothstep(0.0, 0.25, h);
  float g = smoothstep(0.06, 0.95, h);
  float b = smoothstep(0.55, 1.5, h);
  return vec3(r, g * 0.96, b * b * (3.0 - 2.0 * b));
}

void main() {
  // A streak is hundreds of pixels long and a few wide. The usual mip choice follows the squeezed
  // axis and would average the whole cell away; a streak cell is smooth across, so its level is
  // taken from the long axis alone.
  vec2 du = dFdx(vUv) * uAtlasSize;
  vec2 dv = dFdy(vUv) * uAtlasSize;
  float lodAll = 0.5 * log2(max(max(dot(du, du), dot(dv, dv)), 1e-8));
  float lodLong = min(0.5 * log2(max(du.y * du.y + dv.y * dv.y, 1e-8)), 3.0);
  vec4 tex = textureLod(uAtlas, vUv, max(mix(lodAll, lodLong, vStreak), 0.0));
  float ground = clamp(vMisc.z / vMisc.w, 0.0, 1.0);
  float body = min(tex.a * vColor.a, 1.0);
  float alpha = body * ground * ground * (3.0 - 2.0 * ground);
#ifdef DEPTH_ONLY
  // The depth pass of a smoke batch, drawn before its colour: only what is fully solid. Everything
  // behind a solid fragment is hidden anyway, so nothing is lost and most of a thick cloud's
  // overdraw is never shaded. A pulled sprite stands for a ball, and it is the ball's rounded front
  // that goes into the depth buffer: balls then meet in soft creases (which ambient occlusion
  // shades) instead of as stacked cut-out discs.
  if (alpha < 0.995) discard;
  float rim2 = min(dot(vDisc, vDisc), vBall.y * vBall.y);
  // Half the bulge of a true sphere: balls still meet in creases, but shallow ones.
  float viewDepth = vLight.w + 0.5 * vBall.x * (vBall.y - sqrt(vBall.y * vBall.y - rim2));
  // A hair behind the sprite itself (0.3 % of the distance, and a few depth steps): the colour pass
  // of this very fragment is rasterised, this depth is computed, and the two must never fight.
  viewDepth = viewDepth * 1.003 + 0.003;
  gl_FragDepth = min(0.5 + 0.5 * (vBall.w / viewDepth - vBall.z) + 4e-7, 1.0);
  gl_FragColor = vec4(0.0);
#else
  if (alpha < 0.004) discard;

  float volume = vMisc.y;
  float r2 = min(dot(vDisc, vDisc), 0.98);
  vec3 n = normalize(mix(vec3(0.0, 0.0, 1.0), vec3(vDisc, sqrt(1.0 - r2)), volume));
  float wrap = vWrap >= 0.0 ? vWrap : clamp(dot(n, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
  // Thin smoke lights up when the sun is behind it.
  float scatter = pow(clamp(-uSunDir.z, 0.0, 1.0), 3.0) * 0.55 * (1.0 - tex.a * 0.75) * volume;
  vec3 light = uSunColor * vLight.x * (0.2 + 0.8 * wrap * wrap + scatter) + uAmbient * vLight.y + uLamp * vLight.z;
  vec3 lit = vColor.rgb * light * mix(1.0, tex.r, 0.85);

  float heat = vMisc.x;
  float hot = smoothstep(0.0, 0.45, heat);
  // Thin fire is cooler fire: the rim of a flame, the tail of a spark and the edge of a glow run to
  // orange and red instead of to a dim white.
  float h = heat * (0.3 + 0.7 * tex.g) * (0.6 + 0.4 * body);
  // Past white heat (a flashbang's magnesium) the light is white to its very edge.
  vec3 fire = mix(fireRamp(h), vec3(0.92, 0.96, 1.0), smoothstep(1.7, 2.2, heat)) * (0.08 + 4.4 * pow(h, 2.2)) * uGain;
  vec3 col = mix(lit, fire, hot);

  float fog = 1.0 - exp(-fogDensity * fogDensity * vLight.w * vLight.w);
  col = mix(col, fogColor, fog * (1.0 - hot));
  alpha *= 1.0 - fog * hot;

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // A fireball or a flame (hot, with volume) hides what is behind it; sparks and glows only add light.
  gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * (1.0 - hot * (1.0 - 0.9 * volume)));
#endif
}
`;
