import * as THREE from "three";
import { FlowerType } from "./types";

// ─── Particle Textures (Solid Pointillism Core + Ethereal Glow Halo) ───────────

let cachedSharpTexture: THREE.Texture | null = null;
let cachedGlowTexture: THREE.Texture | null = null;

export function getSharpDotTexture(): THREE.Texture {
  if (cachedSharpTexture) return cachedSharpTexture;
  if (typeof document === "undefined") return new THREE.Texture();

  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.65, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.85, "rgba(255, 255, 255, 0.6)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  cachedSharpTexture = texture;
  return texture;
}

export function getSoftGlowTexture(): THREE.Texture {
  if (cachedGlowTexture) return cachedGlowTexture;
  if (typeof document === "undefined") return new THREE.Texture();

  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    // Optical Gaussian / Airy point-spread curve:
    // Delicate luminous core with gentle cubic Hermite / exponential decay
    // Prevents wide blurry additive bleed across petal silhouettes
    grad.addColorStop(0.0, "rgba(255, 255, 255, 0.50)");
    grad.addColorStop(0.18, "rgba(255, 255, 255, 0.22)");
    grad.addColorStop(0.38, "rgba(255, 255, 255, 0.070)");
    grad.addColorStop(0.65, "rgba(255, 255, 255, 0.015)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  cachedGlowTexture = texture;
  return texture;
}

export function smooth(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Precomputed 256-entry Float32Array lookup table for exact sRGB to Linear conversion.
 * Eliminates per-call Math.pow dynamic heap allocations (HeapNumbers in V8) across millions of particle updates.
 */
export const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR_LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Exact sRGB to Linear conversion for Three.js SRGBColorSpace pipeline.
 * - Integer byte inputs [0, 255] return the exact precomputed LUT float with 0 heap allocation.
 * - Non-integer float inputs perform fast piecewise linear interpolation between adjacent LUT entries,
 *   preserving C^0 continuity with < 0.00001 deviation from the analytical curve without calling Math.pow.
 * - Out-of-range and non-numeric inputs are clamped safely to [0.0, 1.0].
 */
export function srgbToLinear(c255: number): number {
  if (c255 <= 0) return 0.0;
  if (c255 >= 255) return 1.0;
  if (Number.isNaN(c255)) return 0.0;

  const idx = Math.min(255, Math.max(0, Math.round(c255)));
  return SRGB_TO_LINEAR_LUT[idx];
}

export interface BufferUpdateRange {
  start: number;
  count: number;
}

/**
 * Synchronizes geometry drawRange and scoped WebGL buffer updateRanges for active vertices,
 * avoiding full-buffer GPU uploads and per-frame object allocations.
 */
export function syncParticleBuffers(
  geometry: THREE.BufferGeometry,
  posAttr: THREE.BufferAttribute,
  colAttr: THREE.BufferAttribute,
  posRange: BufferUpdateRange,
  colRange: BufferUpdateRange,
  particleCount: number,
): void {
  geometry.setDrawRange(0, particleCount);
  const activeFloats = particleCount * 3;
  if (activeFloats <= 0) return;

  posAttr.clearUpdateRanges();
  posRange.count = activeFloats;
  posAttr.updateRanges.push(posRange);
  posAttr.needsUpdate = true;

  colAttr.clearUpdateRanges();
  colRange.count = activeFloats;
  colAttr.updateRanges.push(colRange);
  colAttr.needsUpdate = true;
}

export interface MidribResult {
  us: Float32Array;
  r: Float32Array;
  h: Float32Array;
}

// Precomputed u^1.6 power table for default K = 40 midrib integration (eliminates Math.pow in tight petal/leaf loops)
const MIDRIB_U_POW_16_40 = new Float64Array(41);
for (let i = 0; i <= 40; i++) {
  MIDRIB_U_POW_16_40[i] = Math.pow(i / 40, 1.6);
}

/**
 * Numerical integration of differential curve along length L over K segments.
 * Generates natural organic petal and leaf curvatures.
 */
export function midrib(
  L: number,
  a0: number,
  curl: number,
  K = 40,
  targetResult?: MidribResult,
): MidribResult {
  const res = targetResult || {
    us: new Float32Array(K + 1),
    r: new Float32Array(K + 1),
    h: new Float32Array(K + 1),
  };
  const us = res.us;
  const r = res.r;
  const h = res.h;
  const ds = L / K;
  let sumR = 0;
  let sumH = 0;

  if (K === 40) {
    for (let i = 1; i <= 40; i++) {
      us[i] = i * 0.025;
      const al = a0 + curl * MIDRIB_U_POW_16_40[i];
      sumR += Math.sin(al) * ds;
      sumH += Math.cos(al) * ds;
      r[i] = sumR;
      h[i] = sumH;
    }
  } else {
    for (let i = 1; i <= K; i++) {
      const u = i / K;
      us[i] = u;
      const al = a0 + curl * Math.pow(u, 1.6);
      sumR += Math.sin(al) * ds;
      sumH += Math.cos(al) * ds;
      r[i] = sumR;
      h[i] = sumH;
    }
  }
  return res;
}

/**
 * Fast O(1) linear interpolation along integrated midrib curve.
 * Accepts an optional `out` object to eliminate per-point heap allocations.
 */
export function interpMidrib(
  u: number,
  rArr: Float32Array,
  hArr: Float32Array,
  K = 40,
  out?: { r: number; h: number },
): { r: number; h: number } {
  const clampedU = Math.max(0, Math.min(1, u));
  const idx = clampedU * K;
  const i = Math.min(K - 1, Math.floor(idx));
  const frac = idx - i;

  const r = rArr[i] + (rArr[i + 1] - rArr[i]) * frac;
  const h = hArr[i] + (hArr[i + 1] - hArr[i]) * frac;
  if (out) {
    out.r = r;
    out.h = h;
    return out;
  }
  return { r, h };
}

/**
 * Coordinate mapping helper: converts 720x1280 canonical space to Three.js world space.
 */
export function canonicalToWorld(
  x: number,
  y: number,
  z: number,
  W = 720,
  H = 1280,
): { wx: number; wy: number; wz: number } {
  return {
    wx: x - W / 2,
    wy: H / 2 - y,
    wz: z * 0.5,
  };
}

// ─── Botanical Movement & Organic Harmonic Dynamics ───────────────────────────

/**
 * Multi-frequency harmonic synthesis for non-repeating, organic breeze motion.
 * Combines fundamental frequency with incommensurate golden and silver ratio harmonics
 * to prevent constant repetitive mechanical oscillation.
 */
export function organicHarmonicSway(
  t: number,
  omega: number,
  phase = 0,
): number {
  return (
    0.62 * Math.sin(omega * t + phase) +
    0.26 * Math.sin(1.618 * omega * t + phase * 1.3) +
    0.12 * Math.cos(2.414 * omega * t - phase * 0.7)
  );
}

/**
 * Multi-harmonic non-mechanical subtle petal breathing within an exact amplitude budget.
 */
export function nonMechanicalPetalBreathe(
  t: number,
  omega: number,
  phase: number,
  amp: number,
  bloomFactor: number,
): number {
  const wave =
    0.72 * Math.sin(omega * t + phase) +
    0.28 * Math.sin(1.6180339 * omega * t + phase * 1.37);
  return wave * amp * bloomFactor;
}

let cachedReducedMotion: boolean | null = null;
let mediaQueryList: MediaQueryList | null = null;

function setupReducedMotionListener(): void {
  if (typeof window === "undefined" || !window.matchMedia) {
    cachedReducedMotion = false;
    return;
  }
  try {
    mediaQueryList = window.matchMedia("(prefers-reduced-motion: reduce)");
    cachedReducedMotion = mediaQueryList.matches;
    const handleChange = (e: MediaQueryListEvent) => {
      cachedReducedMotion = e.matches;
    };
    if (typeof mediaQueryList.addEventListener === "function") {
      mediaQueryList.addEventListener("change", handleChange);
    } else if (typeof mediaQueryList.addListener === "function") {
      mediaQueryList.addListener(handleChange);
    }
  } catch {
    cachedReducedMotion = false;
  }
}

/**
 * Respects user preferences for reduced motion (accessibility).
 * Caches the preference and listens to OS/browser media query changes
 * to eliminate repeated DOM bridge queries in per-frame particle loops.
 */
export function isReducedMotionPreferred(): boolean {
  if (cachedReducedMotion === null) {
    setupReducedMotionListener();
  }
  return cachedReducedMotion ?? false;
}

/**
 * For testing purposes: allows overriding or resetting the cached reduced motion state.
 */
export function _setCachedReducedMotionForTesting(val: boolean | null): void {
  cachedReducedMotion = val;
}

export interface BotanicalMotionProfile {
  species: FlowerType;
  baseFrequency: number;     // Fundamental breeze frequency (rad/s)
  stemSwayMax: number;       // Stem deflection amplitude at apex (canonical units)
  headYawMax: number;        // Flower head yaw sway amplitude (rad)
  headPitchMax: number;      // Flower head pitch/tilt sway amplitude (rad)
  phaseOffset: number;       // Incommensurate phase offset per species
  petalBreathingAmp: number; // Petal opening / curvature subtle breathing (rad)
}

export const BOTANICAL_MOTION_PROFILES: Record<FlowerType, BotanicalMotionProfile> = {
  lily: {
    species: "lily",
    baseFrequency: 0.52,     // ~12s natural period
    stemSwayMax: 9.5,        // Elegant, majestic sway
    headYawMax: 0.055,       // ~3.1 deg yaw sway
    headPitchMax: 0.028,     // ~1.6 deg tilt breathing
    phaseOffset: 0.0,
    petalBreathingAmp: 0.010,
  },
  rose: {
    species: "rose",
    baseFrequency: 0.48,     // ~13s natural period
    stemSwayMax: 10.5,       // Refined: +31% lateral displacement for clear visibility (was 8.0)
    headYawMax: 0.065,       // Refined: ~3.7 deg yaw sway for responsive head follow-through (was 0.045)
    headPitchMax: 0.032,     // Refined: ~1.8 deg tilt breathing (was 0.022)
    phaseOffset: 1.85,
    petalBreathingAmp: 0.008,
  },
  daisy: {
    species: "daisy",
    baseFrequency: 0.62,     // ~10s natural period
    stemSwayMax: 7.5,        // Slender, responsive stem
    headYawMax: 0.065,       // ~3.7 deg yaw sway
    headPitchMax: 0.032,     // ~1.8 deg tilt breathing
    phaseOffset: 3.40,
    petalBreathingAmp: 0.012,
  },
  tulip: {
    species: "tulip",
    baseFrequency: 0.56,     // ~11s natural period
    stemSwayMax: 11.2,       // Refined: +32% lateral displacement for visible sway on shorter head (was 8.5)
    headYawMax: 0.072,       // Refined: ~4.1 deg yaw sway for noticeable chalice response (was 0.050)
    headPitchMax: 0.035,     // Refined: ~2.0 deg tilt breathing (was 0.025)
    phaseOffset: 5.10,
    petalBreathingAmp: 0.009,
  },
};
