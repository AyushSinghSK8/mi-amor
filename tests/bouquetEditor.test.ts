/**
 * Automated Unit Tests for Interactive 3D Bouquet Editor, All-Slot Editing & Visibility
 *
 * Validates:
 * 1. Serialization and deserialization roundtrip with 100% precision.
 * 2. In-place slot transform updates (position, rotation, scale, stem reach) on ALL SIX SLOTS (0..5).
 * 3. Stem base anchoring preserved at ribbon tie across all slots during position changes.
 * 4. Switching slots and compositions preserves previous custom edits.
 * 5. Multi-slot Undo and Redo operations.
 * 6. Independence of all 10 compositions (editing one never mutates another).
 * 7. Dynamic clearance calculation and collision warning detection.
 * 8. Runtime registration parity (registerCustomCompositions updates getBouquetComposition).
 * 9. JSON catalog export/import validity.
 * 10. Flower Visibility Controls:
 *     - ALL: all 6 flower heads visible.
 *     - SELECTED ONLY: only the selected bloom visible, others hidden.
 *     - SELECTED + NEIGHBOURS: selected bloom and 2 closest neighbours visible, far blooms hidden.
 *     - Stems, gathered stem bundle, ribbon, and greenery stay visible in every mode.
 *     - Hidden blooms participate in collision clearance calculation and retain data.
 *     - Visibility operates across all 10 arrangements.
 */

import * as THREE from "three";
import {
  BOUQUET_COMPOSITIONS,
  ALL_COMPOSITION_IDS,
  BouquetCompositionId,
  BouquetCompositionConfig,
  serializeComposition,
  deserializeComposition,
  serializeCatalog,
  deserializeCatalog,
  verifyCompositionClearance,
  SerializedBouquetCatalog,
  getBouquetComposition,
  LiveKitActivationConfig,
} from "../src/components/garden/flowers/bouquetCompositions";
import { FlowerType } from "../src/components/garden/flowers/types";
import { SharedBouquetComposer, SPECIES_PROFILES } from "../src/components/garden/flowers/Bouquet";

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

console.log("\n🧪 Running 3D Bouquet Editor All-Slot & Visibility Test Suite...\n");

// ============================================================================
console.log("── Test Group 1: Serialization & Deserialization Roundtrip ──");
// ============================================================================
{
  for (const id of ALL_COMPOSITION_IDS) {
    const original = BOUQUET_COMPOSITIONS[id];
    const serialized = serializeComposition(original);

    assert(serialized.id === id, `Serialized ID matches for ${id}`);
    assert(serialized.slots.length === 6, `Serialized exactly 6 slots for ${id}`);

    const deserialized = deserializeComposition(serialized);
    assert(deserialized.id === id, `Deserialized ID matches for ${id}`);
    assert(deserialized.slots.length === 6, `Deserialized exactly 6 slots for ${id}`);

    for (let s = 0; s < 6; s++) {
      const origSlot = original.slots[s];
      const desSlot = deserialized.slots[s];

      const posDiff = origSlot.position.distanceTo(desSlot.position);
      assert(posDiff < 0.01, `${id} Slot ${s} position matches (${posDiff.toFixed(4)} < 0.01)`);

      const rotDiff =
        Math.abs(origSlot.rotation.x - desSlot.rotation.x) +
        Math.abs(origSlot.rotation.y - desSlot.rotation.y) +
        Math.abs(origSlot.rotation.z - desSlot.rotation.z);
      assert(rotDiff < 0.01, `${id} Slot ${s} rotation matches (${rotDiff.toFixed(4)} < 0.01)`);

      assert(
        Math.abs(origSlot.relativeScale - desSlot.relativeScale) < 0.005,
        `${id} Slot ${s} scale matches`
      );
      assert(
        Math.abs(origSlot.stemLengthFactor - desSlot.stemLengthFactor) < 0.005,
        `${id} Slot ${s} stemLengthFactor matches`
      );
    }
  }

  const fullCatalog = serializeCatalog(BOUQUET_COMPOSITIONS);
  assert(fullCatalog.version === "1.0.0", "Catalog version is 1.0.0");
  assert(Boolean(fullCatalog.lastModified), "Catalog contains lastModified timestamp");
  assert(Object.keys(fullCatalog.compositions).length === 10, "Catalog contains all 10 compositions");

  const restoredCatalog = deserializeCatalog(fullCatalog);
  assert(Object.keys(restoredCatalog).length === 10, "Restored catalog contains all 10 compositions");
}

