import * as THREE from "three";
import { LilyumEngine } from "../LilyumEngine";
import { FlowerModel } from "./types";
import lilyumData from "../lilyumData.json";
import {
  lerp,
  srgbToLinear,
  midrib,
  interpMidrib,
  MidribResult,
  getSharpDotTexture,
  getSoftGlowTexture,
} from "./baseUtils";

/**
 * Adapter wrapping the faithful Python-ported LilyumEngine for the garden scene,
 * and providing a focused, clean 3D preview model for the flower selection card.
 * Strictly preserves LilyumEngine without any modifications.
 */
export class LilyModelAdapter implements FlowerModel {
  readonly group: THREE.Group;
  private isGardenScene: boolean;
  private bloomScale = 1.0;
  private engine: LilyumEngine | null = null;

  // Preview-specific particle system (active when isGardenScene is false)
  private geometry: THREE.BufferGeometry | null = null;
  private pointsMesh: THREE.Points | null = null;
  private glowMesh: THREE.Points | null = null;
  private positions: Float32Array | null = null;
  private colors: Float32Array | null = null;
  private maxParticles = 24000;
  private manualProgress: number | null = null;

  private readonly W = lilyumData.W;
  private readonly H = lilyumData.H;
  private readonly S = lilyumData.S;
  private readonly gx = lilyumData.gx;
  private readonly gy = lilyumData.gy;
  private readonly HS = lilyumData.HS;

  // Reusable scratch buffers and objects to eliminate per-frame allocations in preview mode
  private midribResult: MidribResult = {
    us: new Float32Array(41),
    r: new Float32Array(41),
    h: new Float32Array(41),
  };
  private interpResult = { r: 0, h: 0 };

  constructor(options?: { isGardenScene?: boolean; bloomScale?: number }) {
    this.isGardenScene = options?.isGardenScene ?? true;
    this.bloomScale = options?.bloomScale ?? 1.0;
    this.group = new THREE.Group();

    if (this.isGardenScene) {
      // In the garden scene: Use the 100% faithful original LilyumEngine untouched
      this.engine = new LilyumEngine();
      this.group.add(this.engine.group);
    } else {
      // In preview mode: Clean particle model of the lily (petals, stamens, leaves, upper stem)
      // without ground mound and without giant Seed of Life rings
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
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.glowMesh = new THREE.Points(this.geometry, glowMaterial);

      this.group.add(this.pointsMesh);
      this.group.add(this.glowMesh);

      this.updatePreview();
    }
  }

  private stemX(s: number, t: number): number {
    const sway = this.isGardenScene ? 10 * this.S * Math.sin(0.9 * t) : 0;
    return this.gx + 30 * this.S * Math.sin(2.2 * s) + sway * (s * s);
  }

  private stemY(s: number): number {
    return this.gy - s * this.HS;
  }

  private updatePreview() {
    if (!this.geometry || !this.positions || !this.colors) return;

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
      this.positions![i3] = x - this.W / 2;
      this.positions![i3 + 1] = this.H / 2 - y;
      this.positions![i3 + 2] = z;

      this.colors![i3] = srgbToLinear(r);
      this.colors![i3 + 1] = srgbToLinear(g);
      this.colors![i3 + 2] = srgbToLinear(b);
      pIdx++;
    };

    const hx = this.stemX(1.0, 0);
    const hy = this.stemY(1.0);

    // Canonical preview orientation: fixed baseline yaw and pitch
    // Three.js rotator handles all 3D viewing rotation smoothly on GPU
    const psi = 0.25;
    const tau = 0.5;
    const cp = Math.cos(psi);
    const sp = Math.sin(psi);
    const ct = Math.cos(tau);
    const st = Math.sin(tau);

