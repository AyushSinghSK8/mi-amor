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
      opacity: 0.22,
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

  private stemX(s: number, t: number): number {
    const sway = this.isGardenScene ? 10 * this.S * Math.sin(0.9 * t) : 0;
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

    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const hx = this.stemX(1.0, t);
    const hy = this.stemY(1.0);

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
        { r: 255, g: 140, b: 180 }, // Romantic rose-tinted Seed of Life halo
      );
    }

    // 2. Stem & Thorns (3D cylindrical volume centered at Z = 0)
    const stemSegments = 160;
    const stemThickness = 8 * this.S;
    const minS = this.isGardenScene ? 0 : 0.65;
    for (let i = 0; i <= stemSegments; i++) {
      const s = i / stemSegments;
      if (s < minS) continue;
      if (s > g) break;
      const sx = this.stemX(s, t);
      const sy = this.stemY(s);
      const rStem = (stemThickness / 2) * (1 - s * 0.15);

      for (let k = 0; k < 8; k++) {
        const phi = (k * Math.PI) / 4;
        const dx = rStem * Math.cos(phi);
        const dz = rStem * Math.sin(phi);
        const colG = lerp(95, 155, s);
        const colR = lerp(45, 80, s);
        const colB = lerp(30, 60, s);
        addPoint(sx + dx, sy, dz, colR, colG, colB);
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
        const sx = this.stemX(s, t);
        const sy = this.stemY(s);
        const rCup = (4.0 * this.S + Math.sin(frac * Math.PI * 0.5) * 8.5 * this.S) * calyxGrowth * this.bloomScale;

        for (let k = 0; k < 10; k++) {
          const phi = (k * Math.PI * 2) / 10;
          const px = sx + rCup * Math.cos(phi);
          const pz = rCup * Math.sin(phi);
          addPoint(px, sy, pz, 55 + frac * 25, 115 + frac * 35, 45 + frac * 15);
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
          addPoint(sx, sepalY, sz, 60, 130, 50);
        }
      }
    }

    // 3. Rose Compound Leaves (Pinnate leaflets with serrations)
    const leafNodes = this.isGardenScene
      ? [
          { s0: 0.25, side: -1, L: 85 * this.S, a0: 0.7 },
          { s0: 0.52, side: 1, L: 95 * this.S, a0: 0.75 },
        ]
      : [
          { s0: 0.72, side: -1, L: 80 * this.S, a0: 0.7 },
          { s0: 0.82, side: 1, L: 70 * this.S, a0: 0.75 },
        ];

    for (const lf of leafNodes) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const bx = this.stemX(lf.s0, t);
      const by = this.stemY(lf.s0);
      const sway = Math.sin(t * 1.15 + lf.s0 * 4) * 0.03;

      // 3 leaflets per node: 1 central, 2 lateral
      const leaflets = [
        { offsetU: 1.0, scale: 1.0, angleOff: 0 },
        { offsetU: 0.6, scale: 0.75, angleOff: 0.4 },
        { offsetU: 0.6, scale: 0.75, angleOff: -0.4 },
      ];

      for (const letf of leaflets) {
        const leafL = lf.L * lg * letf.scale;
        const { r: rArr, h: hArr } = midrib(leafL, lf.a0 + letf.angleOff, 0.85);

        for (let iu = 0; iu <= 18; iu++) {
          const u = iu / 18;
          const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

          // Oval serrated rose leaflet profile
          const prof = Math.sin(u * Math.PI) * (1.0 + 0.12 * Math.sin(u * 28));
          const maxW = 20 * this.S * prof * lg * letf.scale;

          for (let iv = -6; iv <= 6; iv++) {
            const v = iv / 6;
            const lx = bx + lf.side * (rr + v * maxW * 0.45) + sway * hh * lf.side;
            const ly = by - hh + v * maxW * 0.85;
            const shade = 0.65 + 0.35 * (1 - Math.abs(v));

            addPoint(
              lx,
              ly,
              v * maxW * 0.4,
              (40 + u * 20) * shade,
              (110 + u * 40) * shade,
              (35 + u * 15) * shade,
            );
          }
        }
      }
    }

    // 4. Concentric Spiral Rose Bloom
    if (rev > 0.01) {
      // In preview mode, fixed baseline orientation; Three.js rotator handles 3D rotation smoothly
      const psi = this.isGardenScene ? 0.22 + t * 0.22 : 0.22;
      const tau = 0.42; // ~24 deg tilt towards viewer
      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT = this.isGardenScene ? Math.sin(t * 0.8) * 0.02 : 0;

      for (const p of this.petals) {
        // Layer-specific bloom timing: outer petals peel back first, inner whorls expand
        const layerLag = p.layer * 0.12;
        const layerE = smooth(Math.max(0, Math.min(1, (e - layerLag) / (1 - layerLag))));

        const currentL = p.L * (0.4 + 0.6 * layerE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const currentW = p.W * (0.45 + 0.55 * layerE) * (0.35 + 0.65 * rev) * this.bloomScale;
        const a0 = lerp(p.aoClosed, p.aoOpen, layerE);
        const curl = lerp(0.2, p.curl, layerE);

        const { r: rArr, h: hArr } = midrib(currentL, a0, curl);

        const uSteps = 16;
        const vSteps = 7;

        for (let iu = 0; iu <= uSteps; iu++) {
          const u = iu / uSteps;
          if (u > rev) continue;

          const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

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

            // Shading: depth lighting
            const shade = 0.6 + 0.4 * Math.min(1, Math.max(0, (sz / currentL) * 0.7 + 0.5));

            // Velvety color gradient:
            // Base/crevice: deep ruby wine
            // Body: rich radiant rose crimson
            // Rolled lip/rim: soft romantic blush pink
            const lipFactor = Math.pow(Math.max(0, u - 0.6), 1.5);
            const depthFactor = Math.max(0, 1.0 - u * 1.8);

            const rBase = lerp(225, 150, depthFactor);
            const gBase = lerp(35, 15, depthFactor);
            const bBase = lerp(85, 45, depthFactor);

            const rCol = lerp(rBase, 255, lipFactor * 0.7) * shade;
            const gCol = lerp(gBase, 140, lipFactor * 0.75) * shade;
            const bCol = lerp(bBase, 175, lipFactor * 0.8) * shade;

            const screenX = hx + xp + swayT * sy;
            const screenY = hy - sy;

            addPoint(screenX, screenY, sz, rCol, gCol, bCol);
          }
        }
      }

      // Pollen sparks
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