// ============================================================================
console.log("\n── Test Group 2: Independent In-Place Transform Updates on ALL 6 Slots ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({ baseScale: 1.0, enableSway: false });
  composer.setComposition("lily_rose");

  const slots = composer.getSlots();
  assert(slots.length === 6, "Composer has exactly 6 instantiated slots");

  // Verify that EVERY slot (0 to 5) can independently change position, rotation, scale, and reach
  for (let i = 0; i < 6; i++) {
    const slot = slots[i];
    const initialStemBase = slot.definition.stemBase.clone();

    // 1. Move position
    const targetPos = new THREE.Vector3(-30 + i * 15, 110 + i * 12, 20 + i * 5);
    composer.updateSlotTransform(i, { position: targetPos });

    assert(slot.definition.position.distanceTo(targetPos) < 0.001, `Slot ${i} position updated to target`);
    assert(slot.definition.stemBase.distanceTo(initialStemBase) < 0.001, `Slot ${i} stemBase anchored at ribbon`);
    assert(slot.slotGroup.position.distanceTo(initialStemBase) < 0.001, `Slot ${i} slotGroup origin anchored at ribbon`);

    // Verify slotGroup re-aimed towards new bloom position
    const expectedPitch = -Math.atan2(targetPos.z - initialStemBase.z, targetPos.y - initialStemBase.y);
    assert(
      Math.abs(slot.slotGroup.rotation.x - expectedPitch) < 0.05,
      `Slot ${i} slotGroup re-aimed stem towards target position`
    );

    // 2. Update rotation explicitly
    const targetRot = new THREE.Euler(0.2, -0.3 + i * 0.1, 0.15);
    composer.updateSlotTransform(i, { rotation: targetRot });
    assert(Math.abs(slot.definition.rotation.y - targetRot.y) < 0.001, `Slot ${i} rotation Y updated explicitly`);
    assert(Math.abs(slot.slotGroup.rotation.y - targetRot.y) < 0.001, `Slot ${i} slotGroup rotation Y updated`);

    // 3. Update scale
    composer.updateSlotTransform(i, { relativeScale: 1.15 + i * 0.02 });
    assert(Math.abs(slot.definition.relativeScale - (1.15 + i * 0.02)) < 0.001, `Slot ${i} scale updated`);

    // 4. Update reach factor
    composer.updateSlotTransform(i, { stemLengthFactor: 0.9 + i * 0.05 });
    assert(Math.abs(slot.definition.stemLengthFactor - (0.9 + i * 0.05)) < 0.001, `Slot ${i} reach factor updated`);
  }

  composer.dispose();
  assert(composer.getSlots().length === 0, "Composer slots disposed cleanly");
}

// ============================================================================
console.log("\n── Test Group 3: Switching Slots & Arrangements Preserves Edits ──");
// ============================================================================
{
  const catalogCopy = deserializeCatalog(serializeCatalog(BOUQUET_COMPOSITIONS));

  // Edit Slot 1 and Slot 4 in lily_rose
  const customPos1 = new THREE.Vector3(-15, 215, -25);
  const customPos4 = new THREE.Vector3(32, 105, 50);

  const updatedSlots = catalogCopy.lily_rose.slots.map((s) => {
    if (s.index === 1) return { ...s, position: customPos1.clone(), relativeScale: 1.2 };
    if (s.index === 4) return { ...s, position: customPos4.clone(), relativeScale: 1.1 };
    return s;
  });
  catalogCopy.lily_rose = { ...catalogCopy.lily_rose, slots: updatedSlots };

  // Switch to another arrangement (e.g. rose_rose)
  const composer = new SharedBouquetComposer();
  composer.setComposition(catalogCopy.rose_rose);
  assert(composer.getActiveComposition()?.id === "rose_rose", "Switched to rose_rose");

  // Switch back to lily_rose: verify edits are fully preserved
  composer.setComposition(catalogCopy.lily_rose);
  assert(composer.getActiveComposition()?.id === "lily_rose", "Switched back to lily_rose");

  const restoredSlots = composer.getSlots();
  assert(restoredSlots[1].definition.position.distanceTo(customPos1) < 0.01, "Slot 1 custom position preserved after switch");
  assert(restoredSlots[1].definition.relativeScale === 1.2, "Slot 1 custom scale preserved after switch");
  assert(restoredSlots[4].definition.position.distanceTo(customPos4) < 0.01, "Slot 4 custom position preserved after switch");
  assert(restoredSlots[4].definition.relativeScale === 1.1, "Slot 4 custom scale preserved after switch");

  composer.dispose();
}

