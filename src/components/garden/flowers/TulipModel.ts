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

const TULIP_COLOR_ACCENT = { r: 215, g: 155, b: 255 };

const TULIP_STEM_COS = Array.from({ length: 8 }, (_, k) => Math.cos((k * Math.PI) / 4));
const TULIP_STEM_SIN = Array.from({ length: 8 }, (_, k) => Math.sin((k * Math.PI) / 4));
const CHALICE_COS = Array.from({ length: 12 }, (_, k) => Math.cos((k * Math.PI * 2) / 12));
const CHALICE_SIN = Array.from({ length: 12 }, (_, k) => Math.sin((k * Math.PI * 2) / 12));
const STAMEN_COS = Array.from({ length: 6 }, (_, k) => Math.cos((k * Math.PI * 2) / 6));
const STAMEN_SIN = Array.from({ length: 6 }, (_, k) => Math.sin((k * Math.PI * 2) / 6));

// Precomputed Tulip pistil, tepal, and leaf tables
const TULIP_PISTIL_COUNT = 60;
const TULIP_PISTIL_FRAC = new Float64Array(TULIP_PISTIL_COUNT);
const TULIP_PISTIL_RAD = new Float64Array(TULIP_PISTIL_COUNT);
const TULIP_PISTIL_COS = new Float64Array(TULIP_PISTIL_COUNT);
const TULIP_PISTIL_SIN = new Float64Array(TULIP_PISTIL_COUNT);
for (let i = 0; i < TULIP_PISTIL_COUNT; i++) {
  const frac = i / TULIP_PISTIL_COUNT;
  const pa = i * 2.4;
  TULIP_PISTIL_FRAC[i] = frac;
  TULIP_PISTIL_RAD[i] = 4 * (1 - frac * 0.3);
  TULIP_PISTIL_COS[i] = Math.cos(pa);
  TULIP_PISTIL_SIN[i] = Math.sin(pa);
}

const TULIP_TEPAL_U_STEPS = 22;
const TULIP_TEPAL_V_STEPS = 8;
const TULIP_TEPAL_U = new Float64Array(TULIP_TEPAL_U_STEPS + 1);
const TULIP_TEPAL_W_PROF = new Float64Array(TULIP_TEPAL_U_STEPS + 1);
const TULIP_TEPAL_R = new Float64Array(TULIP_TEPAL_U_STEPS + 1);
const TULIP_TEPAL_G = new Float64Array(TULIP_TEPAL_U_STEPS + 1);
const TULIP_TEPAL_B = new Float64Array(TULIP_TEPAL_U_STEPS + 1);
const TULIP_SHEEN_U = new Float64Array(TULIP_TEPAL_U_STEPS + 1);
for (let iu = 0; iu <= TULIP_TEPAL_U_STEPS; iu++) {
  const u = iu / TULIP_TEPAL_U_STEPS;
  TULIP_TEPAL_U[iu] = u;
  TULIP_TEPAL_W_PROF[iu] = Math.sin(Math.pow(u, 0.6) * Math.PI) * (1.0 - 0.15 * Math.pow(u, 2.5));
  const baseFlame = Math.max(0, 1.0 - u * 3.0);
  const tipViolet = Math.pow(u, 1.4);
  TULIP_TEPAL_R[iu] = lerp(215, 255, baseFlame) * (1 - tipViolet * 0.3) + 180 * tipViolet * 0.3;
  TULIP_TEPAL_G[iu] = lerp(45, 195, baseFlame) * (1 - tipViolet * 0.6) + 30 * tipViolet * 0.6;
  TULIP_TEPAL_B[iu] = lerp(120, 50, baseFlame) * (1 - tipViolet) + 215 * tipViolet;
  TULIP_SHEEN_U[iu] = (0.25 + 0.75 * u) * 12.0; // 0.24 * 50.0
}

const TULIP_TEPAL_V = new Float64Array(TULIP_TEPAL_V_STEPS * 2 + 1);
const TULIP_TEPAL_V2 = new Float64Array(TULIP_TEPAL_V_STEPS * 2 + 1);
const TULIP_SATIN_EXP = new Float64Array(TULIP_TEPAL_V_STEPS * 2 + 1);
for (let iv = -TULIP_TEPAL_V_STEPS; iv <= TULIP_TEPAL_V_STEPS; iv++) {
  const v = iv / TULIP_TEPAL_V_STEPS;
  const idx = iv + TULIP_TEPAL_V_STEPS;
  TULIP_TEPAL_V[idx] = v;
  TULIP_TEPAL_V2[idx] = v * v;
  TULIP_SATIN_EXP[idx] = Math.exp(-v * v * 12.0);
}

