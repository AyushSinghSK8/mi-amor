import * as THREE from "three";
import { FlowerModel } from "./types";
import {
  smooth,
  lerp,
  srgbToLinear,
  midrib,
  interpMidrib,
  getSharpDotTexture,
  getSoftGlowTexture,
} from "./baseUtils";
import { GardenBackdrop } from "./GardenBackdrop";

export class DaisyModel implements FlowerModel {
  readonly group: THREE.Group;
  private geometry: THREE.BufferGeometry;
  private pointsMesh: THREE.Points;
  private glowMesh: THREE.Points;
  private positions: Float32Array;
  private colors: Float32Array;
  private maxParticles = 32000;
  private activeCount = 0;

  private isGardenScene: boolean;
  private backdrop: GardenBackdrop | null = null;
  private manualProgress: number | null = null;

  // Viewport framing dimensions
  private viewW = 1080;
  private viewH = 1080;
  private centerY = 45;

  // Coordinate constants (strictly aligned with canonical lilyumData)
  private readonly W = 720;
  private readonly H = 1280;
  private readonly S = 1.0;
  private readonly gx = 360;
  private readonly gy = 1049.6;
  private readonly HS = 380;
  private readonly T_STEM = 4.0;
  private readonly T_B0 = 5.0;
  private readonly T_B1 = 15.0;

  // Precomputed phyllotaxis disc floret coordinates
  private discFlorets: Array<{
    rNorm: number;
    theta: number;
    zOffset: number;
    colorBias: number;
  }> = [];
  private bloomScale = 1.0;

