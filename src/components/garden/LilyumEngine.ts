import * as THREE from "three";
import lilyumData from "./lilyumData.json";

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
function midrib(L: number, a0: number, curl: number, K = 40): MidribResult {
  const us = new Float32Array(K + 1);
  const r = new Float32Array(K + 1);
  const h = new Float32Array(K + 1);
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
  return { us, r, h };
}

/**
 * Fast O(1) linear interpolation along integrated midrib curve.
 */
function interpMidrib(
  u: number,
  rArr: Float32Array,
  hArr: Float32Array,
  K = 40,
): { r: number; h: number } {
  const clampedU = Math.max(0, Math.min(1, u));
  const idx = clampedU * K;
  const i = Math.min(K - 1, Math.floor(idx));
  const frac = idx - i;

  const r = rArr[i] + (rArr[i + 1] - rArr[i]) * frac;
  const h = hArr[i] + (hArr[i + 1] - hArr[i]) * frac;
  return { r, h };
}

// ─── Particle Textures (Solid Pointillism Core + Ethereal Glow Halo) ───────────

let cachedSharpTexture: THREE.Texture | null = null;
let cachedGlowTexture: THREE.Texture | null = null;

export function getSharpDotTexture(): THREE.Texture {
  if (cachedSharpTexture) return cachedSharpTexture;
  if (typeof document === "undefined") return new THREE.Texture();

  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.65, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.85, "rgba(255, 255, 255, 0.6)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  cachedSharpTexture = texture;
  return texture;
}

export function getSoftGlowTexture(): THREE.Texture {
  if (cachedGlowTexture) return cachedGlowTexture;
  if (typeof document === "undefined") return new THREE.Texture();

  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 0.7)");
    grad.addColorStop(0.25, "rgba(255, 255, 255, 0.35)");
    grad.addColorStop(0.6, "rgba(255, 255, 255, 0.08)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  cachedGlowTexture = texture;
  return texture;
}

/**
 * Exact sRGB to Linear conversion for Three.js SRGBColorSpace pipeline.
 */