const TULIP_LEAF_U_STEPS = 28;
const TULIP_LEAF_V_STEPS = 10;
const TULIP_LEAF_U = new Float64Array(TULIP_LEAF_U_STEPS + 1);
const TULIP_LEAF_PROF = new Float64Array(TULIP_LEAF_U_STEPS + 1);
const TULIP_LEAF_FLEX = new Float64Array(TULIP_LEAF_U_STEPS + 1);
for (let iu = 0; iu <= TULIP_LEAF_U_STEPS; iu++) {
  const u = iu / TULIP_LEAF_U_STEPS;
  TULIP_LEAF_U[iu] = u;
  TULIP_LEAF_PROF[iu] = Math.sin(Math.pow(u, 0.7) * Math.PI);
  TULIP_LEAF_FLEX[iu] = u * Math.sqrt(u);
}
const TULIP_LEAF_V = new Float64Array(TULIP_LEAF_V_STEPS * 2 + 1);
const TULIP_LEAF_SHADE = new Float64Array(TULIP_LEAF_V_STEPS * 2 + 1);
for (let iv = -TULIP_LEAF_V_STEPS; iv <= TULIP_LEAF_V_STEPS; iv++) {
  const v = iv / TULIP_LEAF_V_STEPS;
  const idx = iv + TULIP_LEAF_V_STEPS;
  TULIP_LEAF_V[idx] = v;
  TULIP_LEAF_SHADE[idx] = 0.7 + 0.3 * (1 - Math.abs(v));
}

interface TulipTepalDef {
  phi: number;
  cosPhi: number;
  sinPhi: number;
  revealPhase: number;
  isOuter: boolean;
  L: number;
  W: number;
}

export class TulipModel implements FlowerModel {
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

  // Garden coordinates
  private readonly W = 720;
  private readonly H = 1280;
  private readonly S = 1.0;
  private readonly gx = 360;
  private readonly gy = 1049.6;
  private readonly HS = 380;
  private readonly T_STEM = 4.0;
  private readonly T_B0 = 5.0;
  private readonly T_B1 = 15.0;

  private tepals: TulipTepalDef[] = [];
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
  private leaves: Array<{ s0: number; side: number; L: number; a0: number; curl: number; maxW: number }>;

  constructor(options?: { isGardenScene?: boolean; bloomScale?: number }) {
    this.isGardenScene = options?.isGardenScene ?? true;
    this.bloomScale = options?.bloomScale ?? 1.0;
    this.group = new THREE.Group();

    this.leaves = this.isGardenScene
      ? [
        { s0: 0.2, side: -1, L: 155 * this.S, a0: 0.45, curl: 0.75, maxW: 32 * this.S },
        { s0: 0.38, side: 1, L: 140 * this.S, a0: 0.5, curl: 0.85, maxW: 28 * this.S },
      ]
      : [
        { s0: 0.70, side: -1, L: 90 * this.S, a0: 0.45, curl: 0.65, maxW: 24 * this.S },
        { s0: 0.80, side: 1, L: 80 * this.S, a0: 0.5, curl: 0.75, maxW: 22 * this.S },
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
      opacity: 0.14, // Calibrated for subtle optical bloom: maintains royal orchid tones and stamen definition
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glowMesh = new THREE.Points(this.geometry, glowMaterial);

    this.group.add(this.pointsMesh);
    this.group.add(this.glowMesh);

    this.initTulipTepals();
    this.update(0);
  }

  private initTulipTepals() {
    // 3 Inner tepals (angles: 0, 120, 240 deg)
    for (let i = 0; i < 3; i++) {
      const phi = (i * Math.PI * 2) / 3;
      this.tepals.push({
        phi,
        cosPhi: Math.cos(phi),
        sinPhi: Math.sin(phi),
        revealPhase: 0.06 + (i / 3) * 0.06,
        isOuter: false,
        L: 125 * this.S,
        W: 60 * this.S,
      });
    }

    // 3 Outer tepals (angles: 60, 180, 300 deg - overlapping the inner)
    for (let i = 0; i < 3; i++) {
      const phi = ((i + 0.5) * Math.PI * 2) / 3;
      this.tepals.push({
        phi,
        cosPhi: Math.cos(phi),
        sinPhi: Math.sin(phi),
        revealPhase: (i / 3) * 0.06,
        isOuter: true,
        L: 135 * this.S,
        W: 70 * this.S,
      });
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
    const profile = BOTANICAL_MOTION_PROFILES.tulip;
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
    const profile = BOTANICAL_MOTION_PROFILES.tulip;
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

    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const motionScale = isGarden && !isReducedMotionPreferred() ? 1.0 : 0.0;
    const profile = BOTANICAL_MOTION_PROFILES.tulip;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, t, motionScale);
    this.headWorldPos.x = hx - halfW;
    this.headWorldPos.y = halfH - hy;
    this.headWorldPos.z = 0;

    // 1. Garden Environment
    void TULIP_COLOR_ACCENT;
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

    // 2. Tulip Stem (3D cylindrical volume centered at Z = 0, single sway calculation per segment)
    const stemSegments = 160;
    const stemThickness = 8.5 * this.S;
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

      const baseRadius = (stemThickness / 2) * (1 - Math.max(0, s) * 0.15);
      let rStem: number;
      if (s >= 0) {
        rStem = baseRadius;
      } else {
        const fSub = (s - (-0.0375)) / (0 - (-0.0375));
        rStem = baseRadius * (0.7 + 0.3 * Math.sin(Math.max(0, fSub) * (Math.PI / 2)));
      }

      const sPos = Math.max(0, s);
      let finalR = lerp(40, 64, sPos);
      let finalG = lerp(90, 136, sPos);
      let finalB = lerp(52, 84, sPos);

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
        positions[i3] = sx + rStem * TULIP_STEM_COS[k] - halfW;
        positions[i3 + 1] = halfH - sy;
        positions[i3 + 2] = rStem * TULIP_STEM_SIN[k];
        colors[i3] = linR;
        colors[i3 + 1] = linG;
        colors[i3 + 2] = linB;
        pIdx++;
      }
    }

