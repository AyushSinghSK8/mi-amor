import * as THREE from "three";

export type FlowerType = "lily" | "rose" | "daisy" | "tulip";

export interface FlowerInfo {
  id: FlowerType;
  name: string;
  botanicalName: string;
  tagline: string;
  description: string;
  primaryColor: string;
  accentColor: string;
}

export interface FlowerModel {
  readonly group: THREE.Group;
  /**
   * Update animation at time t (in seconds).
   * Follows the garden timeline (0-4s stem growth, 5-15s petal bloom, >15s sway & breathing).
   */
  update(t: number): void;

  /**
   * Optional manual override for previewing bloom state (0 = closed bud, 1 = full bloom).
   */
  setBloomProgress?(progress: number): void;

  /**
   * Scale particle material sizes for display resolution.
   */
  setMaterialSizes(baseSize: number, glowSize: number): void;

  /**
   * Set world viewport dimensions so ambient stardust/dust can fill the screen.
   */
  setViewport?(w: number, h: number, centerY?: number): void;

  /**
   * Optional scale multiplier for flower-head bloom size (petals/disc), keeping stem length intact.
   */
  setBloomScale?(scale: number): void;

  /**
   * Optional query for dynamic flower-head world position (in canonical Three.js world space).
   * Used for ambient flower illumination tracking.
   */
  getHeadPosition?(): { x: number; y: number; z: number };

  /**
   * Zero-allocation variant filling a caller-owned scratch vector with dynamic flower-head position.
   */
  getHeadPositionInto?(out: { x: number; y: number; z: number }): void;

  /**
   * Clean up WebGL resources (geometries, materials).
   */
  dispose(): void;
}

export const FLOWER_DEFINITIONS: Record<FlowerType, FlowerInfo> = {
  lily: {
    id: "lily",
    name: "The Celestial Lily",
    botanicalName: "Lilium candidum",
    tagline: "Pure, graceful, and timeless",
    description:
      "A luminous starburst of ethereal light and devotion, unfolding delicate ivory petals beneath the quiet starlight.",
    primaryColor: "#f7d794",
    accentColor: "#f39c12",
  },
  rose: {
    id: "rose",
    name: "The Enchanted Rose",
    botanicalName: "Rosa damascena",
    tagline: "Deep, passionate, and true",
    description:
      "A velvety spiral of crimson and ruby petals guarding an intimate heart, embodying love that blooms with gentle grace.",
    primaryColor: "#e84393",
    accentColor: "#fd79a8",
  },
  daisy: {
    id: "daisy",
    name: "The Golden Daisy",
    botanicalName: "Bellis perennis",
    tagline: "Bright, playful, and sincere",
    description:
      "A joyful crown of pure white petals radiating around a warm golden disc, celebrating fresh beginnings and sweet moments.",
    primaryColor: "#f1c40f",
    accentColor: "#ffffff",
  },
  tulip: {
    id: "tulip",
    name: "The Royal Tulip",
    botanicalName: "Tulipa gesneriana",
    tagline: "Poetic, regal, and elegant",
    description:
      "A sculpted chalice of rich coral and velvet violet, holding whispered promises of passion and timeless beauty.",
    primaryColor: "#9b59b6",
    accentColor: "#e056fd",
  },
};

export const FLOWER_ORDER: FlowerType[] = ["lily", "rose", "daisy", "tulip"];
