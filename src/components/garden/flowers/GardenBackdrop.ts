import lilyumData from "../lilyumData.json";
import { srgbToLinear, smooth } from "./baseUtils";

interface DustParticle {
  ux: number;
  uy: number;
  sp: number;
  ph: number;
  f: number;
}

interface StaticSoilBuffers {
  count: number;
  wx: Float32Array;
  wy: Float32Array;
  rLin: Float32Array;
  gLin: Float32Array;
  bLin: Float32Array;
}

let cachedSoilBuffers: StaticSoilBuffers | null = null;

function getPrecomputedSoilBuffers(): StaticSoilBuffers {
  if (cachedSoilBuffers) return cachedSoilBuffers;

  const soil = lilyumData.soil;
  const count = soil.dx.length;
  const wx = new Float32Array(count);
  const wy = new Float32Array(count);
  const rLin = new Float32Array(count);
  const gLin = new Float32Array(count);
  const bLin = new Float32Array(count);

  const halfW = lilyumData.W / 2;
  const halfH = lilyumData.H / 2;
  const gx = lilyumData.gx;
  const gy = lilyumData.gy;

  for (let i = 0; i < count; i++) {
    const dx = soil.dx[i];
    const sy = soil.y[i];
    wx[i] = dx + gx - halfW;
    wy[i] = halfH - sy;

    // Subtle integration lighting: stem-base crevice AO + soft central canopy glow + gentle perimeter night falloff
    const distRoot = Math.hypot(dx, gy - sy);
    const rootCrevice = distRoot < 28 ? 0.84 + 0.16 * smooth(distRoot / 28) : 1.0;

    const dCanopy = Math.hypot(dx / 160, (sy - 1015) / 40);
    const centerGlow = 1.0 + 0.08 * Math.exp(-dCanopy * dCanopy);

    const edgeNorm = Math.min(1.0, Math.abs(dx) / 340);
    const edgeFalloff = 1.0 - 0.13 * (edgeNorm * edgeNorm);

    const shade = 0.8 * rootCrevice * centerGlow * edgeFalloff;
    rLin[i] = srgbToLinear(soil.col[i][0] * shade);
    gLin[i] = srgbToLinear(soil.col[i][1] * shade);
    bLin[i] = srgbToLinear(soil.col[i][2] * shade);
  }

  cachedSoilBuffers = { count, wx, wy, rLin, gLin, bLin };
  return cachedSoilBuffers;
}

export type AddPointFn = (
  x: number,
  y: number,
  z: number,
  r: number,
  g: number,
  b: number,
) => void;

export type AddPointDirectFn = (
  wx: number,
  wy: number,
  wz: number,
  r: number,
  g: number,
  b: number,
) => void;

/**
 * Reusable garden backdrop renderer providing ambient atmospheric stardust and
 * ground soil mound across all flower models in the main garden scene.
 */
export class GardenBackdrop {
  private dustParticles: DustParticle[] = [];
  private readonly soilBuffers: StaticSoilBuffers;
  private readonly W = lilyumData.W;
  private readonly H = lilyumData.H;
  private readonly S = lilyumData.S;
  private readonly gx = lilyumData.gx;
  private readonly gy = lilyumData.gy;
  private readonly T_B0 = lilyumData.T_B0;

  constructor() {
    this.soilBuffers = getPrecomputedSoilBuffers();
    this.initDust();
  }

  private initDust() {
    let s = 42;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    // Calibrated atmospheric dust count: 450 particles (reduced from 750 to eliminate clutter)
    for (let i = 0; i < 450; i++) {
      this.dustParticles.push({
        ux: rand(),
        uy: rand(),
        sp: 4 + rand() * 10, // Gentle drift speed [4, 14] units/s (was [7, 23])
        ph: rand() * Math.PI * 2,
        f: 0.8 + rand() * 2.2, // Gentle shimmer frequency [0.8, 3.0] rad/s (was [1.2, 4.2])
      });
    }
  }

