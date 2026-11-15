// GLSL of the post chain. Every pass is one full-screen triangle; all scene
// taps use textureLod so the rarely-taken branches (shock, blur, afterimage)
// stay real branches on every backend instead of being flattened.

/** Window depth below this is the first-person layer (drawn with depthRange 0..VIEW_DEPTH_RANGE). */
export const VIEW_DEPTH_RANGE = 0.1;

export const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const COMMON = /* glsl */ `
float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
float hash12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
`;

const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 uNearFar;
float linearDepth( float d ) {
  float ndc = d * 2.0 - 1.0;
  return 2.0 * uNearFar.x * uNearFar.y / ( uNearFar.y + uNearFar.x - ndc * ( uNearFar.y - uNearFar.x ) );
}
`;

// ---------------------------------------------------------------- GTAO ----
// Ground-truth ambient occlusion at half resolution: SLICES horizon searches
// of STEPS taps per side, view-space normals rebuilt from depth. Writes
// (occlusion, linear depth) so the blur and the upsample are depth aware
// without touching the depth buffer again.
export const AO_FRAGMENT = /* glsl */ `
${COMMON}
${DEPTH}
uniform vec2 uTexel;
uniform vec4 uProj;
uniform vec4 uAoParams;
varying vec2 vUv;

vec3 viewPos( vec2 uv, float z ) { return vec3( ( uv * 2.0 - 1.0 ) * uProj.xy * z, - z ); }
// Every position is rebuilt from the centre of the depth texel that was
// actually read: pairing a depth with a neighbouring uv tilts flat ground
// seen at a grazing angle into phantom occluders (bands on every floor).
vec3 texelPos( ivec2 t, ivec2 size ) {
  t = clamp( t, ivec2( 0 ), size - 1 );
  float z = linearDepth( texelFetch( tDepth, t, 0 ).r );
  return viewPos( ( vec2( t ) + 0.5 ) * uTexel, z );
}