    // 1. Upper Stem (s in [0.65, 1.0]) with 3D cylindrical volume centered at Z = 0
    // Seamlessly curves into the tilted receptacle base at s in [0.92, 1.0]
    const stem = lilyumData.stem;
    for (let i = 0; i < stem.s.length; i++) {
      const s = stem.s[i];
      if (s >= 0.65) {
        const dx = stem.dx[i];
        const rStem = 4.2;
        let dz = Math.sqrt(Math.max(0, rStem * rStem - dx * dx)) * (i % 2 === 0 ? 1 : -1);
        const sx = this.stemX(s, 0) + dx;
        let sy = this.stemY(s);

        if (s > 0.92) {
          const bendFrac = (s - 0.92) / 0.08;
          // Target position: base of tilted cup at yLoc = -20
          // At yLoc = -20: sy = -20 * ct = -17.55; sz = -20 * st = -9.59
          const targetSy = hy + 17.55;
          const targetDz = -9.59;
          sy = lerp(sy, targetSy, bendFrac);
          dz = lerp(dz, targetDz, bendFrac * 0.8);
        }

        addPoint(
          sx,
          sy,
          dz,
          stem.col[i][0],
          stem.col[i][1],
          stem.col[i][2],
        );
      }
    }

    // 1B. Lily Receptacle / Calyx Cup
    // Cups the bases of all 6 petals and connects seamlessly down to the upper stem
    // Using the exact same 3D rigid transform (psi, tau) ensures 100% airtight continuity from all viewing angles
    const cupRings = 24;
    for (let ring = 0; ring <= cupRings; ring++) {
      const frac = ring / cupRings;
      const yLoc = lerp(-20, 4 * this.bloomScale, frac); // from stem apex (-20) up to petal bases (+4)
      const rCup = frac < 0.75
        ? lerp(4.2, 8.5 * this.bloomScale, frac / 0.75) // flares smoothly from stem diameter to petal ring
        : lerp(8.5 * this.bloomScale, 11.2 * this.bloomScale, (frac - 0.75) / 0.25); // cups outer base of the 6 petals

      const kSteps = 16;
      for (let k = 0; k < kSteps; k++) {
        const phi = (k * Math.PI * 2) / kSteps;
        const xLoc = rCup * Math.cos(phi);
        const zLoc = rCup * Math.sin(phi);

        const xp = xLoc * cp + zLoc * sp;
        const zp = -xLoc * sp + zLoc * cp;
        const sy = yLoc * ct - zp * st;
        const sz = yLoc * st + zp * ct;

        const colG = lerp(110, 175, frac);
        const colR = lerp(50, 95, frac);
        const colB = lerp(35, 75, frac);

        addPoint(hx + xp, hy - sy, sz, colR, colG, colB);
      }
    }