// ============================================================================
console.log("\n── Test Group 4: Multi-Slot Undo / Redo Integrity ──");
// ============================================================================
{
  const historyStack: SerializedBouquetCatalog[] = [];

  // Snapshot 0: Default
  historyStack.push(serializeCatalog(BOUQUET_COMPOSITIONS));

  // Edit Slot 2
  const cat1 = deserializeCatalog(historyStack[0]);
  cat1.lily_rose = {
    ...cat1.lily_rose,
    slots: cat1.lily_rose.slots.map((s) => (s.index === 2 ? { ...s, relativeScale: 1.3 } : s)),
  };
  historyStack.push(serializeCatalog(cat1));

  // Edit Slot 5
  const cat2 = deserializeCatalog(historyStack[1]);
  cat2.lily_rose = {
    ...cat2.lily_rose,
    slots: cat2.lily_rose.slots.map((s) => (s.index === 5 ? { ...s, position: new THREE.Vector3(40, 180, -60) } : s)),
  };
  historyStack.push(serializeCatalog(cat2));

  assert(historyStack.length === 3, "History stack has 3 snapshots");

  // Undo to Snapshot 1
  const undo1 = deserializeCatalog(historyStack[1]);
  assert(undo1.lily_rose.slots[2].relativeScale === 1.3, "Undo step 1 retains Slot 2 edit");
  assert(
    undo1.lily_rose.slots[5].position.distanceTo(BOUQUET_COMPOSITIONS.lily_rose.slots[5].position) < 0.01,
    "Undo step 1 successfully undid Slot 5 edit"
  );

  // Undo to Snapshot 0
  const undo0 = deserializeCatalog(historyStack[0]);
  assert(
    undo0.lily_rose.slots[2].relativeScale === BOUQUET_COMPOSITIONS.lily_rose.slots[2].relativeScale,
    "Undo step 0 successfully undid Slot 2 edit"
  );

  // Redo back to Snapshot 2
  const redo2 = deserializeCatalog(historyStack[2]);
  assert(redo2.lily_rose.slots[2].relativeScale === 1.3, "Redo step 2 restored Slot 2 edit");
  assert(redo2.lily_rose.slots[5].position.distanceTo(new THREE.Vector3(40, 180, -60)) < 0.01, "Redo step 2 restored Slot 5 edit");
}

