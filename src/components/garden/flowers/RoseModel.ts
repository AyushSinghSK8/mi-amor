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

const ROSE_LEAFLETS = [
  { offsetU: 1.0, scale: 1.0, angleOff: 0 },
  { offsetU: 0.6, scale: 0.75, angleOff: 0.4 },
  { offsetU: 0.6, scale: 0.75, angleOff: -0.4 },
];
const ROSE_COLOR_ACCENT = { r: 255, g: 140, b: 180 };
const ROSE_GARDEN_T_B0 = 3.4;

function roseOuterSoftEase(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * (0.30 + c * (2.40 - 1.70 * c));
}

const STEM_PHI_COS = Array.from({ length: 8 }, (_, k) => Math.cos((k * Math.PI) / 4));
const STEM_PHI_SIN = Array.from({ length: 8 }, (_, k) => Math.sin((k * Math.PI) / 4));
const CALYX_PHI_COS = Array.from({ length: 10 }, (_, k) => Math.cos((k * Math.PI * 2) / 10));
const CALYX_PHI_SIN = Array.from({ length: 10 }, (_, k) => Math.sin((k * Math.PI * 2) / 10));
const SEPAL_PHI_COS = Array.from({ length: 5 }, (_, sIdx) => Math.cos((sIdx * Math.PI * 2) / 5 + 0.2));
const SEPAL_PHI_SIN = Array.from({ length: 5 }, (_, sIdx) => Math.sin((sIdx * Math.PI * 2) / 5 + 0.2));

// Precomputed Rose petal profile & layer color LUTs (uSteps = 16, vSteps = 7)
const ROSE_U_STEPS = 16;
const ROSE_V_STEPS = 7;
const ROSE_PETAL_U = new Float64Array(ROSE_U_STEPS + 1);
const ROSE_PETAL_W_PROF = new Float64Array(ROSE_U_STEPS + 1);
const ROSE_PETAL_LIP_BASE = new Float64Array(ROSE_U_STEPS + 1);
const ROSE_PETAL_RIM_U = new Float64Array(ROSE_U_STEPS + 1);
const ROSE_PETAL_LIT_R = new Float64Array(4 * (ROSE_U_STEPS + 1));
const ROSE_PETAL_LIT_G = new Float64Array(4 * (ROSE_U_STEPS + 1));
const ROSE_PETAL_LIT_B = new Float64Array(4 * (ROSE_U_STEPS + 1));
for (let iu = 0; iu <= ROSE_U_STEPS; iu++) {
  const u = iu / ROSE_U_STEPS;
  ROSE_PETAL_U[iu] = u;
  ROSE_PETAL_W_PROF[iu] = Math.sin(Math.pow(u, 0.65) * Math.PI);
  ROSE_PETAL_LIP_BASE[iu] = Math.pow(Math.max(0, u - 0.65), 1.8) * 24;
  ROSE_PETAL_RIM_U[iu] = u > 0.60 ? Math.pow((u - 0.60) / 0.40, 1.6) : 0;
  const lipFactor = Math.pow(Math.max(0, u - 0.6), 1.5);
  const depthFactor = Math.max(0, 1.0 - u * 1.8);
  for (let layer = 0; layer < 4; layer++) {
    const coreWarmth = (1.0 - layer / 3.0) * 0.30;
    const rBase = lerp(228, 178 + coreWarmth * 25, depthFactor);
    const gBase = lerp(38, 22 + coreWarmth * 15, depthFactor);
    const bBase = lerp(82, 48 + coreWarmth * 20, depthFactor);
    const idx = layer * (ROSE_U_STEPS + 1) + iu;
    ROSE_PETAL_LIT_R[idx] = lerp(rBase, 255, lipFactor * 0.7);
    ROSE_PETAL_LIT_G[idx] = lerp(gBase, 140, lipFactor * 0.75);
    ROSE_PETAL_LIT_B[idx] = lerp(bBase, 175, lipFactor * 0.8);
  }
}

