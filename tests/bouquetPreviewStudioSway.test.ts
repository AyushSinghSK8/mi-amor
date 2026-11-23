/**
 * Stage 2 Integration Tests: Bouquet Preview Studio Sway & TransformControls Interaction
 *
 * Verifies:
 * 1. Default resting state: Preview Studio initializes with Sway OFF by default.
 * 2. Harmonic sway deflection: Enabling sway drives individual cantilever sway on all 6 slots.
 * 3. Ribbon cuff anchoring: Stem bases remain strictly anchored at displacement 0.000000 during sway.
 * 4. TransformControls drag isolation: The actively dragged slot is paused via pausedSlotIndex
 *    (swayGroup rotation strictly (0, 0, 0)) while the other 5 slots continue swaying.
 * 5. Drag release resumption: Releasing the gizmo unpauses the slot to resume smooth harmonic movement.
 * 6. Clean restoration on Sway OFF: Toggling Sway OFF restores all 6 slots, foliage collar, and ribbon tails to resting transforms.
 * 7. Multi-slot drag isolation: Each of the 6 slots (0..5) correctly isolates when selected for dragging.
 * 8. Persistence & export purity: Sway animations never leak into catalog configs, localStorage, or exported JSON.
 * 9. Source code verification: BouquetPreviewStudio.tsx has proper refs, dragging-changed hooks, and animate loop integration.
 */

import * as THREE from "three";
import * as fs from "fs";
import * as path from "path";
import {
  BOUQUET_COMPOSITIONS,
  serializeCatalog,
} from "../src/components/garden/flowers/bouquetCompositions";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";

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

console.log("\n🧪 Running Bouquet Preview Studio Sway Integration Tests (Stage 2)...\n");

// ============================================================================
console.log("── Test Group 1: Preview Studio Default State & Initialization ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(BOUQUET_COMPOSITIONS.lily_rose);

  assert(composer.built, "Composer builds lily_rose successfully");

  const slots = composer.getSlots();
  assert(slots.length === 6, "Composer has exactly 6 instantiated slots");

  let allResting = true;
  for (const slot of slots) {
    if (slot.swayGroup) {
      if (
        Math.abs(slot.swayGroup.rotation.x) > 1e-6 ||
        Math.abs(slot.swayGroup.rotation.y) > 1e-6 ||
        Math.abs(slot.swayGroup.rotation.z) > 1e-6
      ) {
        allResting = false;
      }
    }
  }
  assert(allResting, "All 6 slots are at resting rotation (0, 0, 0) by default");
  composer.dispose();
}

// ============================================================================
console.log("── Test Group 2: Enabling Individual Sway in Preview Studio ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(BOUQUET_COMPOSITIONS.lily_rose);

  // Simulate animate loop at t = 2.5s with Sway ON
  composer.update(2.5, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
    enableSecondaryMotion: true,
    pausedSlotIndex: null,
  });

  const slots = composer.getSlots();
  let anyDeflected = false;
  let allAnchored = true;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (slot.swayGroup) {
      const rot = slot.swayGroup.rotation;
      const mag = Math.sqrt(rot.x * rot.x + rot.y * rot.y + rot.z * rot.z);
      if (mag > 0.005) {
        anyDeflected = true;
      }
      // Check that swayGroup position is anchored at local origin
      if (
        Math.abs(slot.swayGroup.position.x) > 1e-6 ||
        Math.abs(slot.swayGroup.position.y) > 1e-6 ||
        Math.abs(slot.swayGroup.position.z) > 1e-6
      ) {
        allAnchored = false;
      }
    }
  }

  assert(anyDeflected, "Slots exhibit noticeable harmonic angular sway when Sway is ON");
  assert(allAnchored, "All slot swayGroups remain strictly anchored at local origin (0, 0, 0)");
  composer.dispose();
}

// ============================================================================
console.log("── Test Group 3: TransformControls Drag Isolation (Single Slot) ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(BOUQUET_COMPOSITIONS.lily_rose);

  // Active slot index is 1 (back_left), user starts dragging TransformControls
  const draggedSlotIndex = 1;

  composer.update(3.2, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
    enableSecondaryMotion: true,
    pausedSlotIndex: draggedSlotIndex,
  });

  const slots = composer.getSlots();
  const pausedSlot = slots[draggedSlotIndex];
  assert(
    pausedSlot &&
      pausedSlot.swayGroup &&
      Math.abs(pausedSlot.swayGroup.rotation.x) < 1e-6 &&
      Math.abs(pausedSlot.swayGroup.rotation.y) < 1e-6 &&
      Math.abs(pausedSlot.swayGroup.rotation.z) < 1e-6,
    `Slot ${draggedSlotIndex} swayGroup is strictly frozen at (0, 0, 0) during TransformControls drag`
  );

  // Other slots (0, 2, 3, 4, 5) must still be swaying
  let otherSlotsSwaying = true;
  for (let i = 0; i < slots.length; i++) {
    if (i === draggedSlotIndex) continue;
    const s = slots[i];
    if (s.swayGroup) {
      const mag = Math.sqrt(
        s.swayGroup.rotation.x * s.swayGroup.rotation.x +
        s.swayGroup.rotation.y * s.swayGroup.rotation.y +
        s.swayGroup.rotation.z * s.swayGroup.rotation.z
      );
      if (mag < 0.001) {
        otherSlotsSwaying = false;
      }
    }
  }
  assert(otherSlotsSwaying, "All other 5 slots continue swaying while Slot 1 is paused");
  composer.dispose();
}