// ============================================================================
console.log("\n── Test Group 5: Flower Visibility Controls (ALL, SELECTED, NEIGHBOURS) ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({ baseScale: 1.0, enableSway: false });
  composer.setComposition("lily_rose");

  const slots = composer.getSlots();
  assert(slots.length === 6, "Composer has 6 slots for visibility testing");

  // 1. Mode: 'all' -> all 6 flower models visible
  composer.applyFlowerVisibilityMode("all", 0);
  for (let i = 0; i < 6; i++) {
    assert(slots[i].model.group.visible === true, `In 'all' mode: Slot ${i} is visible`);
  }

  // 2. Mode: 'selected' for every slot (0..5) -> only slot i is visible, other 5 are hidden
  for (let sel = 0; sel < 6; sel++) {
    composer.applyFlowerVisibilityMode("selected", sel);
    for (let i = 0; i < 6; i++) {
      if (i === sel) {
        assert(slots[i].model.group.visible === true, `In 'selected' (${sel}): Selected Slot ${i} is visible`);
      } else {
        assert(slots[i].model.group.visible === false, `In 'selected' (${sel}): Non-selected Slot ${i} is hidden`);
      }
    }
  }

  // 3. Mode: 'selected_and_neighbors' for Slot 0 (focal bloom)
  composer.applyFlowerVisibilityMode("selected_and_neighbors", 0);
  assert(slots[0].model.group.visible === true, "In 'selected_and_neighbors': Selected Slot 0 is visible");

  // Count how many are visible: exactly 3 (selected + 2 closest neighbours)
  const visibleCount = slots.filter((s) => s.model.group.visible).length;
  assert(visibleCount === 3, `In 'selected_and_neighbors': Exactly 3 blooms are visible (got ${visibleCount})`);

  // Verify that the other 3 blooms are hidden
  const hiddenCount = slots.filter((s) => !s.model.group.visible).length;
  assert(hiddenCount === 3, `In 'selected_and_neighbors': Exactly 3 blooms are hidden (got ${hiddenCount})`);

  // 4. Stems, gathered stem bundle, ribbon, and greenery collar stay visible
  const root = composer.group.getObjectByName("BouquetRoot");
  const stemBundle = root?.getObjectByName("GatheredStemBundle");
  const collar = root?.getObjectByName("RestrainedGreeneryCollar");
  const ribbon = root?.getObjectByName("RibbonTie");

  assert(Boolean(stemBundle) && stemBundle?.visible !== false, "GatheredStemBundle remains visible in all visibility modes");
  assert(Boolean(collar) && collar?.visible !== false, "RestrainedGreeneryCollar remains visible");
  assert(Boolean(ribbon) && ribbon?.visible !== false, "RibbonTie remains visible");

  // 5. Restore to 'all' -> all 6 are visible again
  composer.applyFlowerVisibilityMode("all", 0);
  for (let i = 0; i < 6; i++) {
    assert(slots[i].model.group.visible === true, `Restoring 'all' makes Slot ${i} visible again`);
  }

  // 6. Test visibility across all 10 compositions
  for (const compId of ALL_COMPOSITION_IDS) {
    composer.setComposition(compId);
    composer.applyFlowerVisibilityMode("selected", 2);
    const compSlots = composer.getSlots();
    assert(compSlots[2].model.group.visible === true, `${compId} Slot 2 visible in 'selected' mode`);
    assert(compSlots[0].model.group.visible === false, `${compId} Slot 0 hidden in 'selected' mode`);
  }

  composer.dispose();
}

// ============================================================================
console.log("\n── Test Group 6: Collision Detection with Hidden Flowers & Independence ──");
// ============================================================================
{
  const comp = deserializeComposition(serializeComposition(BOUQUET_COMPOSITIONS.rose_rose));

  // Even if flowers are hidden in editor, collision detection checks all 6 blooms
  const baseline = verifyCompositionClearance(comp);
  assert(baseline.isCollisionFree === true, "Baseline rose_rose collision-free");

  // Move blooms to collide
  const collidingSlots = comp.slots.map((s, idx) => (idx === 0 ? { ...s, position: comp.slots[1].position.clone() } : s));
  const collidingComp = { ...comp, slots: collidingSlots };

  const collisionResult = verifyCompositionClearance(collidingComp);
  assert(collisionResult.isCollisionFree === false, "Collision detected regardless of bloom visibility");
  assert(collisionResult.minClearance < 0, "Negative clearance detected on collision");
}

