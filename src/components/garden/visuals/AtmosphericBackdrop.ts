import * as THREE from "three";
import { VisualQualityTier } from "./qualityConfig";
import { RippleSink } from "./TouchRippleController";

export interface AtmosphericBackdropOptions {
  tier?: VisualQualityTier;
}

const BACKDROP_VERTEX_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const BACKDROP_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec2 uViewport;
uniform vec2 uFlowerCenter;
uniform vec2 uGlowRadius;
uniform vec3 uFlowerGlowColor;
uniform float uBloomProgress;
uniform float uTier; // 0.0: off, 1.0: low, 2.0: medium, 3.0: high
uniform vec4 uTouchRipples[4];
uniform vec3 uPointer; // (x, y, intensity)

varying vec2 vUv;
varying vec3 vWorldPos;

// 2D Simplex Noise for Organic Atmospheric Vapor / Haze
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187,
                      0.366025403784439,
                     -0.577350269189626,
                      0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v -   i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 screenCoord = (vWorldPos.xy) / max(vec2(1.0), uViewport);
  
  // 1. Deep Celestial Nocturnal Gradient (Layer 0)
  // Base: deep midnight sapphire with vignette darkening in corners
  float radialDist = length(screenCoord * vec2(1.1, 0.9));
  float vignette = smoothstep(0.15, 1.25, radialDist);
  
  vec3 deepIndigo = vec3(0.024, 0.032, 0.065); // Nocturnal midnight sapphire
  vec3 midnightBlue = vec3(0.015, 0.020, 0.042); // Vignette corner depth
  vec3 upperTwilight = vec3(0.038, 0.052, 0.098); // Upper horizon twilight lift
  
  float vertGrad = smoothstep(-0.6, 0.6, screenCoord.y);
  vec3 baseBackdrop = mix(deepIndigo, upperTwilight, vertGrad * 0.45);
  baseBackdrop = mix(baseBackdrop, midnightBlue, vignette * 0.55);

  // Subtle ground-plane nocturnal coherence beneath the soil mound
  float groundHorizon = smoothstep(-0.12, -0.58, screenCoord.y);
  vec3 groundBounceTint = mix(vec3(0.032, 0.020, 0.036), uFlowerGlowColor * 0.22, 0.55);
  baseBackdrop += groundBounceTint * (groundHorizon * 0.45);

  // 2. Spatial Flower Illumination Glow (Layer 1)
  // Soft, localized ambient light radiating gently behind the flower head
  vec2 flowerOffset = (vWorldPos.xy - uFlowerCenter);
  // Subtle vertical asymmetry: softly breathes into the upper canopy, fades toward stem
  float yAsym = flowerOffset.y > 0.0 ? 0.92 : 1.15;
  vec2 normOffset = vec2(flowerOffset.x / max(1.0, uGlowRadius.x), (flowerOffset.y * yAsym) / max(1.0, uGlowRadius.y));
  float glowDist = length(normOffset);
  
  // Bloom expansion: radiance gently blossoms as flower blooms
  float bloom = clamp(uBloomProgress, 0.0, 1.0);
  float glowRadiusScale = 1.0 + 0.20 * bloom;
  float glowDistScaled = glowDist / glowRadiusScale;
  
  // Dual-envelope falloff: combines a smoothstep inner core with a gentle exponential tail
  // Zero visible circular ring or edge - fades completely seamlessly into the nocturnal background
  float coreFalloff = smoothstep(1.35, 0.0, glowDistScaled);
  float tailFalloff = exp(-glowDistScaled * 1.85);
  float flowerHalo = (0.50 * coreFalloff + 0.50 * tailFalloff) * (0.35 + 0.65 * bloom);
  vec3 illuminatedBackdrop = baseBackdrop + uFlowerGlowColor * flowerHalo;

  // 3. Living Atmospheric Haze & Ambient Movement (Layer 2)
  if (uTier >= 2.0) { // Medium & High quality tiers
    vec2 hazeCoord = vWorldPos.xy * 0.0012;
    
    // Multi-harmonic slow organic drift (0.024 rad/s and 0.016 rad/s)
    vec2 drift1 = hazeCoord + vec2(sin(uTime * 0.024) * 0.12, uTime * 0.018);
    vec2 drift2 = hazeCoord * 1.75 + vec2(uTime * 0.012, cos(uTime * 0.016) * 0.10);
    
    float noise1 = snoise(drift1);
    float noise2 = (uTier >= 3.0) ? snoise(drift2) * 0.5 : 0.0;
    float haze = (noise1 + noise2) * 0.5;
    
    // Visible gentle atmospheric density shift (~8-10 RGB steps, never harsh or distracting)
    vec3 hazeTint = vec3(0.045, 0.055, 0.085);
    illuminatedBackdrop += hazeTint * (haze * 0.35);
  }

  // 4. Interactive Pointer Ambient Illumination
  if (uPointer.z > 0.001) {
    float pointerDist = length(vWorldPos.xy - uPointer.xy);
    float pointerHalo = exp(-pointerDist / 180.0) * uPointer.z * 0.045;
    vec3 pointerTint = mix(vec3(0.08, 0.09, 0.14), uFlowerGlowColor * 0.52, 0.45);
    illuminatedBackdrop += pointerTint * pointerHalo;
  }

  // 5. Interactive Touch Ripple Back-Illumination
  float rippleGlow = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 r = uTouchRipples[i];
    if (r.w <= 0.001) continue;
    float age = uTime - r.z;
    if (age <= 0.0 || age > 3.0) continue;
    float waveDist = length(vWorldPos.xy - r.xy);
    float waveFront = age * 180.0;
    float distDiff = waveDist - waveFront;
    if (abs(distDiff) < 70.0) {
      float env = exp(-(distDiff * distDiff) / 1450.0) * exp(-age * 1.15) * r.w;
      rippleGlow += env * 0.032;
    }
  }
  vec3 rippleTint = mix(vec3(0.08, 0.06, 0.10), uFlowerGlowColor * 0.42, 0.55);
  illuminatedBackdrop += rippleTint * rippleGlow;

  gl_FragColor = vec4(illuminatedBackdrop, 1.0);
}
`;

/**
 * AtmosphericBackdrop
 *
 * Full-screen GPU-accelerated atmospheric depth layer for the Main Garden.
 * Provides deep celestial nocturnal gradient, soft radial spatial illumination
 * behind the flower, and living, ultra-slow procedural ambient haze.
 * Situated at Z = -1200 (deepest background layer).
 */
export class AtmosphericBackdrop implements RippleSink {
  public readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly ripples: THREE.Vector4[] = [
    new THREE.Vector4(0, 0, -100, 0),
    new THREE.Vector4(0, 0, -100, 0),
    new THREE.Vector4(0, 0, -100, 0),
    new THREE.Vector4(0, 0, -100, 0),
  ];
  private nextRippleIndex = 0;
  private startTime = 0;
  private isDisposed = false;

  constructor(options?: AtmosphericBackdropOptions) {
    this.geometry = new THREE.PlaneGeometry(1, 1);

    const tierValue =
      options?.tier === "off"
        ? 0.0
        : options?.tier === "low"
          ? 1.0
          : options?.tier === "medium"
            ? 2.0
            : 3.0; // default high

    this.material = new THREE.ShaderMaterial({
      vertexShader: BACKDROP_VERTEX_SHADER,
      fragmentShader: BACKDROP_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0.0 },
        uViewport: { value: new THREE.Vector2(720, 1280) },
        uFlowerCenter: { value: new THREE.Vector2(0.0, 35.0) },
        uGlowRadius: { value: new THREE.Vector2(240.0, 280.0) },
        uFlowerGlowColor: { value: new THREE.Vector3(0.14, 0.11, 0.13) },
        uBloomProgress: { value: 0.0 },
        uTier: { value: tierValue },
        uPointer: { value: new THREE.Vector3(0.0, 0.0, 0.0) },
        uTouchRipples: { value: this.ripples },
      },
      depthWrite: false,
      depthTest: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = "AtmosphericBackdropMesh";
    this.mesh.position.set(0, 35, -1200);
    this.mesh.renderOrder = -100;
    this.mesh.frustumCulled = false;
  }

  public update(now: number): void {
    if (this.isDisposed) return;
    if (this.startTime === 0) this.startTime = now;
    const elapsed = (now - this.startTime) / 1000.0;
    this.material.uniforms.uTime.value = elapsed;
  }

  public setBloomProgress(progress: number): void {
    if (this.isDisposed) return;
    this.material.uniforms.uBloomProgress.value = Math.max(0, Math.min(1.0, progress));
  }

  public updateViewport(viewW: number, viewH: number, centerY = 35): void {
    if (this.isDisposed) return;
    // Oversize slightly by 10% to ensure seamless edge coverage across aspect shifts
    this.mesh.scale.set(viewW * 1.1, viewH * 1.1, 1);
    this.mesh.position.set(0, centerY, -1200);
    this.material.uniforms.uViewport.value.set(viewW, viewH);
  }

  public setPointerDisturbance(x: number, y: number, intensity: number): void {
    if (this.isDisposed) return;
    this.material.uniforms.uPointer.value.set(x, y, Math.max(0.0, Math.min(1.5, intensity)));
  }

  public addRipple(worldX: number, worldY: number, intensity = 1.0): void {
    if (this.isDisposed) return;
    this.setPointerDisturbance(worldX, worldY, intensity);
    const nowSec = this.material.uniforms.uTime.value;
    const target = this.ripples[this.nextRippleIndex];
    target.set(worldX, worldY, nowSec, intensity);
    this.nextRippleIndex = (this.nextRippleIndex + 1) % 4;
  }

  public setFlowerCenter(x: number, y: number): void {
    if (this.isDisposed) return;
    this.material.uniforms.uFlowerCenter.value.set(x, y);
  }

  public setFlowerGlowColor(r: number, g: number, b: number): void {
    if (this.isDisposed) return;
    this.material.uniforms.uFlowerGlowColor.value.set(r, g, b);
  }

  public setFlowerIllumination(
    centerX: number,
    centerY: number,
    radiusX?: number,
    radiusY?: number,
    glowColor?: { r: number; g: number; b: number }
  ): void {
    if (this.isDisposed) return;
    this.material.uniforms.uFlowerCenter.value.set(centerX, centerY);
    if (radiusX !== undefined && radiusY !== undefined) {
      this.material.uniforms.uGlowRadius.value.set(radiusX, radiusY);
    }
    if (glowColor) {
      this.material.uniforms.uFlowerGlowColor.value.set(glowColor.r, glowColor.g, glowColor.b);
    }
  }

  public setTier(tier: VisualQualityTier): void {
    if (this.isDisposed) return;
    const tierValue =
      tier === "off" ? 0.0 : tier === "low" ? 1.0 : tier === "medium" ? 2.0 : 3.0;
    this.material.uniforms.uTier.value = tierValue;
  }

  public dispose(): void {
    this.isDisposed = true;
    this.geometry.dispose();
    this.material.dispose();
  }
}
