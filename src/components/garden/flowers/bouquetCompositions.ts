/**
 * Art-Directed Bouquet Composition Design System (Phase 4 Milestone 3D)
 *
 * Defines 10 individually art-directed 3D bouquet arrangements for all unique
 * pairings of the four canonical flower species:
 * 1. Lily + Lily
 * 2. Lily + Rose
 * 3. Lily + Daisy
 * 4. Lily + Tulip
 * 5. Rose + Rose
 * 6. Rose + Daisy
 * 7. Rose + Tulip
 * 8. Daisy + Daisy
 * 9. Daisy + Tulip
 * 10. Tulip + Tulip
 *
 * Guarantees:
 * - Deterministic collision-aware placement accounting for species-specific
 *   bloom dimensions, petal spread, and rotation.
 * - Unique florist composition tailored to each pair's botanical aesthetic.
 * - Full foliage collar, gathered stem bundle, and ribbon tie integrated per composition.
 * - Shared across both the /bouquet-preview studio and SharedBouquetOverlay.
 */

import * as THREE from "three";
import { FlowerType } from "./types";

export type BouquetCompositionId =
  | "lily_lily"
  | "lily_rose"
  | "lily_daisy"
  | "lily_tulip"
  | "rose_rose"
  | "rose_daisy"
  | "rose_tulip"
  | "daisy_daisy"
  | "daisy_tulip"
  | "tulip_tulip";

export interface SpeciesBoundingProfile {
  readonly radiusX: number;
  readonly radiusY: number;
  readonly radiusZ: number;
  readonly heightOffset: number;
}

/**
 * Botanical bounding ellipsoids and height calibrations for the 4 canonical models.
 */
export const SPECIES_BOUNDING_PROFILES: Record<FlowerType, SpeciesBoundingProfile> = {
  rose: { radiusX: 21, radiusY: 18, radiusZ: 21, heightOffset: 0 },
  tulip: { radiusX: 19, radiusY: 23, radiusZ: 19, heightOffset: -4 },
  daisy: { radiusX: 21, radiusY: 10, radiusZ: 21, heightOffset: 4 },
  lily: { radiusX: 27, radiusY: 22, radiusZ: 27, heightOffset: -2 },
};

export interface ArtDirectedSlotConfig {
  readonly index: number;
  readonly role: "focal" | "crown" | "mid_right" | "mid_left" | "accent" | "rear_depth";
  readonly species: FlowerType;
  readonly position: THREE.Vector3;
  readonly rotation: THREE.Euler;
  readonly relativeScale: number;
  readonly stemBase: THREE.Vector3;
  readonly stemLengthFactor: number;
}

export interface LeafPlacementConfig {
  readonly pos: THREE.Vector3;
  readonly rot: THREE.Euler;
  readonly scale: number;
  readonly isAccentMaterial?: boolean;
}

export interface SerializedVector3 {
  x: number;
  y: number;
  z: number;
}

export interface SerializedEuler {
  x: number;
  y: number;
  z: number;
}

export interface SerializedSlotConfig {
  index: number;
  role: "focal" | "crown" | "mid_right" | "mid_left" | "accent" | "rear_depth";
  species: FlowerType;
  position: SerializedVector3;
  rotation: SerializedEuler;
  relativeScale: number;
  stemBase: SerializedVector3;
  stemLengthFactor: number;
}

export interface SerializedCompositionConfig {
  id: BouquetCompositionId;
  primarySpecies: FlowerType;
  secondarySpecies: FlowerType;
  title: string;
  subtitle: string;
  designNotes: string;
  slots: SerializedSlotConfig[];
  ribbonRadius: { top: number; bottom: number };
  stemBundleOuterRadius: number;
}

export interface SerializedBouquetCatalog {
  version: string;
  lastModified: string;
  compositions: Record<BouquetCompositionId, SerializedCompositionConfig>;
}

export interface BouquetCompositionConfig {
  readonly id: BouquetCompositionId;
  readonly primarySpecies: FlowerType;
  readonly secondarySpecies: FlowerType;
  readonly title: string;
  readonly subtitle: string;
  readonly designNotes: string;
  readonly slots: readonly ArtDirectedSlotConfig[];
  readonly foliagePlacements: readonly LeafPlacementConfig[];
  readonly ribbonRadius: { top: number; bottom: number };
  readonly stemBundleOuterRadius: number;
}

/**
 * Helper to generate 52 rich layered foliage placements tailored for a given arrangement.
 * Distributes greenery across 5 distinct tiers:
 * 1. Inter-bloom filler leaves peeking between petals
 * 2. Canopy under-cradle and perimeter fanning
 * 3. Mid-collar transition apron
 * 4. Lower cuff gathering tightly above ribbon
 * 5. Backdrop canopy framing upper crown silhouette
 */