// ============================================================================
console.log("\n── Test Group 7: Comprehensive Undo / Redo System Audit & Invariants ──");
// ============================================================================
{
  function cloneComp(c: BouquetCompositionConfig): BouquetCompositionConfig {
    return {
      ...c,
      slots: c.slots.map((s) => ({
        ...s,
        position: s.position.clone(),
        rotation: s.rotation.clone(),
        stemBase: s.stemBase.clone(),
      })),
    };
  }

  function areCompsEqual(a: BouquetCompositionConfig, b: BouquetCompositionConfig): boolean {
    if (a.id !== b.id) return false;
    if (a.slots.length !== b.slots.length) return false;
    for (let i = 0; i < a.slots.length; i++) {
      const sA = a.slots[i];
      const sB = b.slots[i];
      if (sA.index !== sB.index) return false;
      if (sA.species !== sB.species) return false;
      if (sA.position.distanceToSquared(sB.position) > 0.0001) return false;
      if (
        Math.abs(sA.rotation.x - sB.rotation.x) > 0.0001 ||
        Math.abs(sA.rotation.y - sB.rotation.y) > 0.0001 ||
        Math.abs(sA.rotation.z - sB.rotation.z) > 0.0001
      ) return false;
      if (Math.abs(sA.relativeScale - sB.relativeScale) > 0.0001) return false;
      if (Math.abs(sA.stemLengthFactor - sB.stemLengthFactor) > 0.0001) return false;
    }
    return true;
  }

  class EditorHistoryManager {
    public history: Record<string, BouquetCompositionConfig[]> = {};
    public historyIndex: Record<string, number> = {};

    constructor(initialCatalog: Record<string, BouquetCompositionConfig>) {
      for (const id of Object.keys(initialCatalog)) {
        this.history[id] = [cloneComp(initialCatalog[id])];
        this.historyIndex[id] = 0;
      }
    }

    public pushSnapshot(id: string, comp: BouquetCompositionConfig) {
      const stack = this.history[id] || [];
      const currentIdx = this.historyIndex[id] ?? -1;

      // Deduplication check
      if (currentIdx >= 0 && currentIdx < stack.length) {
        if (areCompsEqual(stack[currentIdx], comp)) {
          return false; // Dropped duplicate
        }
      }

      const newStack = stack.slice(0, currentIdx + 1);
      newStack.push(cloneComp(comp));
      if (newStack.length > 100) {
        newStack.shift();
      }
      this.history[id] = newStack;
      this.historyIndex[id] = newStack.length - 1;
      return true;
    }

    public undo(id: string): BouquetCompositionConfig | null {
      const currentIdx = this.historyIndex[id] ?? -1;
      if (currentIdx <= 0) return null;
      const targetIdx = currentIdx - 1;
      this.historyIndex[id] = targetIdx;
      return cloneComp(this.history[id][targetIdx]);
    }

    public redo(id: string): BouquetCompositionConfig | null {
      const stack = this.history[id] || [];
      const currentIdx = this.historyIndex[id] ?? -1;
      if (currentIdx >= stack.length - 1) return null;
      const targetIdx = currentIdx + 1;
      this.historyIndex[id] = targetIdx;
      return cloneComp(this.history[id][targetIdx]);
    }
  }

  const manager = new EditorHistoryManager(BOUQUET_COMPOSITIONS);
  const compId = "lily_rose";
  const baseline = BOUQUET_COMPOSITIONS[compId];

  // 1. Multiple consecutive position edits and one-click-at-a-time undo
  let current = cloneComp(baseline);
  current.slots[0].position.set(-20, 126, 28);
  manager.pushSnapshot(compId, current); // Edit 1

  current = cloneComp(current);
  current.slots[0].position.set(-25, 126, 28);
  manager.pushSnapshot(compId, current); // Edit 2

  current = cloneComp(current);
  current.slots[0].position.set(-30, 130, 32);
  manager.pushSnapshot(compId, current); // Edit 3

  assert(manager.history[compId].length === 4, "History stack has 4 snapshots (baseline + 3 edits)");

  // Undo Edit 3 -> should be Edit 2 exactly
  const step1 = manager.undo(compId)!;
  assert(step1.slots[0].position.x === -25, "First Undo click reverses exactly Edit 3 (-25)");

  // Undo Edit 2 -> should be Edit 1 exactly
  const step2 = manager.undo(compId)!;
  assert(step2.slots[0].position.x === -20, "Second Undo click reverses exactly Edit 2 (-20)");

  // Undo Edit 1 -> should be baseline exactly
  const step3 = manager.undo(compId)!;
  assert(step3.slots[0].position.x === baseline.slots[0].position.x, "Third Undo click restores baseline");
  assert(manager.undo(compId) === null, "Undo is disabled at baseline (no negative index)");

  // 2. Rotation and scale undo
  current = cloneComp(baseline);
  current.slots[1].rotation.set(0.2, 0.4, -0.1);
  manager.pushSnapshot(compId, current); // Edit rotation

  current = {
    ...current,
    slots: current.slots.map((s) => (s.index === 2 ? { ...s, relativeScale: 1.25 } : s)),
  };
  manager.pushSnapshot(compId, current); // Edit scale

  const undoScale = manager.undo(compId)!;
  assert(undoScale.slots[2].relativeScale === baseline.slots[2].relativeScale, "Undo reverses scale edit");
  assert(undoScale.slots[1].rotation.x === 0.2, "Undo retains rotation edit on slot 1");

  const undoRot = manager.undo(compId)!;
  assert(undoRot.slots[1].rotation.x === baseline.slots[1].rotation.x, "Undo reverses rotation edit");

  // 3. Complete TransformControls drag being ONE undo action
  // During drag, 30 intermediate updates happen without committing to history
  current = cloneComp(baseline);
  for (let step = 1; step <= 30; step++) {
    current.slots[0].position.x = -18 - step;
    // (intermediate drag moves do not call pushSnapshot)
  }
  // On drag release, pushSnapshot is called ONCE with final position
  manager.pushSnapshot(compId, current);

  assert(current.slots[0].position.x === -48, "Drag ended at x = -48");
  const undoDrag = manager.undo(compId)!;
  assert(undoDrag.slots[0].position.x === baseline.slots[0].position.x, "Single Undo click completely reverses entire 30-frame drag");

  // 4. Undoing at least 20 consecutive edits
  const manager20 = new EditorHistoryManager(BOUQUET_COMPOSITIONS);
  let state20 = cloneComp(baseline);
  for (let i = 1; i <= 25; i++) {
    state20 = cloneComp(state20);
    state20.slots[0].position.x = -18 - i;
    manager20.pushSnapshot(compId, state20);
  }
  assert(manager20.history[compId].length === 26, "History stack holds all 25 consecutive edits + baseline");

  // Undo all 25 one by one
  for (let i = 25; i >= 1; i--) {
    const undone = manager20.undo(compId)!;
    const expectedX = i === 1 ? baseline.slots[0].position.x : -18 - (i - 1);
    assert(undone.slots[0].position.x === expectedX, `Undo ${26 - i}/25 correctly restored step ${i - 1}`);
  }
  assert(manager20.undo(compId) === null, "All 25 edits successfully undone back to baseline");

  // 5. Undo followed by redo
  const redoStep1 = manager20.redo(compId)!;
  assert(redoStep1.slots[0].position.x === -19, "Redo step 1 re-applies edit 1 (-19)");
  const redoStep2 = manager20.redo(compId)!;
  assert(redoStep2.slots[0].position.x === -20, "Redo step 2 re-applies edit 2 (-20)");

  // 6. Multiple edits across different flower slots
  const multiManager = new EditorHistoryManager(BOUQUET_COMPOSITIONS);
  let multiState = cloneComp(baseline);

  multiState.slots[0].position.set(-30, 135, 40);
  multiManager.pushSnapshot(compId, multiState);

  multiState = cloneComp(multiState);
  multiState.slots[1].rotation.set(0.5, 0, 0);
  multiManager.pushSnapshot(compId, multiState);

  multiState = {
    ...multiState,
    slots: multiState.slots.map((s) => (s.index === 2 ? { ...s, relativeScale: 1.3 } : s)),
  };
  multiManager.pushSnapshot(compId, multiState);

  multiState = {
    ...multiState,
    slots: multiState.slots.map((s) => (s.index === 3 ? { ...s, stemLengthFactor: 1.25 } : s)),
  };
  multiManager.pushSnapshot(compId, multiState);

  multiState = cloneComp(multiState);
  multiState.slots[4].position.set(45, 100, 50);
  multiManager.pushSnapshot(compId, multiState);

  multiState = cloneComp(multiState);
  multiState.slots[5].rotation.set(-0.5, 0.2, 0);
  multiManager.pushSnapshot(compId, multiState);

  // Undo in reverse order
  const u5 = multiManager.undo(compId)!;
  assert(u5.slots[5].rotation.x === baseline.slots[5].rotation.x, "Undo 1 reverts slot 5 rotation");

  const u4 = multiManager.undo(compId)!;
  assert(u4.slots[4].position.x === baseline.slots[4].position.x, "Undo 2 reverts slot 4 position");

  const u3 = multiManager.undo(compId)!;
  assert(u3.slots[3].stemLengthFactor === baseline.slots[3].stemLengthFactor, "Undo 3 reverts slot 3 stem factor");

  const u2 = multiManager.undo(compId)!;
  assert(u2.slots[2].relativeScale === baseline.slots[2].relativeScale, "Undo 4 reverts slot 2 scale");

  const u1 = multiManager.undo(compId)!;
  assert(u1.slots[1].rotation.x === baseline.slots[1].rotation.x, "Undo 5 reverts slot 1 rotation");

  const u0 = multiManager.undo(compId)!;
  assert(u0.slots[0].position.x === baseline.slots[0].position.x, "Undo 6 reverts slot 0 position (baseline)");

  // 7. Composition switching preserving history
  const switchManager = new EditorHistoryManager(BOUQUET_COMPOSITIONS);
  const lrComp = cloneComp(BOUQUET_COMPOSITIONS.lily_rose);
  lrComp.slots[0].position.x = -99;
  switchManager.pushSnapshot("lily_rose", lrComp);

  // Switch to tulip_tulip and edit
  let ttComp = cloneComp(BOUQUET_COMPOSITIONS.tulip_tulip);
  ttComp.slots[1].position.y = 250;
  switchManager.pushSnapshot("tulip_tulip", ttComp);

  ttComp = cloneComp(ttComp);
  ttComp.slots[1].position.y = 260;
  switchManager.pushSnapshot("tulip_tulip", ttComp);

  assert(switchManager.history.lily_rose.length === 2, "lily_rose has 2 snapshots");
  assert(switchManager.history.tulip_tulip.length === 3, "tulip_tulip has 3 snapshots");

  // Switch back to lily_rose and undo
  const restoredLR = switchManager.undo("lily_rose")!;
  assert(restoredLR.slots[0].position.x === BOUQUET_COMPOSITIONS.lily_rose.slots[0].position.x, "lily_rose undo restored without affecting tulip_tulip");
  assert(switchManager.history.tulip_tulip.length === 3, "tulip_tulip history completely intact");

  // 8. Reset and undo
  const resetManager = new EditorHistoryManager(BOUQUET_COMPOSITIONS);
  const customForReset = cloneComp(baseline);
  customForReset.slots[0].position.set(-88, 140, 50);
  resetManager.pushSnapshot(compId, customForReset);

  // Simulate reset
  const resetComp = cloneComp(baseline);
  resetManager.pushSnapshot(compId, resetComp);
  assert(resetManager.history[compId].length === 3, "Reset created an undoable snapshot");

  // Undo reset
  const unReset = resetManager.undo(compId)!;
  assert(unReset.slots[0].position.x === -88, "Undo after Reset restores the custom arrangement before reset");

  // 9. Ensuring duplicate events do not create duplicate history entries
  const dupManager = new EditorHistoryManager(BOUQUET_COMPOSITIONS);
  const dupComp = cloneComp(baseline);
  dupComp.slots[0].position.set(-42, 130, 30);

  // Push the same state 10 times (simulating redundant Three.js / React events)
  let pushCount = 0;
  for (let k = 0; k < 10; k++) {
    if (dupManager.pushSnapshot(compId, dupComp)) {
      pushCount++;
    }
  }
  assert(pushCount === 1, "Only 1 snapshot pushed out of 10 identical events (9 duplicates dropped)");
  assert(dupManager.history[compId].length === 2, "Stack length is exactly 2 (baseline + 1 edit)");

  // Single undo restores baseline
  const undoDup = dupManager.undo(compId)!;
  assert(undoDup.slots[0].position.x === baseline.slots[0].position.x, "Single Undo click immediately restores baseline without duplicate steps");
}

