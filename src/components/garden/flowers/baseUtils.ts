import { getSharpDotTexture, getSoftGlowTexture } from "../LilyumEngine";

export { getSharpDotTexture, getSoftGlowTexture };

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
 * Exact sRGB to Linear conversion for Three.js SRGBColorSpace pipeline.
 */
export function srgbToLinear(c255: number): number {
  const c = Math.min(1, Math.max(0, c255 / 255));
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export interface MidribResult {
  us: Float32Array;
  r: Float32Array;
  h: Float32Array;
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
): MidribResult {
  const us = new Float32Array(K + 1);
  const r = new Float32Array(K + 1);
  const h = new Float32Array(K + 1);
  const ds = L / K;
  let sumR = 0;
  let sumH = 0;

  for (let i = 1; i <= K; i++) {
    const u = i / K;
    us[i] = u;
    const al = a0 + curl * Math.pow(u, 1.6);
    sumR += Math.sin(al) * ds;
    sumH += Math.cos(al) * ds;
    r[i] = sumR;
    h[i] = sumH;
  }
  return { us, r, h };
}

/**
 * Fast O(1) linear interpolation along integrated midrib curve.
 */
export function interpMidrib(
  u: number,
  rArr: Float32Array,
  hArr: Float32Array,
  K = 40,
): { r: number; h: number } {
  const clampedU = Math.max(0, Math.min(1, u));
  const idx = clampedU * K;
  const i = Math.min(K - 1, Math.floor(idx));
  const frac = idx - i;

  const r = rArr[i] + (rArr[i + 1] - rArr[i]) * frac;
  const h = hArr[i] + (hArr[i + 1] - hArr[i]) * frac;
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
