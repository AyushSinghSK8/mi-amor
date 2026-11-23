import lilyumData from "../lilyumData.json";

interface DustParticle {
  ux: number;
  uy: number;
  sp: number;
  ph: number;
  f: number;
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
 * Reusable garden backdrop renderer providing Seed of Life sacred geometry rings,
 * ground soil mound, and atmospheric stardust for all flower models in the garden scene.
 */
export class GardenBackdrop {
  private dustParticles: DustParticle[] = [];
  private readonly W = lilyumData.W;
  private readonly H = lilyumData.H;
  private readonly S = lilyumData.S;
  private readonly gx = lilyumData.gx;
  private readonly gy = lilyumData.gy;
  private readonly T_B0 = lilyumData.T_B0;

  constructor() {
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

      // Smooth harmonic breathing shimmer (eliminates jarring binary strobe flicker)
      const shimmer = 0.5 + 0.5 * Math.sin(t * d.f + d.ph);
      const tw = 0.30 + 0.55 * (shimmer * shimmer);

      let localY = (d.uy * viewH - t * d.sp) % viewH;
      if (localY < 0) localY += viewH;

      // Gentle organic swaying drift in ambient air currents (eliminates rigid vertical rain tracks)
      const swayDrift = Math.sin(t * 0.45 + d.ph) * 12.0 * Math.sin(d.ph * 2.0);
      const posX = (d.ux - 0.5) * viewW + swayDrift;
      const posY = bottomY + localY;

      // Flower protection: softly attenuate dust particles directly in front of the blooming flower head
      const distToHead = Math.hypot(posX - headWorldX, posY - headWorldY);
      const headClearance = distToHead < 110.0 ? Math.max(0.18, Math.pow(distToHead / 110.0, 1.6)) : 1.0;

      // Calibrated subtle atmospheric stardust factor (max ~0.32 vs previous 0.55)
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

    // 2. Celestial Sacred Geometry Rings ("Seed of Life" - 2660 particles)
    // Disabled in Main Garden to eliminate distracting circular yellow/golden clutter
    // and allow the blooming flower and atmospheric depth to remain the visual focal point.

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
