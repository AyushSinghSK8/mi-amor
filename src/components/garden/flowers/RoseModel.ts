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

const ROSE_LEAFLETS = [
  { offsetU: 1.0, scale: 1.0, angleOff: 0 },
  { offsetU: 0.6, scale: 0.75, angleOff: 0.4 },
  { offsetU: 0.6, scale: 0.75, angleOff: -0.4 },
];
const ROSE_COLOR_ACCENT = { r: 255, g: 140, b: 180 };

interface RosePetalDef {
  layer: number; // 0 = inner core, 1 = middle-inner, 2 = middle-outer, 3 = guard
  phi: number; // Angular orientation around center stem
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

    // Layer 0: Inner spiral core (6 small petals, tightly wound)
    for (let i = 0; i < 6; i++) {
      this.petals.push({
        layer: 0,
        phi: i * goldenAngle,
        L: (48 + i * 4) * this.S,
        W: 34 * this.S,
        aoClosed: 0.15,
        aoOpen: 0.35,
        curl: 0.35,
        lipRoll: 0.1,
      });
    }

    // Layer 1: Inner cup (8 medium petals)
    for (let i = 0; i < 8; i++) {
      this.petals.push({
        layer: 1,
        phi: (i + 0.3) * goldenAngle,
        L: (68 + i * 3) * this.S,
        W: 50 * this.S,
        aoClosed: 0.2,
        aoOpen: 0.65,
        curl: 0.65,
        lipRoll: 0.35,
      });
    }

    // Layer 2: Middle rosette (10 broad petals)
    for (let i = 0; i < 10; i++) {
      this.petals.push({
        layer: 2,
        phi: (i + 0.6) * goldenAngle,
        L: (92 + i * 2) * this.S,
        W: 72 * this.S,
        aoClosed: 0.25,
        aoOpen: 0.95,
        curl: 0.95,
        lipRoll: 0.65,
      });
    }

    // Layer 3: Outer guard petals (8 large petals, reflexing outward)
    for (let i = 0; i < 8; i++) {
      this.petals.push({
        layer: 3,
        phi: i * ((Math.PI * 2) / 8) + 0.2,
        L: 118 * this.S,
        W: 94 * this.S,
        aoClosed: 0.3,
        aoOpen: 1.35,
        curl: 1.25,
        lipRoll: 1.0,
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
    if (!this.isGardenScene || t === undefined) return this.gy - s * this.HS;
    const profile = BOTANICAL_MOTION_PROFILES.rose;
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
        ROSE_COLOR_ACCENT, // Romantic rose-tinted Seed of Life halo
      );
    }

    // 2. Stem & Thorns (3D cylindrical volume centered at Z = 0)
    const stemSegments = 160;
    const stemThickness = 8 * this.S;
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
        const colG = lerp(85, 128, Math.max(0, s));
        const colR = lerp(42, 68, Math.max(0, s));
        const colB = lerp(28, 48, Math.max(0, s));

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

      // Add 6 distinct rose thorns along the stem
      if (s > 0.15 && s < 0.85 && (i % 25 === 0)) {
        const thornSide = (i % 50 === 0) ? 1 : -1;
        const thornLen = 12 * this.S;
        for (let th = 1; th <= 4; th++) {
          const frac = th / 4;
          const thX = sx + thornSide * (stemThickness / 2 + frac * thornLen);
          const thY = sy + frac * 8 * this.S;
          addPoint(thX, thY, 0, 160 * frac + 50, 45, 55);
        }
      }
    }