  /**
   * High-speed direct buffer path eliminating per-frame soil LUT conversions and sRGB checks.
   */
  renderIntoBuffers(
    t: number,
    hx: number,
    hy: number,
    viewW: number,
    viewH: number,
    centerY: number,
    positions: Float32Array,
    colors: Float32Array,
    maxParticles: number,
    zScale = 1.0,
  ): number {
    let pIdx = 0;
    const halfH = viewH / 2;
    const bottomY = centerY - halfH;
    const headWorldX = hx - this.W / 2;
    const headWorldY = this.H / 2 - hy;
    const dustZ = -1000 * zScale;

    for (let i = 0; i < this.dustParticles.length; i++) {
      if (pIdx >= maxParticles) break;
      const d = this.dustParticles[i];

      const shimmer = 0.5 + 0.5 * Math.sin(t * d.f + d.ph);
      const tw = 0.30 + 0.55 * (shimmer * shimmer);

      let localY = (d.uy * viewH - t * d.sp) % viewH;
      if (localY < 0) localY += viewH;

      const swayDrift = Math.sin(t * 0.45 + d.ph) * 12.0 * Math.sin(d.ph * 2.0);
      const posX = (d.ux - 0.5) * viewW + swayDrift;
      const posY = bottomY + localY;

      const distSq = (posX - headWorldX) * (posX - headWorldX) + (posY - headWorldY) * (posY - headWorldY);
      let headClearance = 1.0;
      if (distSq < 12100.0) {
        const distToHead = Math.sqrt(distSq);
        headClearance = Math.max(0.18, Math.pow(distToHead / 110.0, 1.6));
      }

      const factor = tw * 0.32 * headClearance;
      const i3 = pIdx * 3;
      positions[i3] = posX;
      positions[i3 + 1] = posY;
      positions[i3 + 2] = dustZ;

      colors[i3] = srgbToLinear(255 * factor);
      colors[i3 + 1] = srgbToLinear(200 * factor);
      colors[i3 + 2] = srgbToLinear(235 * factor);
      pIdx++;
    }

    const soil = this.soilBuffers;
    const soilZ = -500 * zScale;
    const soilLimit = Math.min(soil.count, maxParticles - pIdx);
    for (let i = 0; i < soilLimit; i++) {
      const i3 = pIdx * 3;
      positions[i3] = soil.wx[i];
      positions[i3 + 1] = soil.wy[i];
      positions[i3 + 2] = soilZ;

      colors[i3] = soil.rLin[i];
      colors[i3 + 1] = soil.gLin[i];
      colors[i3 + 2] = soil.bLin[i];
      pIdx++;
    }

    return pIdx;
  }

  render(
    t: number,
    hx: number,
    hy: number,
    viewW: number,
    viewH: number,
    centerY: number,
    addPoint: AddPointFn,
    addPointDirect: AddPointDirectFn,
    colorAccent?: { r: number; g: number; b: number },
  ) {
    void colorAccent;
    // 1. Ambient Atmospheric Stardust across the ENTIRE viewport
    const halfH = viewH / 2;
    const bottomY = centerY - halfH;
    const headWorldX = hx - this.W / 2;
    const headWorldY = this.H / 2 - hy;

    for (let i = 0; i < this.dustParticles.length; i++) {
      const d = this.dustParticles[i];

      const shimmer = 0.5 + 0.5 * Math.sin(t * d.f + d.ph);
      const tw = 0.30 + 0.55 * (shimmer * shimmer);

      let localY = (d.uy * viewH - t * d.sp) % viewH;
      if (localY < 0) localY += viewH;

      const swayDrift = Math.sin(t * 0.45 + d.ph) * 12.0 * Math.sin(d.ph * 2.0);
      const posX = (d.ux - 0.5) * viewW + swayDrift;
      const posY = bottomY + localY;

      const distToHead = Math.hypot(posX - headWorldX, posY - headWorldY);
      const headClearance = distToHead < 110.0 ? Math.max(0.18, Math.pow(distToHead / 110.0, 1.6)) : 1.0;

      const factor = tw * 0.32 * headClearance;

      addPointDirect(
        posX,
        posY,
        -1000,
        255 * factor,
        200 * factor,
        235 * factor,
      );
    }

    // 2. Celestial Sacred Geometry Rings ("Seed of Life" - disabled in Main Garden)

    // 3. Soil Mound (5000 particles)
    const soil = lilyumData.soil;
    for (let i = 0; i < soil.dx.length; i++) {
      addPoint(
        soil.dx[i] + this.gx,
        soil.y[i],
        -500,
        soil.col[i][0] * 0.8,
        soil.col[i][1] * 0.8,
        soil.col[i][2] * 0.8,
      );
    }
  }

}