void main() {
  ivec2 size = textureSize( tDepth, 0 );
  ivec2 t0 = clamp( ivec2( vUv * vec2( size ) ), ivec2( 0 ), size - 1 );
  float raw = texelFetch( tDepth, t0, 0 ).r;
  float z = linearDepth( raw );
  if ( raw < ${VIEW_DEPTH_RANGE.toFixed(2)} || z >= uAoParams.w ) {
    gl_FragColor = vec4( 1.0, z, 0.0, 1.0 );
    return;
  }
  vec3 P = viewPos( ( vec2( t0 ) + 0.5 ) * uTexel, z );

  vec3 Pl = texelPos( t0 - ivec2( 1, 0 ), size );
  vec3 Pr = texelPos( t0 + ivec2( 1, 0 ), size );
  vec3 Pb = texelPos( t0 - ivec2( 0, 1 ), size );
  vec3 Pt = texelPos( t0 + ivec2( 0, 1 ), size );
  // The neighbour nearer in depth lies on the same surface; at the screen edge only one exists.
  bool useLeft = t0.x >= size.x - 1 || ( t0.x > 0 && abs( Pl.z - P.z ) < abs( Pr.z - P.z ) );
  bool useBelow = t0.y >= size.y - 1 || ( t0.y > 0 && abs( Pb.z - P.z ) < abs( Pt.z - P.z ) );
  vec3 dx = useLeft ? P - Pl : Pr - P;
  vec3 dy = useBelow ? P - Pb : Pt - P;
  vec3 N = normalize( cross( dx, dy ) );
  vec3 V = normalize( - P );

  // Close surfaces would need a screen-sized kernel: cap the radius by distance.
  float radius = min( uAoParams.x, z * 0.35 );
  float thickness = uAoParams.y;
  float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  float jitter = hash12( gl_FragCoord.xy + 7.7 );

  float ao = 0.0;
  for ( int s = 0; s < SLICES; s ++ ) {
    float phi = ( float( s ) + noise ) * 3.14159265 / float( SLICES );
    vec3 dir = vec3( cos( phi ), sin( phi ), 0.0 );
    vec3 sliceBitangent = normalize( cross( dir, V ) );
    vec3 sliceTangent = cross( sliceBitangent, V );
    vec3 nSlice = normalize( N - sliceBitangent * dot( N, sliceBitangent ) );
    vec3 tangentToNormal = cross( nSlice, sliceBitangent );
    vec2 low = vec2( dot( V, tangentToNormal ), dot( V, - tangentToNormal ) );
    vec2 cosH = low;
    for ( int j = 0; j < STEPS; j ++ ) {
      float t = ( float( j ) + 0.35 + 0.65 * jitter ) / float( STEPS );
      vec3 off = dir * ( radius * t * t );
      for ( int side = 0; side < 2; side ++ ) {
        vec3 S = side == 0 ? P + off : P - off;
        vec2 uvS = vec2( S.x * uProj.z, S.y * uProj.w ) / - S.z * 0.5 + 0.5;
        ivec2 ts = ivec2( floor( uvS * vec2( size ) ) );
        // A tap that lands on the centre texel (or off screen) says nothing about the horizon.
        if ( ts == t0 || any( lessThan( ts, ivec2( 0 ) ) ) || any( greaterThanEqual( ts, size ) ) ) continue;
        vec3 delta = texelPos( ts, size ) - P;
        float dist = length( delta );
        if ( abs( delta.z ) < thickness && dist > 1e-4 ) {
          float c = dot( V, delta ) / dist;
          // Occluders fade out toward the edge of the radius instead of popping.
          float w = 1.0 - smoothstep( 0.55, 1.0, dist / radius );
          if ( side == 0 ) cosH.x = max( cosH.x, mix( low.x, c, w ) );
          else cosH.y = max( cosH.y, mix( low.y, c, w ) );
        }
      }
    }
    cosH = clamp( cosH, - 1.0, 1.0 );
    vec2 sinH = sqrt( 1.0 - cosH * cosH );
    float nx = dot( nSlice, sliceTangent );
    float ny = dot( nSlice, V );
    float nxb = 0.5 * ( acos( cosH.y ) - acos( cosH.x ) + sinH.x * cosH.x - sinH.y * cosH.y );
    float nyb = 0.5 * ( 2.0 - cosH.x * cosH.x - cosH.y * cosH.y );
    ao += nx * nxb + ny * nyb;
  }
  ao = clamp( ao / float( SLICES ), 0.0, 1.0 );
  ao = pow( ao, uAoParams.z );
  // Far away the kernel is sub-pixel noise: fade to unoccluded.
  ao = mix( ao, 1.0, smoothstep( uAoParams.w * 0.55, uAoParams.w, z ) );
  gl_FragColor = vec4( ao, z, 0.0, 1.0 );
}
`;

// Depth-aware pinwheel blur (17 texels through 5 bilinear taps), run twice
// with opposite handedness: removes the per-pixel slice rotation without
// bleeding occlusion across depth edges.
export const AO_BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tAo;
uniform vec2 uAoTexel;
uniform float uSpin;
varying vec2 vUv;
void tap( vec2 o, float z, inout float sum, inout float wsum ) {
  vec2 s = textureLod( tAo, vUv + vec2( o.x, o.y * uSpin ) * uAoTexel, 0.0 ).rg;
  // Tolerance grows with z squared: that is how fast depth changes per texel on a floor seen at a grazing angle.
  float w = max( 0.0, 1.0 - abs( s.g - z ) / ( 0.02 + 0.03 * z + 0.005 * z * z ) );
  sum += s.r * w;
  wsum += w;
}
void main() {
  vec2 c = textureLod( tAo, vUv, 0.0 ).rg;
  float sum = c.r;
  float wsum = 1.0;
  tap( vec2( - 1.5, - 0.5 ), c.g, sum, wsum );
  tap( vec2( 0.5, - 1.5 ), c.g, sum, wsum );
  tap( vec2( 1.5, 0.5 ), c.g, sum, wsum );
  tap( vec2( - 0.5, 1.5 ), c.g, sum, wsum );
  gl_FragColor = vec4( sum / wsum, c.g, 0.0, 1.0 );
}
`;