    // 2. Upper Leaves (leaves on the visible upper stem with natural 3D arching)
    const leaves = lilyumData.leaves;
    for (const lf of leaves) {
      if (lf.s0 < 0.45) continue;
      const L = lf.L;
      const { r: rArr, h: hArr } = midrib(L, 0.85, 1.1, 40, this.midribResult);
      const bx = this.stemX(lf.s0, 0);
      const by = this.stemY(lf.s0);

      // Alternate leaves naturally in 3D around the stem cylinder
      const leafAngle = lf.side > 0 ? 0.35 : Math.PI - 0.35;
      const cosA = Math.cos(leafAngle);
      const sinA = Math.sin(leafAngle);

      for (let i = 0; i < lf.u.length; i++) {
        const u = lf.u[i];
        const v = lf.v[i];
        interpMidrib(u, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        const wid = 15 * this.S * lf.prof[i];
        const radDist = rr + v * wid * 0.35;
        const x = bx + radDist * cosA;
        const y = by - hh + v * wid * 0.6;
        const z = radDist * sinA * 0.5 + v * wid * 0.4;
        addPoint(x, y, z, lf.col[i][0], lf.col[i][1], lf.col[i][2]);
      }
    }

    // 3. Blooming Lily Petals (6 recurved petals in true 3D)
    const keyLx = -0.45;
    const keyLy = 0.85;
    const keyLz = 0.25;

    const petals = lilyumData.petals;
    for (const p of petals) {
      const Ls = p.L * this.bloomScale;
      const a0 = p.ao;
      const curl = p.curl;
      const { r: rArr, h: hArr } = midrib(Ls, a0, curl, 40, this.midribResult);

      for (let i = 0; i < p.pu.length; i++) {
        if (!p.keep[i]) continue;
        const pu = p.pu[i];
        const pv = p.pv[i];
        const pr = p.prof[i];
        interpMidrib(pu, rArr, hArr, 40, this.interpResult);
        const rr = this.interpResult.r;
        const hh = this.interpResult.h;

        const wid = p.Wm * pr * this.bloomScale;
        const ph = p.phi;

        const X = rr * Math.cos(ph) - pv * wid * Math.sin(ph);
        const Z = rr * Math.sin(ph) + pv * wid * Math.cos(ph);
        const Y = hh - pv * pv * wid * 0.25;

        const Xp = X * cp + Z * sp;
        const Zp = -X * sp + Z * cp;
        const sy = Y * ct - Zp * st;
        const sz = Y * st + Zp * ct;

        // Directional key lighting: aligns with top-left key light
        const ptDist = Math.max(1.0, Math.hypot(Xp, sy, sz));
        const dotL = (Xp * keyLx + sy * keyLy + sz * keyLz) / ptDist;
        const dirLight = 0.82 + 0.28 * Math.min(1.0, Math.max(-0.4, dotL));

        const depthShade =
          0.60 + 0.40 * Math.min(1, Math.max(0, (sz / Ls) * 0.8 + 0.5));
        const shade = dirLight * depthShade;

        let origR = p.base[i][0];
        let origG = p.base[i][1];
        let origB = p.base[i][2];

        // Luminous celadon / pistachio nectar glow in deep throat (pu < 0.28)
        if (pu < 0.28) {
          const throatWarmth = Math.pow(1.0 - pu / 0.28, 1.4);
          origR = lerp(origR, 175, throatWarmth * 0.55);
          origG = lerp(origG, 225, throatWarmth * 0.45);
          origB = lerp(origB, 130, throatWarmth * 0.60);
        }

        // Petal midrib glistening glint (raised central ridge along pv ~ 0)
        const midribGlint =
          Math.exp(-pv * pv * 18.0) * (0.20 + 0.80 * pu) * Math.max(0, dotL + 0.25);
        const tipGlint =
          pu > 0.65 ? Math.pow((pu - 0.65) / 0.35, 1.8) * (1.0 - 0.35 * pv * pv) * 0.25 : 0;
        const highlightBoost = (midribGlint * 0.22 + tipGlint) * 52.0;

        const rCol = Math.min(255, origR * shade + highlightBoost);
        const gCol = Math.min(255, origG * shade + highlightBoost);
        const bCol = Math.min(255, origB * shade + highlightBoost * 0.95);

        const screenX = hx + Xp;
        const screenY = hy - sy;

        addPoint(screenX, screenY, sz, rCol, gCol, bCol);
      }
    }

    // 4. Lily Stamens & Luminous Anthers in true 3D
    // Filaments sized to nestle gracefully inside the throat of the blooming petals
    const stam = lilyumData.stam;
    for (const sdat of stam) {
      const Ls = 145 * this.S * this.bloomScale;
      const { r: rArr, h: hArr } = midrib(Ls, 0.75, 0.65, 40, this.midribResult);
      const ph = sdat.phi;

      // Filament points in true 3D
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
        const sz = Y * st + Zp * ct;

        // Filament color gradient: celadon base -> warm luminous ivory tip
        const filR = lerp(205, 255, u);
        const filG = lerp(230, 250, u);
        const filB = lerp(175, 215, u);

        addPoint(hx + Xp, hy - sy, sz, filR, filG, filB);
      }

      // Filament tip in local coordinates
      const lastR = rArr[rArr.length - 1];
      const lastH = hArr[hArr.length - 1];
      const tx = lastR * Math.cos(ph);
      const tz = lastR * Math.sin(ph);
      const ty = lastH;

      // Tangent vector perpendicular to filament in horizontal plane
      const tanX = -Math.sin(ph);
      const tanZ = Math.cos(ph);

      // Anther particles positioned directly on 3D filament tip
      for (let j = 0; j < sdat.an.length; j++) {
        const anTan = sdat.an[j][0] * 3.6 * this.S * this.bloomScale;
        const anNorm = sdat.an[j][1] * 2.2 * this.S * this.bloomScale;

        const aX = tx + anTan * tanX + anNorm * Math.cos(ph) * 0.4;
        const aZ = tz + anTan * tanZ + anNorm * Math.sin(ph) * 0.4;
        const aY = ty + anNorm * 1.8;

        const aXp = aX * cp + aZ * sp;
        const aZp = -aX * sp + aZ * cp;
        const asy = aY * ct - aZp * st;
        const asz = aY * st + aZp * ct;

        const anDist = Math.max(1.0, Math.hypot(aXp, asy, asz));
        const anDot = (aXp * keyLx + asy * keyLy + asz * keyLz) / anDist;
        const anLight = 0.88 + 0.28 * Math.min(1.0, Math.max(-0.3, anDot));

        const acNoise = 0.85 + 0.35 * Math.abs(Math.sin(j * 17.3));

        addPoint(
          hx + aXp,
          hy - asy,
          asz,
          Math.min(255, 255 * acNoise * anLight),
          Math.min(255, 168 * acNoise * anLight),
          Math.min(255, 38 * acNoise * anLight),
        );
      }
    }

