import * as THREE from "three";
import { FlowerModel, FlowerType } from "./types";
import { createFlowerModel } from "./FlowerFactory";
import { BouquetContribution, BouquetSlotAssignment } from "../../../lib/call/bouquetSyncTypes";
import { getSharpDotTexture, getSoftGlowTexture, srgbToLinear } from "./baseUtils";
import {
  BouquetCompositionConfig,
  BouquetCompositionId,
  BOUQUET_COMPOSITIONS,
  ACTIVE_BOUQUET_COMPOSITIONS,
  getBouquetComposition,
  ArtDirectedSlotConfig,
  LeafPlacementConfig,
} from "./bouquetCompositions";

export {
  BOUQUET_COMPOSITIONS,
  getBouquetComposition,
  type BouquetCompositionConfig,
  type BouquetCompositionId,
  type ArtDirectedSlotConfig,
  type LeafPlacementConfig,
};

// ============================================================================
// Phase 4 Redesign: Cohesive Shared 3D Bouquet Built with Canonical Flower Models
// ============================================================================

export interface FlowerSlotCalibration {
  scale: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  straightZ: number; // Straightening counter-rotation to neutralize baked-in rightward curve
}

/**
 * Botanical scale normalization, stem pivot registration, and straightness calibration.
 * Reuses the exact same canonical flower models from PalmFlowerOverlay and FlowerFactory.
 */
export const FLOWER_CALIBRATIONS: Record<FlowerType, FlowerSlotCalibration> = {
  lily: { scale: 0.52, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0, straightZ: 0.0 },
  rose: { scale: 0.88, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0, straightZ: 0.08 },
  daisy: { scale: 0.72, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0, straightZ: 0.02 },
  tulip: { scale: 0.84, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0, straightZ: 0.06 },
};

export interface SpeciesBloomProfile {
  heightOffset: number;
  bloomRadius: number;
}

/**
 * Measured bloom head profiles ensuring positive clearance margins across all species combinations.
 */
export const SPECIES_PROFILES: Record<FlowerType, SpeciesBloomProfile> = {
  rose: { heightOffset: 0, bloomRadius: 21 },
  tulip: { heightOffset: -4, bloomRadius: 19 },
  daisy: { heightOffset: 4, bloomRadius: 20 },
  lily: { heightOffset: -2, bloomRadius: 23 },
};

export interface BouquetBloomSlot {
  index: number;
  role: "focal" | "crown" | "mid_right" | "mid_left" | "accent" | "rear_depth";
  position: THREE.Vector3;
  rotation: THREE.Euler;
  relativeScale: number;
  isPrimary: boolean;
  stemBase: THREE.Vector3; // Gathered base offset at ribbon tie (radius <= 2.8)
  stemLengthFactor: number; // Staggered vertical reach factor for natural tiered heights
  lateralOffset?: THREE.Vector3;
}

/**
 * 6 individually calibrated 3D bloom slots forming a lush, tiered, florist-style hand-tied bouquet.
 * Every bloom has its own visual space, unique vertical height, depth layer, and lateral position.
 * Zero bloom collisions across all 16 species combinations.
 */
export const BOUQUET_BLOOM_SLOTS: readonly BouquetBloomSlot[] = [
  // Slot 0: Prominent front-left focal bloom (angled forward-upward towards camera)
  {
    index: 0,
    role: "focal",
    position: new THREE.Vector3(-20, 126, 30),
    rotation: new THREE.Euler(-0.18, 0, 0, "YXZ"),
    relativeScale: 1.05,
    isPrimary: true,
    stemBase: new THREE.Vector3(-0.8, 6, 1.8),
    stemLengthFactor: 0.84,
    lateralOffset: new THREE.Vector3(-8, 0, 18),
  },
  // Slot 1: Crown apex bloom (tallest bloom, apex of the canopy dome)
  {
    index: 1,
    role: "crown",
    position: new THREE.Vector3(-14, 196, -20),
    rotation: new THREE.Euler(-0.24, -0.08, 0.06, "YXZ"),
    relativeScale: 1.02,
    isPrimary: true,
    stemBase: new THREE.Vector3(-0.6, 10, -1.5),
    stemLengthFactor: 1.24,
    lateralOffset: new THREE.Vector3(-6, 0, -14),
  },
  // Slot 2: Mid-right supporting flank (fans gracefully outward to the right)
  {
    index: 2,
    role: "mid_right",
    position: new THREE.Vector3(52, 144, 8),
    rotation: new THREE.Euler(-0.16, 0.36, -0.30, "YXZ"),
    relativeScale: 0.98,
    isPrimary: true,
    stemBase: new THREE.Vector3(2.2, 8, 0.2),
    stemLengthFactor: 0.98,
    lateralOffset: new THREE.Vector3(22, 0, 0),
  },
  // Slot 3: Mid-tier left supporting flank (fans gracefully outward to the left)
  {
    index: 3,
    role: "mid_left",
    position: new THREE.Vector3(-56, 152, -10),
    rotation: new THREE.Euler(-0.16, -0.36, 0.30, "YXZ"),
    relativeScale: 0.98,
    isPrimary: false,
    stemBase: new THREE.Vector3(-2.2, 8, 0.2),
    stemLengthFactor: 1.02,
    lateralOffset: new THREE.Vector3(-24, 0, -4),
  },
  // Slot 4: Prominent front-right partner focal bloom (stepped forward at lower front)
  {
    index: 4,
    role: "accent",
    position: new THREE.Vector3(26, 96, 44),
    rotation: new THREE.Euler(0.12, 0.08, -0.05, "YXZ"),
    relativeScale: 1.00,
    isPrimary: false,
    stemBase: new THREE.Vector3(1.2, 4, 1.8),
    stemLengthFactor: 0.68,
    lateralOffset: new THREE.Vector3(14, 0, 24),
  },
  // Slot 5: Rear-right depth crown bloom (completes upper rear dome)
  {
    index: 5,
    role: "rear_depth",
    position: new THREE.Vector3(28, 166, -48),
    rotation: new THREE.Euler(-0.26, 0.12, -0.08, "YXZ"),
    relativeScale: 0.98,
    isPrimary: false,
    stemBase: new THREE.Vector3(0.6, 10, -1.5),
    stemLengthFactor: 1.06,
    lateralOffset: new THREE.Vector3(14, 0, -26),
  },
];

export interface SharedBouquetOptions {
  baseScale?: number;
  enableSway?: boolean;
  minVisualCount?: number;
  enableIndividualSway?: boolean;
}

export interface BouquetSwayUpdateOptions {
  enableIndividualSway?: boolean;
  swayIntensity?: number;
  enableSecondaryMotion?: boolean;
  pausedSlotIndex?: number | null;
}

export interface SlotHarmonicProfile {
  freqPitch: number;
  ampPitch: number;
  phasePitch: number;
  freqRoll: number;
  ampRoll: number;
  phaseRoll: number;
  freqYaw: number;
  ampYaw: number;
  phaseYaw: number;
}

export const SLOT_HARMONICS: Record<number, SlotHarmonicProfile> = {
  // Slot 0: Focal (front center, grounded stability, slow majestic nodding)
  0: {
    freqPitch: 0.55,
    ampPitch: 0.038,
    phasePitch: 0.0,
    freqRoll: 0.42,
    ampRoll: 0.026,
    phaseRoll: 0.8,
    freqYaw: 0.35,
    ampYaw: 0.018,
    phaseYaw: 1.2,
  },
  // Slot 1: Crown (tallest, graceful gentle top-canopy sway, slightly higher reach)
  1: {
    freqPitch: 0.48,
    ampPitch: 0.046,
    phasePitch: 1.4,
    freqRoll: 0.38,
    ampRoll: 0.036,
    phaseRoll: 0.2,
    freqYaw: 0.32,
    ampYaw: 0.022,
    phaseYaw: 2.1,
  },
  // Slot 2: Mid-Right Flank (leans outward right, breathes out and in)
  2: {
    freqPitch: 0.62,
    ampPitch: 0.032,
    phasePitch: 2.5,
    freqRoll: 0.52,
    ampRoll: 0.052,
    phaseRoll: 0.0,
    freqYaw: 0.45,
    ampYaw: 0.026,
    phaseYaw: 0.6,
  },
  // Slot 3: Mid-Left Flank (leans outward left, antiphase with slot 2 so they balance each other)
  3: {
    freqPitch: 0.60,
    ampPitch: 0.032,
    phasePitch: 3.2,
    freqRoll: 0.52,
    ampRoll: 0.052,
    phaseRoll: Math.PI,
    freqYaw: 0.45,
    ampYaw: 0.026,
    phaseYaw: 3.7,
  },
  // Slot 4: Accent (lower front, lighter, quicker harmonic response)
  4: {
    freqPitch: 0.72,
    ampPitch: 0.042,
    phasePitch: 0.7,
    freqRoll: 0.64,
    ampRoll: 0.032,
    phaseRoll: 1.9,
    freqYaw: 0.50,
    ampYaw: 0.024,
    phaseYaw: 0.4,
  },
  // Slot 5: Rear-Depth (upper rear dome, subtle counterpoint to crown)
  5: {
    freqPitch: 0.50,
    ampPitch: 0.036,
    phasePitch: 4.1,
    freqRoll: 0.44,
    ampRoll: 0.038,
    phaseRoll: 2.8,
    freqYaw: 0.38,
    ampYaw: 0.020,
    phaseYaw: 1.5,
  },
};