// --------------------------------------------------------------- bloom ----
// 13-tap downsample (five overlapping boxes). With uPrefilter.x > 0 it is the
// bloom prefilter: soft-knee threshold on the exposed colour and a Karis
// average over the boxes so a single hot pixel cannot flicker the whole glow.
export const DOWNSAMPLE_FRAGMENT = /* glsl */ `
${COMMON}
uniform sampler2D tSrc;
uniform vec2 uSrcTexel;
uniform vec4 uPrefilter;
varying vec2 vUv;
vec3 tap( float x, float y ) {
  vec3 c = textureLod( tSrc, vUv + vec2( x, y ) * uSrcTexel, 0.0 ).rgb;
  return min( c, vec3( uPrefilter.w ) );
}
void main() {
  vec3 a = tap( - 2.0, - 2.0 ), b = tap( 0.0, - 2.0 ), c = tap( 2.0, - 2.0 );
  vec3 d = tap( - 2.0, 0.0 ), e = tap( 0.0, 0.0 ), f = tap( 2.0, 0.0 );
  vec3 g = tap( - 2.0, 2.0 ), h = tap( 0.0, 2.0 ), i = tap( 2.0, 2.0 );
  vec3 j = tap( - 1.0, - 1.0 ), k = tap( 1.0, - 1.0 ), l = tap( - 1.0, 1.0 ), m = tap( 1.0, 1.0 );
  vec3 g0 = ( j + k + l + m ) * 0.25;
  vec3 g1 = ( a + b + d + e ) * 0.25;
  vec3 g2 = ( b + c + e + f ) * 0.25;
  vec3 g3 = ( d + e + g + h ) * 0.25;
  vec3 g4 = ( e + f + h + i ) * 0.25;
  vec3 result;
  if ( uPrefilter.x > 0.0 ) {
    float w0 = 0.5 / ( 1.0 + luma( g0 ) * uPrefilter.z );
    float w1 = 0.125 / ( 1.0 + luma( g1 ) * uPrefilter.z );
    float w2 = 0.125 / ( 1.0 + luma( g2 ) * uPrefilter.z );
    float w3 = 0.125 / ( 1.0 + luma( g3 ) * uPrefilter.z );
    float w4 = 0.125 / ( 1.0 + luma( g4 ) * uPrefilter.z );
    result = ( g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 );
    float bright = max( result.r, max( result.g, result.b ) ) * uPrefilter.z;
    float knee = uPrefilter.y;
    float soft = clamp( bright - uPrefilter.x + knee, 0.0, 2.0 * knee );
    soft = soft * soft / ( 4.0 * knee + 1e-5 );
    result *= max( soft, bright - uPrefilter.x ) / max( bright, 1e-5 );
  } else {
    result = g0 * 0.5 + ( g1 + g2 + g3 + g4 ) * 0.125;
  }
  if ( any( isnan( result ) ) || any( isinf( result ) ) ) result = vec3( 0.0 );
  gl_FragColor = vec4( max( result, vec3( 0.0 ) ), 1.0 );
}
`;

// 3x3 tent upsample, drawn additively onto the next larger level.
export const UPSAMPLE_FRAGMENT = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uSrcTexel;
uniform float uWeight;
varying vec2 vUv;
void main() {
  vec2 o = uSrcTexel;
  vec3 s = textureLod( tSrc, vUv, 0.0 ).rgb * 4.0;
  s += ( textureLod( tSrc, vUv + vec2( o.x, 0.0 ), 0.0 ).rgb + textureLod( tSrc, vUv - vec2( o.x, 0.0 ), 0.0 ).rgb
       + textureLod( tSrc, vUv + vec2( 0.0, o.y ), 0.0 ).rgb + textureLod( tSrc, vUv - vec2( 0.0, o.y ), 0.0 ).rgb ) * 2.0;
  s += textureLod( tSrc, vUv + o, 0.0 ).rgb + textureLod( tSrc, vUv - o, 0.0 ).rgb
     + textureLod( tSrc, vUv + vec2( o.x, - o.y ), 0.0 ).rgb + textureLod( tSrc, vUv + vec2( - o.x, o.y ), 0.0 ).rgb;
  gl_FragColor = vec4( s * ( uWeight / 16.0 ), 1.0 );
}
`;

// --------------------------------------------------------------- final ----
// THE full-screen pass: resolve (FXAA on range-compressed HDR, or a plain tap
// when SMAA follows) + chromatic aberration + AO + bloom + exposure + ACES +
// grade + screen effects + vignette + grain, in one shader.
export const FINAL_FRAGMENT = /* glsl */ `
${COMMON}
${DEPTH}
uniform sampler2D tScene;
uniform sampler2D tAo;
uniform sampler2D tBloom;
uniform sampler2D tBlur;
uniform sampler2D tAfter;
uniform vec2 uTexel;
uniform vec2 uAoTexel;
uniform vec2 uBlurTexel;
uniform float uExposure;
uniform vec3 uBalance;
uniform vec4 uGrade;
uniform vec4 uNoise;
uniform float uBloom;
uniform float uAo;
uniform vec4 uFxA;
uniform vec4 uFxB;
uniform float uSharpen;
varying vec2 vUv;