    this.geometry.setDrawRange(0, pIdx);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  update(t: number): void {
    if (this.engine) {
      if (this.manualProgress !== null) {
        const effectiveT = 5.0 + this.manualProgress * 10.0 + (t % 2.0);
        this.engine.update(effectiveT);
      } else {
        this.engine.update(t);
      }
    } else {
      this.updatePreview();
    }
  }

  setBloomProgress(progress: number): void {
    this.manualProgress = Math.max(0, Math.min(1, progress));
    if (this.engine) {
      const effectiveT = 5.0 + this.manualProgress * 10.0;
      this.engine.update(effectiveT);
    }
  }

  setBloomScale(scale: number): void {
    this.bloomScale = Math.max(0.1, scale);
    if (!this.isGardenScene) {
      this.updatePreview();
    }
  }

  setMaterialSizes(baseSize: number, glowSize: number): void {
    if (this.engine) {
      this.engine.setMaterialSizes(baseSize, glowSize);
    }
    if (this.pointsMesh?.material instanceof THREE.PointsMaterial) {
      this.pointsMesh.material.size = baseSize;
    }
    if (this.glowMesh?.material instanceof THREE.PointsMaterial) {
      this.glowMesh.material.size = glowSize;
    }
  }

  setViewport(w: number, h: number, centerY = 45): void {
    if (this.engine) {
      this.engine.setViewport(w, h, centerY);
    }
  }

  getHeadPosition(): { x: number; y: number; z: number } {
    if (this.engine) {
      return this.engine.getHeadPosition();
    }
    return { x: 0, y: -29.6, z: 0 };
  }

  getHeadPositionInto(out: { x: number; y: number; z: number }): void {
    if (this.engine) {
      this.engine.getHeadPositionInto(out);
    } else {
      out.x = 0;
      out.y = -29.6;
      out.z = 0;
    }
  }

  dispose(): void {
    if (this.engine) {
      this.engine.dispose();
      this.engine = null;
    }
    if (this.geometry) {
      this.geometry.dispose();
      this.geometry = null;
    }
    if (this.pointsMesh?.material instanceof THREE.Material) {
      this.pointsMesh.material.dispose();
    }
    if (this.glowMesh?.material instanceof THREE.Material) {
      this.glowMesh.material.dispose();
    }
  }
}
