/**
 * CurlPollenSystem.ts
 *
 * High-performance, GPU-accelerated atmospheric botanical particle system for Three.js scenes.
 *
 * Architectural Principles:
 * 1. Divergence-Free GPU Vector Field: Evaluates analytical 3D curl noise directly in the vertex
 *    shader. Particles flow gracefully in turbulent eddies without clumping or voids.
 * 2. Multi-Touch Wavefront Ripples: Supports circular ripple shockwaves propagated across
 *    particle coordinates directly in the vertex shader.
 * 3. Dual-Zone Spatial Distribution:
 *    - Zone 1: Floral Core & Plume (~45%) rising organically from flower throat.
 *    - Zone 2: Ambient Garden Atmosphere (~55%) floating delicately across sacred geometry bounds.
 * 4. Zero-Reallocation Draw Range: Allocates a fixed buffer pool upfront and dynamically adjusts
 *    setDrawRange() to match adaptive hardware quality tiers.
 * 5. Bloom Synchronization: Harmonizes particle visibility and scale with flower blooming lifecycle.
 */

import * as THREE from "three";
import {
  QUALITY_PROFILES,
  QualityProfile,
  VisualQualityTier,
  AdaptivePerformanceTracker,
} from "./qualityConfig";
import {
  POLLEN_VERTEX_SHADER,
  POLLEN_FRAGMENT_SHADER,
} from "./glsl/curlNoise.glsl";
import { RippleSink } from "./TouchRippleController";

export interface CurlPollenOptions {
  initialTier?: VisualQualityTier;
  enableAdaptiveQuality?: boolean;
  dpr?: number;
  sceneMode?: "bouquet" | "garden";
  onTierChange?: (tier: VisualQualityTier) => void;
}

export const GARDEN_PARTICLE_COUNTS: Record<VisualQualityTier, number> = {
  off: 0,
  low: 450,
  medium: 900,
  high: 1500,
};

export class CurlPollenSystem implements RippleSink {
  readonly group: THREE.Group;
  private geometry: THREE.BufferGeometry | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private pointsMesh: THREE.Points | null = null;

  private activeTier: VisualQualityTier = "low";
  private profile: QualityProfile;
  private performanceTracker: AdaptivePerformanceTracker;
  private sceneMode: "bouquet" | "garden" = "bouquet";
  private onTierChangeExternal?: (tier: VisualQualityTier) => void;

  // Maximum capacity allocated upfront for draw-range switching without buffer reallocation
  private readonly maxCapacity = 14000;
  private activeCount = 1800;

  // Ring buffer for up to 4 concurrent ripples (x, y, startSec, intensity)
  private ripples: THREE.Vector4[] = [
    new THREE.Vector4(0, 0, -100, 0),
    new THREE.Vector4(0, 0, -100, 0),
    new THREE.Vector4(0, 0, -100, 0),
    new THREE.Vector4(0, 0, -100, 0),
  ];
  private nextRippleIndex = 0;
  private startTime = 0;
  private isDisposed = false;

  constructor(options?: CurlPollenOptions) {
    this.group = new THREE.Group();
    this.group.name = "CurlPollenSystem";
    this.sceneMode = options?.sceneMode ?? "bouquet";
    this.onTierChangeExternal = options?.onTierChange;

    this.performanceTracker = new AdaptivePerformanceTracker(options?.initialTier, {
      isAuto: options?.enableAdaptiveQuality ?? true,
      onTierChange: (newTier) => this.setQualityTier(newTier),
    });

    this.activeTier = this.performanceTracker.getCurrentTier();
    this.profile = this.performanceTracker.getCurrentProfile();

    this.initSystem(options?.dpr);
  }