vec3 fetch( vec2 uv ) { return textureLod( tScene, uv, 0.0 ).rgb; }

// Below full resolution the browser stretches this image to the screen with a bilinear filter.
// A clamped unsharp mask restores the edges first: the four axis neighbours give the local blur
// and the local range, and the result never leaves that range (no halos, no ringing).
vec3 sharpen( vec2 uv, vec3 col, vec3 centre ) {
  vec3 n = fetch( uv + vec2( 0.0, - uTexel.y ) );
  vec3 s = fetch( uv + vec2( 0.0, uTexel.y ) );
  vec3 e = fetch( uv + vec2( uTexel.x, 0.0 ) );
  vec3 w = fetch( uv + vec2( - uTexel.x, 0.0 ) );
  vec3 lo = min( min( min( n, s ), min( e, w ) ), centre );
  vec3 hi = max( max( max( n, s ), max( e, w ) ), centre );
  vec3 blurred = ( n + s + e + w ) * 0.25;
  return clamp( col + ( col - blurred ) * uSharpen, lo, hi );
}

// Same curve and constants as THREE.ACESFilmicToneMapping, so a neutral grade
// reproduces the pinned viewer stage exactly.
vec3 rrtOdtFit( vec3 v ) {
  vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
  vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
  return a / b;
}
vec3 aces( vec3 color ) {
  const mat3 inputMat = mat3( vec3( 0.59719, 0.07600, 0.02840 ), vec3( 0.35458, 0.90834, 0.13383 ), vec3( 0.04823, 0.01566, 0.83777 ) );
  const mat3 outputMat = mat3( vec3( 1.60475, - 0.10208, - 0.00327 ), vec3( - 0.53108, 1.10813, - 0.07276 ), vec3( - 0.07367, - 0.00605, 1.07602 ) );
  color *= 1.0 / 0.6;
  color = outputMat * rrtOdtFit( inputMat * color );
  return clamp( color, 0.0, 1.0 );
}
vec3 toSrgb( vec3 c ) {
  return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 0.41666 ) ) - 0.055, step( vec3( 0.0031308 ), c ) );
}

#ifdef AA_FXAA
// Edges are found and blended in a reversible range-compressed space, so a
// sunlit edge against shadow filters like it will look after tone mapping.
vec3 squash( vec3 c ) { return c / ( 1.0 + luma( c ) * uExposure ); }
vec3 expand( vec3 c ) { return c / max( 1.0 - luma( c ) * uExposure, 1e-3 ); }
float edgeLuma( vec3 squashed ) { return sqrt( luma( squashed ) * uExposure ); }
vec3 antialias( vec2 uv, out vec3 centre ) {
  centre = fetch( uv );
  vec3 m = squash( centre );
  float lNW = edgeLuma( squash( fetch( uv + vec2( - 1.0, - 1.0 ) * uTexel ) ) );
  float lNE = edgeLuma( squash( fetch( uv + vec2( 1.0, - 1.0 ) * uTexel ) ) );
  float lSW = edgeLuma( squash( fetch( uv + vec2( - 1.0, 1.0 ) * uTexel ) ) );
  float lSE = edgeLuma( squash( fetch( uv + vec2( 1.0, 1.0 ) * uTexel ) ) );
  float lM = edgeLuma( m );
  float lMin = min( lM, min( min( lNW, lNE ), min( lSW, lSE ) ) );
  float lMax = max( lM, max( max( lNW, lNE ), max( lSW, lSE ) ) );
  if ( lMax - lMin < max( 0.03, lMax * 0.11 ) ) return centre;
  vec2 dir = vec2( - ( ( lNW + lNE ) - ( lSW + lSE ) ), ( lNW + lSW ) - ( lNE + lSE ) );
  float reduce = max( ( lNW + lNE + lSW + lSE ) * 0.03125, 0.0078125 );
  dir = clamp( dir / ( min( abs( dir.x ), abs( dir.y ) ) + reduce ), vec2( - 8.0 ), vec2( 8.0 ) ) * uTexel;
  vec3 a = 0.5 * ( squash( fetch( uv - dir * 0.166667 ) ) + squash( fetch( uv + dir * 0.166667 ) ) );
  vec3 b = a * 0.5 + 0.25 * ( squash( fetch( uv - dir * 0.5 ) ) + squash( fetch( uv + dir * 0.5 ) ) );
  float lB = edgeLuma( b );
  return expand( ( lB < lMin || lB > lMax ) ? a : b );
}
#endif

