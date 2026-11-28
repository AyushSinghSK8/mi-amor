import * as THREE from "three";
import { FlowerModel } from "./types";
import {
  smooth,
  lerp,
  SRGB_TO_LINEAR_LUT,
  midrib,
  interpMidrib,
  MidribResult,
  BufferUpdateRange,
  syncParticleBuffers,
  getSharpDotTexture,
  getSoftGlowTexture,
  organicHarmonicSway,
  nonMechanicalPetalBreathe,
  isReducedMotionPreferred,
  BOTANICAL_MOTION_PROFILES,
} from "./baseUtils";
import { GardenBackdrop } from "./GardenBackdrop";

const DAISY_COLOR_ACCENT = { r: 255, g: 215, b: 120 };

const DAISY_STEM_COS = Array.from({ length: 8 }, (_, k) => Math.cos((k * Math.PI) / 4));
const DAISY_STEM_SIN = Array.from({ length: 8 }, (_, k) => Math.sin((k * Math.PI) / 4));
const INVOLUCRE_COS = Array.from({ length: 12 }, (_, k) => Math.cos((k * Math.PI * 2) / 12));
const INVOLUCRE_SIN = Array.from({ length: 12 }, (_, k) => Math.sin((k * Math.PI * 2) / 12));
const RAY_PETAL_COS = Array.from({ length: 24 }, (_, k) => Math.cos((k * Math.PI * 2) / 24));
const RAY_PETAL_SIN = Array.from({ length: 24 }, (_, k) => Math.sin((k * Math.PI * 2) / 24));
const RAY_REVEAL_PHASE = Array.from({ length: 24 }, (_, k) => (((k * 7) % 24) / 24) * 0.16);

// Precomputed Daisy ray petal & leaf tables (uCount = 20, vCount = 6; leafU = 24, leafV = 10)
const DAISY_RAY_U_COUNT = 20;
const DAISY_RAY_V_COUNT = 6;
const DAISY_RAY_U = new Float64Array(DAISY_RAY_U_COUNT + 1);
const DAISY_RAY_W_PROF = new Float64Array(DAISY_RAY_U_COUNT + 1);
const DAISY_RAY_WAVE = new Float64Array(DAISY_RAY_U_COUNT + 1);
const DAISY_RAY_BASE_R = new Float64Array(DAISY_RAY_U_COUNT + 1);
const DAISY_RAY_BASE_G = new Float64Array(DAISY_RAY_U_COUNT + 1);
const DAISY_RAY_BASE_B = new Float64Array(DAISY_RAY_U_COUNT + 1);
for (let iu = 0; iu <= DAISY_RAY_U_COUNT; iu++) {
  const u = iu / DAISY_RAY_U_COUNT;
  DAISY_RAY_U[iu] = u;
  DAISY_RAY_W_PROF[iu] =
    Math.sin(Math.pow(u, 0.7) * Math.PI) * (1.0 - 0.08 * Math.cos(u * Math.PI * 6));
  DAISY_RAY_WAVE[iu] = Math.sin(u * 5) * 2.5;
  const baseBlend = Math.max(0, 1.0 - u * 3.5);
  DAISY_RAY_BASE_R[iu] = lerp(255, 250, baseBlend);
  DAISY_RAY_BASE_G[iu] = lerp(255, 242, baseBlend);
  DAISY_RAY_BASE_B[iu] = lerp(255, 205, baseBlend);
}

const DAISY_RAY_V = new Float64Array(DAISY_RAY_V_COUNT * 2 + 1);
const DAISY_RAY_V2 = new Float64Array(DAISY_RAY_V_COUNT * 2 + 1);
const DAISY_RAY_SPINE_SHEEN = new Float64Array(DAISY_RAY_V_COUNT * 2 + 1);
for (let iv = -DAISY_RAY_V_COUNT; iv <= DAISY_RAY_V_COUNT; iv++) {
  const v = iv / DAISY_RAY_V_COUNT;
  const idx = iv + DAISY_RAY_V_COUNT;
  DAISY_RAY_V[idx] = v;
  DAISY_RAY_V2[idx] = v * v;
  DAISY_RAY_SPINE_SHEEN[idx] = (1.0 - v * v) * 0.14 * 45.0;
}

