import lilyumData from "../lilyumData.json";
import { smooth } from "./baseUtils";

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
    for (let i = 0; i < 750; i++) {
      this.dustParticles.push({
        ux: rand(),
        uy: rand(),
        sp: 7 + rand() * 16,
        ph: rand() * Math.PI * 2,
        f: 1.2 + rand() * 3.0,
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
    // 1. Ambient Twinkling Dust across the ENTIRE viewport
    const halfH = viewH / 2;
    const bottomY = centerY - halfH;

    for (let i = 0; i < this.dustParticles.length; i++) {
      const d = this.dustParticles[i];
      const tw =
        0.35 + 0.65 * (Math.sin(t * d.f + d.ph) > 0.2 ? 1 : 0);
      let localY = (d.uy * viewH - t * d.sp) % viewH;
      if (localY < 0) localY += viewH;

      const posX = (d.ux - 0.5) * viewW;
      const posY = bottomY + localY;
      const factor = tw * 0.55;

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
    const ha = smooth((t - this.T_B0 + 1.5) / 4.0) * 0.9;
    if (ha > 0.01) {
      const cx0 = hx;
      const cy0 = hy - 90 * this.S;
      const R = 300 * this.S;
      const rot = t * 0.12;

      // Color tint harmonized with flower accent or default celestial gold/magenta
      const cr = colorAccent ? colorAccent.r : 255;
      const cg = colorAccent ? colorAccent.g : 190;
      const cb = colorAccent ? colorAccent.b : 225;

      // Main circumscribing ring (1100 particles)
      const angRing = lilyumData.rings.ang_ring;
      const mainColR = cr * ha * 0.7;
      const mainColG = cg * ha * 0.7;
      const mainColB = cb * ha * 0.7;

      for (let i = 0; i < angRing.length; i++) {
        const a = angRing[i] + rot;
        addPoint(
          cx0 + R * Math.cos(a),
          cy0 + R * Math.sin(a),
          -900,
          mainColR,
          mainColG,
          mainColB,
        );
      }

      // 6 Satellite orbiting circles along the perimeter (6 x 260 particles)
      const satColR = cr * ha * 0.45;
      const satColG = cg * ha * 0.45;
      const satColB = cb * ha * 0.45;
      const angC = lilyumData.rings.ang_c;

      for (let k = 0; k < 6; k++) {
        const ca = rot * 1.3 + (k * Math.PI) / 3;
        const ox = cx0 + R * Math.cos(ca);
        const oy = cy0 + R * Math.sin(ca);
        const subAngles = angC[k];

        for (let i = 0; i < subAngles.length; i++) {
          const a = subAngles[i] + rot;
          addPoint(
            ox + R * 0.5 * Math.cos(a),
            oy + R * 0.5 * Math.sin(a),
            -900,
            satColR,
            satColG,
            satColB,
          );
        }
      }
    }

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

  renderSparks(
    t: number,
    e: number,
    hx: number,
    hy: number,
    addPoint: AddPointFn,
    goldTint = true,
  ) {
    if (e <= 0.6) return;
    const fa = smooth((e - 0.6) / 0.4);
    const sparks = lilyumData.sparks;

    for (let i = 0; i < sparks.off.length; i++) {
      const q = (t * sparks.sp[i] + sparks.off[i]) % 1.0;
      const fx =
        hx +
        sparks.dr[i] * q +
        Math.sin(q * 7 + sparks.ph[i]) * 25 * this.S;
      const fy =
        hy -
        110 * this.S +
        q * (this.gy - hy + 90 * this.S);
      const fade = (1 - q) * fa;

      const isGold = sparks.ph[i] > 3.1 || goldTint;
      const rCol = 255 * fade;
      const gCol = (isGold ? 190 : 150) * fade;
      const bCol = (isGold ? 80 : 205) * fade;

      addPoint(fx, fy, 300, rCol, gCol, bCol);
    }
  }
}