#ifdef USE_AO
// Joint-bilateral upsample of the half-resolution occlusion.
float occlusion( vec2 uv, float z ) {
  vec2 p = uv / uAoTexel - 0.5;
  vec2 f = fract( p );
  vec2 base = ( floor( p ) + 0.5 ) * uAoTexel;
  vec2 s00 = textureLod( tAo, base, 0.0 ).rg;
  vec2 s10 = textureLod( tAo, base + vec2( uAoTexel.x, 0.0 ), 0.0 ).rg;
  vec2 s01 = textureLod( tAo, base + vec2( 0.0, uAoTexel.y ), 0.0 ).rg;
  vec2 s11 = textureLod( tAo, base + uAoTexel, 0.0 ).rg;
  vec4 zs = vec4( s00.g, s10.g, s01.g, s11.g );
  vec4 w = vec4( ( 1.0 - f.x ) * ( 1.0 - f.y ), f.x * ( 1.0 - f.y ), ( 1.0 - f.x ) * f.y, f.x * f.y );
  w *= 1.0 / ( 0.002 + abs( zs - z ) / ( 0.01 + 0.03 * z + 0.004 * z * z ) );
  return dot( vec4( s00.r, s10.r, s01.r, s11.r ), w ) / dot( w, vec4( 1.0 ) );
}
#endif