const DAISY_LEAF_U_STEPS = 24;
const DAISY_LEAF_V_STEPS = 10;
const DAISY_LEAF_U = new Float64Array(DAISY_LEAF_U_STEPS + 1);
const DAISY_LEAF_PROF = new Float64Array(DAISY_LEAF_U_STEPS + 1);
const DAISY_LEAF_FLEX = new Float64Array(DAISY_LEAF_U_STEPS + 1);
for (let iu = 0; iu <= DAISY_LEAF_U_STEPS; iu++) {
  const u = iu / DAISY_LEAF_U_STEPS;
  DAISY_LEAF_U[iu] = u;
  DAISY_LEAF_PROF[iu] = Math.sin(u * Math.PI) * (1.0 + 0.15 * Math.sin(u * 22));
  DAISY_LEAF_FLEX[iu] = u * Math.sqrt(u);
}
const DAISY_LEAF_V = new Float64Array(DAISY_LEAF_V_STEPS * 2 + 1);
const DAISY_LEAF_SHADE = new Float64Array(DAISY_LEAF_V_STEPS * 2 + 1);
for (let iv = -DAISY_LEAF_V_STEPS; iv <= DAISY_LEAF_V_STEPS; iv++) {
  const v = iv / DAISY_LEAF_V_STEPS;
  const idx = iv + DAISY_LEAF_V_STEPS;
  DAISY_LEAF_V[idx] = v;
  DAISY_LEAF_SHADE[idx] = 0.6 + 0.4 * (1 - Math.abs(v));
}

const DAISY_DISC_COUNT = 850;

export class DaisyModel implements FlowerModel {
  readonly group: THREE.Group;
  private geometry: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private posRange: BufferUpdateRange = { start: 0, count: 0 };
  private colRange: BufferUpdateRange = { start: 0, count: 0 };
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

  // Flat typed-array phyllotaxis disc floret buffers (zero object-traversal overhead)
  private discRNorm = new Float32Array(DAISY_DISC_COUNT);
  private discCosTheta = new Float32Array(DAISY_DISC_COUNT);
  private discSinTheta = new Float32Array(DAISY_DISC_COUNT);
  private discZOffset = new Float32Array(DAISY_DISC_COUNT);
  private discBaseR = new Float32Array(DAISY_DISC_COUNT);
  private discBaseG = new Float32Array(DAISY_DISC_COUNT);
  private discBaseB = new Float32Array(DAISY_DISC_COUNT);
  private bloomScale = 1.0;
  private headWorldPos = { x: 0, y: -29.6, z: 0 };

  // Reusable scratch buffers and objects to eliminate per-frame allocations
  private midribResult: MidribResult = {
    us: new Float32Array(41),
    r: new Float32Array(41),
    h: new Float32Array(41),
  };
  private interpResult = { r: 0, h: 0 };
  private pIdx = 0;
  private leafNodes: Array<{ s0: number; side: number; L: number; a0: number }>;