const ROSE_PETAL_V = new Float64Array(ROSE_V_STEPS * 2 + 1);
const ROSE_PETAL_V2 = new Float64Array(ROSE_V_STEPS * 2 + 1);
const ROSE_PETAL_RIM_V = new Float64Array(ROSE_V_STEPS * 2 + 1);
for (let iv = -ROSE_V_STEPS; iv <= ROSE_V_STEPS; iv++) {
  const v = iv / ROSE_V_STEPS;
  const idx = iv + ROSE_V_STEPS;
  ROSE_PETAL_V[idx] = v;
  ROSE_PETAL_V2[idx] = v * v;
  ROSE_PETAL_RIM_V[idx] = 1.0 - 0.35 * v * v;
}

const ROSE_LEAF_U_STEPS = 18;
const ROSE_LEAF_V_STEPS = 6;
const ROSE_LEAF_U = new Float64Array(ROSE_LEAF_U_STEPS + 1);
const ROSE_LEAF_PROF = new Float64Array(ROSE_LEAF_U_STEPS + 1);
const ROSE_LEAF_FLEX = new Float64Array(ROSE_LEAF_U_STEPS + 1);
for (let iu = 0; iu <= ROSE_LEAF_U_STEPS; iu++) {
  const u = iu / ROSE_LEAF_U_STEPS;
  ROSE_LEAF_U[iu] = u;
  ROSE_LEAF_PROF[iu] = Math.sin(u * Math.PI) * (1.0 + 0.12 * Math.sin(u * 28));
  ROSE_LEAF_FLEX[iu] = u * Math.sqrt(u);
}
const ROSE_LEAF_V = new Float64Array(ROSE_LEAF_V_STEPS * 2 + 1);
const ROSE_LEAF_SHADE = new Float64Array(ROSE_LEAF_V_STEPS * 2 + 1);
for (let iv = -ROSE_LEAF_V_STEPS; iv <= ROSE_LEAF_V_STEPS; iv++) {
  const v = iv / ROSE_LEAF_V_STEPS;
  const idx = iv + ROSE_LEAF_V_STEPS;
  ROSE_LEAF_V[idx] = v;
  ROSE_LEAF_SHADE[idx] = 0.65 + 0.35 * (1 - Math.abs(v));
}

interface RosePetalDef {
  layer: number; // 0 = inner core, 1 = middle-inner, 2 = middle-outer, 3 = guard
  phi: number; // Angular orientation around center stem
  cosPhi: number;
  sinPhi: number;
  revealPhase: number; // Golden-scattered offset in [0, 0.14) preventing +480-point burst steps
  L: number; // Petal length
  W: number; // Petal width
  aoClosed: number; // Takeoff angle when closed
  aoOpen: number; // Takeoff angle when fully open
  curl: number; // Curvature along length
  lipRoll: number; // Edge roll reflex
}

export class RoseModel implements FlowerModel {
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
  private maxParticles = 36000;
  private activeCount = 0;

  private isGardenScene: boolean;
  private backdrop: GardenBackdrop | null = null;
  private manualProgress: number | null = null;

  // Viewport framing dimensions
  private viewW = 1080;
  private viewH = 1080;
  private centerY = 45;

  // Garden coordinates (strictly identical to canonical lilyumData)
  private readonly W = 720;
  private readonly H = 1280;
  private readonly S = 1.0;
  private readonly gx = 360;
  private readonly gy = 1049.6;
  private readonly HS = 380;
  private readonly T_STEM = 4.0;
  private readonly T_B0 = 5.0;
  private readonly T_B1 = 15.0;