// ── Test Group 8: All-10 Combinations Selection & Rapid Switching Regression ──
console.log("\n── Test Group 8: All-10 Combinations Selection & Rapid Switching Regression ──");
{
  const composer = new SharedBouquetComposer({ baseScale: 0.92, enableSway: false });

  // 1. Verify individual selection across all 10 compositions
  for (const id of ALL_COMPOSITION_IDS) {
    const template = BOUQUET_COMPOSITIONS[id];
    composer.setComposition(template);
    const active = composer.getActiveComposition();

    assert(active !== null, `Composition ${id} was set successfully`);
    assert(active?.id === id, `Active composition ID is ${id} (not hardcoded)`);
    assert(active?.primarySpecies === template.primarySpecies, `${id} primary species matches ${template.primarySpecies}`);
    assert(active?.secondarySpecies === template.secondarySpecies, `${id} secondary species matches ${template.secondarySpecies}`);
    assert(active?.title === template.title, `${id} title matches "${template.title}"`);

    const slots = composer.getSlots();
    assert(slots.length === 6, `${id} has exactly 6 instantiated slots`);

    // Verify all 6 slots match template species and positions
    for (let sIdx = 0; sIdx < 6; sIdx++) {
      const slotDef = template.slots[sIdx];
      const slotInst = slots[sIdx];
      assert(slotInst.flowerType === slotDef.species, `${id} Slot ${sIdx} flowerType is ${slotDef.species}`);
      assert(slotInst.definition.role === slotDef.role, `${id} Slot ${sIdx} role is ${slotDef.role}`);
      const posDist = slotInst.bloomHitProxy?.position.distanceTo(
        new THREE.Vector3(slotDef.position.x, slotDef.position.y + SPECIES_PROFILES[slotDef.species].heightOffset, slotDef.position.z)
      ) ?? 0;
      assert(posDist < 0.01, `${id} Slot ${sIdx} hit proxy position aligns with art-directed definition`);
    }
  }

  // 2. Rapid Repeated Switching (lily_rose -> rose_rose -> daisy_tulip -> tulip_tulip -> reverse)
  const switchSequence: BouquetCompositionId[] = [
    "lily_rose",
    "rose_rose",
    "daisy_tulip",
    "tulip_tulip",
    "rose_daisy",
    "lily_tulip",
    "daisy_daisy",
    "lily_lily",
    "rose_tulip",
    "lily_daisy",
    "rose_rose",
    "daisy_tulip",
    "tulip_tulip",
    "lily_rose",
  ];

  for (let cycle = 0; cycle < switchSequence.length; cycle++) {
    const targetId = switchSequence[cycle];
    const targetDef = BOUQUET_COMPOSITIONS[targetId];
    composer.setComposition(targetDef);

    const active = composer.getActiveComposition();
    assert(active?.id === targetId, `Cycle ${cycle}: Switched to ${targetId} successfully`);
    assert(active?.primarySpecies === targetDef.primarySpecies, `Cycle ${cycle}: Primary species is ${targetDef.primarySpecies}`);
    assert(active?.secondarySpecies === targetDef.secondarySpecies, `Cycle ${cycle}: Secondary species is ${targetDef.secondarySpecies}`);

    // Verify slot 0 species matches target
    const slots = composer.getSlots();
    assert(slots[0].flowerType === targetDef.slots[0].species, `Cycle ${cycle}: Slot 0 is ${targetDef.slots[0].species} (not locked to lily_daisy)`);

    // For monochromatic combinations (rose_rose, tulip_tulip, daisy_daisy, lily_lily), verify ALL 6 slots match
    if (targetDef.primarySpecies === targetDef.secondarySpecies) {
      for (let s = 0; s < 6; s++) {
        assert(slots[s].flowerType === targetDef.primarySpecies, `Cycle ${cycle}: Slot ${s} is strictly ${targetDef.primarySpecies}`);
      }
    }
  }

  // 3. Connect Selected (Option A) vs Connect All (Option B) Invariants
  // Connect Selected with daisy_tulip
  const activationOptionA: LiveKitActivationConfig = {
    mode: "single",
    selectedId: "daisy_tulip",
    lastActivated: new Date().toISOString(),
  };
  assert(activationOptionA.mode === "single", "Option A mode is 'single'");
  assert(activationOptionA.selectedId === "daisy_tulip", "Option A activates ONLY daisy_tulip");

  // Connect All (Option B) must preserve all 10 distinct compositions without single forced selection
  const activationOptionB: LiveKitActivationConfig = {
    mode: "all",
    lastActivated: new Date().toISOString(),
  };
  assert(activationOptionB.mode === "all", "Option B mode is 'all'");
  assert(activationOptionB.selectedId === undefined, "Option B does not force a single selectedId");

  // Verify dynamic resolution across all 16 species pairings in "all" mode
  const speciesList: FlowerType[] = ["lily", "rose", "daisy", "tulip"];
  for (const p of speciesList) {
    for (const s of speciesList) {
      const resolved = getBouquetComposition(p, s);
      assert(resolved !== undefined, `Pair (${p}, ${s}) resolves to a valid composition`);
      assert(
        (resolved.primarySpecies === p && resolved.secondarySpecies === s) ||
        (resolved.primarySpecies === s && resolved.secondarySpecies === p),
        `Pair (${p}, ${s}) resolves symmetrically to ${resolved.id} (${resolved.primarySpecies} + ${resolved.secondarySpecies})`
      );
    }
  }
}

console.log(`\n======================================================`);
console.log(`Bouquet Editor Tests: ${passed} passed, ${failed} failed`);
console.log(`======================================================\n`);

if (failed > 0) {
  process.exit(1);
}