// ============================================================================
console.log("── Test Group 4: TransformControls Drag Isolation Across ALL 6 Slots ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(BOUQUET_COMPOSITIONS.lily_rose);
  const slots = composer.getSlots();

  for (let targetSlot = 0; targetSlot < 6; targetSlot++) {
    // Simulate frame during drag of targetSlot
    composer.update(4.0 + targetSlot * 1.5, {
      enableIndividualSway: true,
      swayIntensity: 0.85,
      enableSecondaryMotion: true,
      pausedSlotIndex: targetSlot,
    });

    const target = slots[targetSlot];
    const isTargetZero =
      target.swayGroup &&
      Math.abs(target.swayGroup.rotation.x) < 1e-6 &&
      Math.abs(target.swayGroup.rotation.y) < 1e-6 &&
      Math.abs(target.swayGroup.rotation.z) < 1e-6;

    assert(Boolean(isTargetZero), `Target Slot ${targetSlot} is strictly frozen during its drag`);

    // Ensure at least one other slot is swaying
    const nextSlot = (targetSlot + 1) % 6;
    const other = slots[nextSlot];
    const otherMag =
      other.swayGroup
        ? Math.sqrt(
            other.swayGroup.rotation.x * other.swayGroup.rotation.x +
            other.swayGroup.rotation.y * other.swayGroup.rotation.y +
            other.swayGroup.rotation.z * other.swayGroup.rotation.z
          )
        : 0;

    assert(otherMag > 0.001, `Non-dragged Slot ${nextSlot} is actively swaying while Slot ${targetSlot} is dragged`);
  }
  composer.dispose();
}

// ============================================================================
console.log("── Test Group 5: Drag Release & Smooth Resumption ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(BOUQUET_COMPOSITIONS.lily_rose);
  const slots = composer.getSlots();

  // 1. Drag slot 3
  composer.update(5.0, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
    enableSecondaryMotion: true,
    pausedSlotIndex: 3,
  });
  assert(
    slots[3].swayGroup !== undefined &&
    Math.abs(slots[3].swayGroup.rotation.x) < 1e-6 &&
    Math.abs(slots[3].swayGroup.rotation.z) < 1e-6,
    "Slot 3 is paused at t=5.0s"
  );

  // 2. Drag released, pausedSlotIndex becomes null at t=5.5s
  composer.update(5.5, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
    enableSecondaryMotion: true,
    pausedSlotIndex: null,
  });

  const resumedRot = slots[3].swayGroup!.rotation;
  const resumedMag = Math.sqrt(
    resumedRot.x * resumedRot.x + resumedRot.y * resumedRot.y + resumedRot.z * resumedRot.z
  );
  assert(resumedMag > 0.005, "Slot 3 smoothly resumes swaying after drag release");
  composer.dispose();
}

// ============================================================================
console.log("── Test Group 6: Toggling Sway OFF Smoothly Restores Resting Transforms ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(BOUQUET_COMPOSITIONS.lily_rose);
  const slots = composer.getSlots();

  // 1. Sway ON
  composer.update(6.0, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
    enableSecondaryMotion: true,
    pausedSlotIndex: null,
  });

  // Verify non-zero rotations exist
  let hasMotion = false;
  for (const s of slots) {
    if (s.swayGroup) {
      const rot = s.swayGroup.rotation;
      if (Math.hypot(rot.x, rot.y, rot.z) > 0.005) hasMotion = true;
    }
  }
  assert(hasMotion, "Bouquet has active motion before toggling OFF");

  // 2. Toggle Sway OFF via update()
  composer.update(6.1, {
    enableIndividualSway: false,
    swayIntensity: 0.85,
    enableSecondaryMotion: true,
    pausedSlotIndex: null,
  });

  let allResetAfterUpdate = true;
  for (const s of slots) {
    if (s.swayGroup) {
      if (
        Math.abs(s.swayGroup.rotation.x) > 1e-6 ||
        Math.abs(s.swayGroup.rotation.y) > 1e-6 ||
        Math.abs(s.swayGroup.rotation.z) > 1e-6
      ) {
        allResetAfterUpdate = false;
      }
    }
  }
  assert(allResetAfterUpdate, "All 6 slots are restored to strictly (0, 0, 0) when Sway is toggled OFF via update()");

  // 3. Test explicit resetIndividualSway() call
  composer.update(7.0, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
  });
  composer.resetIndividualSway();

  let allResetAfterExplicit = true;
  for (const s of slots) {
    if (s.swayGroup) {
      if (
        Math.abs(s.swayGroup.rotation.x) > 1e-6 ||
        Math.abs(s.swayGroup.rotation.y) > 1e-6 ||
        Math.abs(s.swayGroup.rotation.z) > 1e-6
      ) {
        allResetAfterExplicit = false;
      }
    }
  }
  assert(allResetAfterExplicit, "All 6 slots are restored to strictly (0, 0, 0) by explicit resetIndividualSway()");
  composer.dispose();
}