export const DEFAULT_SLOT_HARMONIC: SlotHarmonicProfile = {
  freqPitch: 0.55,
  ampPitch: 0.036,
  phasePitch: 0.0,
  freqRoll: 0.48,
  ampRoll: 0.034,
  phaseRoll: 0.0,
  freqYaw: 0.38,
  ampYaw: 0.020,
  phaseYaw: 0.0,
};

export interface InstantiatedSlot {
  definition: BouquetBloomSlot | ArtDirectedSlotConfig;
  flowerType: FlowerType;
  model: FlowerModel;
  slotGroup: THREE.Group;
  swayGroup: THREE.Group;
  straightenGroup: THREE.Group;
  pivotGroup: THREE.Group;
  bloomHitProxy?: THREE.Mesh;
}

/**
 * Shared Bouquet 3D Composer:
 * Constructs a large, full, prominent romantic hand-tied bouquet
 * using the EXACT same flower models as the individual palm flowers.
 */
export class SharedBouquetComposer {
  readonly group: THREE.Group;
  private readonly options: Required<SharedBouquetOptions>;

  private slots: InstantiatedSlot[] = [];
  private stemBundleGroup: THREE.Group | null = null;
  private fillerGroup: THREE.Group | null = null;
  private collarGroup: THREE.Group | null = null;
  private ribbonGroup: THREE.Group | null = null;
  private collarLeaves: { mesh: THREE.Mesh; baseRot: THREE.Euler }[] = [];
  private ribbonTails: THREE.Mesh[] = [];

  private enableIndividualSway = false;
  private individualSwayIntensity = 1.0;
  private wasIndividualSwayActive = false;
  private wasSecondaryMotionActive = false;

  private activeComposition: BouquetCompositionConfig | null = null;
  private forcedCompositionMode: "single" | "all" = "all";
  private forcedCompositionId: BouquetCompositionId | null = null;
  private forcedCompositionConfig: BouquetCompositionConfig | null = null;
  private transientComposition: BouquetCompositionConfig | null = null;
  private transientCatalog: Partial<Record<BouquetCompositionId, BouquetCompositionConfig>> | null = null;
  private primaryFlower: FlowerType = "rose";
  private secondaryFlower: FlowerType = "rose";
  private currentContributionsCount = 0;
  private isBuilt = false;
  private basePosY = 0;
  private currentSlotsOverride?: BouquetSlotAssignment[];

  constructor(options?: SharedBouquetOptions) {
    this.group = new THREE.Group();
    this.group.name = "SharedBouquetComposer";
    this.options = {
      baseScale: options?.baseScale ?? 0.88,
      enableSway: options?.enableSway ?? true,
      minVisualCount: options?.minVisualCount ?? 6,
      enableIndividualSway: options?.enableIndividualSway ?? false,
    };
    this.enableIndividualSway = this.options.enableIndividualSway;
  }

  /**
   * Sets an isolated transient composition (e.g. from peer LiveKit data)
   * without mutating the global ACTIVE_BOUQUET_COMPOSITIONS catalog.
   */
  public setTransientComposition(config: BouquetCompositionConfig | null): void {
    this.transientComposition = config;
    if (config) {
      if (!this.transientCatalog) {
        this.transientCatalog = {};
      }
      this.transientCatalog[config.id] = config;
    }
  }

  /**
   * Sets an isolated transient catalog (e.g. from peer LiveKit data)
   * without mutating the global ACTIVE_BOUQUET_COMPOSITIONS catalog.
   */
  public setTransientCatalog(catalog: Partial<Record<BouquetCompositionId, BouquetCompositionConfig>> | null): void {
    this.transientCatalog = catalog;
  }

  /**
   * Clears any isolated transient composition and catalog state.
   */
  public clearTransientState(): void {
    this.transientComposition = null;
    this.transientCatalog = null;
  }

  /**
   * Configures LiveKit composition activation mode.
   * - "single": Pins the bouquet to a specific selected arrangement (exact slots, positions, foliage, ribbon).
   * - "all": Enables dynamic florist lookup from all 10 registered/saved arrangements based on flower pairings.
   */
  public setLiveKitCompositionConfig(
    mode: "single" | "all",
    compositionIdOrConfig?: BouquetCompositionId | BouquetCompositionConfig,
  ): void {
    this.forcedCompositionMode = mode;
    if (mode === "single" && compositionIdOrConfig) {
      const config =
        typeof compositionIdOrConfig === "string"
          ? (this.transientComposition?.id === compositionIdOrConfig
              ? this.transientComposition
              : this.transientCatalog?.[compositionIdOrConfig] ||
                ACTIVE_BOUQUET_COMPOSITIONS[compositionIdOrConfig] ||
                BOUQUET_COMPOSITIONS[compositionIdOrConfig])
          : compositionIdOrConfig;
      this.forcedCompositionId = typeof compositionIdOrConfig === "string" ? compositionIdOrConfig : config?.id || null;
      this.forcedCompositionConfig = config || null;
      if (this.forcedCompositionConfig) {
        this.setComposition(this.forcedCompositionConfig);
      }
    } else {
      this.forcedCompositionMode = "all";
      this.forcedCompositionId = null;
      this.forcedCompositionConfig = null;
      if (this.isBuilt) {
        const comp = getBouquetComposition(this.primaryFlower, this.secondaryFlower, this.transientCatalog);
        this.setComposition(comp);
      }
    }
  }

  /**
   * Sets the base screen coordinates from the tracking loop without wiping out relative animation.
   */
  public setBasePosition(x: number, y: number): void {
    this.group.position.x = x;
    this.basePosY = y;
    this.group.position.y = y;
  }