    // 2B. Rose Hypanthium & Calyx (cups the rose petals at s = 1.0)
    // Only emerges when stem has reached the apex and blooming has started
    if (g >= 0.88 && rev > 0.01) {
      const calyxGrowth = Math.min(1.0, rev * 2.0);
      const hypanthiumSteps = 20;
      for (let step = 0; step <= hypanthiumSteps; step++) {
        const frac = step / hypanthiumSteps;
        const s = 0.88 + frac * 0.12; // s from 0.88 to 1.0
        const sx = this.stemX(s, t, motionScale);
        const sy = this.stemY(s, t, motionScale);
        const rCup = (4.0 * this.S + Math.sin(frac * Math.PI * 0.5) * 8.5 * this.S) * calyxGrowth * this.bloomScale;

        for (let k = 0; k < 10; k++) {
          const phi = (k * Math.PI * 2) / 10;
          const px = sx + rCup * Math.cos(phi);
          const pz = rCup * Math.sin(phi);
          addPoint(px, sy, pz, 48 + frac * 20, 98 + frac * 25, 38 + frac * 12);
        }
      }

      // 5 reflexed green sepals cupping the outer guard petals
      for (let sIdx = 0; sIdx < 5; sIdx++) {
        const sepalPhi = (sIdx * Math.PI * 2) / 5 + 0.2;
        for (let iu = 0; iu <= 8; iu++) {
          const u = iu / 8;
          const sepalR = (8 * this.S + u * 10 * this.S) * calyxGrowth * this.bloomScale;
          const sepalY = hy + u * 8 * this.S * calyxGrowth * this.bloomScale;
          const sx = hx + sepalR * Math.cos(sepalPhi);
          const sz = sepalR * Math.sin(sepalPhi);
          addPoint(sx, sepalY, sz, 52, 112, 42);
        }
      }
    }

    // 3. Rose Compound Leaves (Pinnate leaflets with serrations)
    for (const lf of this.leafNodes) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const bx = this.stemX(lf.s0, t, motionScale);
      const by = this.stemY(lf.s0, t, motionScale);
      const profile = BOTANICAL_MOTION_PROFILES.rose;
      const leafSway =
        motionScale *
        0.025 *
        organicHarmonicSway(
          t - 0.15,
          profile.baseFrequency * 1.35,
          profile.phaseOffset + lf.s0 * 3.0,
        );

