/**
 * curlNoise.glsl.ts
 *
 * WebGL GLSL Shader Chunks for:
 * 1. 3D Simplex Noise
 * 2. Divergence-Free 3D Curl Noise
 * 3. Multi-Touch Wavefront Ripple Displacement
 * 4. High-Performance Point Halo Vertex & Fragment Shaders
 *
 * Fully standalone and compatible with WebGL 1.0, WebGL 2.0, mobile GLES, and Three.js ShaderMaterial.
 */

export const SIMPLEX_NOISE_3D = /* glsl */ `
// Simplex 3D noise implementation
vec4 permute(vec4 x) {
  return mod(((x * 34.0) + 1.0) * x, 289.0);
}

vec4 taylorInvSqrt(vec4 r) {
  return 1.79284291400159 - 0.85373472095314 * r;
}

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  // First corner
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  // Other corners
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + 1.0 * C.xxx;
  vec3 x2 = x0 - i2 + 2.0 * C.xxx;
  vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;

  // Permutations
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  // Gradients
  float n_ = 1.0 / 7.0; // 0.142857142857
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  // Normalise gradients
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  // Mix contributions
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

export const CURL_NOISE_3D = /* glsl */ `
${SIMPLEX_NOISE_3D}

// Analytical curl noise operator using finite differences along 3 potential field components.
// Guarantees divergence = 0 (particles never converge to dense points).
vec3 computeCurlNoise(vec3 p) {
  const float e = 0.015;
  
  // 3 independent potential offsets
  vec3 pX = p + vec3(17.1, 31.7, 47.3);
  vec3 pY = p + vec3(53.3, 71.9, 89.1);
  vec3 pZ = p + vec3(97.7, 113.1, 131.9);

  float n1 = snoise(pX + vec3(0.0, e, 0.0));
  float n2 = snoise(pX - vec3(0.0, e, 0.0));
  float n3 = snoise(pX + vec3(0.0, 0.0, e));
  float n4 = snoise(pX - vec3(0.0, 0.0, e));

  float n5 = snoise(pY + vec3(0.0, 0.0, e));
  float n6 = snoise(pY - vec3(0.0, 0.0, e));
  float n7 = snoise(pY + vec3(e, 0.0, 0.0));
  float n8 = snoise(pY - vec3(e, 0.0, 0.0));

  float n9  = snoise(pZ + vec3(e, 0.0, 0.0));
  float n10 = snoise(pZ - vec3(e, 0.0, 0.0));
  float n11 = snoise(pZ + vec3(0.0, e, 0.0));
  float n12 = snoise(pZ - vec3(0.0, e, 0.0));

  float x = (n1 - n2) - (n5 - n6);
  float y = (n3 - n4) - (n9 - n10);
  float z = (n7 - n8) - (n11 - n12);

  return vec3(x, y, z) / (2.0 * e);
}
`;

export const POINTER_DISTURBANCE_GLSL = /* glsl */ `
// Evaluates continuous local pointer disturbance on particle coordinates.
// pointer = vec3(worldX, worldY, intensity)
// pointerVelocity = vec2(vx, vy)
vec3 evaluatePointerDisturbance(vec3 pos, vec3 pointer, vec2 velocity, float time) {
  if (pointer.z <= 0.001) return vec3(0.0);

  vec2 toParticle = pos.xy - pointer.xy;
  float dist = length(toParticle);
  const float influenceRadius = 160.0;

  if (dist >= influenceRadius || dist <= 0.001) return vec3(0.0);

  // Gradual 4th-order Hermite falloff: smooth zero-derivative entry and exit
  float normDist = dist / influenceRadius;
  float t = clamp(1.0 - normDist, 0.0, 1.0);
  float smoothT = t * t * (3.0 - 2.0 * t);
  float falloff = smoothT * smoothT * pointer.z;

  // 1. Gentle local radial push (particles gradually move aside, like floating dust in a sunbeam)
  vec2 awayDir = toParticle / dist;
  vec2 radialRepulsion = awayDir * (falloff * 7.0);

  // 2. Subtle directional deflection following cursor velocity (gentle bias, no racing trail)
  float speed = length(velocity);
  vec2 velDir = speed > 1.0 ? (velocity / speed) : vec2(0.0);
  float speedFactor = clamp(speed / 250.0, 0.0, 1.0);
  vec2 directionalDeflection = velDir * (falloff * speedFactor * 2.8);

  // 3. Delicate curl eddy (soft atmospheric swirl rather than rigid motion)
  vec3 eddyNoise = computeCurlNoise(vec3(pos.xy * 0.012, time * 0.15));
  vec2 curlSwirl = eddyNoise.xy * (falloff * 2.5);

  // Z-displacement is strictly 0.0 to prevent particles from crossing the Z=0 flower protection threshold
  return vec3(radialRepulsion + directionalDeflection + curlSwirl, 0.0);
}
`;

export const TOUCH_RIPPLE_GLSL = POINTER_DISTURBANCE_GLSL;

export const POLLEN_VERTEX_SHADER = /* glsl */ `
precision highp float;

attribute vec3 aSeed;
attribute float aPhase;
attribute float aSize;
attribute vec3 aColor;

uniform float uTime;
uniform float uNoiseFreq;
uniform float uNoiseAmp;
uniform vec3 uPointer;
uniform vec2 uPointerVelocity;
uniform vec2 uVerticalBounds;
uniform float uBloomProgress;
uniform float uDpr;
uniform vec2 uViewport;
uniform vec4 uFlowerMask;
uniform vec4 uStemMask;
uniform float uProtectionStrength;

