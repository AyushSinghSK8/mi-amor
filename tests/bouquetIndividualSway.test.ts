/**
 * bouquetIndividualSway.test.ts
 *
 * Stage 1 Automated Verification Suite for Core Bouquet Sway Engine.
 * Tests:
 * 1. swayGroup hierarchy and naming on all 6 intentional bloom slots.
 * 2. Ribbon-cuff anchor integrity (zero stem separation / zero displacement at pivot).
 * 3. Staggered harmonic deflection and role-based frequencies across slots.
 * 4. Antiphase fanning between left and right flanks (Slots 2 & 3).
 * 5. Editor gizmo pausedSlotIndex freeze isolation.
 * 6. Clean toggle-off and resting transform restoration (resetIndividualSway).
 * 7. 100% backward compatibility for existing call sites (SharedBouquetOverlay).
 * 8. Secondary motion for eucalyptus collar leaves, baby's breath filler, and ribbon tails.
 * 9. Safe disposal and memory cleanup.
 */

import * as THREE from "three";
import {
  SharedBouquetComposer,
  SLOT_HARMONICS,
} from "../src/components/garden/flowers/Bouquet";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
  }
}

console.log("\n🧪 Running Bouquet Individual Sway Engine Verification Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: swayGroup Hierarchy & Naming
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: swayGroup Hierarchy & Naming ──");

const composer = new SharedBouquetComposer({ baseScale: 1.0, enableSway: false });
composer.setFlowerTypes("rose", "tulip");

const slots = composer.getSlots();
assert(slots.length === 6, "Bouquet contains exactly 6 bloom slots");

for (let i = 0; i < slots.length; i++) {
  const s = slots[i];
  assert(s.swayGroup !== undefined, `Slot ${i} has swayGroup instantiated`);
  assert(s.swayGroup.name === `Sway_${s.definition.index}_${s.definition.role}`, `Slot ${i} swayGroup named correctly: ${s.swayGroup.name}`);
  assert(s.swayGroup.parent === s.slotGroup, `Slot ${i} swayGroup is a direct child of slotGroup`);
  assert(s.straightenGroup.parent === s.swayGroup, `Slot ${i} straightenGroup is a direct child of swayGroup`);
  assert(s.pivotGroup.parent === s.straightenGroup, `Slot ${i} pivotGroup is a direct child of straightenGroup`);
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Ribbon-Cuff Anchor Integrity (Zero Stem Separation)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Ribbon-Cuff Anchor Integrity (Zero Stem Separation) ──");

// Update with individual sway active at high intensity
composer.update(2.5, { enableIndividualSway: true, swayIntensity: 1.0 });

for (let i = 0; i < slots.length; i++) {
  const s = slots[i];
  // The local position of swayGroup within slotGroup MUST strictly remain (0,0,0)
  const pos = s.swayGroup.position;
  assert(pos.x === 0 && pos.y === 0 && pos.z === 0, `Slot ${i} swayGroup local position is strictly (0,0,0)`);

  // World distance between slotGroup origin (stemBase) and swayGroup origin must be 0
  const slotWorld = new THREE.Vector3();
  const swayWorld = new THREE.Vector3();
  s.slotGroup.getWorldPosition(slotWorld);
  s.swayGroup.getWorldPosition(swayWorld);
  const dist = slotWorld.distanceTo(swayWorld);
  assert(dist < 1e-6, `Slot ${i} stemBase ribbon cuff separation is strictly 0.000000 (got ${dist.toFixed(6)})`);
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Staggered Harmonic Motion & Role-Based Deflection
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Staggered Harmonic Motion & Safe Amplitude Limits ──");

// Check rotation values at t = 3.0s
composer.update(3.0, { enableIndividualSway: true, swayIntensity: 1.0 });

for (let i = 0; i < slots.length; i++) {
  const rot = slots[i].swayGroup.rotation;
  const isMoving = Math.abs(rot.x) > 1e-5 || Math.abs(rot.y) > 1e-5 || Math.abs(rot.z) > 1e-5;
  assert(isMoving, `Slot ${i} (${slots[i].definition.role}) exhibits dynamic angular sway`);

  // Max angular deflection must be natural & safe (<= 0.08 rad ~ 4.5 deg) to prevent collisions
  assert(Math.abs(rot.x) <= 0.08, `Slot ${i} pitch angle is within safe botanical limits (got ${rot.x.toFixed(4)} rad)`);
  assert(Math.abs(rot.z) <= 0.08, `Slot ${i} roll angle is within safe botanical limits (got ${rot.z.toFixed(4)} rad)`);
  assert(Math.abs(rot.y) <= 0.06, `Slot ${i} yaw angle is within safe botanical limits (got ${rot.y.toFixed(4)} rad)`);
}

// Verify that different slots have different angular deflections (not moving in unison)
const rot0 = slots[0].swayGroup.rotation;
const rot1 = slots[1].swayGroup.rotation;
assert(rot0.x !== rot1.x || rot0.z !== rot1.z, "Slot 0 (Focal) and Slot 1 (Crown) have distinct harmonic phase angles");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Antiphase Fanning Between Flanks (Slots 2 & 3)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Antiphase Fanning Between Flanks (Slots 2 & 3) ──");

// Slot 2 and Slot 3 have phaseRoll separated by Math.PI
const h2 = SLOT_HARMONICS[2];
const h3 = SLOT_HARMONICS[3];
const phaseDiff = Math.abs(h3.phaseRoll - h2.phaseRoll);
assert(Math.abs(phaseDiff - Math.PI) < 1e-4, "Slot 2 (mid_right) and Slot 3 (mid_left) have exact 180° (π) antiphase roll relationship");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 5: TransformControls Gizmo Paused Slot Isolation
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 5: TransformControls Gizmo Paused Slot Isolation ──");

// Simulate editing slot 2 in BouquetPreviewStudio
composer.update(4.5, { enableIndividualSway: true, pausedSlotIndex: 2 });

const slot2Rot = slots[2].swayGroup.rotation;
assert(slot2Rot.x === 0 && slot2Rot.y === 0 && slot2Rot.z === 0, "Actively edited Slot 2 swayGroup is frozen at (0,0,0) for stable gizmo editing");

const slot1Rot = slots[1].swayGroup.rotation;
assert(Math.abs(slot1Rot.x) > 1e-5 || Math.abs(slot1Rot.z) > 1e-5, "Unpaused Slot 1 continues swaying smoothly while Slot 2 is paused");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 6: Clean Toggle-Off & Resting Transform Restoration
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 6: Clean Toggle-Off & Resting Transform Restoration ──");

// Turn off individual sway
composer.update(5.0, { enableIndividualSway: false });

for (let i = 0; i < slots.length; i++) {
  const rot = slots[i].swayGroup.rotation;
  assert(rot.x === 0 && rot.y === 0 && rot.z === 0, `Slot ${i} swayGroup cleanly reset to resting rotation (0,0,0) when toggled off`);
}

// Test setIndividualSwayEnabled method
composer.setIndividualSwayEnabled(true, 0.8);
composer.update(6.0);
assert(Math.abs(slots[0].swayGroup.rotation.x) > 1e-5, "setIndividualSwayEnabled(true) enables sway via composer state");

composer.setIndividualSwayEnabled(false);
assert(slots[0].swayGroup.rotation.x === 0, "setIndividualSwayEnabled(false) immediately resets rotations");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 7: 100% Backward Compatibility (Call Overlay Call Site)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 7: 100% Backward Compatibility ──");

const legacyCallComposer = new SharedBouquetComposer({ baseScale: 0.88, enableSway: true });
legacyCallComposer.setFlowerTypes("rose", "rose");

const initialGroupRotY = legacyCallComposer.group.rotation.y;
const initialGroupPosY = legacyCallComposer.group.position.y;

// Call update with single legacy argument timeSeconds (like SharedBouquetOverlay.tsx)
legacyCallComposer.update(2.0);

assert(legacyCallComposer.group.rotation.y !== initialGroupRotY, "Legacy root group rotation.y still updates as expected");
assert(legacyCallComposer.group.position.y !== initialGroupPosY, "Legacy root group position.y hovering bob still updates as expected");

// Individual slots must remain at (0,0,0) by default in legacy mode
const legacySlots = legacyCallComposer.getSlots();
const s0Rot = legacySlots[0].swayGroup.rotation;
assert(s0Rot.x === 0 && s0Rot.y === 0 && s0Rot.z === 0, "Legacy call site does NOT trigger individual flower sway by default (call room safe)");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 8: Secondary Motion (Foliage Collar, Filler & Ribbon)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 8: Secondary Greenery, Filler & Ribbon Motion ──");

const activeComp = new SharedBouquetComposer({ baseScale: 1.0, enableSway: false });
activeComp.setFlowerTypes("lily", "rose");

// Update with individual sway and secondary motion
activeComp.update(2.0, { enableIndividualSway: true, enableSecondaryMotion: true });

// Check that baby's breath filler has non-zero subtle breathing offset
assert(activeComp["fillerGroup"] !== null, "Filler group exists");
const fillerY = activeComp["fillerGroup"]!.position.y;
assert(Math.abs(fillerY) > 0, `Baby's breath filler has subtle vertical breathing offset (got ${fillerY.toFixed(4)})`);

// Check ribbon tails have subtle swing
const tails = activeComp["ribbonTails"];
assert(tails.length === 2, "Two satin ribbon tails tracked");
assert(Math.abs(tails[0].rotation.z - tails[0].userData.baseRot.z) > 1e-4, "Left ribbon tail exhibits gentle pendulum swing");

// Check eucalyptus leaves
const leaves = activeComp["collarLeaves"];
assert(leaves.length > 0, `Eucalyptus collar leaves tracked (got ${leaves.length})`);
assert(Math.abs(leaves[0].mesh.rotation.z - leaves[0].baseRot.z) > 1e-4, "Eucalyptus leaves exhibit subtle petiole flutter");

// Test secondary motion disabled (LOW quality tier behavior)
activeComp.update(3.0, { enableIndividualSway: true, enableSecondaryMotion: false });
assert(activeComp.getSlots()[0].swayGroup.rotation.x !== 0, "Flowers continue swaying when secondary motion is disabled");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 9: Safe Resource Disposal & Memory Cleanup
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 9: Safe Resource Disposal & Memory Cleanup ──");

activeComp.dispose();
assert(activeComp.getSlots().length === 0, "Slots array emptied on dispose");
assert(activeComp["collarLeaves"].length === 0, "Collar leaves array emptied on dispose");
assert(activeComp["ribbonTails"].length === 0, "Ribbon tails array emptied on dispose");
assert(activeComp.group.children.length === 0, "Root group children completely removed on dispose");

// ═════════════════════════════════════════════════════════════════════════
// Test Summary
// ═════════════════════════════════════════════════════════════════════════
console.log("\n======================================================");
console.log(`Bouquet Individual Sway Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
