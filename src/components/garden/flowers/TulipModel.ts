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

const TULIP_COLOR_ACCENT = { r: 215, g: 155, b: 255 };

interface TulipTepalDef {
  phi: number;
  isOuter: boolean;
  L: number;
  W: number;
}

export class TulipModel implements FlowerModel {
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
  private addPointBound: AddPointFn;
  private addPointDirectBound: AddPointDirectFn;
  private leaves: Array<{ s0: number; side: number; L: number; a0: number; curl: number; maxW: number }>;

  constructor(options?: { isGardenScene?: boolean; bloomScale?: number }) {
    this.isGardenScene = options?.isGardenScene ?? true;
    this.bloomScale = options?.bloomScale ?? 1.0;
    this.group = new THREE.Group();

    this.addPointBound = this.addPoint.bind(this);
    this.addPointDirectBound = this.addPointDirect.bind(this);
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
    this.geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(this.positions, 3),
    );
    this.geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(this.colors, 3),
    );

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
      this.tepals.push({
        phi: (i * Math.PI * 2) / 3,
        isOuter: false,
        L: 125 * this.S,
        W: 60 * this.S,
      });
    }

    // 3 Outer tepals (angles: 60, 180, 300 deg - overlapping the inner)
    for (let i = 0; i < 3; i++) {
      this.tepals.push({
        phi: ((i + 0.5) * Math.PI * 2) / 3,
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
    if (!this.isGardenScene || t === undefined) return this.gy - s * this.HS;
    const profile = BOTANICAL_MOTION_PROFILES.tulip;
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

    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const motionScale = this.isGardenScene && !isReducedMotionPreferred() ? 1.0 : 0.0;

    const hx = this.stemX(1.0, t, motionScale);
    const hy = this.stemY(1.0, t, motionScale);
    this.headWorldPos.x = hx - this.W / 2;
    this.headWorldPos.y = this.H / 2 - hy;
    this.headWorldPos.z = 0;

    // 1. Garden Environment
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
        TULIP_COLOR_ACCENT, // Royal violet-tinted Seed of Life halo
      );
    }

    // 2. Tulip Stem (3D cylindrical volume centered at Z = 0)
    const stemSegments = 160;
    const stemThickness = 8.5 * this.S;
    const minSegment = this.isGardenScene ? -6 : Math.floor(stemSegments * 0.65);
    for (let i = minSegment; i <= stemSegments; i++) {
      const s = i / stemSegments;
      if (s > g) break;
      const sx = s <= 0 ? this.gx : this.stemX(s, t, motionScale);
      const sy = s <= 0 ? this.gy - s * this.HS : this.stemY(s, t, motionScale);

      // Natural botanical stem thickness (no artificial bulb or flare) & subterranean depth tapering
      const baseRadius = (stemThickness / 2) * (1 - Math.max(0, s) * 0.15);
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
        const colG = lerp(90, 136, Math.max(0, s));
        const colR = lerp(40, 64, Math.max(0, s));
        const colB = lerp(52, 84, Math.max(0, s));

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

    // 2B. Tulip Receptacle Chalice Base (cups the 6 tepals at s = 1.0)
    // Only emerges when stem has reached apex and blooming has started
    if (g >= 0.90 && rev > 0.01) {
      const chaliceScale = Math.min(1.0, rev * 2.0);
      const chaliceSteps = 18;
      for (let step = 0; step <= chaliceSteps; step++) {
        const frac = step / chaliceSteps;
        const s = 0.90 + frac * 0.10;
        const sx = this.stemX(s, t, motionScale);
        const sy = this.stemY(s, t, motionScale);
        const rCup = (4.2 * this.S + frac * 8.0 * this.S) * chaliceScale;

        for (let k = 0; k < 12; k++) {
          const phi = (k * Math.PI * 2) / 12;
          const px = sx + rCup * Math.cos(phi);
          const pz = rCup * Math.sin(phi);
          addPoint(px, sy, pz, 44 + frac * 20, 102 + frac * 26, 56 + frac * 24);
        }
      }
    }

    // 3. Tulip Clasping Leaves (2 broad, tall lanceolate leaves)
    for (const lf of this.leaves) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const leafL = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(leafL, lf.a0, lf.curl, 40, this.midribResult);
      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const profile = BOTANICAL_MOTION_PROFILES.tulip;
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.15,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      const uSteps = 28;
      const vSteps = 10;
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        // Elegant clasping leaf profile: wide in middle, gently pointed tip
        const prof = Math.sin(Math.pow(u, 0.7) * Math.PI);
        const wActual = lf.maxW * prof * lg;

        for (let iv = -vSteps; iv <= vSteps; iv++) {
          const v = iv / vSteps;
          // Leaf cupping
          const cup = -v * v * wActual * 0.3;
          const lx = bx + lf.side * (rr + v * wActual * 0.5) + leafSway * hh * lf.side;
          const ly = by - hh + v * wActual * 0.7 + cup * 0.3;
          const shade = 0.7 + 0.3 * (1 - Math.abs(v));

          addPoint(
            lx,
            ly,
            v * wActual * 0.4 + cup * 0.3,
            (38 + u * 18) * shade,
            (98 + u * 30) * shade,
            (56 + u * 26) * shade,
          );
        }
      }
    }

    // 4. Tulip Chalice Bloom (6 Overlapping Tepals + Stamens)
    if (rev > 0.01) {
      const profile = BOTANICAL_MOTION_PROFILES.tulip;

      // In garden scene: organic breeze sway instead of 360-degree turntable rotation
      const basePsi = 0.20;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.38; // ~22 deg tilt to see both outer chalice and inner heart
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
        0.024 *
        organicHarmonicSway(t, profile.baseFrequency * 0.85, profile.phaseOffset);

      // Soft top-left key light in camera space (Lx = -0.45, Ly = 0.85, Lz = 0.25)
      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;

      // 4A. Internal Stamens and Pistil
      if (e > 0.25) {
        const stamenE = smooth((e - 0.25) / 0.5);
        const stamenH = 36 * this.S * stamenE * this.bloomScale;

        // Tri-lobed golden pistil at center
        for (let i = 0; i < 60; i++) {
          const frac = i / 60;
          const py = frac * stamenH;
          const pr = 4 * (1 - frac * 0.3) * this.bloomScale;
          const pa = i * 2.4;
          const px = pr * Math.cos(pa);
          const pz = pr * Math.sin(pa);

          const xp = px * cp + pz * sp;
          const zp = -px * sp + pz * cp;
          const sy = py * ct - zp * st;
          const sz = py * st + zp * ct;

          const pDist = Math.max(1.0, Math.hypot(xp, sy, sz));
          const pDot = (xp * keyLx + sy * keyLy + sz * keyLz) / pDist;
          const pLight = 0.85 + 0.28 * Math.min(1.0, Math.max(-0.3, pDot));

          addPoint(
            hx + xp + swayT * sy,
            hy - sy,
            sz,
            Math.min(255, 255 * pLight),
            Math.min(255, 225 * pLight),
            Math.min(255, 60 * pLight)
          );
        }

        // 6 Dark violet/amber anthers around pistil
        for (let k = 0; k < 6; k++) {
          const stamenAngle = (k * Math.PI * 2) / 6;
          const sRad = 12 * this.S * stamenE * this.bloomScale;
          const sx = sRad * Math.cos(stamenAngle);
          const sz = sRad * Math.sin(stamenAngle);

          for (let an = 0; an < 12; an++) {
            const anH = (stamenH * 0.45) + an * 1.2 * this.bloomScale;
            const xp = sx * cp + sz * sp;
            const zp = -sx * sp + sz * cp;
            const sy = anH * ct - zp * st;
            const asz = anH * st + zp * ct;

            const aDist = Math.max(1.0, Math.hypot(xp, sy, asz));
            const aDot = (xp * keyLx + sy * keyLy + asz * keyLz) / aDist;
            const aLight = 0.88 + 0.25 * Math.min(1.0, Math.max(-0.3, aDot));

            addPoint(
              hx + xp + swayT * sy,
              hy - sy,
              asz,
              Math.min(255, 165 * aLight),
              Math.min(255, 48 * aLight),
              Math.min(255, 105 * aLight)
            );
          }
        }
      }

      // 4B. 6 Overlapping Tepals
      for (const tp of this.tepals) {
        // Outer tepals flare slightly more than inner
        const outerBonus = tp.isOuter ? 0.08 : 0.0;
        const tepalE = Math.min(1, Math.max(0, e + outerBonus));

        const currentL = tp.L * (0.42 + 0.58 * tepalE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const currentW = tp.W * (0.5 + 0.5 * tepalE) * (0.35 + 0.65 * rev) * this.bloomScale;

        // Midrib takeoff angle and curvature:
        // Closed bud: upright (0.12 rad), curling inward at top (-0.25)
        // Full bloom: elegant chalice (0.38 rad), tips opening gently (+0.15)
        const tepalBreathe =
          motionScale > 0
            ? Math.sin(t * 0.75 + (tp.isOuter ? 0 : 1.5)) * profile.petalBreathingAmp * tepalE
            : 0.0;
        const a0 = lerp(0.12, 0.42, tepalE) + tepalBreathe;
        const curl = lerp(-0.25, 0.22, tepalE);

        const { r: rArr, h: hArr } = midrib(currentL, a0, curl, 40, this.midribResult);

        const uSteps = 22;
        const vSteps = 8;

        for (let iu = 0; iu <= uSteps; iu++) {
          const u = iu / uSteps;
          if (u > rev) continue;

          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          // Oval chalice profile: narrow base, wide middle, tapered soft apex
          const wProf = Math.sin(Math.pow(u, 0.6) * Math.PI) * (1.0 - 0.15 * Math.pow(u, 2.5));
          const wActual = currentW * wProf;

          for (let iv = -vSteps; iv <= vSteps; iv++) {
            const v = iv / vSteps;

            // Deep cupping curvature (chalice shell)
            const cupZ = -v * v * wActual * 0.42 * (1.0 - 0.2 * tepalE);

            const xLocal = rr * Math.cos(tp.phi) - v * wActual * Math.sin(tp.phi);
            const zLocal = rr * Math.sin(tp.phi) + v * wActual * Math.cos(tp.phi);
            const yLocal = hh + cupZ;

            // 3D rotation
            const xp = xLocal * cp + zLocal * sp;
            const zp = -xLocal * sp + zLocal * cp;
            const sy = yLocal * ct - zp * st;
            const sz = yLocal * st + zp * ct;

            // Directional key lighting on chalice tepals
            const ptDist = Math.max(1.0, Math.hypot(xp, sy, sz));
            const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
            const dirLight = 0.84 + 0.26 * Math.min(1.0, Math.max(-0.4, dotL));

            // Layering contrast: outer tepals catch direct key light; inner tepals have warm internal depth
            const layerLight = tp.isOuter ? 1.04 : 0.94;
            const depthShade = 0.65 + 0.35 * Math.min(1, Math.max(0, (sz / currentL) * 0.7 + 0.5));
            const shade = dirLight * depthShade * layerLight;

            // Royal magenta, sunset violet, and golden flame gradient:
            // Base flame: golden amber
            // Mid body: vivid sunset coral and magenta
            // Tip and outer rim: rich royal orchid violet
            const baseFlame = Math.max(0, 1.0 - u * 3.0);
            const tipViolet = Math.pow(u, 1.4);

            // Satin sheen along the convex waxy midrib spine (v ~ 0)
            const satinSheen =
              Math.exp(-v * v * 12.0) * (0.25 + 0.75 * u) * Math.max(0, dotL + 0.25) * 0.24;

            let rCol =
              (lerp(215, 255, baseFlame) * (1 - tipViolet * 0.3) + 180 * tipViolet * 0.3) * shade;
            let gCol =
              (lerp(45, 195, baseFlame) * (1 - tipViolet * 0.6) + 30 * tipViolet * 0.6) * shade;
            let bCol =
              (lerp(120, 50, baseFlame) * (1 - tipViolet) + 215 * tipViolet) * shade;

            const sheenBoost = satinSheen * 50.0;
            rCol = Math.min(255, rCol + sheenBoost * 0.85);
            gCol = Math.min(255, gCol + sheenBoost * 0.45);
            bCol = Math.min(255, bCol + sheenBoost * 0.95);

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
