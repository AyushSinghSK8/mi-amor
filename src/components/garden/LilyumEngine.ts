import * as THREE from "three";
import lilyumData from "./lilyumData.json";
import {
  getSharpDotTexture,
  getSoftGlowTexture,
  midrib,
  interpMidrib,
  MidribResult,
  organicHarmonicSway,
  nonMechanicalPetalBreathe,
  isReducedMotionPreferred,
  BOTANICAL_MOTION_PROFILES,
  srgbToLinear,
} from "./flowers/baseUtils";
import { GardenBackdrop } from "./flowers/GardenBackdrop";

export { getSharpDotTexture, getSoftGlowTexture };

// ─── Math & Easing Helpers ────────────────────────────────────────────────────

function smooth(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface PreparedLilyPetal {
  phi: number;
  cosPhi: number;
  sinPhi: number;
  L: number;
  Wm: number;
  ac: number;
  ao: number;
  curl: number;
  count: number;
  pu: Float32Array;
  pv: Float32Array;
  prof: Float32Array;
  baseR: Float32Array;
  baseG: Float32Array;
  baseB: Float32Array;
  throatGlow: Float32Array;
  midribRidge: Float32Array;
  tipFactor: Float32Array;
}

function prepareLilyPetals(): PreparedLilyPetal[] {
  return lilyumData.petals.map((p) => {
    let kept = 0;
    for (let i = 0; i < p.keep.length; i++) {
      if (p.keep[i]) kept++;
    }

    const pu = new Float32Array(kept);
    const pv = new Float32Array(kept);
    const prof = new Float32Array(kept);
    const baseR = new Float32Array(kept);
    const baseG = new Float32Array(kept);
    const baseB = new Float32Array(kept);
    const throatGlow = new Float32Array(kept);
    const midribRidge = new Float32Array(kept);
    const tipFactor = new Float32Array(kept);

    let k = 0;
    for (let i = 0; i < p.pu.length; i++) {
      if (!p.keep[i]) continue;
      const u = p.pu[i];
      const v = p.pv[i];
      pu[k] = u;
      pv[k] = v;
      prof[k] = p.prof[i];
      baseR[k] = p.base[i][0];
      baseG[k] = p.base[i][1];
      baseB[k] = p.base[i][2];
      throatGlow[k] = u < 0.28 ? Math.pow(1.0 - u / 0.28, 1.4) : 0;
      midribRidge[k] = Math.exp(-v * v * 18.0) * (0.20 + 0.80 * u);
      tipFactor[k] = u > 0.65 ? Math.pow((u - 0.65) / 0.35, 1.8) * (1.0 - 0.35 * v * v) * 0.25 : 0;
      k++;
    }

    return {
      phi: p.phi,
      cosPhi: Math.cos(p.phi),
      sinPhi: Math.sin(p.phi),
      L: p.L,
      Wm: p.Wm,
      ac: p.ac,
      ao: p.ao,
      curl: p.curl,
      count: kept,
      pu,
      pv,
      prof,
      baseR,
      baseG,
      baseB,
      throatGlow,
      midribRidge,
      tipFactor,
    };
  });
}

// ─── LilyumEngine Class ───────────────────────────────────────────────────────

export class LilyumEngine {
  readonly group: THREE.Group;
  private geometry: THREE.BufferGeometry;
  private pointsMesh: THREE.Points;
  private glowMesh: THREE.Points;
  private positions: Float32Array;
  private colors: Float32Array;
  private maxParticles = 36000;
  private activeCount = 0;

  // Viewport framing dimensions (in world coordinates)
  private viewW = 1080;
  private viewH = 1080;
  private centerY = 45;

  private readonly backdrop: GardenBackdrop;
  private readonly preparedPetals: PreparedLilyPetal[];
  private headWorldPos = { x: 0, y: -29.6, z: 0 };

  // Reusable scratch buffers and objects to eliminate per-frame allocations
  private midribResult: MidribResult = {
    us: new Float32Array(41),
    r: new Float32Array(41),
    h: new Float32Array(41),
  };
  private interpResult = { r: 0, h: 0 };
  private pIdx = 0;

  // Cached constants from Python
  private readonly W = lilyumData.W;
  private readonly H = lilyumData.H;
  private readonly S = lilyumData.S;
  private readonly gx = lilyumData.gx;
  private readonly gy = lilyumData.gy;
  private readonly HS = lilyumData.HS;
  private readonly T_STEM = lilyumData.T_STEM;
  private readonly T_B0 = lilyumData.T_B0;
  private readonly T_B1 = lilyumData.T_B1;

  constructor() {
    this.group = new THREE.Group();
    this.backdrop = new GardenBackdrop();
    this.preparedPetals = prepareLilyPetals();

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

    // Pass 1: Solid pointillism particles (crisp dots, normal blending preserves saturated colors)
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

    // Pass 2: Ethereal Bloom / Glow halo (reproduces Python downscale/upscale glow pass)
    const glowMaterial = new THREE.PointsMaterial({
      size: 10.0,
      map: getSoftGlowTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.14, // Calibrated for subtle optical bloom: eliminates washed-out highlights and blurry halos
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glowMesh = new THREE.Points(this.geometry, glowMaterial);

    this.group.add(this.pointsMesh);
    this.group.add(this.glowMesh);

    // Initial render at t = 0
    this.update(0);
  }

  /**
   * Set viewport bounds (in world units) to keep atmosphere continuous across any screen.
   */
  setViewport(w: number, h: number, centerY = 45) {
    this.viewW = w;
    this.viewH = h;
    this.centerY = centerY;
  }

  /**
   * Dynamically adjust particle material sizes so pointillism granularity scales naturally.
   */
  setMaterialSizes(baseSize: number, glowSize: number) {
    if (this.pointsMesh.material instanceof THREE.PointsMaterial) {
      this.pointsMesh.material.size = baseSize;
    }
    if (this.glowMesh.material instanceof THREE.PointsMaterial) {
      this.glowMesh.material.size = glowSize;
    }
  }

  private stemX(s: number, t: number, motionScale?: number): number {
    const profile = BOTANICAL_MOTION_PROFILES.lily;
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
    if (t === undefined || s <= 0) return this.gy - s * this.HS;
    const profile = BOTANICAL_MOTION_PROFILES.lily;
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

  private addPoint(x: number, y: number, z: number, r: number, g: number, b: number): void {
    if (this.pIdx >= this.maxParticles) return;
    const i3 = this.pIdx * 3;
    this.positions[i3] = x - this.W / 2;
    this.positions[i3 + 1] = this.H / 2 - y;
    this.positions[i3 + 2] = z * 0.5;

    this.colors[i3] = srgbToLinear(r);
    this.colors[i3 + 1] = srgbToLinear(g);
    this.colors[i3 + 2] = srgbToLinear(b);
    this.pIdx++;
  }

  /**
   * Main update function: ports Python's render(t, buf) mathematically.
   */
  update(t: number) {
    // Lifecycle timeline variables
    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const motionScale = isReducedMotionPreferred() ? 0.0 : 1.0;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, t, motionScale);
    this.headWorldPos.x = hx - this.W / 2;
    this.headWorldPos.y = this.H / 2 - hy;
    this.headWorldPos.z = 0;

    // 1. Ambient Atmospheric Stardust (450) & Ground Mound (5000) via zero-alloc precomputed buffer path
    this.pIdx = this.backdrop.renderIntoBuffers(
      t,
      hx,
      hy,
      this.viewW,
      this.viewH,
      this.centerY,
      this.positions,
      this.colors,
      this.maxParticles,
      0.5,
    );

    const profile = BOTANICAL_MOTION_PROFILES.lily;

    // 4. Stem Growth (3200 particles)
    const stem = lilyumData.stem;
    for (let i = 0; i < stem.s.length; i++) {
      const s = stem.s[i];
      if (s <= g) {
        // Calibrated botanical stem green: natural emerald/olive tone, non-neon
        const rawR = stem.col[i][0];
        const rawG = stem.col[i][1];
        const rawB = stem.col[i][2];
        let colR = rawR * 0.58;
        let colG = Math.min(145, rawG * 0.62);
        let colB = rawB * 0.42;

        const stemDx = stem.dx[i];
        let sy = this.stemY(s, t, motionScale);
        const sx = s <= 0 ? this.gx : this.stemX(s, t, motionScale);

        if (s < 0.08) {
          const f = (0.08 - s) / 0.08;
          const contactShade = 1.0 - 0.35 * f;
          colR *= contactShade;
          colG *= contactShade;
          colB *= contactShade;

          const pinkTint = f * 0.20;
          colR = lerp(colR, 82 * contactShade, pinkTint);
          colG = lerp(colG, 58 * contactShade, pinkTint);
          colB = lerp(colB, 76 * contactShade, pinkTint);

          sy += f * 14.0;

          const subFade = 0.45 + 0.55 * (1.0 - f * 0.7);
          colR *= subFade;
          colG *= subFade;
          colB *= subFade;
        }

        if (this.pIdx < this.maxParticles) {
          const i3 = this.pIdx * 3;
          this.positions[i3] = sx + stemDx - this.W / 2;
          this.positions[i3 + 1] = this.H / 2 - sy;
          this.positions[i3 + 2] = -50;
          this.colors[i3] = srgbToLinear(colR);
          this.colors[i3 + 1] = srgbToLinear(colG);
          this.colors[i3 + 2] = srgbToLinear(colB);
          this.pIdx++;
        }
      }
    }

    // 5. Leaves (4 leaves x 900 particles) with progressive supple flex
    const leaves = lilyumData.leaves;
    for (let li = 0; li < leaves.length; li++) {
      const lf = leaves[li];
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const L = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(L, 0.85, 1.1, 40, this.midribResult);

      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.18 - li * 0.22,
          profile.baseFrequency * 1.32,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      for (let i = 0; i < lf.u.length; i++) {
        const u = lf.u[i];
        const v = lf.v[i];
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        // Progressive cantilever bend along leaf blade (base stays solidly anchored)
        const flexU = u * Math.sqrt(u);
        const wid = 15 * this.S * lf.prof[i] * lg;
        const x = bx + lf.side * (rr + v * wid * 0.35) + leafSway * L * 0.65 * flexU * lf.side;
        const y = by - hh + v * wid + Math.abs(leafSway) * rr * 0.18 * flexU;

        // Calibrated botanical leaf green: natural emerald/olive tone, non-neon
        const rawR = lf.col[i][0];
        const rawG = lf.col[i][1];
        const rawB = lf.col[i][2];
        const colR = rawR * 0.52;
        const colG = Math.min(150, rawG * 0.62);
        const colB = rawB * 0.38;

        if (this.pIdx < this.maxParticles) {
          const i3 = this.pIdx * 3;
          this.positions[i3] = x - this.W / 2;
          this.positions[i3 + 1] = this.H / 2 - y;
          this.positions[i3 + 2] = -45;
          this.colors[i3] = srgbToLinear(colR);
          this.colors[i3 + 1] = srgbToLinear(colG);
          this.colors[i3 + 2] = srgbToLinear(colB);
          this.pIdx++;
        }
      }
    }

    // 6. Petals Unrolling & Blooming (6 petals, restored HEAD lighting)
    if (rev > 0.01) {
      const basePsi = 0.25;
      // Gentle inertial head follow-through (~0.28s behind stem deflection)
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(t - 0.28, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.5;
      const swayPitch =
        motionScale *
        profile.headPitchMax *
        organicHarmonicSway(t - 0.24, profile.baseFrequency * 1.25, profile.phaseOffset + 1.2);
      const tau = baseTau + swayPitch;

      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT =
        motionScale *
        0.015 *
        organicHarmonicSway(t - 0.22, profile.baseFrequency * 0.85, profile.phaseOffset);

      // Directional key light in camera space (soft top-left illumination: Lx = -0.45, Ly = 0.85, Lz = 0.25)
      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;
      const cupFactor = 0.3 * (1 - e) - 0.25 * e;

      for (let pi = 0; pi < this.preparedPetals.length; pi++) {
        const p = this.preparedPetals[pi];
        const petalBreathe =
          motionScale > 0
            ? nonMechanicalPetalBreathe(t, 0.68, (pi + 1) * 1.05, profile.petalBreathingAmp, e)
            : 0.0;
        const Ls = p.L * (0.45 + 0.55 * e) * (0.35 + 0.65 * rev);
        const a0 = lerp(p.ac, p.ao, e) + petalBreathe;
        const curl = (0.12 + 0.88 * e) * p.curl;
        const { r: rArr, h: hArr } = midrib(Ls, a0, curl, 40, this.midribResult);

        const cPhi = p.cosPhi;
        const sPhi = p.sinPhi;
        const revScale = 0.35 + 0.65 * rev;
        const widScale = (0.55 + 0.45 * e) * revScale;
        const invPetalL = 1.0 / p.L;

        for (let i = 0; i < p.count; i++) {
          const pu = p.pu[i];
          if (pu > rev) continue;

          const pv = p.pv[i];
          interpMidrib(pu, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          const wid = p.Wm * p.prof[i] * widScale;
          const vWid = pv * wid;

          // Petal 3D surface coordinates with dynamic transverse inversion
          const X = rr * cPhi - vWid * sPhi;
          const Z = rr * sPhi + vWid * cPhi;
          const Y = hh + pv * vWid * cupFactor;

          // 3D Rotation (yaw psi, pitch tau)
          const Xp = X * cp + Z * sp;
          const Zp = -X * sp + Z * cp;
          const sy = Y * ct - Zp * st;

          // Directional key lighting: aligns with top-left key light (exact HEAD math)
          const ptDist = Math.max(1.0, Math.sqrt(Xp * Xp + sy * sy + Zp * Zp));
          const dotL = (Xp * keyLx + sy * keyLy + Zp * keyLz) / ptDist;
          const dirLight = 0.82 + 0.28 * Math.min(1.0, Math.max(-0.4, dotL));

          // Depth shading (ambient depth)
          const depthShade =
            0.60 + 0.40 * Math.min(1, Math.max(0, Zp * invPetalL * 0.8 + 0.5));
          const shade = dirLight * depthShade;

          let origR = p.baseR[i];
          let origG = p.baseG[i];
          let origB = p.baseB[i];

          // Luminous celadon / pistachio nectar glow in deep throat (pu < 0.28)
          const throatStrength = p.throatGlow[i] * e;
          if (throatStrength > 0.001) {
            origR = lerp(origR, 175, throatStrength * 0.55);
            origG = lerp(origG, 225, throatStrength * 0.45);
            origB = lerp(origB, 130, throatStrength * 0.60);
          }

          // Petal midrib glistening glint + reflexed margin tip highlight (exact HEAD math)
          const midribGlint = p.midribRidge[i] * Math.max(0, dotL + 0.25);
          const highlightBoost = (midribGlint * 0.22 + p.tipFactor[i]) * 52.0;

          const tint = (1 - e) * Math.min(1, Math.max(0, pu * 1.3)) * 0.6;
          const rCol = Math.min(255, (origR * (1 - tint) + 135 * tint) * shade + highlightBoost);
          const gCol = Math.min(255, (origG * (1 - tint) + 205 * tint) * shade + highlightBoost);
          const bCol = Math.min(255, (origB * (1 - tint) + 125 * tint) * shade + highlightBoost * 0.95);

          const screenX = hx + Xp + swayT * sy;
          const screenY = hy - sy;

          if (this.pIdx < this.maxParticles) {
            const i3 = this.pIdx * 3;
            this.positions[i3] = screenX - this.W / 2;
            this.positions[i3 + 1] = this.H / 2 - screenY;
            this.positions[i3 + 2] = Zp * 0.5;
            this.colors[i3] = srgbToLinear(rCol);
            this.colors[i3 + 1] = srgbToLinear(gCol);
            this.colors[i3 + 2] = srgbToLinear(bCol);
            this.pIdx++;
          }
        }
      }

      // 7. Stamens & Luminous Orange Anthers (6 x 80 particles)
      if (e > 0.28) {
        const sr = smooth((e - 0.28) / 0.4);
        const stam = lilyumData.stam;

        for (let si = 0; si < stam.length; si++) {
          const sdat = stam[si];
          const Ls = 215 * this.S * (0.4 + 0.6 * e) * sr;
          const { r: rArr, h: hArr } = midrib(
            Ls,
            lerp(0.15, 0.62, e),
            0.55 * e,
            40,
            this.midribResult,
          );
          const ph = sdat.phi;
          const cSPhi = Math.cos(ph);
          const sSPhi = Math.sin(ph);
          const stamJitter = motionScale * Math.sin(t * 1.15 + si * 1.1) * 1.6 * e;

          for (let i = 0; i < sdat.jit.length; i++) {
            const u = (i + 0.5) / sdat.jit.length;
            interpMidrib(u, rArr, hArr, 40, this.interpResult);
            const rr = this.interpResult.r + stamJitter * u * u;
            const hh = this.interpResult.h;

            const X = rr * cSPhi;
            const Z = rr * sSPhi;
            const Y = hh;

            const Xp = X * cp + Z * sp;
            const Zp = -X * sp + Z * cp;
            const sy = Y * ct - Zp * st;

            const filR = lerp(205, 255, u);
            const filG = lerp(230, 250, u);
            const filB = lerp(175, 215, u);

            if (this.pIdx < this.maxParticles) {
              const i3 = this.pIdx * 3;
              this.positions[i3] = hx + Xp - this.W / 2;
              this.positions[i3 + 1] = this.H / 2 - (hy - sy);
              this.positions[i3 + 2] = (Zp + 5) * 0.5;
              this.colors[i3] = srgbToLinear(filR);
              this.colors[i3 + 1] = srgbToLinear(filG);
              this.colors[i3 + 2] = srgbToLinear(filB);
              this.pIdx++;
            }
          }

          // B. Pollen Anther (35 particles)
          const lastR = rArr[rArr.length - 1] + stamJitter;
          const lastH = hArr[hArr.length - 1];
          const tx = lastR * cSPhi;
          const tz = lastR * sSPhi;
          const ty = lastH;

          const txp = tx * cp + tz * sp;
          const tzp = -tx * sp + tz * cp;
          const tsy = ty * ct - tzp * st;

          for (let j = 0; j < sdat.an.length; j++) {
            const anX = sdat.an[j][0] * 5 * this.S;
            const anY = sdat.an[j][1] * 5 * this.S;

            const aYpos = tsy - anY * 0.7;
            const axPos = txp + anX * 1.6;
            const anDist = Math.max(1.0, Math.sqrt(axPos * axPos + aYpos * aYpos + tzp * tzp));
            const anDot = (axPos * keyLx + aYpos * keyLy + tzp * keyLz) / anDist;
            const anLight = 0.88 + 0.28 * Math.min(1.0, Math.max(-0.3, anDot));

            const acNoise = 0.85 + 0.35 * Math.abs(Math.sin(j * 17.3));
            if (this.pIdx < this.maxParticles) {
              const i3 = this.pIdx * 3;
              this.positions[i3] = hx + txp + anX * 1.6 - this.W / 2;
              this.positions[i3 + 1] = this.H / 2 - (hy - tsy + anY * 0.7);
              this.positions[i3 + 2] = (tzp + 6) * 0.5;
              this.colors[i3] = srgbToLinear(Math.min(255, 255 * acNoise * anLight));
              this.colors[i3 + 1] = srgbToLinear(Math.min(255, 168 * acNoise * anLight));
              this.colors[i3 + 2] = srgbToLinear(Math.min(255, 38 * acNoise * anLight));
              this.pIdx++;
            }
          }
        }
      }
    }

    this.activeCount = this.pIdx;
    this.geometry.setDrawRange(0, this.pIdx);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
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
