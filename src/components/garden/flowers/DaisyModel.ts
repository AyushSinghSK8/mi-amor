import * as THREE from "three";
import { FlowerModel } from "./types";
import {
  smooth,
  lerp,
  srgbToLinear,
  midrib,
  interpMidrib,
  MidribResult,
  getSharpDotTexture,
  getSoftGlowTexture,
  organicHarmonicSway,
  isReducedMotionPreferred,
  BOTANICAL_MOTION_PROFILES,
} from "./baseUtils";
import { GardenBackdrop, AddPointFn, AddPointDirectFn } from "./GardenBackdrop";

const DAISY_COLOR_ACCENT = { r: 255, g: 215, b: 120 };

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
  private leafNodes: Array<{ s0: number; side: number; L: number; a0: number }>;

  constructor(options?: { isGardenScene?: boolean; bloomScale?: number }) {
    this.isGardenScene = options?.isGardenScene ?? true;
    this.bloomScale = options?.bloomScale ?? 1.0;
    this.group = new THREE.Group();

    this.addPointBound = this.addPoint.bind(this);
    this.addPointDirectBound = this.addPointDirect.bind(this);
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
    if (!this.isGardenScene || t === undefined) return this.gy - s * this.HS;
    const profile = BOTANICAL_MOTION_PROFILES.daisy;
    const scale = motionScale !== undefined ? motionScale : (isReducedMotionPreferred() ? 0.0 : 1.0);
    const sway =
      scale *
      profile.stemSwayMax *
      this.S *
      organicHarmonicSway(t, profile.baseFrequency, profile.phaseOffset) *
      (s * s);
    const drop = (sway * sway) / (2.0 * Math.max(1.0, this.HS));
    return this.gy - s * this.HS + drop;
  }

  private addPoint(
    x: number,
    y: number,
    z: number,
    r: number,
    g: number,
    b: number,
  ): void {
    if (this.pIdx >= this.maxParticles) return;
    const i3 = this.pIdx * 3;
    this.positions[i3] = x - this.W / 2;
    this.positions[i3 + 1] = this.H / 2 - y;
    this.positions[i3 + 2] = z;

    this.colors[i3] = srgbToLinear(r);
    this.colors[i3 + 1] = srgbToLinear(g);
    this.colors[i3 + 2] = srgbToLinear(b);
    this.pIdx++;
  }

  private addPointDirect(
    wx: number,
    wy: number,
    wz: number,
    r: number,
    g: number,
    b: number,
  ): void {
    if (this.pIdx >= this.maxParticles) return;
    const i3 = this.pIdx * 3;
    this.positions[i3] = wx;
    this.positions[i3 + 1] = wy;
    this.positions[i3 + 2] = wz;

    this.colors[i3] = srgbToLinear(r);
    this.colors[i3 + 1] = srgbToLinear(g);
    this.colors[i3 + 2] = srgbToLinear(b);
    this.pIdx++;
  }

  update(timeSeconds: number) {
    let t = timeSeconds;
    if (this.manualProgress !== null) {
      t = 5.0 + this.manualProgress * 10.0 + (timeSeconds % 2.0);
    }

    this.pIdx = 0;
    const addPoint = this.addPointBound;
    const addPointDirect = this.addPointDirectBound;

    // Timeline phases
    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const motionScale = this.isGardenScene && !isReducedMotionPreferred() ? 1.0 : 0.0;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, undefined, motionScale);
    this.headWorldPos.x = hx - this.W / 2;
    this.headWorldPos.y = this.H / 2 - hy;
    this.headWorldPos.z = 0;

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
        DAISY_COLOR_ACCENT, // Warm golden Seed of Life halo
      );
    }

    // 2. Stem Growth (3D cylindrical volume centered at Z = 0)
    const stemSegments = 160;
    const stemThickness = 7 * this.S;
    const minSegment = this.isGardenScene ? -6 : Math.floor(stemSegments * 0.65);
    for (let i = minSegment; i <= stemSegments; i++) {
      const s = i / stemSegments;
      if (s > g) break;
      const sx = s <= 0 ? this.gx : this.stemX(s, t, motionScale);
      const sy = s <= 0 ? this.gy - s * this.HS : this.stemY(s, undefined, motionScale);

      // Natural botanical stem thickness (no artificial bulb or flare) & subterranean depth tapering
      const baseRadius = (stemThickness / 2) * (1 - Math.max(0, s) * 0.2);
      let rStem: number;
      if (s >= 0) {
        // Natural stem cylinder: preserve exact calibrated thickness right to ground level
        rStem = baseRadius;
      } else {
        // Subterranean root anchoring into deep soil (tapers down smoothly to eliminate flat cutoff)
        const fSub = (s - (-0.0375)) / (0 - (-0.0375));
        rStem = baseRadius * (0.7 + 0.3 * Math.sin(Math.max(0, fSub) * (Math.PI / 2)));
      }

      for (let k = 0; k < 8; k++) {
        const phi = (k * Math.PI) / 4;
        const dx = rStem * Math.cos(phi);
        const dz = rStem * Math.sin(phi);
        const colG = lerp(96, 142, Math.max(0, s));
        const colR = lerp(42, 72, Math.max(0, s));
        const colB = lerp(32, 55, Math.max(0, s));

        let finalR = colR;
        let finalG = colG;
        let finalB = colB;

        if (s < 0.08) {
          const f = (0.08 - s) / 0.08;
          // Contact shading: natural crevice occlusion deepens green as stem enters ground
          const contactShade = 1.0 - 0.35 * f;
          finalR = colR * contactShade;
          finalG = colG * contactShade;
          finalB = colB * contactShade;

          // Subtle ground color harmonization: soft ambient reflection from existing pinkish ground particles
          const pinkTint = f * 0.20;
          finalR = lerp(finalR, 82 * contactShade, pinkTint);
          finalG = lerp(finalG, 58 * contactShade, pinkTint);
          finalB = lerp(finalB, 76 * contactShade, pinkTint);
        }

        if (s < 0) {
          // Subterranean dissolve: smooth fade into depth beneath the ground particles
          const subFade = Math.max(0.0, (s - (-0.0375)) / (0 - (-0.0375)));
          const fadeFactor = 0.4 + 0.6 * subFade;
          finalR *= fadeFactor;
          finalG *= fadeFactor;
          finalB *= fadeFactor;
        }

        addPoint(sx + dx, sy, dz, finalR, finalG, finalB);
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
        const sx = this.stemX(s, t, motionScale);
        const sy = this.stemY(s, undefined, motionScale);
        const rPlate = (3.5 * this.S + frac * 18.0 * this.S) * involucreGrowth;

        for (let k = 0; k < 12; k++) {
          const phi = (k * Math.PI * 2) / 12;
          const px = sx + rPlate * Math.cos(phi);
          const pz = rPlate * Math.sin(phi);
          addPoint(px, sy, pz, 46 + frac * 16, 105 + frac * 26, 36 + frac * 12);
        }
      }
    }

    // 3. Daisy Leaves (4 spatulate alternate leaves)
    for (const lf of this.leafNodes) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const L = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(L, lf.a0, 0.9, 40, this.midribResult);
      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const profile = BOTANICAL_MOTION_PROFILES.daisy;
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.15,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      const uSteps = 24;
      const vSteps = 10;
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        // Spatulate leaf profile with subtle serrations
        const prof = Math.sin(u * Math.PI) * (1.0 + 0.15 * Math.sin(u * 22));
        const maxW = 18 * this.S * prof * lg;

        for (let iv = -vSteps; iv <= vSteps; iv++) {
          const v = iv / vSteps;
          const lx = bx + lf.side * (rr + v * maxW * 0.4) + leafSway * hh * lf.side;
          const ly = by - hh + v * maxW * 0.8;
          const shade = 0.6 + 0.4 * (1 - Math.abs(v));

          addPoint(
            lx,
            ly,
            v * maxW * 0.4,
            (38 + u * 20) * shade,
            (98 + u * 32) * shade,
            (34 + u * 16) * shade,
          );
        }
      }
    }

    // 4. Daisy Flower Head (Disc + 24 Petals)
    if (rev > 0.01) {
      const profile = BOTANICAL_MOTION_PROFILES.daisy;

      // In garden scene: organic breeze sway instead of 360-degree turntable rotation
      const basePsi = 0.20;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.45; // ~26 deg tilt towards camera to reveal the golden disc
      const swayPitch =
        motionScale *
        profile.headPitchMax *
        organicHarmonicSway(t, profile.baseFrequency * 1.25, profile.phaseOffset + 1.2);
      const tau = baseTau + swayPitch;

      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT =
        motionScale *
        0.015 *
        organicHarmonicSway(t, profile.baseFrequency * 0.85, profile.phaseOffset);

      // Soft top-left key light in camera space (Lx = -0.45, Ly = 0.85, Lz = 0.25)
      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;

      const headScale = (0.35 + 0.65 * rev) * (0.55 + 0.45 * e) * this.bloomScale;
      const discR = 30 * this.S * headScale;

      // 4A. Golden Central Disc (Phyllotaxis Florets with 3D Dome Illumination)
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

        // Directional dome lighting: floret normal tilts radially outward from dome apex
        const ptDist = Math.max(1.0, Math.hypot(xp, sy, sz));
        const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
        const domeLight = 0.90 + 0.20 * Math.min(1.0, Math.max(-0.35, dotL));

        // Rich golden amber gradient from center core to outer crown
        let flR = 255;
        let flG = 185;
        let flB = 35;
        if (fl.rNorm < 0.40) {
          // Warm golden-amber center core
          flR = 255;
          flG = lerp(145, 175, fl.rNorm / 0.40);
          flB = lerp(20, 32, fl.rNorm / 0.40);
        } else if (fl.rNorm < 0.78) {
          // Luminous sunlit honey-gold mid ring
          const midFrac = (fl.rNorm - 0.40) / 0.38;
          flR = 255;
          flG = lerp(175, 205, midFrac);
          flB = lerp(32, 55, midFrac);
        } else {
          // Radiant sunlit outer crown where disc meets white petals
          const rimFrac = (fl.rNorm - 0.78) / 0.22;
          flR = 255;
          flG = lerp(205, 228, rimFrac);
          flB = lerp(55, 82, rimFrac);
        }

        const screenX = hx + xp + swayT * sy;
        const screenY = hy - sy;
        addPoint(
          screenX,
          screenY,
          sz,
          Math.min(255, flR * domeLight),
          Math.min(255, flG * domeLight),
          Math.min(255, flB * domeLight)
        );
      }

      // 4B. Radiating Pure White Ray Petals (24 petals)
      const numPetals = 24;
      const petalL = 110 * this.S * (0.4 + 0.6 * e) * (0.35 + 0.65 * rev) * this.bloomScale;
      const petalW = 17 * this.S * (0.5 + 0.5 * e) * (0.35 + 0.65 * rev) * this.bloomScale;

      // Bud unfolds from steep upright (0.2 rad) to open flat/reflexed (1.45 rad)
      const petalAngle = lerp(0.25, 1.48, e);
      const curlAmount = lerp(0.1, 0.45, e);

      const { r: rArr, h: hArr } = midrib(petalL, petalAngle, curlAmount, 40, this.midribResult);

      for (let k = 0; k < numPetals; k++) {
        const phi = (k * Math.PI * 2) / numPetals;
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);

        // Subtle ray petal flutter along the perimeter
        const rayRipple =
          motionScale > 0
            ? Math.sin(t * 1.1 + k * 0.45) * profile.petalBreathingAmp * 150.0 * e
            : 0;

        const uCount = 20;
        const vCount = 6;

        for (let iu = 0; iu <= uCount; iu++) {
          const u = iu / uCount;
          if (u > rev) continue;

          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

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
            // Petal cupping & tip ripple + organic breeze wave
            const y3d = hh + (v * v * 3.5 - Math.sin(u * 5) * 2.5) * e + rayRipple * u;

            // 3D rotation
            const xp = x3d * cp + z3d * sp;
            const zp = -x3d * sp + z3d * cp;
            const sy = y3d * ct - zp * st;
            const sz = y3d * st + zp * ct;

            // Directional key lighting on ray petals
            const ptDist = Math.max(1.0, Math.hypot(xp, sy, sz));
            const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
            const dirLight = 0.84 + 0.24 * Math.min(1.0, Math.max(-0.4, dotL));

            // Depth and lighting
            const depthShade = 0.75 + 0.25 * Math.min(1, Math.max(0, (sz / petalL) * 0.6 + 0.5));
            const shade = dirLight * depthShade;

            // Warm buttery-gold translucency where ray petal attaches to golden disc (u < 0.22)
            const baseBlend = Math.max(0, 1.0 - u * 3.5);
            // Longitudinal midrib fluting highlight
            const midribGlint = (1.0 - v * v) * 0.14 * u * Math.max(0, dotL + 0.3);

            let rCol = lerp(255, 250, baseBlend) * shade;
            let gCol = lerp(255, 242, baseBlend) * shade;
            let bCol = lerp(255, 205, baseBlend) * shade;

            // Add subtle warm silk sheen along the fluted petal spine
            const sheen = midribGlint * 45.0;
            rCol = Math.min(255, rCol + sheen);
            gCol = Math.min(255, gCol + sheen);
            bCol = Math.min(255, bCol + sheen * 0.90);

            const screenX = hx + xp + swayT * sy;
            const screenY = hy - sy;

            addPoint(screenX, screenY, sz, rCol, gCol, bCol);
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