  constructor(options?: { isGardenScene?: boolean; bloomScale?: number }) {
    this.isGardenScene = options?.isGardenScene ?? true;
    this.bloomScale = options?.bloomScale ?? 1.0;
    this.group = new THREE.Group();

    if (this.isGardenScene) {
      this.backdrop = new GardenBackdrop();
    }

    this.positions = new Float32Array(this.maxParticles * 3);
    this.colors = new Float32Array(this.maxParticles * 3);

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(this.positions, 3),
    );
    this.geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(this.colors, 3),
    );

    // Pass 1: Solid pointillism particles
    const baseMaterial = new THREE.PointsMaterial({
      size: 3.2,
      map: getSharpDotTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    this.pointsMesh = new THREE.Points(this.geometry, baseMaterial);

    // Pass 2: Ethereal glow halo
    const glowMaterial = new THREE.PointsMaterial({
      size: 10.0,
      map: getSoftGlowTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glowMesh = new THREE.Points(this.geometry, glowMaterial);

    this.group.add(this.pointsMesh);
    this.group.add(this.glowMesh);

    this.initDiscFlorets();
    this.update(0);
  }

  private initDiscFlorets() {
    const N = 850;
    const goldenAngle = 2.399963229728653; // ~137.508 degrees in radians
    let s = 19;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };

    for (let i = 0; i < N; i++) {
      const rNorm = Math.sqrt((i + 0.5) / N);
      const theta = i * goldenAngle;
      const zOffset = Math.sqrt(Math.max(0, 1.0 - rNorm * rNorm)) * 0.12 + (rand() - 0.5) * 0.02;
      const colorBias = rNorm * 0.8 + rand() * 0.2;
      this.discFlorets.push({ rNorm, theta, zOffset, colorBias });
    }
  }

  setBloomProgress(progress: number) {
    this.manualProgress = Math.max(0, Math.min(1, progress));
  }

  setBloomScale(scale: number) {
    this.bloomScale = Math.max(0.1, scale);
  }

  setMaterialSizes(baseSize: number, glowSize: number) {
    if (this.pointsMesh.material instanceof THREE.PointsMaterial) {
      this.pointsMesh.material.size = baseSize;
    }
    if (this.glowMesh.material instanceof THREE.PointsMaterial) {
      this.glowMesh.material.size = glowSize;
    }
  }

  setViewport(w: number, h: number, centerY = 45) {
    this.viewW = w;
    this.viewH = h;
    this.centerY = centerY;
  }

  private stemX(s: number, t: number): number {
    const sway = this.isGardenScene ? 8 * this.S * Math.sin(0.9 * t) : 0;
    return this.gx + 30 * this.S * Math.sin(2.2 * s) + sway * (s * s);
  }

  private stemY(s: number): number {
    return this.gy - s * this.HS;
  }

  update(timeSeconds: number) {
    let t = timeSeconds;
    if (this.manualProgress !== null) {
      t = 5.0 + this.manualProgress * 10.0 + (timeSeconds % 2.0);
    }

    let pIdx = 0;

    const addPoint = (
      x: number,
      y: number,
      z: number,
      r: number,
      g: number,
      b: number,
    ) => {
      if (pIdx >= this.maxParticles) return;
      const i3 = pIdx * 3;
      this.positions[i3] = x - this.W / 2;
      this.positions[i3 + 1] = this.H / 2 - y;
      this.positions[i3 + 2] = z;

      this.colors[i3] = srgbToLinear(r);
      this.colors[i3 + 1] = srgbToLinear(g);
      this.colors[i3 + 2] = srgbToLinear(b);
      pIdx++;
    };

    const addPointDirect = (
      wx: number,
      wy: number,
      wz: number,
      r: number,
      g: number,
      b: number,
    ) => {
      if (pIdx >= this.maxParticles) return;
      const i3 = pIdx * 3;
      this.positions[i3] = wx;
      this.positions[i3 + 1] = wy;
      this.positions[i3 + 2] = wz;

      this.colors[i3] = srgbToLinear(r);
      this.colors[i3 + 1] = srgbToLinear(g);
      this.colors[i3 + 2] = srgbToLinear(b);
      pIdx++;
    };

    // Timeline phases
    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const hx = this.stemX(1.0, t);
    const hy = this.stemY(1.0);

    // 1. Garden Environment (Mound, Rings, Ambient Dust)
    if (this.isGardenScene && this.backdrop) {
      this.backdrop.render(
        t,
        hx,
        hy,
        this.viewW,
        this.viewH,
        this.centerY,
        addPoint,
        addPointDirect,
        { r: 255, g: 215, b: 120 }, // Warm golden Seed of Life halo
      );
    }

    // 2. Stem Growth (3D cylindrical volume centered at Z = 0)
    const stemSegments = 160;
    const stemThickness = 7 * this.S;
    const minS = this.isGardenScene ? 0 : 0.65;
    for (let i = 0; i <= stemSegments; i++) {
      const s = i / stemSegments;
      if (s < minS) continue;
      if (s > g) break;
      const sx = this.stemX(s, t);
      const sy = this.stemY(s);
      const rStem = (stemThickness / 2) * (1 - s * 0.2);

      for (let k = 0; k < 8; k++) {
        const phi = (k * Math.PI) / 4;
        const dx = rStem * Math.cos(phi);
        const dz = rStem * Math.sin(phi);
        const colG = lerp(120, 185, s);
        const colR = lerp(45, 95, s);
        const colB = lerp(35, 75, s);
        addPoint(sx + dx, sy, dz, colR, colG, colB);
      }
    }

    // 2B. Daisy Involucre Cup (calyx disc connecting stem apex to ray petals & disc florets)
    // Only emerges when stem has reached apex and blooming has started
    if (g >= 0.90 && rev > 0.01) {
      const involucreGrowth = Math.min(1.0, rev * 2.0);
      const involucreSteps = 16;
      for (let step = 0; step <= involucreSteps; step++) {
        const frac = step / involucreSteps;
        const s = 0.90 + frac * 0.10;
        const sx = this.stemX(s, t);
        const sy = this.stemY(s);
        const rPlate = (3.5 * this.S + frac * 18.0 * this.S) * involucreGrowth;

        for (let k = 0; k < 12; k++) {
          const phi = (k * Math.PI * 2) / 12;
          const px = sx + rPlate * Math.cos(phi);
          const pz = rPlate * Math.sin(phi);
          addPoint(px, sy, pz, 55 + frac * 20, 130 + frac * 35, 45 + frac * 15);
        }
      }
    }

    // 3. Daisy Leaves (4 spatulate alternate leaves)
    const leafNodes = this.isGardenScene
      ? [
          { s0: 0.18, side: -1, L: 95 * this.S, a0: 0.7 },
          { s0: 0.34, side: 1, L: 110 * this.S, a0: 0.75 },
          { s0: 0.50, side: -1, L: 105 * this.S, a0: 0.8 },
          { s0: 0.65, side: 1, L: 85 * this.S, a0: 0.85 },
        ]
      : [
          { s0: 0.70, side: -1, L: 75 * this.S, a0: 0.75 },
          { s0: 0.80, side: 1, L: 65 * this.S, a0: 0.80 },
        ];

    for (const lf of leafNodes) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const L = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(L, lf.a0, 0.9);
      const bx = this.stemX(lf.s0, t);
      const by = this.stemY(lf.s0);
      const sway = Math.sin(t * 1.1 + lf.s0 * 4) * 0.03;

      const uSteps = 24;
      const vSteps = 10;
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

        // Spatulate leaf profile with subtle serrations
        const prof = Math.sin(u * Math.PI) * (1.0 + 0.15 * Math.sin(u * 22));
        const maxW = 18 * this.S * prof * lg;

        for (let iv = -vSteps; iv <= vSteps; iv++) {
          const v = iv / vSteps;
          const lx = bx + lf.side * (rr + v * maxW * 0.4) + sway * hh * lf.side;
          const ly = by - hh + v * maxW * 0.8;
          const shade = 0.6 + 0.4 * (1 - Math.abs(v));

          addPoint(
            lx,
            ly,
            v * maxW * 0.4,
            (45 + u * 25) * shade,
            (115 + u * 45) * shade,
            (40 + u * 20) * shade,
          );
        }
      }
    }

    // 4. Daisy Flower Head (Disc + 24 Petals)
    if (rev > 0.01) {
      // In preview mode, fixed baseline orientation; Three.js rotator handles 3D rotation smoothly
      const psi = this.isGardenScene ? 0.2 + t * 0.2 : 0.2;
      const tau = 0.45; // ~26 deg tilt towards camera to reveal the golden disc
      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT = this.isGardenScene ? Math.sin(t * 0.8) * 0.02 : 0;

      const headScale = (0.35 + 0.65 * rev) * (0.55 + 0.45 * e) * this.bloomScale;
      const discR = 30 * this.S * headScale;

      // 4A. Golden Central Disc (Phyllotaxis Florets)
      for (let i = 0; i < this.discFlorets.length; i++) {
        const fl = this.discFlorets[i];
        const r = fl.rNorm * discR;
        const x3d = r * Math.cos(fl.theta);
        const z3d = r * Math.sin(fl.theta);
        const y3d = fl.zOffset * discR * (0.8 + 0.2 * e);

        // 3D rotation
        const xp = x3d * cp + z3d * sp;
        const zp = -x3d * sp + z3d * cp;
        const sy = y3d * ct - zp * st;
        const sz = y3d * st + zp * ct;

        // Rich golden amber gradient from center to rim
        const isCenter = fl.colorBias < 0.45;
        const flR = isCenter ? 245 : 255;
        const flG = isCenter ? lerp(135, 175, fl.colorBias) : lerp(195, 225, fl.colorBias);
        const flB = isCenter ? 20 : lerp(35, 75, fl.colorBias);

        const screenX = hx + xp + swayT * sy;
        const screenY = hy - sy;
        addPoint(screenX, screenY, sz, flR, flG, flB);
      }

      // 4B. Radiating Pure White Ray Petals (24 petals)
      const numPetals = 24;
      const petalL = 110 * this.S * (0.4 + 0.6 * e) * (0.35 + 0.65 * rev) * this.bloomScale;
      const petalW = 17 * this.S * (0.5 + 0.5 * e) * (0.35 + 0.65 * rev) * this.bloomScale;

      // Bud unfolds from steep upright (0.2 rad) to open flat/reflexed (1.45 rad)
      const petalAngle = lerp(0.25, 1.48, e);
      const curlAmount = lerp(0.1, 0.45, e);

      const { r: rArr, h: hArr } = midrib(petalL, petalAngle, curlAmount);

      for (let k = 0; k < numPetals; k++) {
        const phi = (k * Math.PI * 2) / numPetals;
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);

        const uCount = 20;
        const vCount = 6;

        for (let iu = 0; iu <= uCount; iu++) {
          const u = iu / uCount;
          if (u > rev) continue;

          const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

          // Ray petal width profile: slender at base, widest at u=0.65, soft 3-notched tip
          const wProfile =
            Math.sin(Math.pow(u, 0.7) * Math.PI) *
            (1.0 - 0.08 * Math.cos(u * Math.PI * 6));
          const wActual = petalW * wProfile;

          for (let iv = -vCount; iv <= vCount; iv++) {
            const v = iv / vCount;

            // Coordinates on 3D petal plane
            const rTotal = discR * 0.95 + rr;
            const x3d = rTotal * cosP - v * wActual * sinP;
            const z3d = rTotal * sinP + v * wActual * cosP;
            // Petal cupping & tip ripple
            const y3d = hh + (v * v * 3.5 - Math.sin(u * 5) * 2.5) * e;

            // 3D rotation
            const xp = x3d * cp + z3d * sp;
            const zp = -x3d * sp + z3d * cp;
            const sy = y3d * ct - zp * st;
            const sz = y3d * st + zp * ct;

            // Depth and lighting
            const shade = 0.75 + 0.25 * Math.min(1, Math.max(0, (sz / petalL) * 0.6 + 0.5));

            // Color: warm buttery ivory at base, luminous pure silk white at body/tip
            const baseBlend = Math.max(0, 1.0 - u * 3.5);
            const rCol = lerp(255, 250, baseBlend) * shade;
            const gCol = lerp(255, 242, baseBlend) * shade;
            const bCol = lerp(255, 205, baseBlend) * shade;

            const screenX = hx + xp + swayT * sy;
            const screenY = hy - sy;

            addPoint(screenX, screenY, sz, rCol, gCol, bCol);
          }
        }
      }

      // 4C. Luminous Pollen Sparks
      if (this.isGardenScene && this.backdrop) {
        this.backdrop.renderSparks(t, e, hx, hy, addPoint, true);
      }
    }

    this.activeCount = pIdx;
    this.geometry.setDrawRange(0, pIdx);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    if (this.pointsMesh.material instanceof THREE.Material) {
      this.pointsMesh.material.dispose();
    }
    if (this.glowMesh.material instanceof THREE.Material) {
      this.glowMesh.material.dispose();
    }
  }
}
