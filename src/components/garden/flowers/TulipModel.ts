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

  private stemX(s: number, t: number): number {
    const sway = this.isGardenScene ? 8 * this.S * Math.sin(0.85 * t) : 0;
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
        { r: 215, g: 155, b: 255 }, // Royal violet-tinted Seed of Life halo
      );
    }

    // 2. Tulip Stem (3D cylindrical volume centered at Z = 0)
    const stemSegments = 160;
    const stemThickness = 8.5 * this.S;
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
        const colG = lerp(110, 175, s);
        const colR = lerp(50, 85, s);
        const colB = lerp(55, 95, s);
        addPoint(sx + dx, sy, dz, colR, colG, colB);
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
        const sx = this.stemX(s, t);
        const sy = this.stemY(s);
        const rCup = (4.2 * this.S + frac * 8.0 * this.S) * chaliceScale;

        for (let k = 0; k < 12; k++) {
          const phi = (k * Math.PI * 2) / 12;
          const px = sx + rCup * Math.cos(phi);
          const pz = rCup * Math.sin(phi);
          addPoint(px, sy, pz, 55 + frac * 30, 130 + frac * 35, 60 + frac * 25);
        }
      }
    }

    // 3. Tulip Clasping Leaves (2 broad, tall lanceolate leaves)
    const leaves = this.isGardenScene
      ? [
          { s0: 0.2, side: -1, L: 155 * this.S, a0: 0.45, curl: 0.75, maxW: 32 * this.S },
          { s0: 0.38, side: 1, L: 140 * this.S, a0: 0.5, curl: 0.85, maxW: 28 * this.S },
        ]
      : [
          { s0: 0.70, side: -1, L: 90 * this.S, a0: 0.45, curl: 0.65, maxW: 24 * this.S },
          { s0: 0.80, side: 1, L: 80 * this.S, a0: 0.5, curl: 0.75, maxW: 22 * this.S },
        ];

    for (const lf of leaves) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const leafL = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(leafL, lf.a0, lf.curl);
      const bx = this.stemX(lf.s0, t);
      const by = this.stemY(lf.s0);
      const sway = Math.sin(t * 1.05 + lf.s0 * 3) * 0.025;

      const uSteps = 28;
      const vSteps = 10;
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

        // Elegant clasping leaf profile: wide in middle, gently pointed tip
        const prof = Math.sin(Math.pow(u, 0.7) * Math.PI);
        const wActual = lf.maxW * prof * lg;

        for (let iv = -vSteps; iv <= vSteps; iv++) {
          const v = iv / vSteps;
          // Leaf cupping
          const cup = -v * v * wActual * 0.3;
          const lx = bx + lf.side * (rr + v * wActual * 0.5) + sway * hh * lf.side;
          const ly = by - hh + v * wActual * 0.7 + cup * 0.3;
          const shade = 0.7 + 0.3 * (1 - Math.abs(v));

          addPoint(
            lx,
            ly,
            v * wActual * 0.4 + cup * 0.3,
            (50 + u * 25) * shade,
            (125 + u * 40) * shade,
            (65 + u * 25) * shade,
          );
        }
      }
    }

    // 4. Tulip Chalice Bloom (6 Overlapping Tepals + Stamens)
    if (rev > 0.01) {
      // In preview mode, fixed baseline orientation; Three.js rotator handles 3D rotation smoothly
      const psi = this.isGardenScene ? 0.2 + t * 0.2 : 0.2;
      const tau = 0.38; // ~22 deg tilt to see both outer chalice and inner heart
      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const swayT = this.isGardenScene ? Math.sin(t * 0.8) * 0.02 : 0;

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

          addPoint(hx + xp, hy - sy, sz, 245, 215, 60);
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
            addPoint(hx + xp, hy - sy, asz, 140, 45, 95);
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
        const a0 = lerp(0.12, 0.42, tepalE);
        const curl = lerp(-0.25, 0.22, tepalE);

        const { r: rArr, h: hArr } = midrib(currentL, a0, curl);

        const uSteps = 22;
        const vSteps = 8;

        for (let iu = 0; iu <= uSteps; iu++) {
          const u = iu / uSteps;
          if (u > rev) continue;

          const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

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

            const shade = 0.65 + 0.35 * Math.min(1, Math.max(0, (sz / currentL) * 0.7 + 0.5));

            // Royal magenta, sunset violet, and golden flame gradient:
            // Base flame: golden amber
            // Mid body: vivid sunset coral and magenta
            // Tip and outer rim: rich royal orchid violet
            const baseFlame = Math.max(0, 1.0 - u * 3.0);
            const tipViolet = Math.pow(u, 1.4);

            const rCol =
              (lerp(215, 255, baseFlame) * (1 - tipViolet * 0.3) + 180 * tipViolet * 0.3) * shade;
            const gCol =
              (lerp(45, 195, baseFlame) * (1 - tipViolet * 0.6) + 30 * tipViolet * 0.6) * shade;
            const bCol =
              (lerp(120, 50, baseFlame) * (1 - tipViolet) + 215 * tipViolet) * shade;

            const screenX = hx + xp + swayT * sy;
            const screenY = hy - sy;

            addPoint(screenX, screenY, sz, rCol, gCol, bCol);
          }
        }
      }

      // 4C. Pollen Sparks
      if (this.isGardenScene && this.backdrop) {
        this.backdrop.renderSparks(t, e, hx, hy, addPoint, false);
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