      // 3 leaflets per node: 1 central, 2 lateral
      for (const letf of ROSE_LEAFLETS) {
        const leafL = lf.L * lg * letf.scale;
        const { r: rArr, h: hArr } = midrib(leafL, lf.a0 + letf.angleOff, 0.85, 40, this.midribResult);

        for (let iu = 0; iu <= 18; iu++) {
          const u = iu / 18;
          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          // Oval serrated rose leaflet profile
          const prof = Math.sin(u * Math.PI) * (1.0 + 0.12 * Math.sin(u * 28));
          const maxW = 20 * this.S * prof * lg * letf.scale;

          for (let iv = -6; iv <= 6; iv++) {
            const v = iv / 6;
            const lx = bx + lf.side * (rr + v * maxW * 0.45) + leafSway * hh * lf.side;
            const ly = by - hh + v * maxW * 0.85;
            const shade = 0.65 + 0.35 * (1 - Math.abs(v));

            addPoint(
              lx,
              ly,
              v * maxW * 0.4,
              (36 + u * 18) * shade,
              (95 + u * 32) * shade,
              (30 + u * 14) * shade,
            );
          }
        }
      }
    }

    // 4. Concentric Spiral Rose Bloom
    if (rev > 0.01) {
      const profile = BOTANICAL_MOTION_PROFILES.rose;

      // In garden scene: organic breeze sway instead of 360-degree turntable rotation
      const basePsi = 0.22;
      const swayYaw =
        motionScale *
        profile.headYawMax *
        organicHarmonicSway(t, profile.baseFrequency, profile.phaseOffset);
      const psi = basePsi + swayYaw;

      const baseTau = 0.42; // ~24 deg tilt towards viewer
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
        0.022 *
        organicHarmonicSway(t, profile.baseFrequency * 0.85, profile.phaseOffset);

      // Soft top-left key light in camera space (Lx = -0.45, Ly = 0.85, Lz = 0.25)
      const keyLx = -0.45;
      const keyLy = 0.85;
      const keyLz = 0.25;

      for (const p of this.petals) {
        // Layer-specific bloom timing: outer petals peel back first, inner whorls expand
        const layerLag = p.layer * 0.12;
        const layerE = smooth(Math.max(0, Math.min(1, (e - layerLag) / (1 - layerLag))));

        // Outer guard petals (layer 3) gently breathe in the breeze
        const petalBreathe =
          this.isGardenScene && p.layer === 3
            ? motionScale * Math.sin(t * 0.65 + p.phi) * profile.petalBreathingAmp * layerE
            : 0.0;

        const currentL = p.L * (0.4 + 0.6 * layerE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const currentW = p.W * (0.45 + 0.55 * layerE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const a0 = lerp(p.aoClosed, p.aoOpen, layerE) + petalBreathe;
        const curl = lerp(0.2, p.curl, layerE);

        const { r: rArr, h: hArr } = midrib(currentL, a0, curl, 40, this.midribResult);

        const uSteps = 16;
        const vSteps = 7;

        for (let iu = 0; iu <= uSteps; iu++) {
          const u = iu / uSteps;
          if (u > rev) continue;

          interpMidrib(u, rArr, hArr, 40, this.interpResult);
          const rr = this.interpResult.r;
          const hh = this.interpResult.h;

          // Classic rounded rose petal width profile (heart/fan shape)
          const wProf = Math.sin(Math.pow(u, 0.65) * Math.PI);
          const wActual = currentW * wProf;

          for (let iv = -vSteps; iv <= vSteps; iv++) {
            const v = iv / vSteps;

            // Transverse cupping (spoon shape) + rolled reflex lip at tips
            const cupZ = -v * v * wActual * 0.35 * (1.0 - 0.3 * layerE);
            const lipRoll = Math.pow(Math.max(0, u - 0.65), 1.8) * p.lipRoll * 24 * layerE;

            const xLocal = rr * Math.cos(p.phi) - v * wActual * Math.sin(p.phi);
            const zLocal = rr * Math.sin(p.phi) + v * wActual * Math.cos(p.phi);
            const yLocal = hh + cupZ - lipRoll;

            // 3D rotation
            const xp = xLocal * cp + zLocal * sp;
            const zp = -xLocal * sp + zLocal * cp;
            const sy = yLocal * ct - zp * st;
            const sz = yLocal * st + zp * ct;

            // Directional key lighting: aligns with top-left key light
            const ptDist = Math.max(1.0, Math.hypot(xp, sy, sz));
            const dotL = (xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
            const dirLight = 0.85 + 0.25 * Math.min(1.0, Math.max(-0.4, dotL));

            // Shading: depth lighting
            const depthShade = 0.62 + 0.38 * Math.min(1, Math.max(0, (sz / currentL) * 0.7 + 0.5));
            const shade = dirLight * depthShade;

            // Velvety color gradient:
            // Base/crevice: deep ruby wine with warm inner core (layers 0 & 1 glow rather than blackening)
            // Body: rich radiant rose crimson
            // Rolled lip/rim: soft romantic blush pink satin highlight
            const lipFactor = Math.pow(Math.max(0, u - 0.6), 1.5);
            const depthFactor = Math.max(0, 1.0 - u * 1.8);

            // Layer-conscious core warmth: innermost petals (layers 0 & 1) retain warm garnet-crimson
            const coreWarmth = (1.0 - p.layer / 3.0) * 0.30;
            const rBase = lerp(228, 178 + coreWarmth * 25, depthFactor);
            const gBase = lerp(38, 22 + coreWarmth * 15, depthFactor);
            const bBase = lerp(82, 48 + coreWarmth * 20, depthFactor);

            // Rolled reflex margin sheen along curved lip
            const rimSheen =
              u > 0.60
                ? Math.pow((u - 0.60) / 0.40, 1.6) * (1.0 - 0.35 * v * v) * layerE * Math.max(0, dotL + 0.3)
                : 0;

            const rCol = Math.min(255, lerp(rBase, 255, lipFactor * 0.7) * shade + rimSheen * 28.0);
            const gCol = Math.min(255, lerp(gBase, 140, lipFactor * 0.75) * shade + rimSheen * 22.0);
            const bCol = Math.min(255, lerp(bBase, 175, lipFactor * 0.8) * shade + rimSheen * 25.0);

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