  private initSystem(customDpr?: number): void {
    if (this.activeTier === "off") {
      this.group.visible = false;
      return;
    }

    try {
      const capacity = this.maxCapacity;
      const positions = new Float32Array(capacity * 3);
      const seeds = new Float32Array(capacity * 3);
      const phases = new Float32Array(capacity);
      const sizes = new Float32Array(capacity);
      const colors = new Float32Array(capacity * 3);

      // Deterministic pseudo-random generator
      let s = 1337;
      const rnd = () => {
        s = (s * 16807 + 11) % 2147483647;
        return (s & 0xffff) / 0xffff;
      };

      const isGarden = this.sceneMode === "garden";

      // Refined TouchDesigner Botanical Palette:
      // Soft champagne ivory, pale rose blush, subtle cool celestial starlight, delicate blossom glow
      const palette = isGarden
        ? [
            [1.0, 0.97, 0.91], // Champagne Ivory
            [0.99, 0.84, 0.89], // Soft Rose Blush
            [0.86, 0.93, 1.0],  // Subtle Cool Celestial Starlight
            [1.0, 0.93, 0.82],  // Delicate Blossom Glow
          ]
        : [
            [1.0, 0.96, 0.91], // Ivory
            [1.0, 0.89, 0.76], // Warm Golden Glow
            [0.98, 0.82, 0.88], // Soft Petal Blush
            [0.88, 0.96, 1.0],  // Ethereal Twilight Starlight
          ];

      for (let i = 0; i < capacity; i++) {
        const i3 = i * 3;

        if (isGarden) {
          // Dual-Zone Garden Spatial Distribution with Visual Layering:
          // ~40% Core Floral Plume (organically rising around floral corona)
          // ~60% Ambient Garden Atmosphere (subtly floating throughout sacred geometry bounds)
          // Visual Layering: ~82% of particles are situated behind the flower plane (Z < 0),
          // while only ~18% drift gently in front (Z > 0) to prevent petal occlusion.
          const isPlume = rnd() < 0.40;
          const isBackground = rnd() < 0.82;
          const zDepth = isBackground
            ? -25.0 - rnd() * 225.0 // Behind flowers: Z in [-250, -25]
            : 20.0 + rnd() * 75.0;   // Sparse foreground: Z in [+20, +95]

          if (isPlume) {
            // Zone 1: Floral Corona & Rising Plume
            const radius = 30.0 + rnd() * 155.0;
            const theta = rnd() * Math.PI * 2;
            const x = Math.cos(theta) * radius;
            const y = 30.0 + rnd() * 260.0;

            positions[i3] = x;
            positions[i3 + 1] = y;
            positions[i3 + 2] = zDepth;
            seeds[i3] = x;
            seeds[i3 + 1] = y;
            seeds[i3 + 2] = zDepth;
            sizes[i] = 2.4 + rnd() * 4.2;
          } else {
            // Zone 2: Ambient Garden Atmosphere
            const x = (rnd() - 0.5) * 1040.0; // [-520, +520]
            const y = -430.0 + rnd() * 980.0; // [-430, +550]

            positions[i3] = x;
            positions[i3 + 1] = y;
            positions[i3 + 2] = zDepth;
            seeds[i3] = x;
            seeds[i3 + 1] = y;
            seeds[i3 + 2] = zDepth;
            sizes[i] = 2.0 + rnd() * 4.4;
          }
        } else {
          // Bouquet envelope
          const radius = 18.0 + rnd() * 145.0;
          const theta = rnd() * Math.PI * 2;
          const x = Math.cos(theta) * radius;
          const z = Math.sin(theta) * (radius * 0.85); // Slightly flatter in depth
          const y = -110.0 + rnd() * 320.0;

          positions[i3] = x;
          positions[i3 + 1] = y;
          positions[i3 + 2] = z;
          seeds[i3] = x;
          seeds[i3 + 1] = y;
          seeds[i3 + 2] = z;
          sizes[i] = 2.4 + rnd() * 3.8;
        }

        phases[i] = rnd() * Math.PI * 2;

        const col = palette[Math.floor(rnd() * palette.length)];
        colors[i3] = col[0];
        colors[i3 + 1] = col[1];
        colors[i3 + 2] = col[2];
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geom.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
      geom.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
      geom.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
      geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));

      this.geometry = geom;
      this.activeCount = isGarden
        ? Math.min(this.maxCapacity, GARDEN_PARTICLE_COUNTS[this.activeTier])
        : Math.min(this.maxCapacity, this.profile.particleCount);
      geom.setDrawRange(0, this.activeCount);

      const dpr = customDpr || Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, this.profile.dprClamp);

      this.material = new THREE.ShaderMaterial({
        vertexShader: POLLEN_VERTEX_SHADER,
        fragmentShader: POLLEN_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0.0 },
          uNoiseFreq: { value: isGarden ? this.profile.curlNoiseFrequency * 0.75 : this.profile.curlNoiseFrequency },
          uNoiseAmp: { value: isGarden ? this.profile.curlNoiseAmplitude * 1.35 : this.profile.curlNoiseAmplitude },
          uPointer: { value: new THREE.Vector3(0.0, 0.0, 0.0) },
          uPointerVelocity: { value: new THREE.Vector2(0.0, 0.0) },
          uVerticalBounds: { value: isGarden ? new THREE.Vector2(980.0, 35.0) : new THREE.Vector2(380.0, 0.0) },
          uBloomProgress: { value: isGarden ? 0.0 : 1.0 },
          uDpr: { value: dpr },
          uViewport: { value: new THREE.Vector2(720, 1280) },
          uFlowerMask: {
            value: isGarden
              ? new THREE.Vector4(20.0, 85.0, 145.0, 125.0)
              : new THREE.Vector4(0.0, 0.0, 1.0, 1.0),
          },
          uStemMask: {
            value: isGarden
              ? new THREE.Vector4(20.0, 20.0, -380.0, 60.0)
              : new THREE.Vector4(0.0, 0.0, 1.0, 1.0),
          },
          uProtectionStrength: { value: isGarden ? 1.0 : 0.0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      this.pointsMesh = new THREE.Points(geom, this.material);
      this.pointsMesh.name = "PollenPointsMesh";
      this.pointsMesh.frustumCulled = false; // Always visible around center stage

      this.group.add(this.pointsMesh);
      this.group.visible = true;
    } catch (err) {
      console.warn("CurlPollenSystem: Shader compilation or initialization fallback:", err);
      this.group.visible = false;
    }
  }

