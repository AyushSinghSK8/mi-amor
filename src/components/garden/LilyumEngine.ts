import * as THREE from "three";
import lilyumData from "./lilyumData.json";
import {
  getSharpDotTexture,
  getSoftGlowTexture,
  organicHarmonicSway,
  isReducedMotionPreferred,
  BOTANICAL_MOTION_PROFILES,
  srgbToLinear,
} from "./flowers/baseUtils";

export { getSharpDotTexture, getSoftGlowTexture };

// ─── Math & Easing Helpers ────────────────────────────────────────────────────

function smooth(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface MidribResult {
  us: Float32Array;
  r: Float32Array;
  h: Float32Array;
}

/**
 * Numerical integration of differential curve along length L over K segments.
 * Exactly ports Python: midrib(L, a0, curl, K=40)
 */
function midrib(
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

  for (let i = 1; i <= K; i++) {
    const u = i / K;
    us[i] = u;
    const al = a0 + curl * Math.pow(u, 1.6);
    sumR += Math.sin(al) * ds;
    sumH += Math.cos(al) * ds;
    r[i] = sumR;
    h[i] = sumH;
  }
  return res;
}

/**
 * Fast O(1) linear interpolation along integrated midrib curve.
 * Accepts an optional `out` object to eliminate per-point heap allocations.
 */
function interpMidrib(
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





// ─── LilyumEngine Class ───────────────────────────────────────────────────────

import { AddPointFn, AddPointDirectFn } from "./flowers/GardenBackdrop";

interface DustParticle {
  ux: number;
  uy: number;
  sp: number;
  ph: number;
  f: number;
}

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

  // Ambient stardust seeds for full-viewport atmosphere
  private dustParticles: DustParticle[] = [];
  private headWorldPos = { x: 0, y: -29.6, z: 0 };

  // Reusable scratch buffers and objects to eliminate per-frame allocations
  private midribResult: MidribResult = {
    us: new Float32Array(41),
    r: new Float32Array(41),
    h: new Float32Array(41),
  };
  private interpResult = { r: 0, h: 0 };
  private pIdx = 0;
  private addPointBound: AddPointFn;
  private addPointDirectBound: AddPointDirectFn;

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

    // Pre-bind callbacks once to avoid closure allocations in animation loop
    this.addPointBound = this.addPoint.bind(this);
    this.addPointDirectBound = this.addPointDirect.bind(this);

    // Initialize deterministic stardust across viewport
    this.initDust();

    // Initial render at t = 0
    this.update(0);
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
    const profile = BOTANICAL_MOTION_PROFILES.lily;
    const scale = motionScale !== undefined ? motionScale : (isReducedMotionPreferred() ? 0.0 : 1.0);
    const sway =
      t !== undefined
        ? scale *
          profile.stemSwayMax *
          this.S *
          organicHarmonicSway(t, profile.baseFrequency, profile.phaseOffset) *
          (s * s)
        : 0;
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

  private addPointDirect(wx: number, wy: number, wz: number, r: number, g: number, b: number): void {
    if (this.pIdx >= this.maxParticles) return;
    const i3 = this.pIdx * 3;
    this.positions[i3] = wx;
    this.positions[i3 + 1] = wy;
    this.positions[i3 + 2] = wz * 0.5;

    this.colors[i3] = srgbToLinear(r);
    this.colors[i3 + 1] = srgbToLinear(g);
    this.colors[i3 + 2] = srgbToLinear(b);
    this.pIdx++;
  }

  /**
   * Main update function: ports Python's render(t, buf) mathematically.
   */
  update(t: number) {
    this.pIdx = 0;
    const addPoint = this.addPointBound;
    const addPointDirect = this.addPointDirectBound;

    // Lifecycle timeline variables
    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const motionScale = isReducedMotionPreferred() ? 0.0 : 1.0;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, undefined, motionScale);
    this.headWorldPos.x = hx - this.W / 2;
    this.headWorldPos.y = this.H / 2 - hy;
    this.headWorldPos.z = 0;

    // 1. Ambient Atmospheric Stardust across the ENTIRE viewport (Requirement 8)
    const halfH = this.viewH / 2;
    const bottomY = this.centerY - halfH;
    const headWorldX = this.headWorldPos.x;
    const headWorldY = this.headWorldPos.y;

    for (let i = 0; i < this.dustParticles.length; i++) {
      const d = this.dustParticles[i];

      // Smooth harmonic breathing shimmer (eliminates jarring binary strobe flicker)
      const shimmer = 0.5 + 0.5 * Math.sin(t * d.f + d.ph);
      const tw = 0.30 + 0.55 * (shimmer * shimmer);

      let localY = (d.uy * this.viewH - t * d.sp) % this.viewH;
      if (localY < 0) localY += this.viewH;

      // Gentle organic swaying drift in ambient air currents (eliminates rigid vertical rain tracks)
      const swayDrift = Math.sin(t * 0.45 + d.ph) * 12.0 * Math.sin(d.ph * 2.0);
      const posX = (d.ux - 0.5) * this.viewW + swayDrift;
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
        let sy = this.stemY(s, undefined, motionScale);
        const sx = s <= 0 ? this.gx : this.stemX(s, t, motionScale);

        if (s < 0.08) {
          const f = (0.08 - s) / 0.08;
          // Contact shading: natural crevice occlusion deepens green as stem enters ground
          const contactShade = 1.0 - 0.35 * f;
          colR *= contactShade;
          colG *= contactShade;
          colB *= contactShade;

          // Subtle ground color harmonization: soft ambient reflection from existing pinkish ground particles
          const pinkTint = f * 0.20;
          colR = lerp(colR, 82 * contactShade, pinkTint);
          colG = lerp(colG, 58 * contactShade, pinkTint);
          colB = lerp(colB, 76 * contactShade, pinkTint);

          // Subterranean root extension: lowest points extend downward into ground bed
          sy += f * 14.0;

          // Subterranean dissolve: lowest points fade smoothly into depth beneath ground
          const subFade = 0.45 + 0.55 * (1.0 - f * 0.7);
          colR *= subFade;
          colG *= subFade;
          colB *= subFade;
        }

        addPoint(
          sx + stemDx,
          sy,
          -100,
          colR,
          colG,
          colB,
        );
      }
    }

    // 5. Leaves (4 leaves x 900 particles)
    const leaves = lilyumData.leaves;
    for (const lf of leaves) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const L = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(L, 0.85, 1.1, 40, this.midribResult);

      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const profile = BOTANICAL_MOTION_PROFILES.lily;
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.15,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      for (let i = 0; i < lf.u.length; i++) {
        const u = lf.u[i];
        const v = lf.v[i];
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        const wid = 15 * this.S * lf.prof[i] * lg;
        const x = bx + lf.side * (rr + v * wid * 0.35) + leafSway * hh * lf.side;
        const y = by - hh + v * wid;

        // Calibrated botanical leaf green: natural emerald/olive tone, non-neon
        const rawR = lf.col[i][0];
        const rawG = lf.col[i][1];
        const rawB = lf.col[i][2];
        const colR = rawR * 0.52;
        const colG = Math.min(150, rawG * 0.62);
        const colB = rawB * 0.38;
        addPoint(x, y, -90, colR, colG, colB);
      }
    }

    // 6. Petals Unrolling & Blooming (6 petals x 2300 particles)
    if (rev > 0.01) {
      const profile = BOTANICAL_MOTION_PROFILES.lily;

      // Natural organic flower head sway in breeze (no continuous 360-degree mechanical spin)
      const basePsi = 0.25;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.5;
      const swayPitch =
        motionScale *
        profile.headPitchMax *
        organicHarmonicSway(t, profile.baseFrequency * 1.25, profile.phaseOffset + 1.2);
      const tau = baseTau + swayPitch;

      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const sway_t =
        motionScale *
        0.015 *
        organicHarmonicSway(t, profile.baseFrequency * 0.85, profile.phaseOffset);

      // Directional key light in camera space (soft top-left illumination: Lx = -0.45, Ly = 0.85, Lz = 0.25)
      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;

      const petals = lilyumData.petals;
      let pIdxPetal = 0;
      for (const p of petals) {
        pIdxPetal++;
        const petalBreathe =
          motionScale *
          Math.sin(t * 0.7 + pIdxPetal * 1.05) *
          profile.petalBreathingAmp *
          e;
        const Ls = p.L * (0.45 + 0.55 * e) * (0.35 + 0.65 * rev);
        const a0 = lerp(p.ac, p.ao, e) + petalBreathe;
        const curl = (0.12 + 0.88 * e) * p.curl;
        const { r: rArr, h: hArr } = midrib(Ls, a0, curl, 40, this.midribResult);

        for (let i = 0; i < p.pu.length; i++) {
          const pu = p.pu[i];
          if (pu > rev || !p.keep[i]) continue;

          const pv = p.pv[i];
          const pr = p.prof[i];
          interpMidrib(pu, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          const wid = p.Wm * (0.55 + 0.45 * e) * pr * (0.35 + 0.65 * rev);
          const ph = p.phi;

          // Petal 3D surface coordinates with dynamic transverse inversion
          const X = rr * Math.cos(ph) - pv * wid * Math.sin(ph);
          const Z = rr * Math.sin(ph) + pv * wid * Math.cos(ph);
          const Y = hh + pv * pv * wid * (0.3 * (1 - e) - 0.25 * e);

          // 3D Rotation (yaw psi, pitch tau)
          const Xp = X * cp + Z * sp;
          const Zp = -X * sp + Z * cp;
          const sy = Y * ct - Zp * st;

          // Directional key lighting: aligns with top-left key light
          const ptDist = Math.max(1.0, Math.hypot(Xp, sy, Zp));
          const dotL = (Xp * keyLx + sy * keyLy + Zp * keyLz) / ptDist;
          const dirLight = 0.82 + 0.28 * Math.min(1.0, Math.max(-0.4, dotL));

          // Depth shading (ambient depth)
          const depthShade =
            0.60 + 0.40 * Math.min(1, Math.max(0, (Zp / p.L) * 0.8 + 0.5));
          const shade = dirLight * depthShade;

          // Base color with green sepal tinting during early reveal
          let origR = p.base[i][0];
          let origG = p.base[i][1];
          let origB = p.base[i][2];

          // Luminous celadon / pistachio nectar glow in deep throat (pu < 0.28)
          if (pu < 0.28) {
            const throatWarmth = Math.pow(1.0 - pu / 0.28, 1.4) * e;
            origR = lerp(origR, 175, throatWarmth * 0.55);
            origG = lerp(origG, 225, throatWarmth * 0.45);
            origB = lerp(origB, 130, throatWarmth * 0.60);
          }

          // Petal midrib glistening glint (raised central ridge along pv ~ 0)
          const midribGlint =
            Math.exp(-pv * pv * 18.0) * (0.20 + 0.80 * pu) * Math.max(0, dotL + 0.25);
          // Reflexed margin / tip highlight (pu > 0.65)
          const tipGlint =
            pu > 0.65 ? Math.pow((pu - 0.65) / 0.35, 1.8) * (1.0 - 0.35 * pv * pv) * 0.25 : 0;
          const highlightBoost = (midribGlint * 0.22 + tipGlint) * 52.0;

          const tint = (1 - e) * Math.min(1, Math.max(0, pu * 1.3)) * 0.6;
          const rCol = Math.min(255, (origR * (1 - tint) + 135 * tint) * shade + highlightBoost);
          const gCol = Math.min(255, (origG * (1 - tint) + 205 * tint) * shade + highlightBoost);
          const bCol = Math.min(255, (origB * (1 - tint) + 125 * tint) * shade + highlightBoost * 0.95);

          const screenX = hx + Xp + sway_t * sy;
          const screenY = hy - sy;

          addPoint(screenX, screenY, Zp, rCol, gCol, bCol);
        }
      }

      // 7. Stamens & Luminous Orange Anthers (6 x 80 particles)
      if (e > 0.28) {
        const sr = smooth((e - 0.28) / 0.4);
        const stam = lilyumData.stam;

        for (const sdat of stam) {
          const Ls = 215 * this.S * (0.4 + 0.6 * e) * sr;
          const { r: rArr, h: hArr } = midrib(
            Ls,
            lerp(0.15, 0.62, e),
            0.55 * e,
            40,
            this.midribResult,
          );
          const ph = sdat.phi;

          // A. Filament particles (45 particles)
          for (let i = 0; i < sdat.jit.length; i++) {
            const u = (i + 0.5) / sdat.jit.length;
            interpMidrib(u, rArr, hArr, 40, this.interpResult);
            const rr = this.interpResult.r;
            const hh = this.interpResult.h;

            const X = rr * Math.cos(ph);
            const Z = rr * Math.sin(ph);
            const Y = hh;

            const Xp = X * cp + Z * sp;
            const Zp = -X * sp + Z * cp;
            const sy = Y * ct - Zp * st;

            // Filament color gradient: celadon base -> warm luminous ivory tip
            const filR = lerp(205, 255, u);
            const filG = lerp(230, 250, u);
            const filB = lerp(175, 215, u);

            addPoint(hx + Xp, hy - sy, Zp + 5, filR, filG, filB);
          }

          // B. Pollen Anther (35 particles)
          const lastR = rArr[rArr.length - 1];
          const lastH = hArr[hArr.length - 1];
          const tx = lastR * Math.cos(ph);
          const tz = lastR * Math.sin(ph);
          const ty = lastH;

          const txp = tx * cp + tz * sp;
          const tzp = -tx * sp + tz * cp;
          const tsy = ty * ct - tzp * st;

          for (let j = 0; j < sdat.an.length; j++) {
            const anX = sdat.an[j][0] * 5 * this.S;
            const anY = sdat.an[j][1] * 5 * this.S;

            const aYpos = tsy - anY * 0.7;
            const anDist = Math.max(1.0, Math.hypot(txp + anX * 1.6, aYpos, tzp));
            const anDot = ((txp + anX * 1.6) * keyLx + aYpos * keyLy + tzp * keyLz) / anDist;
            const anLight = 0.88 + 0.28 * Math.min(1.0, Math.max(-0.3, anDot));

            const acNoise = 0.85 + 0.35 * Math.abs(Math.sin(j * 17.3));
            addPoint(
              hx + txp + anX * 1.6,
              hy - tsy + anY * 0.7,
              tzp + 6,
              Math.min(255, 255 * acNoise * anLight),
              Math.min(255, 168 * acNoise * anLight),
              Math.min(255, 38 * acNoise * anLight),
            );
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