  private areSlotsMatching(
    a: readonly BouquetSlotAssignment[] | undefined,
    b: readonly BouquetSlotAssignment[] | undefined,
  ): boolean {
    if (!a && !b) return true;
    if (!a || !b) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].index !== b[i].index || a[i].species !== b[i].species) {
        return false;
      }
    }
    return true;
  }

  /**
   * Sets the active primary and secondary flower species and rebuilds the bouquet.
   * Looks up the corresponding art-directed composition.
   */
  public setFlowerTypes(
    primary: FlowerType,
    secondary?: FlowerType,
    slotsOverride?: readonly BouquetSlotAssignment[],
  ): void {
    const sec = secondary || primary;
    const slotsMatch = this.areSlotsMatching(this.currentSlotsOverride, slotsOverride);
    if (this.isBuilt && this.primaryFlower === primary && this.secondaryFlower === sec && slotsMatch) {
      return;
    }
    this.primaryFlower = primary;
    this.secondaryFlower = sec;
    this.currentSlotsOverride = slotsOverride ? [...slotsOverride] : undefined;
    this.activeComposition = getBouquetComposition(primary, sec, this.transientCatalog);
    this.buildComposition(slotsOverride);
  }

  /**
   * Compares two bouquet composition configs for physical and visual equivalence.
   */
  private areCompositionsEqual(a: BouquetCompositionConfig, b: BouquetCompositionConfig): boolean {
    if (a === b) return true;
    if (a.id !== b.id) return false;
    if (a.primarySpecies !== b.primarySpecies || a.secondarySpecies !== b.secondarySpecies) return false;
    if (a.slots.length !== b.slots.length) return false;

    for (let i = 0; i < a.slots.length; i++) {
      const sA = a.slots[i];
      const sB = b.slots[i];
      if (sA.species !== sB.species) return false;
      if (Math.abs((sA.relativeScale ?? 1) - (sB.relativeScale ?? 1)) > 0.001) return false;
      if (Math.abs((sA.stemLengthFactor ?? 1) - (sB.stemLengthFactor ?? 1)) > 0.001) return false;
      if (
        Math.abs(sA.position.x - sB.position.x) > 0.001 ||
        Math.abs(sA.position.y - sB.position.y) > 0.001 ||
        Math.abs(sA.position.z - sB.position.z) > 0.001
      ) {
        return false;
      }
      if (
        Math.abs(sA.rotation.x - sB.rotation.x) > 0.001 ||
        Math.abs(sA.rotation.y - sB.rotation.y) > 0.001 ||
        Math.abs(sA.rotation.z - sB.rotation.z) > 0.001
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * Directly sets one of the 10 art-directed compositions by ID or config and rebuilds.
   */
  public setComposition(compositionIdOrConfig: BouquetCompositionId | BouquetCompositionConfig): void {
    const config =
      typeof compositionIdOrConfig === "string"
        ? (this.transientComposition?.id === compositionIdOrConfig
            ? this.transientComposition
            : this.transientCatalog?.[compositionIdOrConfig] ||
              ACTIVE_BOUQUET_COMPOSITIONS[compositionIdOrConfig] ||
              BOUQUET_COMPOSITIONS[compositionIdOrConfig])
        : compositionIdOrConfig;
    if (!config) return;

    // Guard against redundant teardown and rebuild if the same composition is already built
    if (this.isBuilt && this.activeComposition) {
      if (this.activeComposition === config || this.areCompositionsEqual(this.activeComposition, config)) {
        this.activeComposition = config;
        return;
      }
    }

    this.activeComposition = config;
    this.primaryFlower = config.primarySpecies;
    this.secondaryFlower = config.secondarySpecies;
    if (this.forcedCompositionMode === "single") {
      this.forcedCompositionConfig = config;
      this.forcedCompositionId = config.id;
    }
    this.buildComposition();
  }

  /**
   * Returns whether the bouquet is currently constructed and ready to render.
   */
  public get built(): boolean {
    return this.isBuilt;
  }

  /**
   * Returns active art-directed composition if loaded.
   */
  public getActiveComposition(): BouquetCompositionConfig | null {
    return this.activeComposition;
  }

  /**
   * Returns active flower species.
   */
  public getFlowerTypes(): { primary: FlowerType; secondary: FlowerType } {
    return { primary: this.primaryFlower, secondary: this.secondaryFlower };
  }

  /**
   * Synchronizes with incoming contributions history.
   * Extracts the primary and secondary flowers from contributions or state.
   */
  public syncContributions(
    contributions: readonly BouquetContribution[],
    explicitPrimary?: FlowerType,
    explicitSecondary?: FlowerType,
    explicitSlots?: readonly BouquetSlotAssignment[],
  ): void {
    this.currentContributionsCount = contributions.length;

    if (
      contributions.length === 0 &&
      !explicitPrimary &&
      !this.forcedCompositionConfig &&
      (!explicitSlots || explicitSlots.length === 0)
    ) {
      this.clearScene();
      this.isBuilt = false;
      return;
    }

    if (this.forcedCompositionMode === "single" && this.forcedCompositionConfig) {
      if (!this.isBuilt || this.activeComposition !== this.forcedCompositionConfig) {
        this.setComposition(this.forcedCompositionConfig);
      }
      return;
    }

    let prim: FlowerType = explicitPrimary || this.primaryFlower;
    let sec: FlowerType = explicitSecondary || (explicitPrimary ? explicitPrimary : this.secondaryFlower);

    if (!explicitPrimary && contributions.length > 0) {
      const latest = contributions[contributions.length - 1];
      prim = latest.flower;
      if (latest.secondaryFlower) {
        // Explicit secondary flower provided by two-hand offering
        // (preserves pure pairs like lily+lily, rose+rose, tulip+tulip, daisy+daisy)
        sec = latest.secondaryFlower;
      } else {
        // Fallback for legacy single-flower contributions without secondary flower:
        sec = latest.flower;
        if (contributions.length >= 2) {
          for (let i = contributions.length - 2; i >= 0; i--) {
            if (contributions[i].flower !== prim) {
              sec = contributions[i].flower;
              break;
            }
          }
        }
      }
    }

    this.setFlowerTypes(prim, sec, explicitSlots);
  }

  /**
   * Builds the entire cohesive bouquet using the canonical flower models.
   */
  private buildComposition(slotsOverride?: readonly BouquetSlotAssignment[]): void {
    this.clearScene();

    const bouquetRoot = new THREE.Group();
    bouquetRoot.name = "BouquetRoot";

    const compConfig =
      this.activeComposition ||
      getBouquetComposition(this.primaryFlower, this.secondaryFlower, this.transientCatalog);
    const slotsToBuild = compConfig ? compConfig.slots : BOUQUET_BLOOM_SLOTS;

    // 1. Build the 6 intentional bloom slots using existing FlowerModel instances
    for (const slotDef of slotsToBuild) {
      let flowerType: FlowerType;
      const override = slotsOverride?.find((s) => s.index === slotDef.index);
      if (override?.species) {
        flowerType = override.species;
      } else if ("species" in slotDef && slotDef.species) {
        flowerType = slotDef.species;
      } else {
        const isPrimarySlot =
          slotDef.index < 3 ||
          ("isPrimary" in slotDef && Boolean((slotDef as { isPrimary?: boolean }).isPrimary));
        flowerType = isPrimarySlot ? this.primaryFlower : this.secondaryFlower;
      }
      const calib = FLOWER_CALIBRATIONS[flowerType] || FLOWER_CALIBRATIONS.lily;

      // Create canonical flower model with bloom head scaled to ~0.90
      // while stems, foliage, collar, filler and ribbon remain at 100% full scale
      const model = createFlowerModel(flowerType, {
        isGardenScene: false,
        bloomScale: 0.90,
      });

      if (model.setBloomScale) {
        model.setBloomScale(0.90);
      }

      if (model.setBloomProgress) {
        model.setBloomProgress(1.0);
      }
      // Bake geometry ONCE at full bloom (t=15.0)
      model.update(15.0);
      model.group.visible = true;

      // Tune particle sizes and glow opacity for natural multi-bloom overlay contrast
      model.setMaterialSizes(1.8, 3.2);
      model.group.traverse((obj) => {
        if (obj instanceof THREE.Points) {
          const mat = obj.material as THREE.PointsMaterial;
          if (mat.blending === THREE.AdditiveBlending) {
            mat.opacity = 0.08;
          } else {
            mat.opacity = 0.96;
          }
        }
      });

      // 4-tier hierarchy:
      // slotGroup (anchored at stemBase) -> swayGroup (harmonic cantilever deflection) -> straightenGroup -> pivotGroup -> model.group
      const slotGroup = new THREE.Group();
      slotGroup.name = `Slot_${slotDef.index}_${slotDef.role}`;

      // Stem origins converge tightly into the unified ribbon tie (all radii <= 2.2)
      const stemOrigin = slotDef.stemBase.clone();
      slotGroup.position.copy(stemOrigin);

      // Outward radial tilt and fanning orientation:
      // Outer blooms tilt outward away from central axis; central blooms remain upright
      slotGroup.rotation.copy(slotDef.rotation);

      // Cantilever sway group anchored at ribbon cuff stemOrigin (pivot at 0,0,0)
      const swayGroup = new THREE.Group();
      swayGroup.name = `Sway_${slotDef.index}_${slotDef.role}`;

      // Straightening counter-rotation: neutralizes intrinsic stem curve
      const straightenGroup = new THREE.Group();
      straightenGroup.rotation.z = calib.straightZ;

      // Pivot normalization with individually calibrated stem length and height staggering
      const pivotGroup = new THREE.Group();
      const effectiveScale = calib.scale * slotDef.relativeScale * this.options.baseScale;
      const lengthFactor = slotDef.stemLengthFactor ?? 1.0;
      const stemYScale = effectiveScale * lengthFactor;
      model.group.scale.set(effectiveScale, stemYScale, effectiveScale);

      const spProfile = SPECIES_PROFILES[flowerType] || SPECIES_PROFILES.rose;
      pivotGroup.position.set(
        -calib.pivotX * effectiveScale,
        (-calib.pivotY + spProfile.heightOffset) * stemYScale,
        -calib.pivotZ * effectiveScale,
      );

      pivotGroup.add(model.group);
      straightenGroup.add(pivotGroup);
      swayGroup.add(straightenGroup);
      slotGroup.add(swayGroup);
      bouquetRoot.add(slotGroup);

      // Hit proxy for precise flower selection and collision visualization
      const prof = SPECIES_PROFILES[flowerType] || SPECIES_PROFILES.rose;
      const proxyGeom = new THREE.SphereGeometry(prof.bloomRadius, 10, 8);
      const proxyMat = new THREE.MeshBasicMaterial({
        visible: false,
        wireframe: true,
      });
      const bloomHitProxy = new THREE.Mesh(proxyGeom, proxyMat);
      bloomHitProxy.name = `BloomHitProxy_${slotDef.index}`;
      bloomHitProxy.position.copy(slotDef.position);
      bloomHitProxy.position.y += prof.heightOffset;
      bloomHitProxy.rotation.copy(slotDef.rotation);
      bloomHitProxy.scale.setScalar(slotDef.relativeScale || 1.0);
      bloomHitProxy.userData = {
        slotIndex: slotDef.index,
        role: slotDef.role,
        species: flowerType,
      };
      bouquetRoot.add(bloomHitProxy);

      this.slots.push({
        definition: slotDef,
        flowerType,
        model,
        slotGroup,
        swayGroup,
        straightenGroup,
        pivotGroup,
        bloomHitProxy,
      });
    }

    // 2. Coherent gathered stem bundle below ribbon with natural taper toward cut ends
    this.stemBundleGroup = this.createGatheredStemBundle(compConfig?.stemBundleOuterRadius);
    bouquetRoot.add(this.stemBundleGroup);

    // 3. Delicate baby's breath filler clusters between main blooms
    this.fillerGroup = this.createBabysBreathFiller();
    bouquetRoot.add(this.fillerGroup);

    // 4. Eucalyptus greenery framing the outer silhouette
    this.collarGroup = this.createRestrainedGreeneryCollar(compConfig?.foliagePlacements);
    bouquetRoot.add(this.collarGroup);

    // 5. Elegant satin ribbon tie wrapped around the stem gathering point
    this.ribbonGroup = this.createRibbonTie(compConfig?.ribbonRadius);
    bouquetRoot.add(this.ribbonGroup);

    this.group.add(bouquetRoot);
    this.isBuilt = true;
  }

  /**
   * Creates a dense, unified botanical stem bundle of 12 stems with a solid central core,
   * converging from the foliage collar down through the tight ribbon tie to angled cut ends.
   */
  private createGatheredStemBundle(customOuterRadius?: number): THREE.Group {
    const bundle = new THREE.Group();
    bundle.name = "GatheredStemBundle";

    const scaleR = customOuterRadius ? customOuterRadius / 4.8 : 1.0;

    const stemMaterial = new THREE.MeshStandardMaterial({
      color: 0x3a6042, // Rich botanical stem emerald green
      roughness: 0.45,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });

    const cutEndMaterial = new THREE.MeshStandardMaterial({
      color: 0x8caa74, // Fresh pale chartreuse cut stem core
      roughness: 0.55,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

    // 1. Lower stem bundle below the tie (compact bundle from Y = 8 down to Y = -22)
    // 10 outer ring stems + 2 core stems for substantial, non-hollow volume
    const stemSpecs = [
      // 2 solid central core stems
      { x: 0.0, z: 0.0, h: 32.0, yBase: -22.0, r: 1.8, cutRot: 0.35, cutAngle: 0 },
      { x: 0.9, z: -0.6, h: 31.0, yBase: -21.5, r: 1.7, cutRot: 0.38, cutAngle: Math.PI * 0.4 },
      // 10 outer ring stems tightly clustered around radius 4.8 at ribbon, 4.2 at bottom
      { x: 4.2, z: 0.0, h: 33.0, yBase: -22.5, r: 1.7, cutRot: 0.35, cutAngle: 0 },
      { x: 3.4, z: 2.5, h: 30.5, yBase: -20.5, r: 1.7, cutRot: 0.40, cutAngle: 0.6 },
      { x: 1.3, z: 4.0, h: 32.0, yBase: -22.0, r: 1.7, cutRot: 0.36, cutAngle: 1.2 },
      { x: -1.3, z: 4.0, h: 31.0, yBase: -21.0, r: 1.7, cutRot: 0.34, cutAngle: 1.8 },
      { x: -3.4, z: 2.5, h: 32.5, yBase: -22.0, r: 1.7, cutRot: 0.38, cutAngle: 2.5 },
      { x: -4.2, z: 0.0, h: 30.0, yBase: -19.5, r: 1.7, cutRot: 0.32, cutAngle: 3.1 },
      { x: -3.4, z: -2.5, h: 31.5, yBase: -21.5, r: 1.7, cutRot: 0.36, cutAngle: 3.7 },
      { x: -1.3, z: -4.0, h: 33.0, yBase: -22.5, r: 1.7, cutRot: 0.40, cutAngle: 4.3 },
      { x: 1.3, z: -4.0, h: 29.5, yBase: -19.0, r: 1.7, cutRot: 0.35, cutAngle: 5.0 },
      { x: 3.4, z: -2.5, h: 32.0, yBase: -21.5, r: 1.7, cutRot: 0.38, cutAngle: 5.6 },
    ];

    for (const spec of stemSpecs) {
      // Lower stem cylinder
      const geom = new THREE.CylinderGeometry(spec.r * 1.05, spec.r * 0.95, spec.h, 10, 1, false);
      const mesh = new THREE.Mesh(geom, stemMaterial);
      mesh.position.set(spec.x * scaleR, spec.yBase + spec.h / 2, spec.z * scaleR);
      bundle.add(mesh);

      // Angled diagonal cut facet
      const cutGeom = new THREE.CircleGeometry(spec.r * 0.95, 8);
      const cutMesh = new THREE.Mesh(cutGeom, cutEndMaterial);
      cutMesh.position.set(spec.x * scaleR, spec.yBase, spec.z * scaleR);
      cutMesh.rotation.x = Math.PI / 2 + spec.cutRot;
      cutMesh.rotation.y = spec.cutAngle;
      bundle.add(cutMesh);
    }

    // 2. Converging upper stem structure (rising from Y = 8 inside ribbon up to Y = 46 in the foliage collar)
    // Stems converge from radius ~9.2 down to radius ~4.8 at the ribbon tie
    const upperStemCount = 8;
    for (let i = 0; i < upperStemCount; i++) {
      const angle = (i * Math.PI * 2) / upperStemCount + 0.15;
      const rTop = 9.2;
      const rBot = 4.8;
      const h = 38.0;
      const xMid = Math.cos(angle) * ((rTop + rBot) / 2);
      const zMid = Math.sin(angle) * ((rTop + rBot) / 2);

      const upperGeom = new THREE.CylinderGeometry(1.6, 1.7, h, 8, 1, false);
      const upperMesh = new THREE.Mesh(upperGeom, stemMaterial);
      upperMesh.position.set(xMid, 8.0 + h / 2, zMid);

      const tilt = (rTop - rBot) / h;
      upperMesh.rotation.z = -Math.cos(angle) * tilt;
      upperMesh.rotation.x = Math.sin(angle) * tilt;
      bundle.add(upperMesh);
    }

    bundle.scale.setScalar(this.options.baseScale);
    return bundle;
  }

  /**
   * Creates delicate baby's breath-style filler flowers in small clusters between main blooms.
   * Uses lightweight particle points (sharp dot and soft glow) matching the floral aesthetic.
   */
  private createBabysBreathFiller(): THREE.Group {
    const filler = new THREE.Group();
    filler.name = "BabysBreathFiller";

    // 6 subtle interstitial clusters nestled between the 6 main blooms
    const clusterCenters: THREE.Vector3[] = [
      new THREE.Vector3(-32, 85, 14), // between mid-left and front focal
      new THREE.Vector3(34, 80, 18), // between mid-right and front accent
      new THREE.Vector3(0, 105, 8), // central heart nest between focal pair and crown pair
      new THREE.Vector3(-26, 135, -12), // upper-left canopy
      new THREE.Vector3(26, 130, -16), // upper-right canopy
      new THREE.Vector3(2, 55, 26), // lower front crevice
    ];

    const maxParticles = clusterCenters.length * 30; // ~180 particles total
    const positions = new Float32Array(maxParticles * 3);
    const colors = new Float32Array(maxParticles * 3);
    let pIdx = 0;

    const addPoint = (
      x: number,
      y: number,
      z: number,
      r: number,
      g: number,
      b: number,
    ) => {
      if (pIdx >= maxParticles) return;
      const i3 = pIdx * 3;
      positions[i3] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;
      colors[i3] = srgbToLinear(r);
      colors[i3 + 1] = srgbToLinear(g);
      colors[i3 + 2] = srgbToLinear(b);
      pIdx++;
    };

    // Deterministic pseudo-random generator for consistent rendering across peers
    let seed = 42;
    const rnd = () => {
      seed = (seed * 16807 + 11) % 2147483647;
      return (seed & 0xffff) / 0xffff;
    };

    for (const center of clusterCenters) {
      // 1. Delicate branching sprig (5 stem points leading toward ribbon gathering)
      for (let s = 1; s <= 5; s++) {
        const frac = s / 5;
        const stemX = center.x * frac * 0.4 + (rnd() - 0.5) * 1.5;
        const stemY = THREE.MathUtils.lerp(8, center.y, frac);
        const stemZ = center.z * frac * 0.4 + (rnd() - 0.5) * 1.5;
        addPoint(stemX, stemY, stemZ, 115, 155, 105); // soft muted sage green
      }

      // 2. Starry ivory/white florets in an airy cloud around cluster center
      const floretCount = 20;
      for (let f = 0; f < floretCount; f++) {
        const theta = rnd() * Math.PI * 2;
        const phi = (rnd() - 0.5) * Math.PI;
        const rad = 2.0 + rnd() * 4.5;

        const fx = center.x + rad * Math.cos(phi) * Math.cos(theta);
        const fy = center.y + rad * Math.sin(phi) + (rnd() - 0.5) * 2.0;
        const fz = center.z + rad * Math.cos(phi) * Math.sin(theta);

        // Soft pure ivory / warm white florets
        const warmTint = rnd() > 0.4 ? 255 : 246;
        addPoint(fx, fy, fz, 252, warmTint, 242);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions.subarray(0, pIdx * 3), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors.subarray(0, pIdx * 3), 3));

    const baseMaterial = new THREE.PointsMaterial({
      size: 1.6,
      map: getSharpDotTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    const baseMesh = new THREE.Points(geometry, baseMaterial);

    const glowMaterial = new THREE.PointsMaterial({
      size: 4.5,
      map: getSoftGlowTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowMesh = new THREE.Points(geometry, glowMaterial);

    filler.add(baseMesh);
    filler.add(glowMesh);
    filler.scale.setScalar(this.options.baseScale);
    return filler;
  }

  /**
   * Creates a lush, multi-tiered eucalyptus foliage collar framing the flowers
   * and providing a natural organic transition between the blooms and the tied bottom section.
   */
  private createRestrainedGreeneryCollar(customPlacements?: readonly LeafPlacementConfig[]): THREE.Group {
    const collar = new THREE.Group();
    collar.name = "RestrainedGreeneryCollar";

    const leafMaterialA = new THREE.MeshStandardMaterial({
      color: 0x345e43, // Deep glaucous eucalyptus emerald
      roughness: 0.54,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });

    const leafMaterialB = new THREE.MeshStandardMaterial({
      color: 0x4f785a, // Soft silvery-sage accent
      roughness: 0.48,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });

    const leafMaterialC = new THREE.MeshStandardMaterial({
      color: 0x5c824c, // Luminous olive-accent foliage
      roughness: 0.44,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

    // Broad, rounded silver dollar eucalyptus leaf geometry (width 22, length 34) with natural 3D cup & midrib
    const leafGeom = new THREE.BufferGeometry();
    const vertices = new Float32Array([
      // Lower lobe left
      0, 0, 0, -9.5, 11.0, 1.8, 0, 10.0, 0.8,
      // Lower lobe right
      0, 0, 0, 0, 10.0, 0.8, 9.5, 11.0, 1.8,
      // Mid lobe left
      -9.5, 11.0, 1.8, -11.5, 22.0, 3.6, 0, 22.0, 2.2,
      // Mid lobe right
      9.5, 11.0, 1.8, 0, 22.0, 2.2, 11.5, 22.0, 3.6,
      // Upper rounded apex left
      -11.5, 22.0, 3.6, 0, 32.0, 4.4, 0, 22.0, 2.2,
      // Upper rounded apex right
      11.5, 22.0, 3.6, 0, 22.0, 2.2, 0, 32.0, 4.4,
    ]);
    leafGeom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    leafGeom.computeVertexNormals();

    const placements = (customPlacements && customPlacements.length > 0) ? customPlacements : [];

    this.collarLeaves = [];
    for (let i = 0; i < placements.length; i++) {
      const lp = placements[i];
      const mat = (i % 3 === 0) ? leafMaterialC : lp.isAccentMaterial ? leafMaterialB : leafMaterialA;
      const mesh = new THREE.Mesh(leafGeom, mat);
      mesh.position.copy(lp.pos);
      mesh.rotation.copy(lp.rot);
      mesh.scale.setScalar(this.options.baseScale * lp.scale);
      collar.add(mesh);
      this.collarLeaves.push({
        mesh,
        baseRot: lp.rot.clone(),
      });
    }

    return collar;
  }

  /**
   * Resolves a sophisticated, double-faced florist satin palette coordinated with the bouquet's flower species.
   */
  public static getRibbonSatinPalette(
    primary?: FlowerType,
    secondary?: FlowerType,
  ): { color: number; sheenColor: number; innerAccentColor: number } {
    const p = primary || "rose";
    const s = secondary || p;
    const isRose = p === "rose" || s === "rose";
    const isLily = p === "lily" || s === "lily";
    const isTulip = p === "tulip" || s === "tulip";
    const isDaisy = p === "daisy" || s === "daisy";

    if (isRose && !isLily) {
      // Rose-Blush Pearl Satin: delicate rose champagne with soft rose-gold specular sheen
      return {
        color: 0xfcf1f3,
        sheenColor: 0xffeef2,
        innerAccentColor: 0xf3dce0,
      };
    }
    if (isLily && !isRose) {
      // Alabaster Pearl Satin: luminous ivory with pure silk-pearl specular sheen
      return {
        color: 0xfbf8f5,
        sheenColor: 0xffffff,
        innerAccentColor: 0xebe4dc,
      };
    }
    if (isTulip && !isRose) {
      // Warm Peach Silk: warm champagne with soft coral-gold specular sheen
      return {
        color: 0xfcf3ec,
        sheenColor: 0xfff6f0,
        innerAccentColor: 0xf5ded0,
      };
    }
    if (isDaisy) {
      // French Cream Silk: warm cream with sunlit pearl specular sheen
      return {
        color: 0xfbf6ed,
        sheenColor: 0xfffef7,
        innerAccentColor: 0xf0e6d4,
      };
    }

    // Universal Sophisticated Blush Ivory Satin (mixed bouquets)
    return {
      color: 0xfcf3f5,
      sheenColor: 0xfff6f8,
      innerAccentColor: 0xf0dce1,
    };
  }

  /**
   * Creates an elegant, realistic florist-style satin ribbon tie wrapped tightly around
   * the gathered stem bundle, featuring tailored cuff wrapping, a cinched knot,
   * natural curved double loops, and flowing cascading tails with swallowtail V-cuts.
   */
  private createRibbonTie(customRadius?: { top: number; bottom: number }): THREE.Group {
    const ribbon = new THREE.Group();
    ribbon.name = "RibbonTie";

    const palette = SharedBouquetComposer.getRibbonSatinPalette(this.primaryFlower, this.secondaryFlower);

    // Primary double-faced satin fabric material with directional micro-fiber sheen and clearcoat
    const ribbonMaterial = new THREE.MeshPhysicalMaterial({
      color: palette.color,
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.24,
      clearcoatRoughness: 0.32,
      sheen: 1.0,
      sheenColor: new THREE.Color(palette.sheenColor),
      sheenRoughness: 0.28,
      side: THREE.DoubleSide,
      shadowSide: THREE.DoubleSide,
    });

    // Inner accent material for the core knot and inner fold recesses to create soft contact depth
    const ribbonAccentMaterial = new THREE.MeshPhysicalMaterial({
      color: palette.innerAccentColor,
      roughness: 0.35,
      metalness: 0.04,
      clearcoat: 0.12,
      clearcoatRoughness: 0.40,
      sheen: 0.85,
      sheenColor: new THREE.Color(palette.sheenColor),
      sheenRoughness: 0.32,
      side: THREE.DoubleSide,
    });

    const rTop = customRadius?.top ?? 7.6;
    const rBottom = customRadius?.bottom ?? 6.8;

    // 1. Tailored florist ribbon cuff wrapped around stem bundle with organic pleats & diagonal tape overlap
    const bandGeom = this.buildRibbonBandGeometry(rTop, rBottom, 13.5, 32, 16);
    const bandMesh = new THREE.Mesh(bandGeom, ribbonMaterial);
    bandMesh.position.set(0, 0, 0);
    ribbon.add(bandMesh);

    // Refined rolled satin selvedge hems at top and bottom of band
    const rimTopGeom = new THREE.TorusGeometry(rTop + 0.12, 0.65, 12, 32);
    rimTopGeom.rotateX(Math.PI / 2);
    const rimTop = new THREE.Mesh(rimTopGeom, ribbonMaterial);
    rimTop.position.set(0, 14.5, 0);
    ribbon.add(rimTop);

    const rimBottomGeom = new THREE.TorusGeometry(rBottom + 0.12, 0.65, 12, 32);
    rimBottomGeom.rotateX(Math.PI / 2);
    const rimBottom = new THREE.Mesh(rimBottomGeom, ribbonMaterial);
    rimBottom.position.set(0, 1.25, 0);
    ribbon.add(rimBottom);

    // 2. Cinched florist bow knot in center front with organic gathering creases and fabric pillowed volume
    const knotGeom = this.buildRibbonKnotGeometry(5.6, 7.6, 4.8, 14, 16);
    const knot = new THREE.Mesh(knotGeom, ribbonMaterial);
    knot.position.set(0, 8.0, rTop + 0.7);
    ribbon.add(knot);

    // Center vertical cinch band binding the knot
    const knotBandGeom = new THREE.TorusGeometry(3.6, 0.55, 10, 24);
    knotBandGeom.rotateY(Math.PI / 2);
    const knotBand = new THREE.Mesh(knotBandGeom, ribbonAccentMaterial);
    knotBand.position.set(0, 8.0, rTop + 0.9);
    knotBand.scale.set(0.9, 1.25, 0.9);
    ribbon.add(knotBand);

    // 3. Double Florist Loops: Swept flat ribbon tape with transverse gutter curl
    // Left Primary Loop (graceful, buoyant arc extending outward and upward)
    const leftPrimaryCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 7.8, rTop + 1.2),
      new THREE.Vector3(-4.8, 9.6, rTop + 3.2),
      new THREE.Vector3(-9.8, 12.0, rTop + 2.6),
      new THREE.Vector3(-13.4, 10.4, rTop + 1.2),
      new THREE.Vector3(-8.2, 7.0, rTop + 0.2),
      new THREE.Vector3(-1.6, 6.8, rTop + 1.0),
    ]);
    const leftPrimaryGeom = this.buildRibbonStripGeometry(leftPrimaryCurve.getPoints(28), 6.8, 0, 0);
    const leftPrimaryLoop = new THREE.Mesh(leftPrimaryGeom, ribbonMaterial);
    leftPrimaryLoop.name = "RibbonLoop_PrimaryLeft";
    ribbon.add(leftPrimaryLoop);

    // Right Primary Loop (complementary curve with subtle hand-tied organic variation)
    const rightPrimaryCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 7.8, rTop + 1.2),
      new THREE.Vector3(4.8, 9.5, rTop + 3.1),
      new THREE.Vector3(9.8, 11.8, rTop + 2.7),
      new THREE.Vector3(13.2, 10.1, rTop + 1.4),
      new THREE.Vector3(8.0, 6.8, rTop + 0.4),
      new THREE.Vector3(1.6, 6.8, rTop + 1.0),
    ]);
    const rightPrimaryGeom = this.buildRibbonStripGeometry(rightPrimaryCurve.getPoints(28), 6.8, 0, 0);
    const rightPrimaryLoop = new THREE.Mesh(rightPrimaryGeom, ribbonMaterial);
    rightPrimaryLoop.name = "RibbonLoop_PrimaryRight";
    ribbon.add(rightPrimaryLoop);

    // Inner Accent Loops (nested layered depth inside the bow)
    const leftInnerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 8.0, rTop + 1.6),
      new THREE.Vector3(-3.2, 9.2, rTop + 3.6),
      new THREE.Vector3(-7.2, 10.6, rTop + 3.2),
      new THREE.Vector3(-9.2, 8.8, rTop + 1.8),
      new THREE.Vector3(-5.2, 6.8, rTop + 1.2),
      new THREE.Vector3(-1.0, 7.4, rTop + 1.4),
    ]);
    const leftInnerGeom = this.buildRibbonStripGeometry(leftInnerCurve.getPoints(24), 5.2, 0, 0);
    const leftInnerLoop = new THREE.Mesh(leftInnerGeom, ribbonAccentMaterial);
    leftInnerLoop.name = "RibbonLoop_InnerLeft";
    ribbon.add(leftInnerLoop);

    const rightInnerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 8.0, rTop + 1.6),
      new THREE.Vector3(3.2, 9.0, rTop + 3.5),
      new THREE.Vector3(7.2, 10.4, rTop + 3.3),
      new THREE.Vector3(9.0, 8.6, rTop + 2.0),
      new THREE.Vector3(5.0, 6.6, rTop + 1.3),
      new THREE.Vector3(1.0, 7.4, rTop + 1.4),
    ]);
    const rightInnerGeom = this.buildRibbonStripGeometry(rightInnerCurve.getPoints(24), 5.2, 0, 0);
    const rightInnerLoop = new THREE.Mesh(rightInnerGeom, ribbonAccentMaterial);
    rightInnerLoop.name = "RibbonLoop_InnerRight";
    ribbon.add(rightInnerLoop);

    // 4. Cascading Satin Ribbon Tails with Natural Drape, S-Curves, and Swallowtail (V-Notch) Cuts
    // Left cascading tail (30 units long)
    const leftTailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2.8, 4.0, rTop + 0.8),
      new THREE.Vector3(-3.8, 0.0, rTop + 2.2),
      new THREE.Vector3(-5.8, -6.0, rTop + 2.8),
      new THREE.Vector3(-7.2, -13.0, rTop + 2.0),
      new THREE.Vector3(-6.2, -20.0, rTop + 1.2),
      new THREE.Vector3(-5.0, -26.0, rTop + 1.8),
    ]);
    const leftTailGeom = this.buildRibbonStripGeometry(leftTailCurve.getPoints(24), 6.4, 0.32, 3.4);
    const leftTail = new THREE.Mesh(leftTailGeom, ribbonMaterial);
    leftTail.name = "RibbonTail_Left";
    leftTail.position.set(0, 0, 0);
    leftTail.rotation.set(0.14, 0.10, -0.12);
    leftTail.userData.baseRot = leftTail.rotation.clone();
    ribbon.add(leftTail);

    // Right cascading tail (35 units long, asymmetric length for natural floral drape)
    const rightTailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(2.8, 3.6, rTop + 0.8),
      new THREE.Vector3(4.2, -1.0, rTop + 2.4),
      new THREE.Vector3(6.8, -8.0, rTop + 3.2),
      new THREE.Vector3(8.4, -16.0, rTop + 2.4),
      new THREE.Vector3(7.6, -24.0, rTop + 1.6),
      new THREE.Vector3(6.5, -31.0, rTop + 2.4),
    ]);
    const rightTailGeom = this.buildRibbonStripGeometry(rightTailCurve.getPoints(24), 6.4, -0.38, 3.8);
    const rightTail = new THREE.Mesh(rightTailGeom, ribbonMaterial);
    rightTail.name = "RibbonTail_Right";
    rightTail.position.set(0, 0, 0);
    rightTail.rotation.set(0.14, -0.10, 0.12);
    rightTail.userData.baseRot = rightTail.rotation.clone();
    ribbon.add(rightTail);

    this.ribbonTails = [leftTail, rightTail];

    ribbon.scale.setScalar(this.options.baseScale);
    return ribbon;
  }

  /**
   * Builds a curved ribbon strip BufferGeometry along a 3D path with transverse gutter curl and optional swallowtail notch.
   */
  private buildRibbonStripGeometry(
    points: THREE.Vector3[],
    width: number,
    twistAngle = 0,
    notchDepth = 0,
  ): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    const numLongitudinal = points.length;
    const numTransverse = 4;
    const vertices: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const up = new THREE.Vector3(0, 1, 0);

    const tangents: THREE.Vector3[] = [];
    for (let i = 0; i < numLongitudinal; i++) {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(numLongitudinal - 1, i + 1)];
      const t = new THREE.Vector3().subVectors(next, prev).normalize();
      if (t.lengthSq() < 1e-4) t.set(0, 1, 0);
      tangents.push(t);
    }

    for (let i = 0; i < numLongitudinal; i++) {
      const pt = points[i];
      const tangent = tangents[i];
      const progress = i / (numLongitudinal - 1);
      const currentTwist = twistAngle * progress;

      const norm = new THREE.Vector3().crossVectors(tangent, up).normalize();
      if (norm.lengthSq() < 1e-4) {
        norm.crossVectors(tangent, new THREE.Vector3(0, 0, 1)).normalize();
      }
      const binorm = new THREE.Vector3().crossVectors(tangent, norm).normalize();

      if (currentTwist !== 0) {
        const cosT = Math.cos(currentTwist);
        const sinT = Math.sin(currentTwist);
        const twistedNorm = norm.clone().multiplyScalar(cosT).add(binorm.clone().multiplyScalar(sinT));
        const twistedBinorm = binorm.clone().multiplyScalar(cosT).sub(norm.clone().multiplyScalar(sinT));
        norm.copy(twistedNorm);
        binorm.copy(twistedBinorm);
      }

      for (let j = 0; j <= numTransverse; j++) {
        const uFrac = j / numTransverse;
        const uOffset = (uFrac - 0.5) * width;
        const gutter = (0.25 - (uFrac - 0.5) * (uFrac - 0.5)) * 0.55;

        let longitudinalShift = 0;
        if (notchDepth > 0 && progress > 0.82) {
          const notchFactor = (progress - 0.82) / 0.18;
          const centerDistance = Math.abs(uFrac - 0.5) * 2.0;
          longitudinalShift = (1.0 - centerDistance) * notchDepth * notchFactor;
        }

        const vx = pt.x + binorm.x * uOffset + norm.x * gutter - tangent.x * longitudinalShift;
        const vy = pt.y + binorm.y * uOffset + norm.y * gutter - tangent.y * longitudinalShift;
        const vz = pt.z + binorm.z * uOffset + norm.z * gutter - tangent.z * longitudinalShift;

        vertices.push(vx, vy, vz);
        normals.push(norm.x, norm.y, norm.z);
        uvs.push(uFrac, progress);
      }
    }

    const vertsPerRow = numTransverse + 1;
    for (let i = 0; i < numLongitudinal - 1; i++) {
      for (let j = 0; j < numTransverse; j++) {
        const a = i * vertsPerRow + j;
        const b = (i + 1) * vertsPerRow + j;
        const c = (i + 1) * vertsPerRow + (j + 1);
        const d = i * vertsPerRow + (j + 1);

        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    return geom;
  }

  /**
   * Creates a tailored florist ribbon cuff wrapped around the stem gathering point.
   */
  private buildRibbonBandGeometry(
    rTop: number,
    rBottom: number,
    height = 13.5,
    radialSegs = 32,
    heightSegs = 16,
  ): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    const vertices: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const yMin = 1.25;

    for (let i = 0; i <= heightSegs; i++) {
      const v = i / heightSegs;
      const y = yMin + v * height;
      const baseR = rBottom + (rTop - rBottom) * v;

      let rimFlare = 0;
      if (v > 0.85) {
        rimFlare = 0.35 * Math.pow((v - 0.85) / 0.15, 2);
      } else if (v < 0.15) {
        rimFlare = 0.30 * Math.pow((0.15 - v) / 0.15, 2);
      }

      for (let j = 0; j <= radialSegs; j++) {
        const u = j / radialSegs;
        const theta = u * Math.PI * 2;

        const pleats = Math.cos(12 * theta) * 0.16;
        const spiralOverlap = Math.sin(2 * theta - v * Math.PI * 2.2) * 0.22;

        const r = baseR + rimFlare + pleats + spiralOverlap;
        const x = Math.sin(theta) * r;
        const z = Math.cos(theta) * r;

        vertices.push(x, y, z);
        normals.push(Math.sin(theta), 0, Math.cos(theta));
        uvs.push(u, v);
      }
    }

    const rowSize = radialSegs + 1;
    for (let i = 0; i < heightSegs; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = i * rowSize + j;
        const b = (i + 1) * rowSize + j;
        const c = (i + 1) * rowSize + (j + 1);
        const d = i * rowSize + (j + 1);

        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    return geom;
  }

  /**
   * Creates a cinched, pillowed florist bow knot with realistic gathering creases.
   */
  private buildRibbonKnotGeometry(
    width = 5.6,
    height = 7.6,
    depth = 4.8,
    nx = 14,
    ny = 16,
  ): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    const vertices: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= ny; i++) {
      const v = i / ny;
      const yRel = (v - 0.5) * height;
      const vFrac = Math.abs(v - 0.5) * 2;

      const curWidth = (width * 0.72) + (width * 0.28) * Math.pow(vFrac, 1.8);
      const folds = Math.sin(yRel * 2.2) * 0.45;

      for (let j = 0; j <= nx; j++) {
        const u = j / nx;
        const uNorm = (u - 0.5) * 2;
        const x = uNorm * (curWidth / 2);

        const bulge = Math.cos(uNorm * Math.PI * 0.5) * depth * (1 - 0.25 * vFrac);
        const z = Math.max(0, bulge + folds);

        vertices.push(x, yRel, z);
        normals.push(0, 0, 1);
        uvs.push(u, v);
      }
    }

    const rowSize = nx + 1;
    for (let i = 0; i < ny; i++) {
      for (let j = 0; j < nx; j++) {
        const a = i * rowSize + j;
        const b = (i + 1) * rowSize + j;
        const c = (i + 1) * rowSize + (j + 1);
        const d = i * rowSize + (j + 1);

        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    return geom;
  }

  /**
   * Smooth organic breathing, continuous central rotation, and subtle ambient sway on GPU matrices.
   * Zero CPU vertex recalculations per frame!
   */
  public update(timeSeconds: number, options?: BouquetSwayUpdateOptions): void {
    // 1. Root group sway (preserves backward compatibility for hand tracking & call overlay)
    if (this.options.enableSway && this.isBuilt) {
      // Continuous, slow, elegant rotation around central vertical axis (0.25 rad/s ~ 25s per revolution)
      const continuousRotY = timeSeconds * 0.25;
      const subtleSwayY = Math.sin(timeSeconds * 0.45) * 0.02;
      this.group.rotation.y = continuousRotY + subtleSwayY;

      // Subtle breathing sway on X and Z
      this.group.rotation.z = Math.sin(timeSeconds * 0.65) * 0.018;
      this.group.rotation.x = Math.sin(timeSeconds * 0.50) * 0.012;

      // Weightless hovering bob (+-1.5 units) centered around the holder's hand anchor
      this.group.position.y = this.basePosY + Math.sin(timeSeconds * 1.8) * 1.5;
    }

    // 2. Individual flower cantilever sway & secondary greenery/ribbon motion
    const doIndiv = (options?.enableIndividualSway ?? this.enableIndividualSway) && this.isBuilt;
    if (doIndiv) {
      this.wasIndividualSwayActive = true;
      const intensity = Math.max(0.0, Math.min(1.5, options?.swayIntensity ?? this.individualSwayIntensity));
      if (intensity > 0) {
        for (let i = 0; i < this.slots.length; i++) {
          const slot = this.slots[i];
          if (!slot.swayGroup) continue;

          // If a slot is actively being dragged with TransformControls in editor, freeze its swayGroup
          if (options?.pausedSlotIndex === slot.definition.index) {
            slot.swayGroup.rotation.set(0, 0, 0);
            continue;
          }

          const h = SLOT_HARMONICS[slot.definition.index] || DEFAULT_SLOT_HARMONIC;
          // Compound sinusoidal waves for natural, non-repeating wandering motion
          const wander = Math.sin(timeSeconds * 0.17 + h.phasePitch) * 0.25;
          const pitch = (Math.sin(timeSeconds * h.freqPitch + h.phasePitch) + wander) * h.ampPitch * intensity;
          const roll =
            (Math.sin(timeSeconds * h.freqRoll + h.phaseRoll) +
              Math.cos(timeSeconds * 0.23 + h.phaseRoll) * 0.2) *
            h.ampRoll *
            intensity;
          const yaw = Math.sin(timeSeconds * h.freqYaw + h.phaseYaw) * h.ampYaw * intensity;

          slot.swayGroup.rotation.set(pitch, yaw, roll);
        }

        // Secondary motion: foliage collar eucalyptus leaves flutter
        const doSecondary = options?.enableSecondaryMotion ?? true;
        if (doSecondary) {
          this.wasSecondaryMotionActive = true;
          for (let i = 0; i < this.collarLeaves.length; i++) {
            const item = this.collarLeaves[i];
            const flutter = Math.sin(timeSeconds * 1.15 + i * 0.72) * 0.038 * intensity;
            item.mesh.rotation.z = item.baseRot.z + flutter;
            item.mesh.rotation.x = item.baseRot.x + flutter * 0.5;
          }

          // Secondary motion: baby's breath filler sprigs
          if (this.fillerGroup) {
            this.fillerGroup.rotation.y = Math.sin(timeSeconds * 0.45) * 0.016 * intensity;
            this.fillerGroup.position.y = Math.sin(timeSeconds * 0.95) * 1.4 * intensity;
          }

          // Secondary motion: satin ribbon tails gentle pendulum lag
          for (let i = 0; i < this.ribbonTails.length; i++) {
            const tail = this.ribbonTails[i];
            const base = tail.userData.baseRot as THREE.Euler;
            if (base) {
              const swingZ = Math.sin(timeSeconds * 0.85 + i * 0.35) * 0.055 * intensity;
              const swingX = Math.cos(timeSeconds * 0.65 + i * 0.25) * 0.030 * intensity;
              tail.rotation.z = base.z + swingZ;
              tail.rotation.x = base.x + swingX;
            }
          }
        } else if (this.wasSecondaryMotionActive) {
          this.wasSecondaryMotionActive = false;
          this.resetSecondaryMotion();
        }
      }
    } else if (this.wasIndividualSwayActive) {
      this.wasIndividualSwayActive = false;
      this.resetIndividualSway();
    }
  }

  /**
   * Toggles individual flower cantilever sway on/off with optional intensity scaling.
   */
  public setIndividualSwayEnabled(enabled: boolean, intensity = 1.0): void {
    this.enableIndividualSway = enabled;
    this.individualSwayIntensity = Math.max(0.0, Math.min(1.5, intensity));
    if (!enabled && this.isBuilt) {
      this.resetIndividualSway();
    }
  }

  /**
   * Resets secondary motion elements (leaves, filler, ribbon) to their resting transforms.
   */
  public resetSecondaryMotion(): void {
    this.wasSecondaryMotionActive = false;
    for (const item of this.collarLeaves) {
      item.mesh.rotation.copy(item.baseRot);
    }
    for (const tail of this.ribbonTails) {
      if (tail.userData.baseRot) {
        tail.rotation.copy(tail.userData.baseRot);
      }
    }
    if (this.fillerGroup) {
      this.fillerGroup.rotation.set(0, 0, 0);
      this.fillerGroup.position.set(0, 0, 0);
    }
  }

  /**
   * Resets all individual flower and secondary motion groups back to their base resting positions.
   */
  public resetIndividualSway(): void {
    this.wasIndividualSwayActive = false;
    for (const slot of this.slots) {
      if (slot.swayGroup) {
        slot.swayGroup.rotation.set(0, 0, 0);
      }
    }
    this.resetSecondaryMotion();
  }

  /**
   * Returns count of real contributions tracked.
   */
  public getRealContributionCount(): number {
    return this.currentContributionsCount;
  }

  /**
   * Returns count of visible blooms (6 intentional blooms).
   */
  public getBloomCount(): number {
    return this.isBuilt ? (this.slots.length || BOUQUET_BLOOM_SLOTS.length) : 0;
  }

  /**
   * Returns all 3D bloom slots.
   */
  public getAllSlots(): readonly BouquetBloomSlot[] {
    return this.isBuilt ? BOUQUET_BLOOM_SLOTS : [];
  }

  /**
   * Returns all instantiated slot objects for direct inspection and selection.
   */
  public getSlots(): readonly InstantiatedSlot[] {
    return this.slots;
  }

  /**
   * Updates an individual slot transform in-place without rebuilding the scene.
   * Keeps the stem base anchored at the ribbon tie.
   */
  public updateSlotTransform(
    index: number,
    updates: {
      position?: THREE.Vector3;
      rotation?: THREE.Euler;
      relativeScale?: number;
      stemLengthFactor?: number;
    },
  ): void {
    const slot = this.slots[index];
    if (!slot) return;

    const flowerType = slot.flowerType;
    const calib = FLOWER_CALIBRATIONS[flowerType] || FLOWER_CALIBRATIONS.lily;
    const spProfile = SPECIES_PROFILES[flowerType] || SPECIES_PROFILES.rose;

    const def = slot.definition as {
      position: THREE.Vector3;
      rotation: THREE.Euler;
      relativeScale: number;
      stemBase: THREE.Vector3;
      stemLengthFactor: number;
    };

    if (updates.position) {
      def.position.copy(updates.position);

      // Re-aim stem from stemBase towards new bloom position and calibrate reach factor
      const stemVec = updates.position.clone().sub(def.stemBase);
      const dist = stemVec.length();

      if (!updates.rotation) {
        const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
        const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
        def.rotation.x = pitchX;
        def.rotation.z = rollZ;
        slot.slotGroup.rotation.copy(def.rotation);
      }

      if (updates.stemLengthFactor === undefined) {
        def.stemLengthFactor = +(dist / 140).toFixed(3);
      }

      if (slot.bloomHitProxy) {
        slot.bloomHitProxy.position.copy(updates.position);
        slot.bloomHitProxy.position.y += spProfile.heightOffset;
      }
    }

    if (updates.rotation) {
      def.rotation.copy(updates.rotation);
      slot.slotGroup.rotation.copy(updates.rotation);
      if (slot.bloomHitProxy) {
        slot.bloomHitProxy.rotation.copy(updates.rotation);
      }
    }

    if (updates.relativeScale !== undefined) {
      def.relativeScale = updates.relativeScale;
      if (slot.bloomHitProxy) {
        slot.bloomHitProxy.scale.setScalar(updates.relativeScale);
      }
    }

    if (updates.stemLengthFactor !== undefined) {
      def.stemLengthFactor = updates.stemLengthFactor;
    }

    // Recalculate model and pivot transforms
    const effectiveScale = calib.scale * def.relativeScale * this.options.baseScale;
    const lengthFactor = def.stemLengthFactor ?? 1.0;
    const stemYScale = effectiveScale * lengthFactor;

    slot.model.group.scale.set(effectiveScale, stemYScale, effectiveScale);
    slot.pivotGroup.position.set(
      -calib.pivotX * effectiveScale,
      (-calib.pivotY + spProfile.heightOffset) * stemYScale,
      -calib.pivotZ * effectiveScale,
    );

    // Keep stem base anchored in ribbon tie
    slot.slotGroup.position.copy(def.stemBase);
  }

  /**
   * Sets visibility of an individual flower slot's bloom model.
   * Keeps stems, gathered stem bundle, ribbon tie, and greenery collar fully visible.
   */
  public setSlotVisibility(index: number, visible: boolean): void {
    const slot = this.slots[index];
    if (slot) {
      slot.model.group.visible = visible;
    }
  }

  /**
   * Applies one of the three visibility modes to all flower blooms in the arrangement:
   * 1. 'all': All six flower heads visible.
   * 2. 'selected': Only the currently selected flower head visible.
   * 3. 'selected_and_neighbors': Show selected bloom and its 2 closest neighbouring blooms.
   *
   * Stems, gathered stem bundle, ribbon and greenery stay visible in every mode.
   * Hidden blooms retain all transforms, scales, rotations and participate in collision detection.
   */
  public applyFlowerVisibilityMode(
    mode: "all" | "selected" | "selected_and_neighbors",
    selectedSlotIndex: number | null,
  ): void {
    if (mode === "all" || selectedSlotIndex === null) {
      for (const slot of this.slots) {
        slot.model.group.visible = true;
      }
      return;
    }

    if (mode === "selected") {
      for (let i = 0; i < this.slots.length; i++) {
        this.slots[i].model.group.visible = i === selectedSlotIndex;
      }
      return;
    }

    if (mode === "selected_and_neighbors") {
      const selectedSlot = this.slots[selectedSlotIndex];
      if (!selectedSlot) return;

      const selPos = selectedSlot.definition.position;
      const distances = this.slots.map((s, idx) => ({
        index: idx,
        distance: idx === selectedSlotIndex ? 0 : s.definition.position.distanceTo(selPos),
      }));

      // Sort by distance ascending: 0 is selected bloom, 1 and 2 are closest neighbours
      distances.sort((a, b) => a.distance - b.distance);
      const visibleSet = new Set(distances.slice(0, 3).map((d) => d.index));

      for (let i = 0; i < this.slots.length; i++) {
        this.slots[i].model.group.visible = visibleSet.has(i);
      }
    }
  }

  /**
   * Clears child meshes and disposes their models and geometries cleanly.
   */
  private clearScene(): void {
    this.isBuilt = false;
    for (const slot of this.slots) {
      slot.model.dispose();
    }
    this.slots = [];

    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (obj.material instanceof THREE.Material) {
            obj.material.dispose();
          }
        } else if (obj instanceof THREE.Points) {
          obj.geometry.dispose();
          if (obj.material instanceof THREE.Material) {
            obj.material.dispose();
          }
        }
      });
    }

    this.stemBundleGroup = null;
    this.fillerGroup = null;
    this.collarGroup = null;
    this.ribbonGroup = null;
    this.collarLeaves = [];
    this.ribbonTails = [];
    this.wasIndividualSwayActive = false;
    this.wasSecondaryMotionActive = false;
    this.currentSlotsOverride = undefined;
  }

  /**
   * Disposes all Three.js resources and models.
   */
  public dispose(): void {
    this.clearScene();
    this.isBuilt = false;
    this.activeComposition = null;
    this.forcedCompositionConfig = null;
    this.forcedCompositionId = null;
    this.clearTransientState();
  }
}