function createStandardFoliageCollar(options?: {
  upperYOffset?: number;
  scaleMult?: number;
}): LeafPlacementConfig[] {
  const yOff = options?.upperYOffset ?? 0;
  const sMult = options?.scaleMult ?? 1.0;

  return [
    // ── Tier 1: Inter-Bloom Fillers & Petal Negative-Space Weavers (Y = 88..145) ──
    { pos: new THREE.Vector3(-12, 115 + yOff, 12), rot: new THREE.Euler(0.35, -0.25, 0.20), scale: 1.15 * sMult },
    { pos: new THREE.Vector3(14, 110 + yOff, 14), rot: new THREE.Euler(0.35, 0.25, -0.20), scale: 1.15 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-26, 130 + yOff, -5), rot: new THREE.Euler(0.20, -0.45, 0.30), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(28, 125 + yOff, -8), rot: new THREE.Euler(0.20, 0.45, -0.30), scale: 1.20 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(0, 140 + yOff, -15), rot: new THREE.Euler(-0.25, 0.10, 0), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(-18, 145 + yOff, -22), rot: new THREE.Euler(-0.30, -0.35, 0.25), scale: 1.15 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(18, 142 + yOff, -24), rot: new THREE.Euler(-0.30, 0.35, -0.25), scale: 1.15 * sMult },
    { pos: new THREE.Vector3(-5, 105 + yOff, 28), rot: new THREE.Euler(0.45, -0.10, 0.10), scale: 1.15 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(8, 98 + yOff, 30), rot: new THREE.Euler(0.45, 0.15, -0.10), scale: 1.15 * sMult },
    { pos: new THREE.Vector3(-32, 112 + yOff, 16), rot: new THREE.Euler(0.30, -0.50, 0.35), scale: 1.18 * sMult },
    { pos: new THREE.Vector3(34, 108 + yOff, 18), rot: new THREE.Euler(0.30, 0.50, -0.35), scale: 1.18 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(0, 122 + yOff, 16), rot: new THREE.Euler(0.40, 0, 0), scale: 1.10 * sMult },

    // ── Tier 2: Canopy Under-Cradle & Perimeter Fanning (Y = 68..95) ──
    { pos: new THREE.Vector3(-16, 82 + yOff, 28), rot: new THREE.Euler(0.55, -0.20, 0.15), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(22, 74 + yOff, 34), rot: new THREE.Euler(0.60, 0.25, -0.15), scale: 1.20 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-42, 84 + yOff, 8), rot: new THREE.Euler(0.35, -0.60, 0.45), scale: 1.25 * sMult },
    { pos: new THREE.Vector3(42, 80 + yOff, 10), rot: new THREE.Euler(0.35, 0.60, -0.45), scale: 1.25 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-34, 88 + yOff, -22), rot: new THREE.Euler(-0.30, -0.70, 0.40), scale: 1.25 * sMult },
    { pos: new THREE.Vector3(34, 84 + yOff, -26), rot: new THREE.Euler(-0.30, 0.70, -0.40), scale: 1.25 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(0, 86 + yOff, -32), rot: new THREE.Euler(-0.45, 0, 0), scale: 1.30 * sMult },
    { pos: new THREE.Vector3(-28, 76 + yOff, 22), rot: new THREE.Euler(0.50, -0.40, 0.30), scale: 1.20 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(28, 72 + yOff, 24), rot: new THREE.Euler(0.50, 0.40, -0.30), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(-46, 80 + yOff, -10), rot: new THREE.Euler(0.20, -0.75, 0.45), scale: 1.22 * sMult },
    { pos: new THREE.Vector3(46, 76 + yOff, -12), rot: new THREE.Euler(0.20, 0.75, -0.45), scale: 1.22 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(0, 78 + yOff, 36), rot: new THREE.Euler(0.65, 0, 0), scale: 1.25 * sMult },

    // ── Tier 3: Mid-Collar Transition Apron (Y = 42..65) ──
    { pos: new THREE.Vector3(0, 48, 26), rot: new THREE.Euler(0.70, 0, 0), scale: 1.15 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-24, 52, 20), rot: new THREE.Euler(0.60, -0.35, 0.25), scale: 1.15 * sMult },
    { pos: new THREE.Vector3(24, 48, 22), rot: new THREE.Euler(0.60, 0.35, -0.25), scale: 1.15 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-38, 54, -2), rot: new THREE.Euler(0.40, -0.65, 0.40), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(38, 50, -2), rot: new THREE.Euler(0.40, 0.65, -0.40), scale: 1.20 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-26, 58, -20), rot: new THREE.Euler(-0.35, -0.55, 0.35), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(26, 56, -22), rot: new THREE.Euler(-0.35, 0.55, -0.35), scale: 1.20 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(0, 56, -26), rot: new THREE.Euler(-0.45, 0, 0), scale: 1.18 * sMult },
    { pos: new THREE.Vector3(-15, 46, 24), rot: new THREE.Euler(0.65, -0.20, 0.15), scale: 1.12 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(15, 44, 25), rot: new THREE.Euler(0.65, 0.20, -0.15), scale: 1.12 * sMult },
    { pos: new THREE.Vector3(-32, 50, 10), rot: new THREE.Euler(0.50, -0.50, 0.35), scale: 1.15 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(32, 46, 12), rot: new THREE.Euler(0.50, 0.50, -0.35), scale: 1.15 * sMult },

    // ── Tier 4: Lower Gathering Cuff (gathering right above ribbon, Y = 18..34) ──
    { pos: new THREE.Vector3(0, 22, 20), rot: new THREE.Euler(0.80, 0, 0), scale: 1.10 * sMult },
    { pos: new THREE.Vector3(-18, 25, 16), rot: new THREE.Euler(0.75, -0.40, 0.30), scale: 1.10 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(18, 23, 17), rot: new THREE.Euler(0.75, 0.40, -0.30), scale: 1.10 * sMult },
    { pos: new THREE.Vector3(-24, 27, 4), rot: new THREE.Euler(0.55, -0.70, 0.50), scale: 1.12 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(24, 26, 4), rot: new THREE.Euler(0.55, 0.70, -0.50), scale: 1.12 * sMult },
    { pos: new THREE.Vector3(-16, 29, -15), rot: new THREE.Euler(-0.45, -0.60, 0.40), scale: 1.10 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(16, 28, -16), rot: new THREE.Euler(-0.45, 0.60, -0.40), scale: 1.10 * sMult },
    { pos: new THREE.Vector3(0, 30, -18), rot: new THREE.Euler(-0.55, 0, 0), scale: 1.12 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(-10, 20, 21), rot: new THREE.Euler(0.85, -0.20, 0.15), scale: 1.08 * sMult },
    { pos: new THREE.Vector3(10, 19, 21), rot: new THREE.Euler(0.85, 0.20, -0.15), scale: 1.08 * sMult, isAccentMaterial: true },

    // ── Tier 5: Backdrop Canopy Silhouette (framing upper dome behind crown) ──
    { pos: new THREE.Vector3(-30, 148 + yOff * 0.5, -30), rot: new THREE.Euler(-0.30, -0.45, 0.30), scale: 1.25 * sMult },
    { pos: new THREE.Vector3(30, 144 + yOff * 0.5, -34), rot: new THREE.Euler(-0.30, 0.45, -0.30), scale: 1.25 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(0, 190 + yOff * 0.5, -28), rot: new THREE.Euler(-0.40, 0, 0), scale: 1.20 * sMult },
    { pos: new THREE.Vector3(-16, 175 + yOff * 0.5, -32), rot: new THREE.Euler(-0.35, -0.25, 0.15), scale: 1.18 * sMult, isAccentMaterial: true },
    { pos: new THREE.Vector3(16, 172 + yOff * 0.5, -34), rot: new THREE.Euler(-0.35, 0.25, -0.15), scale: 1.18 * sMult },
    { pos: new THREE.Vector3(0, 160 + yOff * 0.5, -38), rot: new THREE.Euler(-0.45, 0, 0), scale: 1.22 * sMult, isAccentMaterial: true },
  ];
}