    // 2B. Tulip Receptacle Chalice Base (cups the 6 tepals at s = 1.0)
    if (g >= 0.90 && rev > 0.01) {
      const chaliceScale = Math.min(1.0, rev * 2.0);
      const chaliceRev = isGarden ? Math.min(1.0, rev * 2.5) : 1.0;
      const chaliceSteps = 18;
      for (let step = 0; step <= chaliceSteps; step++) {
        const frac = step / chaliceSteps;
        if (frac > chaliceRev) break;
        const s = 0.90 + frac * 0.10;
        const sx = this.stemX(s, t, motionScale);
        const sy = this.stemY(s, t, motionScale);
        const rCup = (4.2 * this.S + frac * 8.0 * this.S) * chaliceScale;

        const cR = 44 + frac * 20;
        const cG = 102 + frac * 26;
        const cB = 56 + frac * 24;
        const linR = lut[cR >= 255 ? 255 : (cR + 0.5) | 0];
        const linG = lut[cG >= 255 ? 255 : (cG + 0.5) | 0];
        const linB = lut[cB >= 255 ? 255 : (cB + 0.5) | 0];

        for (let k = 0; k < 12; k++) {
          if (pIdx >= maxParticles) break;
          const i3 = pIdx * 3;
          positions[i3] = sx + rCup * CHALICE_COS[k] - halfW;
          positions[i3 + 1] = halfH - sy;
          positions[i3 + 2] = rCup * CHALICE_SIN[k];
          colors[i3] = linR;
          colors[i3 + 1] = linG;
          colors[i3 + 2] = linB;
          pIdx++;
        }
      }
    }

    // 3. Tulip Clasping Leaves (2 broad, tall lanceolate leaves)
    for (let lIdx = 0; lIdx < this.leaves.length; lIdx++) {
      const lf = this.leaves[lIdx];
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const leafRev = isGarden ? Math.min(1.0, lg * 2.8) : 1.0;
      const leafL = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(leafL, lf.a0, lf.curl, 40, this.midribResult);
      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.18 - lIdx * 0.28,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      for (let iu = 0; iu <= TULIP_LEAF_U_STEPS; iu++) {
        const u = TULIP_LEAF_U[iu];
        if (u > leafRev) break;
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        const wActual = lf.maxW * TULIP_LEAF_PROF[iu] * lg;
        const flexU = isGarden ? TULIP_LEAF_FLEX[iu] : 1.0;
        const swayX = isGarden ? leafSway * leafL * 0.72 * flexU * lf.side : leafSway * hh * lf.side;
        const swayY = isGarden ? Math.abs(leafSway) * rr * 0.16 * flexU : 0.0;
        const uR = 38 + u * 18;
        const uG = 98 + u * 30;
        const uB = 56 + u * 26;

        for (let iv = -TULIP_LEAF_V_STEPS; iv <= TULIP_LEAF_V_STEPS; iv++) {
          if (pIdx >= maxParticles) break;
          const vIdx = iv + TULIP_LEAF_V_STEPS;
          const v = TULIP_LEAF_V[vIdx];
          const cup = -v * v * wActual * 0.3;
          const cupTerm = cup * 0.3;
          const lx = bx + lf.side * (rr + v * wActual * 0.5) + swayX;
          const ly = by - hh + v * wActual * 0.7 + cupTerm + swayY;
          const shade = TULIP_LEAF_SHADE[vIdx];
          const rc = uR * shade;
          const gc = uG * shade;
          const bc = uB * shade;

          const i3 = pIdx * 3;
          positions[i3] = lx - halfW;
          positions[i3 + 1] = halfH - ly;
          positions[i3 + 2] = v * wActual * 0.4 + cupTerm;
          colors[i3] = lut[rc <= 0 ? 0 : rc >= 255 ? 255 : (rc + 0.5) | 0];
          colors[i3 + 1] = lut[gc <= 0 ? 0 : gc >= 255 ? 255 : (gc + 0.5) | 0];
          colors[i3 + 2] = lut[bc <= 0 ? 0 : bc >= 255 ? 255 : (bc + 0.5) | 0];
          pIdx++;
        }
      }
    }

