import * as THREE from "three";
import { COLORS, PETAL_COLOR_PRESETS } from "@/lib/constants";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function hexToColor(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

// ─── Shared Soft Circular Glow Particle Texture ───────────────────────────────

let cachedParticleTexture: THREE.Texture | null = null;

export function getSoftParticleTexture(): THREE.Texture {
  if (cachedParticleTexture) return cachedParticleTexture;

  if (typeof document === "undefined") {
    return new THREE.Texture();
  }

  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    // Smooth luminous falloff
    gradient.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    gradient.addColorStop(0.2, "rgba(255, 255, 255, 0.85)");
    gradient.addColorStop(0.5, "rgba(255, 255, 255, 0.35)");
    gradient.addColorStop(0.8, "rgba(255, 255, 255, 0.08)");
    gradient.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  cachedParticleTexture = texture;
  return texture;
}

// ─── Configuration Interface ──────────────────────────────────────────────────

export interface ParticleLilyConfig {
  position: THREE.Vector3;
  scale?: number;
  stemHeight?: number;
  isHero?: boolean;
  presetIndex?: number;
  particlesPerPetal?: number;
  stemCurvature?: number;
  windPhaseOffset?: number;
}

interface PetalData {
  mesh: THREE.Points;
  basePositions: Float32Array;
  uValues: Float32Array;
  vValues: Float32Array;
  baseColors: Float32Array;
  azimuth: number;
  isInner: boolean;
  length: number;
  curlStrength: number;
  flutterSpeed: number;
  flutterPhase: number;
}

interface StamenData {
  mesh: THREE.Points;
  basePositions: Float32Array;
  tipIndices: number[];
  azimuth: number;
  vibrateSpeed: number;
  vibratePhase: number;
}

interface LeafData {
  mesh: THREE.Points;
  basePositions: Float32Array;
  uValues: Float32Array;
  side: number;
  attachHeight: number;
  flutterSpeed: number;
  flutterPhase: number;
}

interface RingData {
  mesh: THREE.Points;
  rotSpeed: number;
  axis: THREE.Vector3;
}

// ─── ParticleLily Class ───────────────────────────────────────────────────────

export class ParticleLily {
  readonly group: THREE.Group;
  readonly id: string;
  readonly isHero: boolean;

  private flowerHeadGroup: THREE.Group;
  private stemGroup: THREE.Group;

  private petals: PetalData[] = [];
  private stamens: StamenData[] = [];
  private leaves: LeafData[] = [];
  private rings: RingData[] = [];
  private throatSystem: THREE.Points | null = null;
  private embersSystem: THREE.Points | null = null;
  private emberBasePositions: Float32Array | null = null;

  private stemSystem: THREE.Points | null = null;
  private stemBasePositions: Float32Array | null = null;
  private stemTValues: Float32Array | null = null;
  private stemHeight: number;
  private stemCurve: number;

  private growthProgress = 1.0;
  private readonly targetScale: number;
  private readonly windPhase: number;
  private readonly windSpeed: number;
  private readonly breathePhase: number;

  constructor(config: ParticleLilyConfig) {
    this.id = `lily-${Math.random().toString(36).slice(2, 8)}`;
    this.isHero = config.isHero ?? false;
    this.targetScale = config.scale ?? (this.isHero ? 1.35 : 0.85);
    this.stemHeight = config.stemHeight ?? (this.isHero ? 2.4 : rand(1.8, 2.1));
    this.stemCurve = config.stemCurvature ?? (this.isHero ? 0.05 : rand(-0.1, 0.1));
    this.windPhase = config.windPhaseOffset ?? rand(0, Math.PI * 2);
    this.windSpeed = rand(0.65, 0.95);
    this.breathePhase = rand(0, Math.PI * 2);

    this.group = new THREE.Group();
    this.group.position.copy(config.position);
    this.group.scale.set(this.targetScale, this.targetScale, this.targetScale);

    this.stemGroup = new THREE.Group();
    this.group.add(this.stemGroup);

    this.flowerHeadGroup = new THREE.Group();
    this.flowerHeadGroup.position.set(this.stemCurve, this.stemHeight, 0);
    this.group.add(this.flowerHeadGroup);

    const presetIdx = config.presetIndex ?? (this.isHero ? 0 : Math.floor(Math.random() * PETAL_COLOR_PRESETS.length));
    const preset = PETAL_COLOR_PRESETS[presetIdx % PETAL_COLOR_PRESETS.length];

    const particlesPerPetal = config.particlesPerPetal ?? (this.isHero ? 2400 : 1400);

    // Build the anatomical components
    this.buildStem();
    this.buildLeaves();
    this.buildPetals(preset, particlesPerPetal);
    this.buildStamensAndAnthers();
    this.buildThroatAndPistil();
    this.buildGroundMist();

    if (this.isHero) {
      this.buildCelestialRings();
      this.buildPollenEmbers();
    }
  }

  // ─── 1. Build Stem ──────────────────────────────────────────────────────────

  private buildStem() {
    const count = this.isHero ? 1100 : 700;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    this.stemBasePositions = new Float32Array(count * 3);
    this.stemTValues = new Float32Array(count);

    const coreColor = hexToColor(COLORS.stemCore);
    const greenColor = hexToColor(COLORS.stemGreen);
    const darkColor = hexToColor(COLORS.stemDark);

    for (let i = 0; i < count; i++) {
      const t = Math.random();
      this.stemTValues[i] = t;

      const y = t * this.stemHeight;
      const initialCurve = Math.sin(t * Math.PI) * this.stemCurve;

      // Stem width: thicker at base, graceful taper toward top
      const rStem = (1.0 - t * 0.3) * rand(0.015, 0.042);
      const angle = Math.random() * Math.PI * 2;

      const x = initialCurve + Math.cos(angle) * rStem;
      const z = Math.sin(angle) * rStem * 0.85;

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      this.stemBasePositions[i * 3] = x;
      this.stemBasePositions[i * 3 + 1] = y;
      this.stemBasePositions[i * 3 + 2] = z;

      // Inner core glows mint, outer sheath is emerald
      const isCore = rStem < 0.024;
      const c = isCore
        ? coreColor.clone().lerp(greenColor, t * 0.35)
        : greenColor.clone().lerp(darkColor, rand(0.1, 0.35));

      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: this.isHero ? 0.042 : 0.036,
      map: getSoftParticleTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.stemSystem = new THREE.Points(geo, mat);
    this.stemGroup.add(this.stemSystem);
  }

  // ─── 2. Build Curved Lanceolate Leaves ───────────────────────────────────────

  private buildLeaves() {
    // 2 pairs of leaves (4 leaves total) along the stem matching Image 1
    const leafConfigs = [
      // Lower pair: arching outward and drooping gently downward
      { heightFraction: 0.28, length: 0.92, width: 0.32, angleOut: 1.18, droop: 0.68 },
      // Upper pair: arching outward and slightly upward
      { heightFraction: 0.52, length: 0.72, width: 0.26, angleOut: 0.95, droop: 0.34 },
    ];

    const particlesPerLeaf = this.isHero ? 1100 : 600;
    const mintColor = hexToColor(COLORS.leafMint);
    const emeraldColor = hexToColor(COLORS.leafEmerald);
    const highlightColor = hexToColor(COLORS.leafHighlight);

    leafConfigs.forEach((cfg, pairIdx) => {
      [-1, 1].forEach((side) => {
        const positions = new Float32Array(particlesPerLeaf * 3);
        const colors = new Float32Array(particlesPerLeaf * 3);
        const basePositions = new Float32Array(particlesPerLeaf * 3);
        const uValues = new Float32Array(particlesPerLeaf);

        const attachY = this.stemHeight * cfg.heightFraction;

        for (let i = 0; i < particlesPerLeaf; i++) {
          const u = Math.random(); // 0 at base, 1 at tip
          uValues[i] = u;

          // Lanceolate envelope: wide at center, sharp at tip
          const envelope = Math.sin(Math.pow(u, 0.68) * Math.PI) * cfg.width;
          const v = Math.cos(Math.random() * Math.PI); // -1 to +1
          const lateral = v * envelope;

          // Longitudinal curve along leaf
          const reach = u * cfg.length;
          const droop = Math.pow(u, 2.1) * cfg.droop;

          const lx = side * reach * Math.sin(cfg.angleOut) + (side * lateral * 0.45);
          const ly = attachY - droop + Math.sin(u * Math.PI) * 0.05;
          const lz = (reach * Math.cos(cfg.angleOut) * 0.3) + (lateral * 0.7);

          positions[i * 3] = lx;
          positions[i * 3 + 1] = ly;
          positions[i * 3 + 2] = lz;

          basePositions[i * 3] = lx;
          basePositions[i * 3 + 1] = ly;
          basePositions[i * 3 + 2] = lz;

          // Color: emerald interior, luminous mint-white edges and tip
          const isMargin = Math.abs(v) > 0.65 || u > 0.82;
          const c = isMargin
            ? highlightColor.clone().lerp(mintColor, 0.35)
            : emeraldColor.clone().lerp(mintColor, u * 0.55);

          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

        const mat = new THREE.PointsMaterial({
          size: this.isHero ? 0.044 : 0.038,
          map: getSoftParticleTexture(),
          vertexColors: true,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });

        const leafMesh = new THREE.Points(geo, mat);
        this.stemGroup.add(leafMesh);

        this.leaves.push({
          mesh: leafMesh,
          basePositions,
          uValues,
          side,
          attachHeight: attachY,
          flutterSpeed: rand(1.1, 1.6) * (pairIdx === 0 ? 0.9 : 1.15),
          flutterPhase: rand(0, Math.PI * 2),
        });
      });
    });
  }

  // ─── 3. Build Organic Lily Petals (Slender Lanceolate with Reflexed Tips) ────

  private buildPetals(
    preset: (typeof PETAL_COLOR_PRESETS)[number],
    particlesPerPetal: number,
  ) {
    // 6 petals in 2 whorls matching Image 1:
    // Outer whorl: 3 petals (0, 2, 4) at 90°, 210°, 330°
    // Inner whorl: 3 petals (1, 3, 5) at 30°, 150°, 270°
    const petalCount = 6;

    const throatCol = hexToColor(preset.throat);
    const baseCol = hexToColor(preset.base);
    const midCol = hexToColor(preset.mid);
    const highlightCol = hexToColor(preset.highlight);
    const tipCol = hexToColor(preset.tip);

    for (let k = 0; k < petalCount; k++) {
      const isInner = k % 2 === 1;
      // Start at 90 deg (top petal) and distribute evenly at 60 deg intervals
      const azimuth = Math.PI / 2 + (k * Math.PI) / 3;

      // Slender lily proportion: length ~1.4, width ~0.34
      const length = isInner ? 1.48 : 1.38;
      const maxWidth = isInner ? 0.32 : 0.38;
      const openAngle = isInner ? 1.02 : 1.15; // rad outward flare
      const reflexCurl = isInner ? 0.55 : 0.62; // backward curl of petal tip

      const positions = new Float32Array(particlesPerPetal * 3);
      const colors = new Float32Array(particlesPerPetal * 3);
      const basePositions = new Float32Array(particlesPerPetal * 3);
      const uValues = new Float32Array(particlesPerPetal);
      const vValues = new Float32Array(particlesPerPetal);

      for (let i = 0; i < particlesPerPetal; i++) {
        // u along length [0, 1]
        const u = Math.random();
        uValues[i] = u;

        // True botanical lanceolate width: narrow throat, swelling at u=0.45, acute tip at u=1
        const widthAtU = Math.sin(Math.pow(u, 0.8) * Math.PI) * (1.0 - 0.2 * u) * maxWidth;
        // Non-uniform v distribution for smooth petal volume
        const v = Math.cos(Math.random() * Math.PI);
        vValues[i] = v;
        const lateral = v * widthAtU;

        // Radial flare + backward reflex curl
        const r = u * length * Math.sin(openAngle);
        // Forward arch at base, curving backward strongly at tip (-reflexCurl * u^2.5)
        const zAxial = u * length * Math.cos(openAngle) - Math.pow(u, 2.4) * reflexCurl;

        // Petal local coordinates
        const localX = lateral;
        const localZ = zAxial + (isInner ? 0.035 : 0.0);

        // Rotate petal into radial orientation around the flower center
        const cosA = Math.cos(azimuth);
        const sinA = Math.sin(azimuth);

        const headX = cosA * r - sinA * localX;
        const headY = sinA * r + cosA * localX;
        const headZ = localZ;

        positions[i * 3] = headX;
        positions[i * 3 + 1] = headY;
        positions[i * 3 + 2] = headZ;

        basePositions[i * 3] = headX;
        basePositions[i * 3 + 1] = headY;
        basePositions[i * 3 + 2] = headZ;

        // Color gradient matching Image 1:
        // Deep purple throat -> neon magenta -> bright peach-white tips & margins
        let c: THREE.Color;
        const edgeDist = Math.abs(v);

        if (u < 0.22) {
          const tThroat = u / 0.22;
          c = throatCol.clone().lerp(baseCol, tThroat);
        } else if (u < 0.78) {
          const tBody = (u - 0.22) / 0.56;
          c = baseCol.clone().lerp(midCol, tBody);
        } else {
          const tTip = (u - 0.78) / 0.22;
          c = midCol.clone().lerp(tipCol, tTip);
        }

        // Delicate luminous margin highlight (soft white-pink stardust along the rim)
        if (edgeDist > 0.75) {
          const edgeLerp = (edgeDist - 0.75) / 0.25;
          c.lerp(highlightCol, edgeLerp * 0.7);
        }

        c.multiplyScalar(rand(0.92, 1.1));

        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.PointsMaterial({
        size: this.isHero ? 0.046 : 0.04,
        map: getSoftParticleTexture(),
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const petalMesh = new THREE.Points(geo, mat);
      this.flowerHeadGroup.add(petalMesh);

      this.petals.push({
        mesh: petalMesh,
        basePositions,
        uValues,
        vValues,
        baseColors: colors.slice(),
        azimuth,
        isInner,
        length,
        curlStrength: reflexCurl,
        flutterSpeed: rand(0.9, 1.3),
        flutterPhase: rand(0, Math.PI * 2),
      });
    }
  }

  // ─── 4. Build Stamens with Glowing Amber-Orange Pollen Anthers ──────────────

  private buildStamensAndAnthers() {
    // 6 stamens alternating at 60 deg intervals, positioned between petals
    const stamenCount = 6;
    const filamentParticles = 100;
    const antherParticles = 120;
    const totalPerStamen = filamentParticles + antherParticles;

    const filamentCol = hexToColor(COLORS.stamenFilament);
    const orangeCol = hexToColor(COLORS.antherOrange);
    const amberCol = hexToColor(COLORS.antherAmber);

    for (let s = 0; s < stamenCount; s++) {
      const azimuth = Math.PI / 2 + (s * Math.PI) / 3 + Math.PI / 6;

      const positions = new Float32Array(totalPerStamen * 3);
      const colors = new Float32Array(totalPerStamen * 3);
      const basePositions = new Float32Array(totalPerStamen * 3);
      const tipIndices: number[] = [];

      // A. Delicate curving filament
      for (let i = 0; i < filamentParticles; i++) {
        const t = i / (filamentParticles - 1);

        // Filament reaches out and forward with a gentle arch
        const r = t * 0.42 + Math.pow(t, 2) * 0.14;
        const z = t * 0.62 - Math.pow(t, 2) * 0.12;

        const x = Math.cos(azimuth) * r;
        const y = Math.sin(azimuth) * r;

        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;

        basePositions[i * 3] = x;
        basePositions[i * 3 + 1] = y;
        basePositions[i * 3 + 2] = z;

        // Pale glowing lime-green
        const c = filamentCol.clone().lerp(amberCol, t * 0.3);
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      // Tip position where anther sits
      const tipR = 0.42 + 0.14;
      const tipZ = 0.62 - 0.12;
      const tipX = Math.cos(azimuth) * tipR;
      const tipY = Math.sin(azimuth) * tipR;

      // B. Anther: distinct, radiant glowing orange/amber pollen sac
      const antherTangent = new THREE.Vector3(-Math.sin(azimuth), Math.cos(azimuth), 0).normalize();

      for (let j = 0; j < antherParticles; j++) {
        const idx = filamentParticles + j;
        tipIndices.push(idx);

        // Anther capsule distribution
        const tLen = (Math.random() * 2 - 1) * 0.085;
        const tRad = rand(0.006, 0.028);
        const tAng = Math.random() * Math.PI * 2;

        const ax = tipX + antherTangent.x * tLen + Math.cos(tAng) * tRad;
        const ay = tipY + antherTangent.y * tLen + Math.sin(tAng) * tRad;
        const az = tipZ + (Math.random() - 0.5) * 0.025;

        positions[idx * 3] = ax;
        positions[idx * 3 + 1] = ay;
        positions[idx * 3 + 2] = az;

        basePositions[idx * 3] = ax;
        basePositions[idx * 3 + 1] = ay;
        basePositions[idx * 3 + 2] = az;

        // Vivid warm orange / amber
        const c = Math.random() > 0.4
          ? orangeCol.clone().multiplyScalar(rand(1.1, 1.4))
          : amberCol.clone().multiplyScalar(rand(1.1, 1.3));

        colors[idx * 3] = c.r;
        colors[idx * 3 + 1] = c.g;
        colors[idx * 3 + 2] = c.b;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.PointsMaterial({
        size: this.isHero ? 0.048 : 0.04,
        map: getSoftParticleTexture(),
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const stamenMesh = new THREE.Points(geo, mat);
      this.flowerHeadGroup.add(stamenMesh);

      this.stamens.push({
        mesh: stamenMesh,
        basePositions,
        tipIndices,
        azimuth,
        vibrateSpeed: rand(2.5, 3.8),
        vibratePhase: rand(0, Math.PI * 2),
      });
    }
  }

  // ─── 5. Build Receptacle Throat, Pistil, and Center Warm Glow ───────────────

  private buildThroatAndPistil() {
    const count = this.isHero ? 500 : 300;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    const warmGold = hexToColor(COLORS.centreGold);
    const throatGreen = hexToColor(COLORS.throatGreen);
    const warmWhite = hexToColor(COLORS.centreWarm);

    for (let i = 0; i < count; i++) {
      if (i < count * 0.75) {
        // Throat starburst
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = Math.pow(Math.random(), 0.65) * 0.16;

        positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
        positions[i * 3 + 2] = r * Math.cos(phi) * 0.55;

        const c = Math.random() > 0.4
          ? warmGold.clone().lerp(warmWhite, Math.random() * 0.5)
          : throatGreen.clone().lerp(warmGold, Math.random() * 0.5);

        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      } else {
        // Pistil style
        const tPistil = (i - count * 0.75) / (count * 0.25);
        const z = tPistil * 0.65;
        const angle = (Math.floor(Math.random() * 3) / 3) * Math.PI * 2;
        const r = tPistil > 0.88 ? 0.038 : rand(0.006, 0.016);

        positions[i * 3] = Math.cos(angle) * r;
        positions[i * 3 + 1] = Math.sin(angle) * r;
        positions[i * 3 + 2] = z;

        const c = hexToColor(COLORS.stemCore);
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: this.isHero ? 0.052 : 0.042,
      map: getSoftParticleTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.throatSystem = new THREE.Points(geo, mat);
    this.flowerHeadGroup.add(this.throatSystem);
  }

  // ─── 6. Build Ground Mist Base ──────────────────────────────────────────────

  private buildGroundMist() {
    const count = this.isHero ? 350 : 200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    const mistCol = hexToColor(COLORS.stemCore);
    const softCol = hexToColor(COLORS.particleSoft);

    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const r = Math.pow(Math.random(), 0.5) * 0.75;
      const y = Math.random() * 0.15;

      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(theta) * r * 0.8;

      const c = mistCol.clone().lerp(softCol, Math.random() * 0.55);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.055,
      map: getSoftParticleTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const mist = new THREE.Points(geo, mat);
    this.stemGroup.add(mist);
  }

  // ─── 7. Build Celestial Sacred-Geometry Rings (Image 1 Signature) ───────────

  private buildCelestialRings() {
    // Elegant fine orbital circles surrounding the flower head as in Image 1:
    // Ring 1: Circumscribing circle around the petals (Radius 1.85)
    // Ring 2: Intersecting arc passing through stem and head (Radius 1.35)
    // Ring 3: Subtle outer halo (Radius 2.2)
    const ringConfigs = [
      {
        radius: 1.82,
        particles: 450,
        axis: new THREE.Vector3(0.05, 0.1, 1.0).normalize(),
        colorHex: COLORS.ringCelestial,
        size: 0.026,
        rotSpeed: 0.06,
      },
      {
        radius: 1.32,
        particles: 360,
        axis: new THREE.Vector3(-0.25, -0.08, 1.0).normalize(),
        colorHex: COLORS.ringHarmonic,
        size: 0.024,
        rotSpeed: -0.04,
      },
      {
        radius: 2.18,
        particles: 320,
        axis: new THREE.Vector3(0.0, 1.0, 0.2).normalize(),
        colorHex: COLORS.ringGold,
        size: 0.022,
        rotSpeed: 0.025,
      },
    ];

    ringConfigs.forEach((cfg) => {
      const positions = new Float32Array(cfg.particles * 3);
      const colors = new Float32Array(cfg.particles * 3);

      const ringCol = hexToColor(cfg.colorHex);

      for (let i = 0; i < cfg.particles; i++) {
        const theta = (i / cfg.particles) * Math.PI * 2;
        const r = cfg.radius + (Math.random() - 0.5) * 0.012;

        const pX = Math.cos(theta) * r;
        const pY = Math.sin(theta) * r;
        const pZ = (Math.random() - 0.5) * 0.015;

        positions[i * 3] = pX;
        positions[i * 3 + 1] = pY;
        positions[i * 3 + 2] = pZ;

        const c = ringCol.clone().multiplyScalar(rand(0.75, 1.2));
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.PointsMaterial({
        size: cfg.size,
        map: getSoftParticleTexture(),
        vertexColors: true,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const ringMesh = new THREE.Points(geo, mat);
      this.flowerHeadGroup.add(ringMesh);

      this.rings.push({
        mesh: ringMesh,
        rotSpeed: cfg.rotSpeed,
        axis: cfg.axis,
      });
    });
  }

  // ─── 8. Build Pollen Embers & Floating Sparks ───────────────────────────────

  private buildPollenEmbers() {
    const count = 140;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    this.emberBasePositions = new Float32Array(count * 3);

    const palette = [
      hexToColor(COLORS.emberOrange),
      hexToColor(COLORS.emberGold),
      hexToColor(COLORS.emberPink),
    ];

    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = rand(0.25, 1.5);

      const x = r * Math.sin(phi) * Math.cos(theta);
      const y = r * Math.sin(phi) * Math.sin(theta);
      const z = r * Math.cos(phi) * 0.7;

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      this.emberBasePositions[i * 3] = x;
      this.emberBasePositions[i * 3 + 1] = y;
      this.emberBasePositions[i * 3 + 2] = z;

      const c = palette[Math.floor(Math.random() * palette.length)].clone();
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.045,
      map: getSoftParticleTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.embersSystem = new THREE.Points(geo, mat);
    this.flowerHeadGroup.add(this.embersSystem);
  }

  // ─── Animation Update Loop ──────────────────────────────────────────────────

  update(elapsed: number) {
    // 1. Organic stem bending (Euler-Bernoulli wind bend)
    const windSway = Math.sin(elapsed * this.windSpeed + this.windPhase) * (this.isHero ? 0.045 : 0.035);
    const windCross = Math.cos(elapsed * (this.windSpeed * 0.7) + this.windPhase) * 0.015;

    if (this.stemSystem && this.stemBasePositions && this.stemTValues) {
      const posAttr = this.stemSystem.geometry.getAttribute("position") as THREE.BufferAttribute;
      const count = this.stemTValues.length;

      for (let i = 0; i < count; i++) {
        const t = this.stemTValues[i];
        const tQuad = t * t;

        const bx = this.stemBasePositions[i * 3];
        const by = this.stemBasePositions[i * 3 + 1];
        const bz = this.stemBasePositions[i * 3 + 2];

        posAttr.setXYZ(
          i,
          bx + windSway * tQuad,
          by - Math.abs(windSway) * 0.03 * tQuad,
          bz + windCross * tQuad,
        );
      }
      posAttr.needsUpdate = true;
    }

    // 2. Position flower head atop the bent stem
    const headX = this.stemCurve + windSway;
    const headY = this.stemHeight - Math.abs(windSway) * 0.03;
    const headZ = windCross;
    this.flowerHeadGroup.position.set(headX, headY, headZ);

    // Natural flower tilt: ~18-20 deg forward tilt for camera face + gentle wind rock
    const baseTiltX = -0.32;
    this.flowerHeadGroup.rotation.z = -windSway * 0.75;
    this.flowerHeadGroup.rotation.x = baseTiltX + windCross * 0.35;

    // Gentle global breathing scale pulse
    const breathe = 1.0 + Math.sin(elapsed * 0.8 + this.breathePhase) * 0.012;
    const currentScale = this.targetScale * breathe;
    this.group.scale.set(currentScale, currentScale, currentScale);

    // 3. Petal flex, tip flutter, and starlight shimmer
    for (const petal of this.petals) {
      const posAttr = petal.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const colAttr = petal.mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
      const pCount = petal.uValues.length;

      const tipWave = Math.sin(elapsed * petal.flutterSpeed + petal.flutterPhase);
      const edgeWaveTime = elapsed * 1.8 + petal.flutterPhase;

      for (let i = 0; i < pCount; i++) {
        const u = petal.uValues[i];
        const v = petal.vValues[i];

        const bx = petal.basePositions[i * 3];
        const by = petal.basePositions[i * 3 + 1];
        const bz = petal.basePositions[i * 3 + 2];

        // Tip flexes forward and backward organically
        const tipFlexZ = tipWave * Math.pow(u, 2.2) * 0.038;
        // Edge flutter along margins
        const edgeFlutter = Math.sin(edgeWaveTime + u * 5.0) * v * Math.pow(u, 1.4) * 0.014;

        posAttr.setXYZ(
          i,
          bx + edgeFlutter * Math.sin(petal.azimuth),
          by + edgeFlutter * Math.cos(petal.azimuth),
          bz + tipFlexZ,
        );

        // Subtle starlight shimmer traveling wave along petal
        const shimmerWave = Math.sin(elapsed * 2.0 - u * 7.0 + petal.flutterPhase);
        const shimmerFactor = 1.0 + shimmerWave * 0.18;

        const origR = petal.baseColors[i * 3];
        const origG = petal.baseColors[i * 3 + 1];
        const origB = petal.baseColors[i * 3 + 2];

        colAttr.setXYZ(
          i,
          Math.min(1.0, origR * shimmerFactor),
          Math.min(1.0, origG * shimmerFactor),
          Math.min(1.0, origB * shimmerFactor),
        );
      }

      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    }

    // 4. Stamens & Orange Anthers delicate tremor
    for (const stamen of this.stamens) {
      const posAttr = stamen.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const totalCount = posAttr.count;

      const vibrateX = Math.sin(elapsed * stamen.vibrateSpeed + stamen.vibratePhase) * 0.007;
      const vibrateY = Math.cos(elapsed * (stamen.vibrateSpeed * 1.2) + stamen.vibratePhase) * 0.007;
      const vibrateZ = Math.sin(elapsed * (stamen.vibrateSpeed * 0.8) + stamen.vibratePhase) * 0.005;

      for (let i = 0; i < totalCount; i++) {
        const bx = stamen.basePositions[i * 3];
        const by = stamen.basePositions[i * 3 + 1];
        const bz = stamen.basePositions[i * 3 + 2];

        const tRatio = i / totalCount;
        posAttr.setXYZ(
          i,
          bx + vibrateX * tRatio,
          by + vibrateY * tRatio,
          bz + vibrateZ * tRatio,
        );
      }
      posAttr.needsUpdate = true;
    }

    // 5. Leaf flutter
    for (const leaf of this.leaves) {
      const posAttr = leaf.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const lCount = leaf.uValues.length;

      const leafWave = Math.sin(elapsed * leaf.flutterSpeed + leaf.flutterPhase);
      const stemDeflectionAtHeight = windSway * Math.pow(leaf.attachHeight / this.stemHeight, 2);

      for (let i = 0; i < lCount; i++) {
        const u = leaf.uValues[i];
        const bx = leaf.basePositions[i * 3];
        const by = leaf.basePositions[i * 3 + 1];
        const bz = leaf.basePositions[i * 3 + 2];

        const nod = leafWave * Math.pow(u, 1.8) * 0.028;

        posAttr.setXYZ(
          i,
          bx + stemDeflectionAtHeight,
          by + nod,
          bz + nod * 0.35,
        );
      }
      posAttr.needsUpdate = true;
    }

    // 6. Throat pulsing glow
    if (this.throatSystem) {
      const mat = this.throatSystem.material as THREE.PointsMaterial;
      mat.opacity = 0.88 + Math.sin(elapsed * 1.5 + this.breathePhase) * 0.12;
    }

    // 7. Celestial sacred-geometry rings rotation
    for (const ring of this.rings) {
      ring.mesh.rotateOnAxis(ring.axis, ring.rotSpeed * 0.016);
    }

    // 8. Pollen embers drift & swirl
    if (this.embersSystem && this.emberBasePositions) {
      const posAttr = this.embersSystem.geometry.getAttribute("position") as THREE.BufferAttribute;
      const eCount = posAttr.count;

      for (let i = 0; i < eCount; i++) {
        const bx = this.emberBasePositions[i * 3];
        const by = this.emberBasePositions[i * 3 + 1];
        const bz = this.emberBasePositions[i * 3 + 2];

        const swirlAngle = elapsed * 0.4 + i * 0.12;
        const driftRadius = 0.045 * Math.sin(elapsed * 0.25 + i);

        posAttr.setXYZ(
          i,
          bx + Math.cos(swirlAngle) * driftRadius,
          by + Math.sin(elapsed * 0.5 + i) * 0.035,
          bz + Math.sin(swirlAngle) * driftRadius,
        );
      }
      posAttr.needsUpdate = true;
    }
  }

  // ─── Disposal ───────────────────────────────────────────────────────────────

  dispose() {
    const disposePoints = (pts: THREE.Points | null) => {
      if (!pts) return;
      pts.geometry.dispose();
      if (Array.isArray(pts.material)) {
        pts.material.forEach((m) => m.dispose());
      } else {
        pts.material.dispose();
      }
    };

    this.petals.forEach((p) => disposePoints(p.mesh));
    this.stamens.forEach((s) => disposePoints(s.mesh));
    this.leaves.forEach((l) => disposePoints(l.mesh));
    this.rings.forEach((r) => disposePoints(r.mesh));
    disposePoints(this.stemSystem);
    disposePoints(this.throatSystem);
    disposePoints(this.embersSystem);
  }
}