  private petals: RosePetalDef[] = [];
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
        { s0: 0.25, side: -1, L: 85 * this.S, a0: 0.7 },
        { s0: 0.52, side: 1, L: 95 * this.S, a0: 0.75 },
      ]
      : [
        { s0: 0.72, side: -1, L: 80 * this.S, a0: 0.7 },
        { s0: 0.82, side: 1, L: 70 * this.S, a0: 0.75 },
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

    const glowMaterial = new THREE.PointsMaterial({
      size: 10.0,
      map: getSoftGlowTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.14, // Calibrated for subtle optical bloom
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glowMesh = new THREE.Points(this.geometry, glowMaterial);

    this.group.add(this.pointsMesh);
    this.group.add(this.glowMesh);

    this.initRosePetals();
    this.update(0);
  }

  private initRosePetals() {
    const goldenAngle = 2.399963229728653; // ~137.508 deg
    let idx = 0;
    const pushPetal = (
      layer: number,
      phi: number,
      L: number,
      W: number,
      aoClosed: number,
      aoOpen: number,
      curl: number,
      lipRoll: number,
    ) => {
      const revealPhase = (((idx * 11) % 32) / 32) * 0.14;
      idx++;
      this.petals.push({
        layer,
        phi,
        cosPhi: Math.cos(phi),
        sinPhi: Math.sin(phi),
        revealPhase,
        L,
        W,
        aoClosed,
        aoOpen,
        curl,
        lipRoll,
      });
    };

    // Layer 0: Inner spiral core (6 small petals, tightly wound)
    for (let i = 0; i < 6; i++) {
      pushPetal(0, i * goldenAngle, (48 + i * 4) * this.S, 34 * this.S, 0.15, 0.35, 0.35, 0.1);
    }

    // Layer 1: Inner cup (8 medium petals)
    for (let i = 0; i < 8; i++) {
      pushPetal(1, (i + 0.3) * goldenAngle, (68 + i * 3) * this.S, 50 * this.S, 0.2, 0.65, 0.65, 0.35);
    }

    // Layer 2: Middle rosette (10 broad petals)
    for (let i = 0; i < 10; i++) {
      pushPetal(2, (i + 0.6) * goldenAngle, (92 + i * 2) * this.S, 72 * this.S, 0.25, 0.95, 0.95, 0.65);
    }

    // Layer 3: Outer guard petals (8 large petals, reflexing outward)
    for (let i = 0; i < 8; i++) {
      pushPetal(3, i * ((Math.PI * 2) / 8) + 0.2, 118 * this.S, 94 * this.S, 0.3, 1.35, 1.25, 1.0);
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
    const profile = BOTANICAL_MOTION_PROFILES.rose;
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
    const profile = BOTANICAL_MOTION_PROFILES.rose;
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
    const isManualOrNonGarden = this.manualProgress !== null || !this.isGardenScene;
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

    const g = smooth(t / this.T_STEM);
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));

    const motionScale = isGarden && !isReducedMotionPreferred() ? 1.0 : 0.0;
    const profile = BOTANICAL_MOTION_PROFILES.rose;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, t, motionScale);
    this.headWorldPos.x = hx - halfW;
    this.headWorldPos.y = halfH - hy;
    this.headWorldPos.z = 0;

    // 1. Garden Environment
    void ROSE_COLOR_ACCENT;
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

    // 2. Stem & Thorns (3D cylindrical volume centered at Z = 0, single sway calculation per segment)
    const stemSegments = 160;
    const stemThickness = 8 * this.S;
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

      // Natural botanical stem thickness (no artificial bulb or flare) & subterranean depth tapering
      const baseRadius = (stemThickness / 2) * (1 - Math.max(0, s) * 0.15);
      let rStem: number;
      if (s >= 0) {
        rStem = baseRadius;
      } else {
        const fSub = (s - (-0.0375)) / (0 - (-0.0375));
        rStem = baseRadius * (0.7 + 0.3 * Math.sin(Math.max(0, fSub) * (Math.PI / 2)));
      }

      const sPos = Math.max(0, s);
      let baseR = lerp(42, 68, sPos);
      let baseG = lerp(85, 128, sPos);
      let baseB = lerp(28, 48, sPos);

      if (s < 0.08) {
        const f = (0.08 - s) / 0.08;
        const contactShade = 1.0 - 0.35 * f;
        baseR *= contactShade;
        baseG *= contactShade;
        baseB *= contactShade;

        const pinkTint = f * 0.20;
        baseR = lerp(baseR, 82 * contactShade, pinkTint);
        baseG = lerp(baseG, 58 * contactShade, pinkTint);
        baseB = lerp(baseB, 76 * contactShade, pinkTint);
      }

      if (s < 0) {
        const subFade = Math.max(0.0, (s - (-0.0375)) / (0 - (-0.0375)));
        const fadeFactor = 0.4 + 0.6 * subFade;
        baseR *= fadeFactor;
        baseG *= fadeFactor;
        baseB *= fadeFactor;
      }

      const linR = lut[baseR <= 0 ? 0 : baseR >= 255 ? 255 : (baseR + 0.5) | 0];
      const linG = lut[baseG <= 0 ? 0 : baseG >= 255 ? 255 : (baseG + 0.5) | 0];
      const linB = lut[baseB <= 0 ? 0 : baseB >= 255 ? 255 : (baseB + 0.5) | 0];

      for (let k = 0; k < 8; k++) {
        if (pIdx >= maxParticles) break;
        const i3 = pIdx * 3;
        positions[i3] = sx + rStem * STEM_PHI_COS[k] - halfW;
        positions[i3 + 1] = halfH - sy;
        positions[i3 + 2] = rStem * STEM_PHI_SIN[k];
        colors[i3] = linR;
        colors[i3 + 1] = linG;
        colors[i3 + 2] = linB;
        pIdx++;
      }

      // Add 6 distinct rose thorns along the stem
      if (s > 0.15 && s < 0.85 && (i % 25 === 0)) {
        const thornSide = (i % 50 === 0) ? 1 : -1;
        const thornLen = 12 * this.S;
        for (let th = 1; th <= 4; th++) {
          if (pIdx >= maxParticles) break;
          const frac = th / 4;
          const thX = sx + thornSide * (stemThickness / 2 + frac * thornLen);
          const thY = sy + frac * 8 * this.S;
          const thR = 160 * frac + 50;
          const i3 = pIdx * 3;
          positions[i3] = thX - halfW;
          positions[i3 + 1] = halfH - thY;
          positions[i3 + 2] = 0;
          colors[i3] = lut[thR >= 255 ? 255 : (thR + 0.5) | 0];
          colors[i3 + 1] = lut[45];
          colors[i3 + 2] = lut[55];
          pIdx++;
        }
      }
    }

    // 2B. Rose Hypanthium & Calyx (cups the rose petals at s = 1.0)
    if (g >= 0.88 && rev > 0.01) {
      const calyxGrowth = Math.min(1.0, rev * 2.0);
      const calyxRev = isGarden ? Math.min(1.0, rev * 2.5) : 1.0;
      const hypanthiumSteps = 20;
      for (let step = 0; step <= hypanthiumSteps; step++) {
        const frac = step / hypanthiumSteps;
        if (frac > calyxRev) break;
        const s = 0.88 + frac * 0.12;
        const sx = this.stemX(s, t, motionScale);
        const sy = this.stemY(s, t, motionScale);
        const rCup = (4.0 * this.S + Math.sin(frac * Math.PI * 0.5) * 8.5 * this.S) * calyxGrowth * this.bloomScale;

        const cR = 48 + frac * 20;
        const cG = 98 + frac * 25;
        const cB = 38 + frac * 12;
        const linR = lut[cR >= 255 ? 255 : (cR + 0.5) | 0];
        const linG = lut[cG >= 255 ? 255 : (cG + 0.5) | 0];
        const linB = lut[cB >= 255 ? 255 : (cB + 0.5) | 0];

        for (let k = 0; k < 10; k++) {
          if (pIdx >= maxParticles) break;
          const i3 = pIdx * 3;
          positions[i3] = sx + rCup * CALYX_PHI_COS[k] - halfW;
          positions[i3 + 1] = halfH - sy;
          positions[i3 + 2] = rCup * CALYX_PHI_SIN[k];
          colors[i3] = linR;
          colors[i3 + 1] = linG;
          colors[i3 + 2] = linB;
          pIdx++;
        }
      }

      // 5 reflexed green sepals cupping the outer guard petals
      const sepLinR = lut[52];
      const sepLinG = lut[112];
      const sepLinB = lut[42];
      for (let sIdx = 0; sIdx < 5; sIdx++) {
        const cSep = SEPAL_PHI_COS[sIdx];
        const sSep = SEPAL_PHI_SIN[sIdx];
        for (let iu = 0; iu <= 8; iu++) {
          const u = iu / 8;
          if (u > calyxRev) break;
          if (pIdx >= maxParticles) break;
          const sepalR = (8 * this.S + u * 10 * this.S) * calyxGrowth * this.bloomScale;
          const sepalY = hy + u * 8 * this.S * calyxGrowth * this.bloomScale;
          const i3 = pIdx * 3;
          positions[i3] = hx + sepalR * cSep - halfW;
          positions[i3 + 1] = halfH - sepalY;
          positions[i3 + 2] = sepalR * sSep;
          colors[i3] = sepLinR;
          colors[i3 + 1] = sepLinG;
          colors[i3 + 2] = sepLinB;
          pIdx++;
        }
      }
    }

    // 3. Rose Compound Leaves (Pinnate leaflets with serrations)
    for (let lIdx = 0; lIdx < this.leafNodes.length; lIdx++) {
      const lf = this.leafNodes[lIdx];
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const leafRev = isGarden ? Math.min(1.0, lg * 2.8) : 1.0;
      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.18 - lIdx * 0.25,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      for (let fIdx = 0; fIdx < ROSE_LEAFLETS.length; fIdx++) {
        const letf = ROSE_LEAFLETS[fIdx];
        const leafL = lf.L * lg * letf.scale;
        const { r: rArr, h: hArr } = midrib(leafL, lf.a0 + letf.angleOff, 0.85, 40, this.midribResult);
        const leafletSway = leafSway * (1.0 + fIdx * 0.12);

        for (let iu = 0; iu <= ROSE_LEAF_U_STEPS; iu++) {
          const u = ROSE_LEAF_U[iu];
          if (u > leafRev) break;
          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          const maxW = 20 * this.S * ROSE_LEAF_PROF[iu] * lg * letf.scale;
          const flexU = isGarden ? ROSE_LEAF_FLEX[iu] : 1.0;
          const swayX = isGarden ? leafletSway * leafL * 0.72 * flexU * lf.side : leafletSway * hh * lf.side;
          const swayY = isGarden ? Math.abs(leafletSway) * rr * 0.16 * flexU : 0.0;
          const uR = 36 + u * 18;
          const uG = 95 + u * 32;
          const uB = 30 + u * 14;

          for (let iv = -ROSE_LEAF_V_STEPS; iv <= ROSE_LEAF_V_STEPS; iv++) {
            if (pIdx >= maxParticles) break;
            const vIdx = iv + ROSE_LEAF_V_STEPS;
            const v = ROSE_LEAF_V[vIdx];
            const lx = bx + lf.side * (rr + v * maxW * 0.45) + swayX;
            const ly = by - hh + v * maxW * 0.85 + swayY;
            const shade = ROSE_LEAF_SHADE[vIdx];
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
    }

    this.pIdx = pIdx;

    // 4. Concentric Spiral Rose Bloom (restored exact HEAD lighting, outer-first continuous opening)
    if (rev > 0.01) {
      const basePsi = 0.22;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(isGarden ? t - 0.28 : t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.42; // ~24 deg tilt towards viewer
      const swayPitch =
        motionScale *
        profile.headPitchMax *
        organicHarmonicSway(isGarden ? t - 0.24 : t, profile.baseFrequency * 1.25, profile.phaseOffset + 1.2);
      const tau = baseTau + swayPitch;

      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT =
        motionScale *
        0.022 *
        organicHarmonicSway(isGarden ? t - 0.22 : t, profile.baseFrequency * 0.85, profile.phaseOffset);

      // Soft top-left key light in camera space (Lx = -0.45, Ly = 0.85, Lz = 0.25)
      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;
      const fullRev = rev >= 1.0 || !isGarden;
      const layerBaseStride = ROSE_U_STEPS + 1;
      const uBloom = isManualOrNonGarden
        ? 0.0
        : Math.max(0.0, Math.min(1.0, (t - ROSE_GARDEN_T_B0) / (this.T_B1 - ROSE_GARDEN_T_B0)));

      for (let pi = 0; pi < this.petals.length; pi++) {
        const p = this.petals[pi];
        const petalRev = fullRev
          ? 1.0
          : Math.max(0.0, Math.min(1.0, rev * 1.14 - p.revealPhase));
        if (petalRev <= 0.0) continue;

        let layerE: number;
        if (!isManualOrNonGarden) {
          if (p.layer === 3) {
            layerE = roseOuterSoftEase(uBloom);
          } else {
            const layerLag = p.layer === 2 ? 0.07 : p.layer === 1 ? 0.15 : 0.23;
            layerE = uBloom <= layerLag ? 0.0 : smooth((uBloom - layerLag) / (1.0 - layerLag));
          }
        } else {
          const layerLag = p.layer * 0.12;
          layerE = smooth(Math.max(0, Math.min(1, (e - layerLag) / (1 - layerLag))));
        }

        const petalBreathe =
          isGarden && motionScale > 0
            ? p.layer === 3
              ? nonMechanicalPetalBreathe(t, 0.65, p.phi, profile.petalBreathingAmp, layerE)
              : p.layer === 2
                ? nonMechanicalPetalBreathe(t, 0.65, p.phi + 0.8, profile.petalBreathingAmp * 0.45, layerE)
                : 0.0
            : 0.0;

        const currentL = p.L * (0.4 + 0.6 * layerE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const currentW = p.W * (0.45 + 0.55 * layerE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const a0 = lerp(p.aoClosed, p.aoOpen, layerE) + petalBreathe;
        const curl = lerp(0.2, p.curl, layerE);
        const cPhi = p.cosPhi;
        const sPhi = p.sinPhi;

        const { r: rArr, h: hArr } = midrib(currentL, a0, curl, 40, this.midribResult);

        const invCurL = 1.0 / currentL;
        const cupFactor = 0.35 * (1.0 - 0.3 * layerE);
        const lipScale = p.lipRoll * layerE;
        const layerOffset = p.layer * layerBaseStride;

        for (let iu = 0; iu <= ROSE_U_STEPS; iu++) {
          const u = ROSE_PETAL_U[iu];
          if (u > petalRev) break;

          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          const wActual = currentW * ROSE_PETAL_W_PROF[iu];
          const lipRoll = ROSE_PETAL_LIP_BASE[iu] * lipScale;
          const rimSheenU = ROSE_PETAL_RIM_U[iu] * layerE;
          const baseIdx = layerOffset + iu;
          const litR = ROSE_PETAL_LIT_R[baseIdx];
          const litG = ROSE_PETAL_LIT_G[baseIdx];
          const litB = ROSE_PETAL_LIT_B[baseIdx];

          for (let iv = -ROSE_V_STEPS; iv <= ROSE_V_STEPS; iv++) {
            if (pIdx >= maxParticles) break;
            const vIdx = iv + ROSE_V_STEPS;
            const v = ROSE_PETAL_V[vIdx];
            const cupZ = -ROSE_PETAL_V2[vIdx] * wActual * cupFactor;
            const vw = v * wActual;

            const xLocal = rr * cPhi - vw * sPhi;
            const zLocal = rr * sPhi + vw * cPhi;
            const yLocal = hh + cupZ - lipRoll;

            const xp = xLocal * cp + zLocal * sp;
            const zp = -xLocal * sp + zLocal * cp;
            const sy = yLocal * ct - zp * st;
            const sz = yLocal * st + zp * ct;

            const ptDist = Math.max(1.0, Math.sqrt(xp * xp + sy * sy + sz * sz));
            const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
            const dirLight = 0.85 + 0.25 * Math.min(1.0, Math.max(-0.4, dotL));
            const depthShade = 0.62 + 0.38 * Math.min(1, Math.max(0, sz * invCurL * 0.7 + 0.5));
            const shade = dirLight * depthShade;
            const rimSheen = rimSheenU > 0
              ? rimSheenU * ROSE_PETAL_RIM_V[vIdx] * Math.max(0, dotL + 0.3)
              : 0;

            const rCol = litR * shade + rimSheen * 28.0;
            const gCol = litG * shade + rimSheen * 22.0;
            const bCol = litB * shade + rimSheen * 25.0;

            const screenX = hx + xp + swayT * sy;
            const screenY = hy - sy;

            const i3 = pIdx * 3;
            positions[i3] = screenX - halfW;
            positions[i3 + 1] = halfH - screenY;
            positions[i3 + 2] = sz;
            colors[i3] = lut[rCol <= 0 ? 0 : rCol >= 255 ? 255 : (rCol + 0.5) | 0];
            colors[i3 + 1] = lut[gCol <= 0 ? 0 : gCol >= 255 ? 255 : (gCol + 0.5) | 0];
            colors[i3 + 2] = lut[bCol <= 0 ? 0 : bCol >= 255 ? 255 : (bCol + 0.5) | 0];
            pIdx++;
          }
        }
      }
      this.pIdx = pIdx;
    }

    this.activeCount = this.pIdx;
    syncParticleBuffers(this.geometry, this.posAttr, this.colAttr, this.posRange, this.colRange, this.pIdx);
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