void main() {
  vec2 uv = vUv;
  vec2 q = uv - 0.5;
  float rv = dot( q, q ) * 4.0;
  float shock = uFxB.x;
  float blur = uFxB.y;
  vec3 col;

  if ( shock > 0.002 ) {
    // Blast: the image smears toward the centre and the channels pull apart.
    vec3 acc = vec3( 0.0 );
    float split = shock * 0.007;
    for ( int i = 0; i < 6; i ++ ) {
      float t = 1.0 - shock * 0.02 * float( i );
      acc.r += textureLod( tScene, 0.5 + q * ( t + split ), 0.0 ).r;
      acc.g += textureLod( tScene, 0.5 + q * t, 0.0 ).g;
      acc.b += textureLod( tScene, 0.5 + q * ( t - split ), 0.0 ).b;
    }
    col = acc / 6.0;
  } else {
    vec3 centre;
    #ifdef AA_FXAA
      col = antialias( uv, centre );
    #else
      centre = fetch( uv );
      col = centre;
    #endif
    if ( uSharpen > 0.0 ) col = sharpen( uv, col, centre );
    #ifdef USE_GRAIN
      // Lens fringe: only the difference to the raw centre tap is added, so the
      // anti-aliased base survives and the screen centre is untouched.
      vec2 ca = q * rv * uNoise.w;
      col.r += textureLod( tScene, uv + ca, 0.0 ).r - centre.r;
      col.b += textureLod( tScene, uv - ca, 0.0 ).b - centre.b;
    #endif
  }
  if ( any( isnan( col ) ) ) col = vec3( 0.0 );
  col = max( col, vec3( 0.0 ) );

  #ifdef USE_AO
    if ( uAo > 0.0 ) {
      float raw = textureLod( tDepth, uv, 0.0 ).r;
      float ao = 1.0;
      if ( raw >= ${VIEW_DEPTH_RANGE.toFixed(2)} && raw < 1.0 ) {
        ao = occlusion( uv, linearDepth( raw ) );
        // Direct sun washes ambient occlusion out; what only the sky lights keeps it.
        float lit = smoothstep( 0.04, 0.32, luma( col ) * uExposure );
        col *= mix( 1.0, ao, uAo * ( 1.0 - 0.7 * lit ) );
      }
      // Dev view (engine.view ao): the raw occlusion term.
      if ( uFxB.w > 0.5 ) {
        gl_FragColor = vec4( vec3( ao ), 1.0 );
        return;
      }
    }
  #endif

  if ( blur > 0.002 ) {
    vec2 o = uBlurTexel;
    vec3 soft = textureLod( tBlur, uv, 0.0 ).rgb * 4.0
      + textureLod( tBlur, uv + o, 0.0 ).rgb + textureLod( tBlur, uv - o, 0.0 ).rgb
      + textureLod( tBlur, uv + vec2( o.x, - o.y ), 0.0 ).rgb + textureLod( tBlur, uv + vec2( - o.x, o.y ), 0.0 ).rgb;
    col = mix( col, soft * 0.125, blur );
  }

  #ifdef USE_BLOOM
    col += textureLod( tBloom, uv, 0.0 ).rgb * uBloom;
  #endif

  if ( uFxA.w > 0.002 ) {
    // Flash afterimage: the frame the flash went off in, burned in, bleached and soft.
    vec3 burn = textureLod( tAfter, uv, 0.0 ).rgb;
    burn = mix( vec3( luma( burn ) ), burn, 0.5 ) * 1.4 + 0.05 / max( uExposure, 0.05 );
    col = mix( col, burn, uFxA.w );
  }

  // ---- exposure, white balance, tone map, display encoding
  col = toSrgb( aces( col * uBalance * uExposure ) );

  // ---- grade (display space): gentle S-curve, saturation, split tone
  col = mix( col, col * col * ( 3.0 - 2.0 * col ), uGrade.x );
  float l = luma( col );
  col = mix( vec3( l ), col, uGrade.y );
  float shadowBand = smoothstep( 0.0, 0.18, l ) * ( 1.0 - smoothstep( 0.18, 0.55, l ) );
  float lightBand = smoothstep( 0.45, 0.8, l ) * ( 1.0 - smoothstep( 0.86, 1.0, l ) );
  col += uGrade.z * ( vec3( - 0.030, 0.004, 0.034 ) * shadowBand + vec3( 0.034, 0.008, - 0.036 ) * lightBand );

  // ---- game-driven screen effects
  float desat = uFxA.y;
  if ( desat > 0.002 ) {
    float g = luma( col );
    col = mix( col, vec3( g ) * vec3( 0.97, 1.0, 1.03 ), desat * 0.92 );
    col = mix( col, col * col * ( 3.0 - 2.0 * col ), desat * 0.25 );
  }
  float suppress = uFxB.z;
  if ( suppress > 0.002 ) {
    col *= 1.0 - suppress * 0.72 * smoothstep( 0.12, 1.5, rv );
    col = mix( col, vec3( luma( col ) ), suppress * 0.3 );
  }
  float damage = uFxA.x;
  if ( damage > 0.002 ) {
    // A blood-dark rim that creeps inward as it grows, uneven around the frame.
    float ang = atan( q.y, q.x );
    float rim = smoothstep( 0.2, 1.7, rv + 0.32 * damage );
    rim *= 0.8 + 0.2 * sin( ang * 5.0 + 1.3 ) * sin( ang * 3.0 - 0.7 );
    float cover = clamp( rim * damage * 1.25, 0.0, 0.94 );
    // Dark first, red second: the rim closes the view in rather than tinting it pink.
    vec3 blood = vec3( 0.30, 0.008, 0.006 ) * ( 0.3 + 0.55 * luma( col ) );
    col = mix( col, blood, cover );
    col.gb *= 1.0 - 0.06 * damage;
  }
  if ( blur > 0.002 ) {
    col = mix( col, vec3( luma( col ) ), 0.22 * blur ) * ( 1.0 - 0.4 * blur );
  }

  // ---- lens
  col *= 1.0 - uGrade.w * smoothstep( 0.3, 2.1, rv );
  col = mix( col, vec3( 1.0, 0.992, 0.97 ), uFxA.z );

  #ifdef USE_GRAIN
    float grain = hash12( gl_FragCoord.xy + uNoise.xy ) + hash12( gl_FragCoord.xy * 1.37 + uNoise.yx + 11.0 ) - 1.0;
    float body = luma( col );
    col += grain * uNoise.z * ( 1.0 - body * body * 0.75 );
  #endif
  // Triangular dither to 8 bits: keeps sky and fog gradients free of bands.
  col += ( hash12( gl_FragCoord.xy + uNoise.xy + 3.0 ) + hash12( gl_FragCoord.xy + uNoise.yx + 29.0 ) - 1.0 ) / 255.0;
  gl_FragColor = vec4( clamp( col, 0.0, 1.0 ), 1.0 );
}
`;

// ------------------------------------------------------ depth of field ----
// The stage's depth of field (CONTRACT 9.4 setFocus; no gameplay view uses it). A world pixel's
// circle of confusion goes from 0 at the focus distance to 1 at distance + range (uFocus.xy);
// whatever is nearer than the focus, and the first-person layer, stays sharp. The strength
// (uFocus.z) scales the blend toward the blurred background in the final pass only.
const FOCUS = /* glsl */ `
uniform vec3 uFocus;
float focusCoc( float raw ) {
  if ( raw < ${VIEW_DEPTH_RANGE.toFixed(2)} ) return 0.0;
  return smoothstep( uFocus.x, uFocus.x + uFocus.y, linearDepth( raw ) );
}
`;

// The background-only blur chain. DOF_PREFILTER (scene -> 1/2): each texel is the 2x2 block of
// scene pixels it covers, each weighted by how far behind the focus it is and premultiplied
// (rgb * w, w), so nothing in focus or in front of it enters the blur. Without it (1/2 -> 1/4 ->
// 1/8): four bilinear taps, a 4x4 box of the level above. The final pass divides by w, so no
// soldier's colour bleeds into the blurred background round his silhouette.
export const DOF_DOWN_FRAGMENT = /* glsl */ `
${DEPTH}
${FOCUS}
uniform sampler2D tSrc;
uniform vec2 uSrcTexel;
varying vec2 vUv;
#ifdef DOF_PREFILTER
vec4 weighed( vec2 uv ) {
  vec3 c = textureLod( tSrc, uv, 0.0 ).rgb;
  float w = clamp( focusCoc( textureLod( tDepth, uv, 0.0 ).r ) * 8.0, 0.0, 1.0 );
  if ( any( isnan( c ) ) || any( isinf( c ) ) ) return vec4( 0.0 );
  // A hot pixel (the sun disc) would bloom into a disc of its own: held to a bright white.
  return vec4( min( c, vec3( 32.0 ) ) * w, w );
}
#endif
void main() {
  #ifdef DOF_PREFILTER
    vec2 h = 0.5 * uSrcTexel;
    vec4 s = weighed( vUv + vec2( - h.x, - h.y ) ) + weighed( vUv + vec2( h.x, - h.y ) )
      + weighed( vUv + vec2( - h.x, h.y ) ) + weighed( vUv + vec2( h.x, h.y ) );
  #else
    vec2 o = uSrcTexel;
    vec4 s = textureLod( tSrc, vUv + vec2( - o.x, - o.y ), 0.0 ) + textureLod( tSrc, vUv + vec2( o.x, - o.y ), 0.0 )
      + textureLod( tSrc, vUv + vec2( - o.x, o.y ), 0.0 ) + textureLod( tSrc, vUv + vec2( o.x, o.y ), 0.0 );
  #endif
  gl_FragColor = s * 0.25;
}
`;

const DOF_UNIFORMS_AT = 'uniform float uSharpen;\n';
const DOF_BLEND_AT = '  if ( blur > 0.002 ) {\n    vec2 o = uBlurTexel;';
const DOF_DECLARE = /* glsl */ `uniform sampler2D tDof;
uniform sampler2D tDofMid;
uniform vec2 uDofTexel;
${FOCUS}`;
const DOF_BLEND = /* glsl */ `  // ---- depth of field: behind the focus, toward the background-only blur (1/4 and 1/8 resolution)
  {
    float coc = focusCoc( textureLod( tDepth, uv, 0.0 ).r );
    if ( coc > 0.001 ) {
      vec2 o = uDofTexel * 0.5;
      vec4 far = textureLod( tDof, uv + vec2( - o.x, - o.y ), 0.0 ) + textureLod( tDof, uv + vec2( o.x, - o.y ), 0.0 )
        + textureLod( tDof, uv + vec2( - o.x, o.y ), 0.0 ) + textureLod( tDof, uv + vec2( o.x, o.y ), 0.0 );
      vec4 bg = mix( textureLod( tDofMid, uv, 0.0 ), far * 0.25, smoothstep( 0.25, 0.9, coc ) );
      // Where almost nothing around is background (inside a silhouette's edge) the pixel keeps its own colour.
      col = mix( col, bg.rgb / max( bg.a, 1e-4 ), coc * uFocus.z * smoothstep( 0.02, 0.3, bg.a ) );
    }
  }
