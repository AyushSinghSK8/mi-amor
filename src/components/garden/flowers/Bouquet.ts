import * as THREE from "three";
import { FlowerModel, FlowerType } from "./types";
import { createFlowerModel } from "./FlowerFactory";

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
  model: FlowerModel;
  timeOffset: number;
}

/**
 * Bouquet Foundation Architecture:
 * Enables composition and orchestration of multiple flowers in a single arrangement.
 * Supports independent flower positioning, individual and collective bloom timelines,
 * and unified group transformations.
 */
export class BouquetGroup {
  readonly group: THREE.Group;
  private items: Map<string, BouquetItem> = new Map();
  private autoIdCounter = 0;

  constructor() {
    this.group = new THREE.Group();
  }

  /**
   * Adds a flower to the bouquet arrangement with custom 3D offset and bloom timing.
   */
  addFlower(config: BouquetSlotConfig): BouquetItem {
    const id = config.id || `bouquet_flower_${++this.autoIdCounter}`;
    const model = createFlowerModel(config.type, { isGardenScene: false });

    // Apply 3D spatial transformation
    if (config.position) {
      if (Array.isArray(config.position)) {
        model.group.position.set(...config.position);
      } else {
        model.group.position.copy(config.position);
      }
    }

    if (config.rotation) {
      if (Array.isArray(config.rotation)) {
        model.group.rotation.set(...config.rotation);
      } else {
        model.group.rotation.copy(config.rotation);
      }
    }

    if (config.scale !== undefined) {
      model.group.scale.setScalar(config.scale);
    }

    if (config.bloomProgress !== undefined && model.setBloomProgress) {
      model.setBloomProgress(config.bloomProgress);
    }

    const item: BouquetItem = {
      id,
      type: config.type,
      model,
      timeOffset: config.timeOffset ?? 0,
    };

    this.items.set(id, item);
    this.group.add(model.group);
    return item;
  }

  /**
   * Removes a flower from the bouquet by its ID.
   */
  removeFlower(id: string): boolean {
    const item = this.items.get(id);
    if (!item) return false;

    this.group.remove(item.model.group);
    item.model.dispose();
    this.items.delete(id);
    return true;
  }

  /**
   * Retrieves a specific flower model by ID.
   */
  getFlower(id: string): FlowerModel | undefined {
    return this.items.get(id)?.model;
  }

  /**
   * Returns all active flower items in the bouquet.
   */
  getAll(): BouquetItem[] {
    return Array.from(this.items.values());
  }

  /**
   * Updates all flowers in the bouquet, applying individual time offsets and group wind sway.
   */
  update(t: number): void {
    // Subtle overall arrangement wind sway
    const groupSway = Math.sin(t * 0.7) * 0.015;
    this.group.rotation.z = groupSway;

    for (const item of this.items.values()) {
      const flowerTime = Math.max(0, t - item.timeOffset);
      item.model.update(flowerTime);
    }
  }

  /**
   * Sets particle material sizes across all constituent flowers.
   */
  setMaterialSizes(baseSize: number, glowSize: number): void {
    for (const item of this.items.values()) {
      item.model.setMaterialSizes(baseSize, glowSize);
    }
  }

  /**
   * Sets collective bloom progress across all flowers in the bouquet.
   */
  setBloomProgress(progress: number): void {
    for (const item of this.items.values()) {
      if (item.model.setBloomProgress) {
        item.model.setBloomProgress(progress);
      }
    }
  }

  /**
   * Disposes of all geometry and materials in the bouquet.
   */
  dispose(): void {
    for (const item of this.items.values()) {
      this.group.remove(item.model.group);
      item.model.dispose();
    }
    this.items.clear();
  }
}