  /**
   * Sets continuous local pointer disturbance (position, intensity, and velocity vector).
   */
  public setPointerDisturbance(x: number, y: number, intensity: number, vx = 0, vy = 0): void {
    if (!this.material) return;
    this.material.uniforms.uPointer.value.set(x, y, Math.max(0.0, Math.min(1.5, intensity)));
    this.material.uniforms.uPointerVelocity.value.set(vx, vy);
  }

  /**
   * Pushes a new interactive pointer disturbance (preserves RippleSink interface).
   */
  public addRipple(worldX: number, worldY: number, intensity = 1.0): void {
    if (!this.profile.enableTouchRipples || !this.material) return;
    this.setPointerDisturbance(worldX, worldY, Math.min(1.5, intensity), 0, 0);
  }

  /**
   * Advances the curl noise particle simulation and GPU uniforms.
   */
  public update(now: number): void {
    if (this.isDisposed || this.activeTier === "off" || !this.material) return;

    if (this.startTime === 0) {
      this.startTime = now;
    }

    const elapsedSec = (now - this.startTime) / 1000;
    this.material.uniforms.uTime.value = elapsedSec;

    // Track frame time for dynamic scaling
    this.performanceTracker.recordFrame(now);
  }

  /**
   * Dynamically alters quality tier without tearing down the WebGL buffer.
   */
  public setQualityTier(tier: VisualQualityTier, manual = false): void {
    const prevTier = this.activeTier;
    this.activeTier = tier;
    this.profile = QUALITY_PROFILES[tier];
    this.performanceTracker.setTier(tier, manual);
    if (prevTier !== tier) {
      this.onTierChangeExternal?.(tier);
    }

    if (tier === "off") {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;

    if (this.geometry) {
      const isGarden = this.sceneMode === "garden";
      const targetCount = isGarden
        ? GARDEN_PARTICLE_COUNTS[tier]
        : this.profile.particleCount;
      this.activeCount = Math.min(this.maxCapacity, targetCount);
      this.geometry.setDrawRange(0, this.activeCount);
    }

    if (this.material) {
      const isGarden = this.sceneMode === "garden";
      this.material.uniforms.uNoiseFreq.value = isGarden
        ? this.profile.curlNoiseFrequency * 0.75
        : this.profile.curlNoiseFrequency;
      this.material.uniforms.uNoiseAmp.value = isGarden
        ? this.profile.curlNoiseAmplitude * 1.35
        : this.profile.curlNoiseAmplitude;
      this.material.uniforms.uDpr.value = Math.min(
        typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
        this.profile.dprClamp
      );
    }
  }

  /**
   * Sets the visual bloom progress [0.0, 1.0] to synchronize particle visibility
   * and delicate appearance with flower blooming without resetting positions.
   */
  public setBloomProgress(progress: number): void {
    if (this.material) {
      this.material.uniforms.uBloomProgress.value = Math.max(0, Math.min(1.0, progress));
    }
  }

  public getQualityTier(): VisualQualityTier {
    return this.activeTier;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public updateViewport(width: number, height: number, centerY?: number): void {
    if (this.material) {
      this.material.uniforms.uViewport.value.set(width, height);
      if (this.sceneMode === "garden" && height > 0) {
        this.material.uniforms.uVerticalBounds.value.set(height, centerY ?? 35.0);
      }
    }
  }

  /**
   * Adjusts the flower protection mask parameters dynamically.
   */
  public setFlowerProtection(params?: {
    flowerCenter?: { x: number; y: number };
    flowerRadius?: { x: number; y: number };
    stemCenter?: { x: number; topY: number; bottomY: number; radius: number };
    strength?: number;
  }): void {
    if (!this.material) return;
    if (params?.flowerCenter || params?.flowerRadius) {
      const current = this.material.uniforms.uFlowerMask.value as THREE.Vector4;
      const cx = params.flowerCenter?.x ?? current.x;
      const cy = params.flowerCenter?.y ?? current.y;
      const rx = params.flowerRadius?.x ?? current.z;
      const ry = params.flowerRadius?.y ?? current.w;
      current.set(cx, cy, rx, ry);
    }
    if (params?.stemCenter) {
      const current = this.material.uniforms.uStemMask.value as THREE.Vector4;
      current.set(
        params.stemCenter.x,
        params.stemCenter.topY,
        params.stemCenter.bottomY,
        params.stemCenter.radius,
      );
    }
    if (typeof params?.strength === "number") {
      this.material.uniforms.uProtectionStrength.value = Math.max(0.0, Math.min(1.0, params.strength));
    }
  }

  public getFlowerProtectionStrength(): number {
    return (this.material?.uniforms?.uProtectionStrength?.value as number) ?? 0.0;
  }

  /**
   * Complete WebGL resource cleanup.
   */
  public dispose(): void {
    this.isDisposed = true;

    if (this.pointsMesh) {
      this.group.remove(this.pointsMesh);
      this.pointsMesh = null;
    }

    if (this.geometry) {
      this.geometry.dispose();
      this.geometry = null;
    }

    if (this.material) {
      this.material.dispose();
      this.material = null;
    }
  }
}