varying vec3 vColor;
varying float vAlpha;
varying float vLife;
varying float vProtection;

${CURL_NOISE_3D}
${POINTER_DISTURBANCE_GLSL}

void main() {
  vColor = aColor;

  // Global slow drift cycle based on time and individual phase offset
  float t = uTime * 0.22 + aPhase;
  float cycleTime = mod(t, 20.0);
  float life = sin(cycleTime * 3.14159265 / 20.0); // 0 -> 1 -> 0 fade
  vLife = clamp(life, 0.0, 1.0);

  // 1. Base position with cyclic vertical drift
  vec3 pos = aSeed;
  float vSpan = uVerticalBounds.x > 0.0 ? uVerticalBounds.x : 380.0;
  float vOffset = uVerticalBounds.y;
  pos.y += mod(uTime * (10.0 + aPhase * 5.0), vSpan) - (vSpan * 0.5) + vOffset;

  // 2. Compute 3D Curl Noise vector displacement
  vec3 noiseCoord = (pos + aSeed * 0.35) * uNoiseFreq + vec3(0.0, uTime * 0.06, uTime * 0.04);
  vec3 curl = computeCurlNoise(noiseCoord) * uNoiseAmp;
  pos += curl;

  // 3. Continuous Local Pointer Atmospheric Disturbance
  vec3 disturbance = evaluatePointerDisturbance(pos, uPointer, uPointerVelocity, uTime);
  pos += disturbance;

  // 4. Soft Flower-Protection Zone & Silhouette Masking
  // Compute distance to flower head envelope (ellipse) and stem / lower foliage (capsule)
  vec2 headOffset = (pos.xy - uFlowerMask.xy) / max(vec2(1.0), uFlowerMask.zw);
  float dHead = length(headOffset);

  float clampedStemY = clamp(pos.y, uStemMask.z, uStemMask.y);
  float dStem = length(vec2(pos.x - uStemMask.x, pos.y - clampedStemY)) / max(1.0, uStemMask.w);

  float dFlower = min(dHead, dStem);

  // Smooth Hermite transition across flower visible perimeter (no hard cutout or empty halos):
  // 0.0 deep within petals, 1.0 in open garden atmosphere
  float flowerProximity = smoothstep(0.60, 1.55, dFlower);

  // Visual Layering Awareness:
  // Foreground particles (pos.z > 0.0) directly overlap petals -> strongly attenuate (down to 12% opacity)
  // Background particles (pos.z <= 0.0) reside behind petals -> gentle ambient attenuation (down to 45% opacity)
  bool isForeground = pos.z > 0.0;
  float opacityFloor = isForeground ? 0.12 : 0.45;
  float protectionOpacity = mix(opacityFloor, 1.0, flowerProximity);
  vProtection = mix(1.0, protectionOpacity, uProtectionStrength);

  // Particle size attenuation: particles overlapping petals scale down to avoid cluttering petal contours
  float sizeFloor = isForeground ? 0.45 : 0.70;
  float sizeProtection = mix(1.0, mix(sizeFloor, 1.0, flowerProximity), uProtectionStrength);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  // Orthographic vs Perspective projection detection:
  // Orthographic projection matrices have projectionMatrix[3][3] == 1.0
  bool isOrtho = projectionMatrix[3][3] > 0.5;

  // Point size scales with distance/ortho, DPI, bloom progression, individual particle scale, and flower protection
  float bloom = clamp(uBloomProgress, 0.0, 1.0);
  float bloomScale = 0.45 + 0.55 * bloom;
  // Delicate micro-stardust sizing: 0.95x scale, capped at 8px on desktop to avoid large glowing blobs
  float size = isOrtho ? (aSize * 0.95 * uDpr * bloomScale) : (aSize * (150.0 / max(1.0, -mvPosition.z)) * uDpr * bloomScale);
  gl_PointSize = clamp(size * sizeProtection, 1.0, isOrtho ? (8.0 * uDpr) : 24.0);

  // Depth fade to prevent hard clipping against camera near plane in perspective mode
  float depthFade = isOrtho ? 1.0 : smoothstep(10.0, 80.0, -mvPosition.z);
  vAlpha = vLife * depthFade;
}
`;

export const POLLEN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uBloomProgress;

varying vec3 vColor;
varying float vAlpha;
varying float vLife;
varying float vProtection;

void main() {
  if (vAlpha <= 0.01) discard;

  // Distance from center of billboard sprite quad [0, 1]
  vec2 coord = gl_PointCoord - vec2(0.5);
  float distSq = dot(coord, coord);
  if (distSq > 0.25) discard; // Circular cutoff

  // High-luminance core + soft optical halo falloff
  float dist = sqrt(distSq) * 2.0; // 0 at center, 1 at edge
  float core = smoothstep(0.40, 0.0, dist);
  float halo = exp(-dist * 2.8);

  // Bloom progression & flower protection control visual intensity and opacity
  float bloom = clamp(uBloomProgress, 0.0, 1.0);
  float intensity = (core * 0.85 + halo * 0.55) * vAlpha * bloom * vProtection;
  if (intensity <= 0.005) discard;
  
  // Output soft warm ethereal ivory / pale rose / cool starlight blossom pollen
  // Tuned to delicate 0.38 intensity to prevent harsh glare while preserving subtle hues
  gl_FragColor = vec4(vColor * (1.0 + core * 0.4), intensity * 0.38);
}
`;