`;

function insertOnce(source, anchor, text, before) {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + 1) >= 0) throw new Error(`postShaders: the depth of field anchor ${JSON.stringify(anchor.slice(0, 24))} is not in the final pass exactly once`);
  const cut = before ? at : at + anchor.length;
  return source.slice(0, cut) + text + source.slice(cut);
}

/**
 * The final pass with the depth of field: FINAL_FRAGMENT with the blend spliced in before the
 * pause blur. FINAL_FRAGMENT itself is never touched, so with the focus off the program is the
 * one the chain always ran.
 */
export const FINAL_DOF_FRAGMENT = insertOnce(insertOnce(FINAL_FRAGMENT, DOF_UNIFORMS_AT, DOF_DECLARE, false), DOF_BLEND_AT, DOF_BLEND, true);

// ------------------------------------------------------------- preview ----
// Tone-mapped blit of the preview stage into its panel rectangle, over a quiet
// dark backdrop. Premultiplied output, blended ONE / ONE_MINUS_SRC_ALPHA.
export const PREVIEW_FRAGMENT = /* glsl */ `
${COMMON}
uniform sampler2D tPreview;
uniform float uTime;
varying vec2 vUv;
vec3 rrtOdtFit( vec3 v ) {
  vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
  vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
  return a / b;
}
vec3 aces( vec3 color ) {
  const mat3 inputMat = mat3( vec3( 0.59719, 0.07600, 0.02840 ), vec3( 0.35458, 0.90834, 0.13383 ), vec3( 0.04823, 0.01566, 0.83777 ) );
  const mat3 outputMat = mat3( vec3( 1.60475, - 0.10208, - 0.00327 ), vec3( - 0.53108, 1.10813, - 0.07276 ), vec3( - 0.07367, - 0.00605, 1.07602 ) );
  color *= 1.0 / 0.6;
  color = outputMat * rrtOdtFit( inputMat * color );
  return clamp( color, 0.0, 1.0 );
}
vec3 toSrgb( vec3 c ) {
  return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 0.41666 ) ) - 0.055, step( vec3( 0.0031308 ), c ) );
}
void main() {
  vec4 src = textureLod( tPreview, vUv, 0.0 );
  float a = clamp( src.a, 0.0, 1.0 );
  vec3 object = toSrgb( aces( src.rgb / max( a, 1e-3 ) ) );
  // Backdrop: a soft pool of light on charcoal, darker toward the frame.
  vec2 q = vUv - vec2( 0.5, 0.46 );
  float pool = exp( - dot( q, q ) * 5.5 );
  vec3 back = mix( vec3( 0.030, 0.034, 0.038 ), vec3( 0.105, 0.112, 0.120 ), pool );
  back += ( hash12( gl_FragCoord.xy ) - 0.5 ) / 255.0;
  float backAlpha = 0.9;
  gl_FragColor = vec4( object * a + back * backAlpha * ( 1.0 - a ), a + backAlpha * ( 1.0 - a ) );
}
`;