    // 4. Tulip Chalice Bloom (6 Overlapping Tepals + Stamens, restored exact HEAD lighting)
    if (rev > 0.01) {
      const basePsi = 0.20;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(isGarden ? t - 0.28 : t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.38; // ~22 deg tilt to see both outer chalice and inner heart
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
        0.024 *
        organicHarmonicSway(isGarden ? t - 0.22 : t, profile.baseFrequency * 0.85, profile.phaseOffset);

      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;

      // 4A. Internal Stamens and Pistil (gradual reveal avoids +132 burst at e = 0.25)
      if (e > 0.25) {
        const stamenE = smooth((e - 0.25) / 0.5);
        const stamenH = 36 * this.S * stamenE * this.bloomScale;
        const pistilLimit = isGarden
          ? Math.min(TULIP_PISTIL_COUNT, Math.ceil(TULIP_PISTIL_COUNT * Math.min(1.0, Math.max(0.05, stamenE * 2.4))))
          : TULIP_PISTIL_COUNT;
        const antherLimit = isGarden
          ? Math.min(12, Math.ceil(12 * Math.min(1.0, Math.max(0.08, stamenE * 2.0))))
          : 12;

        for (let i = 0; i < pistilLimit; i++) {
          if (pIdx >= maxParticles) break;
          const py = TULIP_PISTIL_FRAC[i] * stamenH;
          const pr = TULIP_PISTIL_RAD[i] * this.bloomScale;
          const px = pr * TULIP_PISTIL_COS[i];
          const pz = pr * TULIP_PISTIL_SIN[i];

          const xp = px * cp + pz * sp;
          const zp = -px * sp + pz * cp;
          const sy = py * ct - zp * st;
          const sz = py * st + zp * ct;

          const pDist = Math.max(1.0, Math.sqrt(xp * xp + sy * sy + sz * sz));
          const pDot = (xp * keyLx + sy * keyLy + sz * keyLz) / pDist;
          const pLight = 0.85 + 0.28 * Math.min(1.0, Math.max(-0.3, pDot));

          const rCol = 255 * pLight;
          const gCol = 225 * pLight;
          const bCol = 60 * pLight;

          const i3 = pIdx * 3;
          positions[i3] = hx + xp + swayT * sy - halfW;
          positions[i3 + 1] = halfH - (hy - sy);
          positions[i3 + 2] = sz;
          colors[i3] = lut[rCol >= 255 ? 255 : (rCol + 0.5) | 0];
          colors[i3 + 1] = lut[gCol >= 255 ? 255 : (gCol + 0.5) | 0];
          colors[i3 + 2] = lut[bCol >= 255 ? 255 : (bCol + 0.5) | 0];
          pIdx++;
        }

        const sRad = 12 * this.S * stamenE * this.bloomScale;
        const anBaseY = stamenH * 0.45;
        const anStepY = 1.2 * this.bloomScale;
        for (let k = 0; k < 6; k++) {
          const sx = sRad * STAMEN_COS[k];
          const sz = sRad * STAMEN_SIN[k];
          const xp = sx * cp + sz * sp;
          const zp = -sx * sp + sz * cp;
          const zpSt = zp * st;
          const zpCt = zp * ct;
          const xkDot = xp * keyLx;

          for (let an = 0; an < antherLimit; an++) {
            if (pIdx >= maxParticles) break;
            const anH = anBaseY + an * anStepY;
            const sy = anH * ct - zpSt;
            const asz = anH * st + zpCt;

            const aDist = Math.max(1.0, Math.sqrt(xp * xp + sy * sy + asz * asz));
            const aDot = (xkDot + sy * keyLy + asz * keyLz) / aDist;
            const aLight = 0.88 + 0.25 * Math.min(1.0, Math.max(-0.3, aDot));

            const rCol = 165 * aLight;
            const gCol = 48 * aLight;
            const bCol = 105 * aLight;

            const i3 = pIdx * 3;
            positions[i3] = hx + xp + swayT * sy - halfW;
            positions[i3 + 1] = halfH - (hy - sy);
            positions[i3 + 2] = asz;
            colors[i3] = lut[rCol >= 255 ? 255 : (rCol + 0.5) | 0];
            colors[i3 + 1] = lut[gCol >= 255 ? 255 : (gCol + 0.5) | 0];
            colors[i3 + 2] = lut[bCol >= 255 ? 255 : (bCol + 0.5) | 0];
            pIdx++;
          }
        }
      }

      // 4B. 6 Overlapping Tepals (exact HEAD lighting)
      const fullRev = rev >= 1.0 || !isGarden;
      for (let ti = 0; ti < this.tepals.length; ti++) {
        const tp = this.tepals[ti];
        const petalRev = fullRev ? 1.0 : Math.max(0.0, Math.min(1.0, rev * 1.12 - tp.revealPhase));
        if (petalRev <= 0.0) continue;

        const outerBonus = tp.isOuter ? 0.08 : 0.0;
        const tepalE = Math.min(1, Math.max(0, e + outerBonus));

        const currentL = tp.L * (0.42 + 0.58 * tepalE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const currentW = tp.W * (0.5 + 0.5 * tepalE) * (0.35 + 0.65 * rev) * this.bloomScale;

        const tepalBreathe =
          motionScale > 0
            ? isGarden
              ? nonMechanicalPetalBreathe(t, 0.75, tp.phi + (tp.isOuter ? 0 : 1.5), profile.petalBreathingAmp, tepalE)
              : Math.sin(t * 0.75 + (tp.isOuter ? 0 : 1.5)) * profile.petalBreathingAmp * tepalE
            : 0.0;
        const a0 = lerp(0.12, 0.42, tepalE) + tepalBreathe;
        const curl = lerp(-0.25, 0.22, tepalE);
        const cPhi = tp.cosPhi;
        const sPhi = tp.sinPhi;

        const { r: rArr, h: hArr } = midrib(currentL, a0, curl, 40, this.midribResult);

        const invCurL = 1.0 / currentL;
        const layerLight = tp.isOuter ? 1.04 : 0.94;
        const cupScale = 0.42 * (1.0 - 0.2 * tepalE);

        for (let iu = 0; iu <= TULIP_TEPAL_U_STEPS; iu++) {
          const u = TULIP_TEPAL_U[iu];
          if (u > petalRev) break;

          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          const wActual = currentW * TULIP_TEPAL_W_PROF[iu];
          const baseR = TULIP_TEPAL_R[iu];
          const baseG = TULIP_TEPAL_G[iu];
          const baseB = TULIP_TEPAL_B[iu];
          const sheenBase = TULIP_SHEEN_U[iu];

          for (let iv = -TULIP_TEPAL_V_STEPS; iv <= TULIP_TEPAL_V_STEPS; iv++) {
            if (pIdx >= maxParticles) break;
            const vIdx = iv + TULIP_TEPAL_V_STEPS;
            const v = TULIP_TEPAL_V[vIdx];
            const vw = v * wActual;
            const cupZ = -TULIP_TEPAL_V2[vIdx] * wActual * cupScale;

            const xLocal = rr * cPhi - vw * sPhi;
            const zLocal = rr * sPhi + vw * cPhi;
            const yLocal = hh + cupZ;

            const xp = xLocal * cp + zLocal * sp;
            const zp = -xLocal * sp + zLocal * cp;
            const sy = yLocal * ct - zp * st;
            const sz = yLocal * st + zp * ct;

            const ptDist = Math.max(1.0, Math.sqrt(xp * xp + sy * sy + sz * sz));
            const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
            const dirLight = 0.84 + 0.26 * Math.min(1.0, Math.max(-0.4, dotL));
            const depthShade = 0.65 + 0.35 * Math.min(1, Math.max(0, sz * invCurL * 0.7 + 0.5));
            const shade = dirLight * depthShade * layerLight;
            const sheenBoost = TULIP_SATIN_EXP[vIdx] * sheenBase * Math.max(0, dotL + 0.25);

            const rCol = baseR * shade + sheenBoost * 0.85;
            const gCol = baseG * shade + sheenBoost * 0.45;
            const bCol = baseB * shade + sheenBoost * 0.95;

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