  constructor(options?: { isGardenScene?: boolean; bloomScale?: number }) {
    this.isGardenScene = options?.isGardenScene ?? true;
    this.bloomScale = options?.bloomScale ?? 1.0;
    this.group = new THREE.Group();

    this.leafNodes = this.isGardenScene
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

    if (this.isGardenScene) {
      this.backdrop = new GardenBackdrop();
    }

    this.positions = new Float32Array(this.maxParticles * 3);
    this.colors = new Float32Array(this.maxParticles * 3);

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.geometry.setAttribute("position", this.posAttr);
    this.geometry.setAttribute("color", this.colAttr);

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
      opacity: 0.14, // Calibrated for subtle optical bloom: preserves crisp ray petal contours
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
    const N = DAISY_DISC_COUNT;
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
      rand(); // Preserve exact deterministic RNG sequence

      let baseG = 185;
      let baseB = 35;
      if (rNorm < 0.40) {
        baseG = lerp(145, 175, rNorm / 0.40);
        baseB = lerp(20, 32, rNorm / 0.40);
      } else if (rNorm < 0.78) {
        const midFrac = (rNorm - 0.40) / 0.38;
        baseG = lerp(175, 205, midFrac);
        baseB = lerp(32, 55, midFrac);
      } else {
        const rimFrac = (rNorm - 0.78) / 0.22;
        baseG = lerp(205, 228, rimFrac);
        baseB = lerp(55, 82, rimFrac);
      }

      this.discRNorm[i] = rNorm;
      this.discCosTheta[i] = Math.cos(theta);
      this.discSinTheta[i] = Math.sin(theta);
      this.discZOffset[i] = zOffset;
      this.discBaseR[i] = 255;
      this.discBaseG[i] = baseG;
      this.discBaseB[i] = baseB;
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

  private stemX(s: number, t: number, motionScale?: number): number {
    if (!this.isGardenScene) return this.gx + 30 * this.S * Math.sin(2.2 * s);
    const profile = BOTANICAL_MOTION_PROFILES.daisy;
    const scale = motionScale !== undefined ? motionScale : (isReducedMotionPreferred() ? 0.0 : 1.0);
    const phaseLag = (1.0 - s) * 0.35;
    const sway =
      scale *
      profile.stemSwayMax *
      this.S *
      organicHarmonicSway(t - phaseLag, profile.baseFrequency, profile.phaseOffset);
    return this.gx + 30 * this.S * Math.sin(2.2 * s) + sway * (s * s);
  }

  private stemY(s: number, t?: number, motionScale?: number): number {
    if (!this.isGardenScene || t === undefined || s <= 0) return this.gy - s * this.HS;
    const profile = BOTANICAL_MOTION_PROFILES.daisy;
    const scale = motionScale !== undefined ? motionScale : (isReducedMotionPreferred() ? 0.0 : 1.0);
    const phaseLag = (1.0 - s) * 0.35;
    const sway =
      scale *
      profile.stemSwayMax *
      this.S *
      organicHarmonicSway(t - phaseLag, profile.baseFrequency, profile.phaseOffset) *
      (s * s);
    const drop = (sway * sway) / (2.0 * Math.max(1.0, this.HS));
    return this.gy - s * this.HS + drop;
  }

  update(timeSeconds: number) {
    let t = timeSeconds;
    if (this.manualProgress !== null) {
      t = 5.0 + this.manualProgress * 10.0 + (timeSeconds % 2.0);
    }

    let pIdx = 0;
    const positions = this.positions;
    const colors = this.colors;
    const maxParticles = this.maxParticles;
    const lut = SRGB_TO_LINEAR_LUT;
    const halfW = this.W * 0.5;
    const halfH = this.H * 0.5;
    const isGarden = this.isGardenScene;

    // Timeline phases
    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const motionScale = isGarden && !isReducedMotionPreferred() ? 1.0 : 0.0;
    const profile = BOTANICAL_MOTION_PROFILES.daisy;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, t, motionScale);
    this.headWorldPos.x = hx - halfW;
    this.headWorldPos.y = halfH - hy;
    this.headWorldPos.z = 0;

    // 1. Garden Environment (Mound, Ambient Dust)
    void DAISY_COLOR_ACCENT;
    if (isGarden && this.backdrop) {
      pIdx = this.backdrop.renderIntoBuffers(
        t,
        hx,
        hy,
        this.viewW,
        this.viewH,
        this.centerY,
        positions,
        colors,
        maxParticles,
        1.0,
      );
    }

    // 2. Stem Growth (3D cylindrical volume centered at Z = 0, single sway calculation per segment)
    const stemSegments = 160;
    const stemThickness = 7 * this.S;
    const minSegment = isGarden ? -6 : Math.floor(stemSegments * 0.65);
    const swayScale = isGarden ? motionScale * profile.stemSwayMax * this.S : 0;
    const invHS2 = 1.0 / (2.0 * Math.max(1.0, this.HS));
    for (let i = minSegment; i <= stemSegments; i++) {
      const s = i / stemSegments;
      if (s > g) break;

      let sx: number;
      let sy: number;
      if (s <= 0) {
        sx = this.gx;
        sy = this.gy - s * this.HS;
      } else if (!isGarden || motionScale === 0) {
        sx = this.gx + 30 * this.S * Math.sin(2.2 * s);
        sy = this.gy - s * this.HS;
      } else {
        const phaseLag = (1.0 - s) * 0.35;
        const sway =
          swayScale *
          organicHarmonicSway(t - phaseLag, profile.baseFrequency, profile.phaseOffset) *
          (s * s);
        sx = this.gx + 30 * this.S * Math.sin(2.2 * s) + sway;
        sy = this.gy - s * this.HS + sway * sway * invHS2;
      }

      const baseRadius = (stemThickness / 2) * (1 - Math.max(0, s) * 0.2);
      let rStem: number;
      if (s >= 0) {
        rStem = baseRadius;
      } else {
        const fSub = (s - (-0.0375)) / (0 - (-0.0375));
        rStem = baseRadius * (0.7 + 0.3 * Math.sin(Math.max(0, fSub) * (Math.PI / 2)));
      }

      const sPos = Math.max(0, s);
      let finalR = lerp(42, 72, sPos);
      let finalG = lerp(96, 142, sPos);
      let finalB = lerp(32, 55, sPos);

      if (s < 0.08) {
        const f = (0.08 - s) / 0.08;
        const contactShade = 1.0 - 0.35 * f;
        finalR *= contactShade;
        finalG *= contactShade;
        finalB *= contactShade;

        const pinkTint = f * 0.20;
        finalR = lerp(finalR, 82 * contactShade, pinkTint);
        finalG = lerp(finalG, 58 * contactShade, pinkTint);
        finalB = lerp(finalB, 76 * contactShade, pinkTint);
      }

      if (s < 0) {
        const subFade = Math.max(0.0, (s - (-0.0375)) / (0 - (-0.0375)));
        const fadeFactor = 0.4 + 0.6 * subFade;
        finalR *= fadeFactor;
        finalG *= fadeFactor;
        finalB *= fadeFactor;
      }

      const linR = lut[finalR <= 0 ? 0 : finalR >= 255 ? 255 : (finalR + 0.5) | 0];
      const linG = lut[finalG <= 0 ? 0 : finalG >= 255 ? 255 : (finalG + 0.5) | 0];
      const linB = lut[finalB <= 0 ? 0 : finalB >= 255 ? 255 : (finalB + 0.5) | 0];

      for (let k = 0; k < 8; k++) {
        if (pIdx >= maxParticles) break;
        const i3 = pIdx * 3;
        positions[i3] = sx + rStem * DAISY_STEM_COS[k] - halfW;
        positions[i3 + 1] = halfH - sy;
        positions[i3 + 2] = rStem * DAISY_STEM_SIN[k];
        colors[i3] = linR;
        colors[i3 + 1] = linG;
        colors[i3 + 2] = linB;
        pIdx++;
      }
    }

    // 2B. Daisy Involucre Cup (calyx disc connecting stem apex to ray petals & disc florets)
    if (g >= 0.90 && rev > 0.01) {
      const involucreGrowth = Math.min(1.0, rev * 2.0);
      const involucreRev = isGarden ? Math.min(1.0, rev * 2.5) : 1.0;
      const involucreSteps = 16;
      for (let step = 0; step <= involucreSteps; step++) {
        const frac = step / involucreSteps;
        if (frac > involucreRev) break;
        const s = 0.90 + frac * 0.10;
        const sx = this.stemX(s, t, motionScale);
        const sy = this.stemY(s, t, motionScale);
        const rPlate = (3.5 * this.S + frac * 18.0 * this.S) * involucreGrowth;

        const cR = 46 + frac * 16;
        const cG = 105 + frac * 26;
        const cB = 36 + frac * 12;
        const linR = lut[cR >= 255 ? 255 : (cR + 0.5) | 0];
        const linG = lut[cG >= 255 ? 255 : (cG + 0.5) | 0];
        const linB = lut[cB >= 255 ? 255 : (cB + 0.5) | 0];

        for (let k = 0; k < 12; k++) {
          if (pIdx >= maxParticles) break;
          const i3 = pIdx * 3;
          positions[i3] = sx + rPlate * INVOLUCRE_COS[k] - halfW;
          positions[i3 + 1] = halfH - sy;
          positions[i3 + 2] = rPlate * INVOLUCRE_SIN[k];
          colors[i3] = linR;
          colors[i3 + 1] = linG;
          colors[i3 + 2] = linB;
          pIdx++;
        }
      }
    }

    // 3. Daisy Leaves (4 spatulate alternate leaves)
    for (let lIdx = 0; lIdx < this.leafNodes.length; lIdx++) {
      const lf = this.leafNodes[lIdx];
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const leafRev = isGarden ? Math.min(1.0, lg * 2.8) : 1.0;
      const L = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(L, lf.a0, 0.9, 40, this.midribResult);
      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.18 - lIdx * 0.22,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      for (let iu = 0; iu <= DAISY_LEAF_U_STEPS; iu++) {
        const u = DAISY_LEAF_U[iu];
        if (u > leafRev) break;
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        const maxW = 18 * this.S * DAISY_LEAF_PROF[iu] * lg;
        const flexU = isGarden ? DAISY_LEAF_FLEX[iu] : 1.0;
        const swayX = isGarden ? leafSway * L * 0.72 * flexU * lf.side : leafSway * hh * lf.side;
        const swayY = isGarden ? Math.abs(leafSway) * rr * 0.16 * flexU : 0.0;
        const uR = 38 + u * 20;
        const uG = 98 + u * 32;
        const uB = 34 + u * 16;

        for (let iv = -DAISY_LEAF_V_STEPS; iv <= DAISY_LEAF_V_STEPS; iv++) {
          if (pIdx >= maxParticles) break;
          const vIdx = iv + DAISY_LEAF_V_STEPS;
          const v = DAISY_LEAF_V[vIdx];
          const lx = bx + lf.side * (rr + v * maxW * 0.4) + swayX;
          const ly = by - hh + v * maxW * 0.8 + swayY;
          const shade = DAISY_LEAF_SHADE[vIdx];
          const rc = uR * shade;
          const gc = uG * shade;
          const bc = uB * shade;

          const i3 = pIdx * 3;
          positions[i3] = lx - halfW;
          positions[i3 + 1] = halfH - ly;
          positions[i3 + 2] = v * maxW * 0.4;
          colors[i3] = lut[rc <= 0 ? 0 : rc >= 255 ? 255 : (rc + 0.5) | 0];
          colors[i3 + 1] = lut[gc <= 0 ? 0 : gc >= 255 ? 255 : (gc + 0.5) | 0];
          colors[i3 + 2] = lut[bc <= 0 ? 0 : bc >= 255 ? 255 : (bc + 0.5) | 0];
          pIdx++;
        }
      }
    }

    // 4. Daisy Flower Head (Disc + 24 Petals, restored exact HEAD lighting)
    if (rev > 0.01) {
      const basePsi = 0.20;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(isGarden ? t - 0.24 : t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.45; // ~26 deg tilt towards camera to reveal the golden disc
      const swayPitch =
        motionScale *
        profile.headPitchMax *
        organicHarmonicSway(isGarden ? t - 0.20 : t, profile.baseFrequency * 1.25, profile.phaseOffset + 1.2);
      const tau = baseTau + swayPitch;

      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT =
        motionScale *
        0.015 *
        organicHarmonicSway(isGarden ? t - 0.18 : t, profile.baseFrequency * 0.85, profile.phaseOffset);

      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;

      const headScale = (0.35 + 0.65 * rev) * (0.55 + 0.45 * e) * this.bloomScale;
      const discR = 30 * this.S * headScale;
      const discYScale = discR * (0.8 + 0.2 * e);

      // 4A. Golden Central Disc (gradual spiral activation during rev transition eliminates +850 burst & overdraw)
      const discLimit = (!isGarden || rev >= 0.96)
        ? DAISY_DISC_COUNT
        : Math.min(DAISY_DISC_COUNT, Math.max(1, Math.floor(DAISY_DISC_COUNT * smooth((rev - 0.01) / 0.88))));

      const discRNorm = this.discRNorm;
      const discCosTheta = this.discCosTheta;
      const discSinTheta = this.discSinTheta;
      const discZOffset = this.discZOffset;
      const discBaseR = this.discBaseR;
      const discBaseG = this.discBaseG;
      const discBaseB = this.discBaseB;

      for (let i = 0; i < discLimit; i++) {
        if (pIdx >= maxParticles) break;
        const r = discRNorm[i] * discR;
        const x3d = r * discCosTheta[i];
        const z3d = r * discSinTheta[i];
        const y3d = discZOffset[i] * discYScale;

        const xp = x3d * cp + z3d * sp;
        const zp = -x3d * sp + z3d * cp;
        const sy = y3d * ct - zp * st;
        const sz = y3d * st + zp * ct;

        // Directional dome lighting: floret normal tilts radially outward from dome apex
        const ptDist = Math.max(1.0, Math.sqrt(xp * xp + sy * sy + sz * sz));
        const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
        const domeLight = 0.90 + 0.20 * Math.min(1.0, Math.max(-0.35, dotL));

        const rCol = discBaseR[i] * domeLight;
        const gCol = discBaseG[i] * domeLight;
        const bCol = discBaseB[i] * domeLight;

        const i3 = pIdx * 3;
        positions[i3] = hx + xp + swayT * sy - halfW;
        positions[i3 + 1] = halfH - (hy - sy);
        positions[i3 + 2] = sz;
        colors[i3] = lut[rCol <= 0 ? 0 : rCol >= 255 ? 255 : (rCol + 0.5) | 0];
        colors[i3 + 1] = lut[gCol <= 0 ? 0 : gCol >= 255 ? 255 : (gCol + 0.5) | 0];
        colors[i3 + 2] = lut[bCol <= 0 ? 0 : bCol >= 255 ? 255 : (bCol + 0.5) | 0];
        pIdx++;
      }

      // 4B. Radiating Pure White Ray Petals (24 petals)
      const numPetals = 24;
      const petalL = 110 * this.S * (0.4 + 0.6 * e) * (0.35 + 0.65 * rev) * this.bloomScale;
      const petalW = 17 * this.S * (0.5 + 0.5 * e) * (0.35 + 0.65 * rev) * this.bloomScale;

      const petalAngle = lerp(0.25, 1.48, e);
      const curlAmount = lerp(0.1, 0.45, e);

      const { r: rArr, h: hArr } = midrib(petalL, petalAngle, curlAmount, 40, this.midribResult);
      const invPetalL = 1.0 / petalL;
      const fullRev = rev >= 1.0 || !isGarden;
      const discInnerR = discR * 0.95;

      for (let k = 0; k < numPetals; k++) {
        const petalRev = fullRev ? 1.0 : Math.max(0.0, Math.min(1.0, rev * 1.16 - RAY_REVEAL_PHASE[k]));
        if (petalRev <= 0.0) continue;

        const cosP = RAY_PETAL_COS[k];
        const sinP = RAY_PETAL_SIN[k];

        // Subtle ray petal flutter along the perimeter
        const rayRipple =
          motionScale > 0
            ? isGarden
              ? nonMechanicalPetalBreathe(t, 1.08, k * 0.45, profile.petalBreathingAmp * 150.0, e)
              : Math.sin(t * 1.1 + k * 0.45) * profile.petalBreathingAmp * 150.0 * e
            : 0;

        for (let iu = 0; iu <= DAISY_RAY_U_COUNT; iu++) {
          const u = DAISY_RAY_U[iu];
          if (u > petalRev) break;

          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          const wActual = petalW * DAISY_RAY_W_PROF[iu];
          const rTotal = discInnerR + rr;
          const yWave = hh - DAISY_RAY_WAVE[iu] * e + rayRipple * u;
          const uBaseR = DAISY_RAY_BASE_R[iu];
          const uBaseG = DAISY_RAY_BASE_G[iu];
          const uBaseB = DAISY_RAY_BASE_B[iu];

          for (let iv = -DAISY_RAY_V_COUNT; iv <= DAISY_RAY_V_COUNT; iv++) {
            if (pIdx >= maxParticles) break;
            const vIdx = iv + DAISY_RAY_V_COUNT;
            const vw = DAISY_RAY_V[vIdx] * wActual;

            const x3d = rTotal * cosP - vw * sinP;
            const z3d = rTotal * sinP + vw * cosP;
            const y3d = yWave + DAISY_RAY_V2[vIdx] * 3.5 * e;

            const xp = x3d * cp + z3d * sp;
            const zp = -x3d * sp + z3d * cp;
            const sy = y3d * ct - zp * st;
            const sz = y3d * st + zp * ct;

            // Directional key lighting on ray petals
            const ptDist = Math.max(1.0, Math.sqrt(xp * xp + sy * sy + sz * sz));
            const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
            const dirLight = 0.84 + 0.24 * Math.min(1.0, Math.max(-0.4, dotL));

            // Depth and lighting
            const depthShade = 0.75 + 0.25 * Math.min(1, Math.max(0, sz * invPetalL * 0.6 + 0.5));
            const shade = dirLight * depthShade;

            // Add subtle warm silk sheen along the fluted petal spine
            const sheen = DAISY_RAY_SPINE_SHEEN[vIdx] * u * Math.max(0, dotL + 0.3);

            const rCol = uBaseR * shade + sheen;
            const gCol = uBaseG * shade + sheen;
            const bCol = uBaseB * shade + sheen * 0.90;

            const i3 = pIdx * 3;
            positions[i3] = hx + xp + swayT * sy - halfW;
            positions[i3 + 1] = halfH - (hy - sy);
            positions[i3 + 2] = sz;
            colors[i3] = lut[rCol <= 0 ? 0 : rCol >= 255 ? 255 : (rCol + 0.5) | 0];
            colors[i3 + 1] = lut[gCol <= 0 ? 0 : gCol >= 255 ? 255 : (gCol + 0.5) | 0];
            colors[i3 + 2] = lut[bCol <= 0 ? 0 : bCol >= 255 ? 255 : (bCol + 0.5) | 0];
            pIdx++;
          }
        }
      }
    }

    this.pIdx = pIdx;
    this.activeCount = pIdx;
    syncParticleBuffers(this.geometry, this.posAttr, this.colAttr, this.posRange, this.colRange, pIdx);
  }

  getHeadPosition(): { x: number; y: number; z: number } {
    return { x: this.headWorldPos.x, y: this.headWorldPos.y, z: this.headWorldPos.z };
  }

  getHeadPositionInto(out: { x: number; y: number; z: number }): void {
    out.x = this.headWorldPos.x;
    out.y = this.headWorldPos.y;
    out.z = this.headWorldPos.z;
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