function srgbToLinear(c255: number): number {
  const c = Math.min(1, Math.max(0, c255 / 255));
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// ─── LilyumEngine Class ───────────────────────────────────────────────────────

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
      opacity: 0.20,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glowMesh = new THREE.Points(this.geometry, glowMaterial);

    this.group.add(this.pointsMesh);
    this.group.add(this.glowMesh);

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
    for (let i = 0; i < 750; i++) {
      this.dustParticles.push({
        ux: rand(),
        uy: rand(),
        sp: 7 + rand() * 16,
        ph: rand() * Math.PI * 2,
        f: 1.2 + rand() * 3.0,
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

  private stemX(s: number, t: number): number {
    const sway = 10 * this.S * Math.sin(0.9 * t);
    return this.gx + 30 * this.S * Math.sin(2.2 * s) + sway * (s * s);
  }

  private stemY(s: number): number {
    return this.gy - s * this.HS;
  }

  /**
   * Main update function: ports Python's render(t, buf) mathematically.
   */
  update(t: number) {
    let pIdx = 0;

    // Helper for Python screen coordinates: converts (x, y) in 720x1280 into Three.js world space
    const addPoint = (x: number, y: number, z: number, r: number, g: number, b: number) => {
      if (pIdx >= this.maxParticles) return;
      const i3 = pIdx * 3;
      this.positions[i3] = x - this.W / 2;
      this.positions[i3 + 1] = this.H / 2 - y;
      this.positions[i3 + 2] = z * 0.5;

      this.colors[i3] = srgbToLinear(r);
      this.colors[i3 + 1] = srgbToLinear(g);
      this.colors[i3 + 2] = srgbToLinear(b);
      pIdx++;
    };

    // Direct world coordinates helper for full-viewport atmosphere and terrain
    const addPointDirect = (wx: number, wy: number, wz: number, r: number, g: number, b: number) => {
      if (pIdx >= this.maxParticles) return;
      const i3 = pIdx * 3;
      this.positions[i3] = wx;
      this.positions[i3 + 1] = wy;
      this.positions[i3 + 2] = wz * 0.5;

      this.colors[i3] = srgbToLinear(r);
      this.colors[i3 + 1] = srgbToLinear(g);
      this.colors[i3 + 2] = srgbToLinear(b);
      pIdx++;
    };

    // Lifecycle timeline variables
    const g = smooth(t / this.T_STEM);
    const e = smooth((t - this.T_B0) / (this.T_B1 - this.T_B0));
    const rev = smooth((t - this.T_STEM + 0.3) / 1.6);

    const hx = this.stemX(1.0, t);
    const hy = this.stemY(1.0);

    // 1. Ambient Twinkling Dust across the ENTIRE viewport (Requirement 8)
    const halfH = this.viewH / 2;
    const bottomY = this.centerY - halfH;

    for (let i = 0; i < this.dustParticles.length; i++) {
      const d = this.dustParticles[i];
      const tw =
        0.35 + 0.65 * (Math.sin(t * d.f + d.ph) > 0.2 ? 1 : 0);
      let localY = (d.uy * this.viewH - t * d.sp) % this.viewH;
      if (localY < 0) localY += this.viewH;

      const posX = (d.ux - 0.5) * this.viewW;
      const posY = bottomY + localY;
      const factor = tw * 0.55;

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
    const ha = smooth((t - this.T_B0 + 1.5) / 4.0) * 0.9;
    if (ha > 0.01) {
      const cx0 = hx;
      const cy0 = hy - 90 * this.S;
      const R = 300 * this.S;
      const rot = t * 0.12;

      // Main circumscribing ring (1100 particles)
      const angRing = lilyumData.rings.ang_ring;
      const mainColR = 255 * ha * 0.7;
      const mainColG = 190 * ha * 0.7;
      const mainColB = 225 * ha * 0.7;

      for (let i = 0; i < angRing.length; i++) {
        const a = angRing[i] + rot;
        addPoint(
          cx0 + R * Math.cos(a),
          cy0 + R * Math.sin(a),
          -900,
          mainColR,
          mainColG,
          mainColB,
        );
      }

      // 6 Satellite orbiting circles along the perimeter (6 x 260 particles)
      const satColR = 255 * ha * 0.45;
      const satColG = 170 * ha * 0.45;
      const satColB = 215 * ha * 0.45;
      const angC = lilyumData.rings.ang_c;

      for (let k = 0; k < 6; k++) {
        const ca = rot * 1.3 + (k * Math.PI) / 3;
        const ox = cx0 + R * Math.cos(ca);
        const oy = cy0 + R * Math.sin(ca);
        const subAngles = angC[k];

        for (let i = 0; i < subAngles.length; i++) {
          const a = subAngles[i] + rot;
          addPoint(
            ox + R * 0.5 * Math.cos(a),
            oy + R * 0.5 * Math.sin(a),
            -900,
            satColR,
            satColG,
            satColB,
          );
        }
      }
    }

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
        addPoint(
          this.stemX(s, t) + stem.dx[i],
          this.stemY(s),
          -100,
          stem.col[i][0],
          stem.col[i][1],
          stem.col[i][2],
        );
      }
    }

    // 5. Leaves (4 leaves x 900 particles)
    const leaves = lilyumData.leaves;
    for (const lf of leaves) {
      const lg = Math.min(1, Math.max(0, (g - lf.s0) * 2.5));
      if (lg <= 0.01) continue;

      const L = lf.L * lg;
      const { r: rArr, h: hArr } = midrib(L, 0.85, 1.1);

      const bx = this.stemX(lf.s0, t);
      const by = this.stemY(lf.s0);
      const sway = Math.sin(t * 1.2 + lf.s0 * 5) * 0.03;

      for (let i = 0; i < lf.u.length; i++) {
        const u = lf.u[i];
        const v = lf.v[i];
        const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

        const wid = 15 * this.S * lf.prof[i] * lg;
        const x = bx + lf.side * (rr + v * wid * 0.35) + sway * hh * lf.side;
        const y = by - hh + v * wid;

        addPoint(x, y, -90, lf.col[i][0], lf.col[i][1], lf.col[i][2]);
      }
    }

    // 6. Petals Unrolling & Blooming (6 petals x 2300 particles)
    if (rev > 0.01) {
      const psi = 0.25 + t * 0.22; // Yaw rotation
      const tau = 0.5; // Pitch tilt angle
      const cp = Math.cos(psi);
      const sp = Math.sin(psi);
      const ct = Math.cos(tau);
      const st = Math.sin(tau);
      const sway_t = Math.sin(t * 0.8) * 0.02;

      const petals = lilyumData.petals;
      for (const p of petals) {
        const Ls = p.L * (0.45 + 0.55 * e) * (0.35 + 0.65 * rev);
        const a0 = lerp(p.ac, p.ao, e);
        const curl = (0.12 + 0.88 * e) * p.curl;
        const { r: rArr, h: hArr } = midrib(Ls, a0, curl);

        for (let i = 0; i < p.pu.length; i++) {
          const pu = p.pu[i];
          if (pu > rev || !p.keep[i]) continue;

          const pv = p.pv[i];
          const pr = p.prof[i];
          const { r: rr, h: hh } = interpMidrib(pu, rArr, hArr);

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

          // Depth shading
          const shade =
            0.55 + 0.45 * Math.min(1, Math.max(0, (Zp / p.L) * 0.8 + 0.5));

          // Base color with green sepal tinting during early reveal
          const origR = p.base[i][0];
          const origG = p.base[i][1];
          const origB = p.base[i][2];

          const tint = (1 - e) * Math.min(1, Math.max(0, pu * 1.3)) * 0.6;
          const rCol = (origR * (1 - tint) + 135 * tint) * shade;
          const gCol = (origG * (1 - tint) + 205 * tint) * shade;
          const bCol = (origB * (1 - tint) + 125 * tint) * shade;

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
          );
          const ph = sdat.phi;

          // A. Filament particles (45 particles)
          for (let i = 0; i < sdat.jit.length; i++) {
            const u = (i + 0.5) / sdat.jit.length;
            const { r: rr, h: hh } = interpMidrib(u, rArr, hArr);

            const X = rr * Math.cos(ph);
            const Z = rr * Math.sin(ph);
            const Y = hh;

            const Xp = X * cp + Z * sp;
            const Zp = -X * sp + Z * cp;
            const sy = Y * ct - Zp * st;

            addPoint(hx + Xp, hy - sy, Zp + 5, 245, 235, 200);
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

            const acNoise = 0.8 + 0.4 * Math.abs(Math.sin(j * 17.3));
            addPoint(
              hx + txp + anX * 1.6,
              hy - tsy + anY * 0.7,
              tzp + 6,
              255 * acNoise,
              150 * acNoise,
              40 * acNoise,
            );
          }
        }
      }
    }

    // 8. Falling Pollen Sparks (140 particles)
    if (e > 0.6) {
      const fa = smooth((e - 0.6) / 0.4);
      const sparks = lilyumData.sparks;

      for (let i = 0; i < sparks.off.length; i++) {
        const q = (t * sparks.sp[i] + sparks.off[i]) % 1.0;
        const fx =
          hx +
          sparks.dr[i] * q +
          Math.sin(q * 7 + sparks.ph[i]) * 25 * this.S;
        const fy =
          hy -
          110 * this.S +
          q * (this.gy - hy + 90 * this.S);
        const fade = (1 - q) * fa;

        const isGold = sparks.ph[i] > 3.1;
        const rCol = (isGold ? 255 : 255) * fade;
        const gCol = (isGold ? 190 : 150) * fade;
        const bCol = (isGold ? 80 : 205) * fade;

        addPoint(fx, fy, 300, rCol, gCol, bCol);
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