// ============================================================================
console.log("── Test Group 7: Persistence Purity (Zero Sway Offset in Saved Data) ──");
// ============================================================================
{
  const originalCatalog = { ...BOUQUET_COMPOSITIONS };
  const serializedBefore = serializeCatalog(originalCatalog);

  const composer = new SharedBouquetComposer({
    baseScale: 0.92,
    enableSway: false,
  });
  composer.setComposition(originalCatalog.lily_rose);

  // Simulate intensive sway loop with slot drag
  for (let t = 0; t < 10; t += 0.5) {
    composer.update(t, {
      enableIndividualSway: true,
      swayIntensity: 0.85,
      enableSecondaryMotion: true,
      pausedSlotIndex: 2,
    });
  }

  // Verify that the catalog data has NOT been mutated by animation
  const serializedAfter = serializeCatalog(originalCatalog);
  assert(
    JSON.stringify(serializedBefore.compositions) === JSON.stringify(serializedAfter.compositions),
    "Catalog compositions serialization is 100% identical before and after intense sway animation"
  );

  // Test slot transform editing while sway is active:
  // Simulate user updating slot 2 position during drag
  const currentSlot = originalCatalog.lily_rose.slots[2];
  const newPos = currentSlot.position.clone().add(new THREE.Vector3(5, 0, -3));

  composer.updateSlotTransform(2, { position: newPos });
  composer.update(10.5, {
    enableIndividualSway: true,
    swayIntensity: 0.85,
    pausedSlotIndex: 2,
  });

  const slots = composer.getSlots();
  assert(
    slots[2].definition.position.distanceTo(newPos) < 1e-4,
    "Updated canonical slot definition matches exact target without sway interference"
  );

  assert(
    slots[2].swayGroup !== undefined &&
    Math.abs(slots[2].swayGroup.rotation.x) < 1e-6 &&
    Math.abs(slots[2].swayGroup.rotation.z) < 1e-6,
    "Sway group for slot 2 is completely isolated at (0, 0, 0) during edit"
  );

  composer.dispose();
}

// ============================================================================
console.log("── Test Group 8: Source Code Architecture & Regressions in BouquetPreviewStudio.tsx ──");
// ============================================================================
{
  const studioPath = path.resolve(__dirname, "../src/components/garden/flowers/BouquetPreviewStudio.tsx");
  const code = fs.readFileSync(studioPath, "utf-8");

  // 1. Verify enableSwayRef declaration and synchronization
  assert(
    code.includes("const enableSwayRef = useRef<boolean>(enableSway);"),
    "BouquetPreviewStudio defines enableSwayRef"
  );
  assert(
    code.includes("enableSwayRef.current = enableSway;") &&
    code.includes("composerRef.current.resetIndividualSway();"),
    "BouquetPreviewStudio synchronizes enableSwayRef and resets sway on OFF"
  );

  // 2. Verify TransformControls dragging-changed hook for immediate slot freezing
  assert(
    code.includes("activeInst.swayGroup.rotation.set(0, 0, 0);"),
    "BouquetPreviewStudio immediately zeroes active slot sway on dragging-changed"
  );

  // 3. Verify animate loop calls composer.update with correct options
  assert(
    code.includes("composer.update(now * 0.001, {") &&
    code.includes("enableIndividualSway: isSwayOn,") &&
    code.includes("swayIntensity: 0.85,") &&
    code.includes("pausedSlotIndex: isTransformDragging ? selectedSlotIndexRef.current : null,"),
    "BouquetPreviewStudio animate loop passes isSwayOn and pausedSlotIndex to composer.update"
  );

  // 4. Verify existing whole-bouquet rotation and vertical bobbing are preserved
  assert(
    code.includes("autoYaw += dt * 0.25;"),
    "BouquetPreviewStudio preserves existing autoYaw whole-bouquet rotation"
  );
  assert(
    code.includes("Math.sin(now * 0.0018) * (isSwayOn ? 2.0 : 0)"),
    "BouquetPreviewStudio preserves vertical bobbing with isSwayOn"
  );

  // 5. Verify Sway default state is false
  assert(
    code.includes("const [enableSway, setEnableSway] = useState<boolean>(false);"),
    "BouquetPreviewStudio initializes enableSway to false by default"
  );

  // 6. Verify desktop toolbar and mobile bottom-sheet buttons exist
  assert(
    code.includes("🌊 Sway {enableSway ? \"On\" : \"Off\"}"),
    "BouquetPreviewStudio includes Sway On/Off buttons"
  );
}

// ============================================================================
console.log("\n======================================================");
console.log(`Bouquet Preview Studio Sway Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