// ============================================================================
// Backwards Compatibility Definitions (Supports Legacy Tests & Handshake)
// ============================================================================

export interface BouquetSlotConfig {
  id?: string;
  type: FlowerType;
  position?: THREE.Vector3 | [number, number, number];
  rotation?: THREE.Euler | [number, number, number];
  scale?: number;
  timeOffset?: number;
  bloomProgress?: number;
}

export interface BouquetItem {
  id: string;
  type: FlowerType;
  model: unknown;
  timeOffset: number;
}

export class BouquetGroup {
  readonly group: THREE.Group;
  constructor() {
    this.group = new THREE.Group();
  }
  addFlower(): BouquetItem {
    return { id: "legacy", type: "rose", model: null, timeOffset: 0 };
  }
  removeFlower(): boolean {
    return true;
  }
  getAll(): BouquetItem[] {
    return [];
  }
  update(): void {}
  dispose(): void {}
}

export interface FlowerTypeConfig {
  scale: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
}

export const FLOWER_NORMALIZATION: Record<FlowerType, FlowerTypeConfig> = {
  lily: { scale: 0.58, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
  rose: { scale: 1.15, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
  daisy: { scale: 0.95, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
  tulip: { scale: 0.98, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
};

export function createDeterministicRng(seed: number): () => number {
  let s = (seed & 0xffffffff) >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BouquetSlotTransform {
  position: THREE.Vector3;
  rotation: THREE.Euler;
  scale: number;
  radius: number;
  outwardTilt: number;
}

export function calculateBouquetSlotTransform(
  order: number,
  slotSeed = 42,
  totalCount = 6,
  baseScale = 0.36,
): BouquetSlotTransform {
  void slotSeed;
  void totalCount;
  const slotIdx = Math.min(order, BOUQUET_BLOOM_SLOTS.length - 1);
  const def = BOUQUET_BLOOM_SLOTS[slotIdx];
  const radius = Math.hypot(def.position.x, def.position.z);
  const outwardTilt = Math.hypot(def.rotation.x, def.rotation.z);

  return {
    position: def.position.clone(),
    rotation: def.rotation.clone(),
    scale: def.relativeScale * baseScale,
    radius,
    outwardTilt,
  };
}