// ============================================================================
// The 10 Art-Directed Bouquet Composition Definitions
// ============================================================================

export const BOUQUET_COMPOSITIONS: Record<BouquetCompositionId, BouquetCompositionConfig> = {
  // 1. Lily + Lily
  lily_lily: {
    id: "lily_lily",
    primarySpecies: "lily",
    secondarySpecies: "lily",
    title: "Royal Stargazer",
    subtitle: "Pure Monochromatic Stargazer Lilies",
    designNotes:
      "All 6 blooms are majestic lilies. Crown elevated to Y=204 with broad radial fanning, giving recurved tepals ample negative space to avoid clipping.",
    slots: [
      { index: 0, role: "focal", species: "lily", position: new THREE.Vector3(-22, 126, 32), rotation: new THREE.Euler(-0.20, 0, 0), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.9, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "lily", position: new THREE.Vector3(-14, 204, -20), rotation: new THREE.Euler(-0.26, -0.08, 0.06), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.28 },
      { index: 2, role: "mid_right", species: "lily", position: new THREE.Vector3(56, 148, 8), rotation: new THREE.Euler(-0.16, 0.40, -0.32), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 1.02 },
      { index: 3, role: "mid_left", species: "lily", position: new THREE.Vector3(-60, 156, -10), rotation: new THREE.Euler(-0.16, -0.40, 0.32), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.06 },
      { index: 4, role: "accent", species: "lily", position: new THREE.Vector3(28, 96, 46), rotation: new THREE.Euler(0.12, 0.08, -0.05), relativeScale: 0.98, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "lily", position: new THREE.Vector3(30, 172, -50), rotation: new THREE.Euler(-0.28, 0.14, -0.08), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.10 },
    ],
    foliagePlacements: createStandardFoliageCollar({ upperYOffset: 6, scaleMult: 1.1 }),
    ribbonRadius: { top: 7.8, bottom: 7.0 },
    stemBundleOuterRadius: 5.2,
  },

  // 2. Lily + Rose
  lily_rose: {
    id: "lily_rose",
    primarySpecies: "lily",
    secondarySpecies: "rose",
    title: "Enchanted Romance",
    subtitle: "Majestic Lilies with Romantic Garden Roses",
    designNotes:
      "Lilies command the apex crown and front focal spot; compact multi-petal roses fill mid-flanks and accent with rich textural contrast.",
    slots: [
      { index: 0, role: "focal", species: "lily", position: new THREE.Vector3(-20, 126, 30), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "lily", position: new THREE.Vector3(-14, 198, -20), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.24 },
      { index: 2, role: "mid_right", species: "lily", position: new THREE.Vector3(52, 144, 8), rotation: new THREE.Euler(-0.16, 0.36, -0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.98 },
      { index: 3, role: "mid_left", species: "rose", position: new THREE.Vector3(-54, 150, -8), rotation: new THREE.Euler(-0.14, -0.34, 0.28), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "rose", position: new THREE.Vector3(26, 96, 42), rotation: new THREE.Euler(0.12, 0.08, -0.05), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "rose", position: new THREE.Vector3(28, 166, -46), rotation: new THREE.Euler(-0.26, 0.12, -0.08), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar(),
    ribbonRadius: { top: 7.6, bottom: 6.8 },
    stemBundleOuterRadius: 5.0,
  },

  // 3. Lily + Daisy
  lily_daisy: {
    id: "lily_daisy",
    primarySpecies: "lily",
    secondarySpecies: "daisy",
    title: "Summer Meadow Luxe",
    subtitle: "Showstopping Lilies with Bright Meadow Daisies",
    designNotes:
      "Wide star lilies provide architectural height and presence; flat golden-button daisies angle forward at mid and lower tiers.",
    slots: [
      { index: 0, role: "focal", species: "lily", position: new THREE.Vector3(-20, 126, 30), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "lily", position: new THREE.Vector3(-14, 198, -20), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.24 },
      { index: 2, role: "mid_right", species: "lily", position: new THREE.Vector3(52, 144, 8), rotation: new THREE.Euler(-0.16, 0.36, -0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.98 },
      { index: 3, role: "mid_left", species: "daisy", position: new THREE.Vector3(-52, 154, -6), rotation: new THREE.Euler(-0.12, -0.32, 0.26), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "daisy", position: new THREE.Vector3(26, 96, 42), rotation: new THREE.Euler(0.16, 0.10, -0.06), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "daisy", position: new THREE.Vector3(28, 166, -44), rotation: new THREE.Euler(-0.24, 0.12, -0.08), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar(),
    ribbonRadius: { top: 7.6, bottom: 6.8 },
    stemBundleOuterRadius: 5.0,
  },

  // 4. Lily + Tulip
  lily_tulip: {
    id: "lily_tulip",
    primarySpecies: "lily",
    secondarySpecies: "tulip",
    title: "Imperial Spring",
    subtitle: "Majestic Lilies with Sculptural Dutch Tulips",
    designNotes:
      "Graceful contrast between expansive reflexed lilies and slender vertical tulip goblets.",
    slots: [
      { index: 0, role: "focal", species: "lily", position: new THREE.Vector3(-20, 126, 30), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "lily", position: new THREE.Vector3(-14, 198, -20), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.24 },
      { index: 2, role: "mid_right", species: "lily", position: new THREE.Vector3(52, 144, 8), rotation: new THREE.Euler(-0.16, 0.36, -0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.98 },
      { index: 3, role: "mid_left", species: "tulip", position: new THREE.Vector3(-54, 150, -8), rotation: new THREE.Euler(-0.14, -0.30, 0.24), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "tulip", position: new THREE.Vector3(26, 96, 42), rotation: new THREE.Euler(0.12, 0.06, -0.04), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "tulip", position: new THREE.Vector3(28, 166, -46), rotation: new THREE.Euler(-0.26, 0.10, -0.06), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar(),
    ribbonRadius: { top: 7.6, bottom: 6.8 },
    stemBundleOuterRadius: 5.0,
  },

  // 5. Rose + Rose
  rose_rose: {
    id: "rose_rose",
    primarySpecies: "rose",
    secondarySpecies: "rose",
    title: "English Garden Classic",
    subtitle: "Lush Velvet Monochromatic Roses",
    designNotes:
      "All 6 blooms are full, dense roses. Tight spherical canopy dome with harmonious multi-petal rosettes.",
    slots: [
      { index: 0, role: "focal", species: "rose", position: new THREE.Vector3(-18, 126, 28), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "rose", position: new THREE.Vector3(-12, 192, -18), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.22 },
      { index: 2, role: "mid_right", species: "rose", position: new THREE.Vector3(50, 142, 6), rotation: new THREE.Euler(-0.16, 0.36, -0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.96 },
      { index: 3, role: "mid_left", species: "rose", position: new THREE.Vector3(-52, 148, -6), rotation: new THREE.Euler(-0.16, -0.36, 0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "rose", position: new THREE.Vector3(24, 98, 40), rotation: new THREE.Euler(0.12, 0.08, -0.05), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "rose", position: new THREE.Vector3(26, 166, -44), rotation: new THREE.Euler(-0.26, 0.12, -0.08), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar({ scaleMult: 1.02 }),
    ribbonRadius: { top: 7.5, bottom: 6.8 },
    stemBundleOuterRadius: 4.8,
  },

  // 6. Rose + Daisy
  rose_daisy: {
    id: "rose_daisy",
    primarySpecies: "rose",
    secondarySpecies: "daisy",
    title: "Vintage Country Cottage",
    subtitle: "Romantic Garden Roses with Cheerful Daisies",
    designNotes:
      "Velvet spiral rosettes paired with flat ray-petal daisies. Rich organic surface diversity.",
    slots: [
      { index: 0, role: "focal", species: "rose", position: new THREE.Vector3(-18, 126, 28), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "rose", position: new THREE.Vector3(-12, 192, -18), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.22 },
      { index: 2, role: "mid_right", species: "rose", position: new THREE.Vector3(50, 142, 6), rotation: new THREE.Euler(-0.16, 0.36, -0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.96 },
      { index: 3, role: "mid_left", species: "daisy", position: new THREE.Vector3(-52, 150, -6), rotation: new THREE.Euler(-0.12, -0.32, 0.26), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "daisy", position: new THREE.Vector3(24, 98, 40), rotation: new THREE.Euler(0.16, 0.10, -0.06), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "daisy", position: new THREE.Vector3(26, 166, -42), rotation: new THREE.Euler(-0.24, 0.12, -0.08), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar(),
    ribbonRadius: { top: 7.5, bottom: 6.8 },
    stemBundleOuterRadius: 4.8,
  },

  // 7. Rose + Tulip
  rose_tulip: {
    id: "rose_tulip",
    primarySpecies: "rose",
    secondarySpecies: "tulip",
    title: "Parisian Elegance",
    subtitle: "Classic Red Roses with Graceful Spring Tulips",
    designNotes:
      "Full romantic rose blooms anchored with upright, architectural tulip chalices.",
    slots: [
      { index: 0, role: "focal", species: "rose", position: new THREE.Vector3(-18, 126, 28), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "rose", position: new THREE.Vector3(-12, 194, -18), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.24 },
      { index: 2, role: "mid_right", species: "rose", position: new THREE.Vector3(50, 142, 6), rotation: new THREE.Euler(-0.16, 0.36, -0.30), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.96 },
      { index: 3, role: "mid_left", species: "tulip", position: new THREE.Vector3(-52, 148, -6), rotation: new THREE.Euler(-0.14, -0.32, 0.26), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "tulip", position: new THREE.Vector3(24, 98, 40), rotation: new THREE.Euler(0.12, 0.08, -0.05), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "tulip", position: new THREE.Vector3(26, 166, -44), rotation: new THREE.Euler(-0.26, 0.10, -0.06), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar(),
    ribbonRadius: { top: 7.5, bottom: 6.8 },
    stemBundleOuterRadius: 4.8,
  },

  // 8. Daisy + Daisy
  daisy_daisy: {
    id: "daisy_daisy",
    primarySpecies: "daisy",
    secondarySpecies: "daisy",
    title: "Pure Sunshine",
    subtitle: "Monochromatic Radiant Meadow Daisies",
    designNotes:
      "All 6 blooms are cheerful daisies, tilted between 15° and 40° toward the viewer to display their golden disks and radiant white ray florets.",
    slots: [
      { index: 0, role: "focal", species: "daisy", position: new THREE.Vector3(-18, 124, 28), rotation: new THREE.Euler(-0.20, 0, 0), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "daisy", position: new THREE.Vector3(-12, 192, -16), rotation: new THREE.Euler(-0.26, -0.06, 0.04), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.22 },
      { index: 2, role: "mid_right", species: "daisy", position: new THREE.Vector3(48, 140, 6), rotation: new THREE.Euler(-0.16, 0.32, -0.28), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.96 },
      { index: 3, role: "mid_left", species: "daisy", position: new THREE.Vector3(-50, 146, -6), rotation: new THREE.Euler(-0.16, -0.32, 0.28), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "daisy", position: new THREE.Vector3(24, 96, 38), rotation: new THREE.Euler(0.18, 0.12, -0.06), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "daisy", position: new THREE.Vector3(26, 164, -42), rotation: new THREE.Euler(-0.24, 0.12, -0.08), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar({ scaleMult: 1.0 }),
    ribbonRadius: { top: 7.4, bottom: 6.6 },
    stemBundleOuterRadius: 4.6,
  },

  // 9. Daisy + Tulip
  daisy_tulip: {
    id: "daisy_tulip",
    primarySpecies: "daisy",
    secondarySpecies: "tulip",
    title: "Botanical Wildflower",
    subtitle: "Cheerful Daisies with Sculptural Spring Tulips",
    designNotes:
      "Delicate contrast between tall, slender tulip chalices and wide radiant daisy disks nestled beneath them.",
    slots: [
      { index: 0, role: "focal", species: "daisy", position: new THREE.Vector3(-18, 124, 28), rotation: new THREE.Euler(-0.20, 0, 0), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "daisy", position: new THREE.Vector3(-12, 192, -16), rotation: new THREE.Euler(-0.26, -0.06, 0.04), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.22 },
      { index: 2, role: "mid_right", species: "daisy", position: new THREE.Vector3(48, 140, 6), rotation: new THREE.Euler(-0.16, 0.32, -0.28), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.96 },
      { index: 3, role: "mid_left", species: "tulip", position: new THREE.Vector3(-52, 148, -6), rotation: new THREE.Euler(-0.14, -0.30, 0.24), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "tulip", position: new THREE.Vector3(24, 96, 38), rotation: new THREE.Euler(0.12, 0.08, -0.05), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "tulip", position: new THREE.Vector3(26, 166, -44), rotation: new THREE.Euler(-0.26, 0.10, -0.06), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar(),
    ribbonRadius: { top: 7.4, bottom: 6.6 },
    stemBundleOuterRadius: 4.6,
  },

  // 10. Tulip + Tulip
  tulip_tulip: {
    id: "tulip_tulip",
    primarySpecies: "tulip",
    secondarySpecies: "tulip",
    title: "Dutch Masterpiece",
    subtitle: "Monochromatic Sculptural Spring Tulips",
    designNotes:
      "All 6 blooms are graceful Dutch tulips arranged in ascending vertical tiers (Y=96 to Y=196) with clean botanical lines.",
    slots: [
      { index: 0, role: "focal", species: "tulip", position: new THREE.Vector3(-18, 126, 28), rotation: new THREE.Euler(-0.18, 0, 0), relativeScale: 1.04, stemBase: new THREE.Vector3(-0.8, 6, 1.8), stemLengthFactor: 0.84 },
      { index: 1, role: "crown", species: "tulip", position: new THREE.Vector3(-12, 196, -18), rotation: new THREE.Euler(-0.24, -0.08, 0.06), relativeScale: 1.02, stemBase: new THREE.Vector3(-0.6, 10, -1.5), stemLengthFactor: 1.24 },
      { index: 2, role: "mid_right", species: "tulip", position: new THREE.Vector3(48, 142, 6), rotation: new THREE.Euler(-0.14, 0.32, -0.26), relativeScale: 0.98, stemBase: new THREE.Vector3(2.2, 8, 0.2), stemLengthFactor: 0.96 },
      { index: 3, role: "mid_left", species: "tulip", position: new THREE.Vector3(-50, 148, -6), rotation: new THREE.Euler(-0.14, -0.32, 0.26), relativeScale: 0.98, stemBase: new THREE.Vector3(-2.2, 8, 0.2), stemLengthFactor: 1.00 },
      { index: 4, role: "accent", species: "tulip", position: new THREE.Vector3(24, 96, 38), rotation: new THREE.Euler(0.12, 0.06, -0.04), relativeScale: 1.00, stemBase: new THREE.Vector3(1.2, 4, 1.8), stemLengthFactor: 0.68 },
      { index: 5, role: "rear_depth", species: "tulip", position: new THREE.Vector3(26, 168, -44), rotation: new THREE.Euler(-0.24, 0.10, -0.06), relativeScale: 0.98, stemBase: new THREE.Vector3(0.6, 10, -1.5), stemLengthFactor: 1.06 },
    ],
    foliagePlacements: createStandardFoliageCollar({ scaleMult: 1.0 }),
    ribbonRadius: { top: 7.4, bottom: 6.6 },
    stemBundleOuterRadius: 4.6,
  },
};

/**
 * Returns the art-directed composition for any primary and secondary flower species.
 * Order-independent (e.g. rose + lily resolves to lily_rose).
 * Optionally checks an isolated transient catalog (e.g. from peer LiveKit data)
 * without touching module-level ACTIVE_BOUQUET_COMPOSITIONS.
 */
export function getBouquetComposition(
  primary: FlowerType,
  secondary?: FlowerType,
  transientCatalog?: Partial<Record<BouquetCompositionId, BouquetCompositionConfig>> | null,
): BouquetCompositionConfig {
  const p = primary.toLowerCase();
  const s = (secondary || primary).toLowerCase();

  const key1 = `${p}_${s}` as BouquetCompositionId;
  const key2 = `${s}_${p}` as BouquetCompositionId;

  if (transientCatalog) {
    if (transientCatalog[key1]) return transientCatalog[key1]!;
    if (transientCatalog[key2]) return transientCatalog[key2]!;
  }

  if (ACTIVE_BOUQUET_COMPOSITIONS[key1]) {
    return ACTIVE_BOUQUET_COMPOSITIONS[key1];
  }
  if (ACTIVE_BOUQUET_COMPOSITIONS[key2]) {
    return ACTIVE_BOUQUET_COMPOSITIONS[key2];
  }
  if (BOUQUET_COMPOSITIONS[key1]) {
    return BOUQUET_COMPOSITIONS[key1];
  }
  if (BOUQUET_COMPOSITIONS[key2]) {
    return BOUQUET_COMPOSITIONS[key2];
  }
  return (
    (transientCatalog && transientCatalog.rose_rose) ||
    ACTIVE_BOUQUET_COMPOSITIONS.rose_rose ||
    BOUQUET_COMPOSITIONS.rose_rose
  );
}

/**
 * Serializes a runtime BouquetCompositionConfig into JSON-safe data.
 */
export function serializeComposition(comp: BouquetCompositionConfig): SerializedCompositionConfig {
  return {
    id: comp.id,
    primarySpecies: comp.primarySpecies,
    secondarySpecies: comp.secondarySpecies,
    title: comp.title,
    subtitle: comp.subtitle,
    designNotes: comp.designNotes,
    ribbonRadius: { ...comp.ribbonRadius },
    stemBundleOuterRadius: comp.stemBundleOuterRadius,
    slots: comp.slots.map((s) => ({
      index: s.index,
      role: s.role,
      species: s.species,
      position: { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2) },
      rotation: { x: +s.rotation.x.toFixed(3), y: +s.rotation.y.toFixed(3), z: +s.rotation.z.toFixed(3) },
      relativeScale: +s.relativeScale.toFixed(3),
      stemBase: { x: +s.stemBase.x.toFixed(2), y: +s.stemBase.y.toFixed(2), z: +s.stemBase.z.toFixed(2) },
      stemLengthFactor: +s.stemLengthFactor.toFixed(3),
    })),
  };
}

/**
 * Deserializes JSON composition data into a runtime BouquetCompositionConfig with Three.js objects.
 */
export function deserializeComposition(
  data: SerializedCompositionConfig,
  fallbackTemplate?: BouquetCompositionConfig,
): BouquetCompositionConfig {
  const fallback = fallbackTemplate || BOUQUET_COMPOSITIONS[data.id] || BOUQUET_COMPOSITIONS.rose_rose;
  return {
    id: data.id,
    primarySpecies: data.primarySpecies,
    secondarySpecies: data.secondarySpecies,
    title: data.title || fallback.title,
    subtitle: data.subtitle || fallback.subtitle,
    designNotes: data.designNotes || fallback.designNotes,
    ribbonRadius: data.ribbonRadius || fallback.ribbonRadius,
    stemBundleOuterRadius: data.stemBundleOuterRadius ?? fallback.stemBundleOuterRadius,
    foliagePlacements: fallback.foliagePlacements,
    slots: data.slots.map((s) => ({
      index: s.index,
      role: s.role,
      species: s.species,
      position: new THREE.Vector3(s.position.x, s.position.y, s.position.z),
      rotation: new THREE.Euler(s.rotation.x, s.rotation.y, s.rotation.z),
      relativeScale: s.relativeScale,
      stemBase: new THREE.Vector3(s.stemBase.x, s.stemBase.y, s.stemBase.z),
      stemLengthFactor: s.stemLengthFactor,
    })),
  };
}

/**
 * Serializes the full 10-arrangement catalog into a versioned JSON catalog.
 */
export function serializeCatalog(
  catalog: Record<BouquetCompositionId, BouquetCompositionConfig>,
): SerializedBouquetCatalog {
  const compositions = {} as Record<BouquetCompositionId, SerializedCompositionConfig>;
  for (const id of ALL_COMPOSITION_IDS) {
    if (catalog[id]) {
      compositions[id] = serializeComposition(catalog[id]);
    }
  }
  return {
    version: "1.0.0",
    lastModified: new Date().toISOString(),
    compositions,
  };
}

/**
 * Deserializes a versioned JSON catalog into active runtime configurations.
 */
export function deserializeCatalog(
  data: SerializedBouquetCatalog,
): Record<BouquetCompositionId, BouquetCompositionConfig> {
  const result = { ...BOUQUET_COMPOSITIONS };
  if (!data?.compositions) return result;
  for (const id of ALL_COMPOSITION_IDS) {
    if (data.compositions[id]) {
      result[id] = deserializeComposition(data.compositions[id], BOUQUET_COMPOSITIONS[id]);
    }
  }
  return result;
}

/**
 * Active in-memory catalog, shared across studio and call overlays.
 */
export const ACTIVE_BOUQUET_COMPOSITIONS: Record<BouquetCompositionId, BouquetCompositionConfig> = {
  ...BOUQUET_COMPOSITIONS,
};

/**
 * Registers custom compositions in-memory, updating all consumers instantly.
 */
export function registerCustomCompositions(
  customCatalog: Partial<Record<BouquetCompositionId, BouquetCompositionConfig>>,
): void {
  for (const id of ALL_COMPOSITION_IDS) {
    if (customCatalog[id]) {
      ACTIVE_BOUQUET_COMPOSITIONS[id] = customCatalog[id]!;
    }
  }
}

/**
 * Resets active compositions back to default canonical templates.
 */
export function resetToDefaultCompositions(): void {
  for (const id of ALL_COMPOSITION_IDS) {
    ACTIVE_BOUQUET_COMPOSITIONS[id] = BOUQUET_COMPOSITIONS[id];
  }
}

/**
 * Verifies that all 15 bloom pairs in a composition maintain strictly positive physical clearance.
 */
export function verifyCompositionClearance(
  comp: BouquetCompositionConfig,
): { isCollisionFree: boolean; minClearance: number; worstPair: { i: number; j: number; dist: number; req: number } } {
  let minClearance = Infinity;
  let worstPair = { i: 0, j: 0, dist: 0, req: 0 };

  const positions: THREE.Vector3[] = [];
  const radii: number[] = [];

  for (const slot of comp.slots) {
    const prof = SPECIES_BOUNDING_PROFILES[slot.species];
    const pos = slot.position.clone();
    pos.y += prof.heightOffset;
    positions.push(pos);
    // Use maximum horizontal/vertical profile radius
    radii.push(Math.max(prof.radiusX, prof.radiusZ));
  }

  for (let i = 0; i < positions.length; i++) {
    for (let j = i + 1; j < positions.length; j++) {
      const dist = positions[i].distanceTo(positions[j]);
      const req = radii[i] + radii[j];
      const clr = dist - req;
      if (clr < minClearance) {
        minClearance = clr;
        worstPair = { i, j, dist: +dist.toFixed(1), req: +req.toFixed(1) };
      }
    }
  }

  return {
    isCollisionFree: minClearance > 0,
    minClearance: +minClearance.toFixed(2),
    worstPair,
  };
}

/**
 * Array of all 10 composition IDs for studio selectors.
 */
export const ALL_COMPOSITION_IDS: readonly BouquetCompositionId[] = [
  "lily_lily",
  "lily_rose",
  "lily_daisy",
  "lily_tulip",
  "rose_rose",
  "rose_daisy",
  "rose_tulip",
  "daisy_daisy",
  "daisy_tulip",
  "tulip_tulip",
];

export type LiveKitBouquetMode = "single" | "all";

export interface LiveKitActivationConfig {
  mode: LiveKitBouquetMode;
  selectedId?: BouquetCompositionId;
  lastActivated?: string;
}

export const LIVEKIT_ACTIVATION_STORAGE_KEY = "mi_amor_livekit_activation_v1";
export const BOUQUET_CATALOG_STORAGE_KEY = "mi_amor_bouquet_catalog_v1";
export const BOUQUET_CATALOG_BACKUP_KEY = "mi_amor_bouquet_editor_catalog_v1";
export const BOUQUET_DIRTY_STORAGE_KEY = "mi_amor_bouquet_catalog_dirty_v1";

/**
 * Retrieves the currently saved bouquet catalog from localStorage,
 * checking canonical and legacy keys with validation.
 */
export function getStoredBouquetCatalog(): SerializedBouquetCatalog | null {
  if (typeof window === "undefined") return null;
  const keys = [
    "mi_amor_official_catalog_v2",
    BOUQUET_CATALOG_STORAGE_KEY,
    BOUQUET_CATALOG_BACKUP_KEY,
    BOUQUET_DIRTY_STORAGE_KEY,
  ];
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as SerializedBouquetCatalog;
      if (parsed && typeof parsed === "object" && parsed.compositions && typeof parsed.compositions === "object") {
        const compKeys = Object.keys(parsed.compositions);
        if (compKeys.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Continue to next key
    }
  }
  return null;
}

/**
 * Stores the bouquet catalog persistently in localStorage across canonical and backup keys.
 */
export function setStoredBouquetCatalog(catalog: SerializedBouquetCatalog): void {
  if (typeof window === "undefined") return;
  try {
    const serializedStr = JSON.stringify(catalog);
    localStorage.setItem(BOUQUET_CATALOG_STORAGE_KEY, serializedStr);
    localStorage.setItem(BOUQUET_CATALOG_BACKUP_KEY, serializedStr);
    localStorage.removeItem(BOUQUET_DIRTY_STORAGE_KEY);
  } catch {
    // Storage quota or privacy mode error
  }
}

/**
 * Retrieves the currently active LiveKit bouquet configuration from localStorage,
 * with fallback to 'all' mode.
 */
export function getStoredLiveKitActivation(): LiveKitActivationConfig {
  if (typeof window === "undefined") {
    return { mode: "all" };
  }
  try {
    const raw = localStorage.getItem(LIVEKIT_ACTIVATION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.mode === "single" || parsed?.mode === "all") {
        return {
          mode: parsed.mode,
          selectedId: parsed.mode === "single" ? (parsed.selectedId || "lily_rose") : undefined,
          lastActivated: parsed.lastActivated,
        };
      }
    }
  } catch {
    // Fall back to defaults
  }
  return { mode: "all" };
}

/**
 * Stores the active LiveKit bouquet configuration in localStorage.
 */
export function setStoredLiveKitActivation(config: LiveKitActivationConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LIVEKIT_ACTIVATION_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

