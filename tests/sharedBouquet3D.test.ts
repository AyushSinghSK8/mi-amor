/**
 * Automated Unit Tests for Shared Bouquet Built with Canonical Flower Models
 *
 * Validates:
 * 1. Reuses existing canonical flower models (RoseModel, TulipModel, LilyModelAdapter, DaisyModel).
 * 2. Large, prominent blooms and hand-tied silhouette.
 * 3. Composition symmetry and balance (layered depths/heights).
 * 4. Flower orientation and tilt elimination (zero universal rightward tilt).
 * 5. Dual hand flower selection reflection (Left & Right hand flowers clearly represented without unrelated species).
 * 6. Monochromatic bouquet when both hands have the same flower.
 * 7. Restrained greenery collar and satin ribbon tie.
 * 8. GPU matrix animation updates (zero CPU geometry recalculation).
 * 9. Resource disposal and memory cleanup.
 */

import * as THREE from "three";
import {
  SharedBouquetComposer,
  BOUQUET_BLOOM_SLOTS,
  FLOWER_CALIBRATIONS,
  SPECIES_PROFILES,
} from "../src/components/garden/flowers/Bouquet";
import { createBouquetContribution } from "../src/lib/call/bouquetSyncTypes";
import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";

let testsPassed = 0;
let testsFailed = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    testsPassed++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${details ? ` - ${details}` : ""}`);
    testsFailed++;
  }
}

console.log("\n🧪 Running Canonical Model Shared Bouquet 3D Test Suite...\n");

// ============================================================================
console.log("── Test Group 1: Composition Silhouette, Symmetry & Balance ──");
// ============================================================================
{
  assert(BOUQUET_BLOOM_SLOTS.length === 6, "Bouquet arrangement has exactly 6 intentional blooms");

  // Silhouette: broad rounded canopy at top
  const xs = BOUQUET_BLOOM_SLOTS.map((s) => s.position.x);
  const ys = BOUQUET_BLOOM_SLOTS.map((s) => s.position.y);
  const zs = BOUQUET_BLOOM_SLOTS.map((s) => s.position.z);

  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const canopyWidth = maxX - minX;
  assert(canopyWidth >= 90 && canopyWidth <= 115, `Canopy width forms a lush, cohesive florist dome (got ${canopyWidth.toFixed(1)})`);

  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const canopyHeight = maxY - minY;
  assert(canopyHeight >= 80, `Canopy has layered vertical depth (got ${canopyHeight.toFixed(1)} >= 80)`);

  // Natural asymmetry: bloom positions are balanced around X=0
  const avgX = xs.reduce((a, b) => a + b, 0) / xs.length;
  assert(Math.abs(avgX) < 6.0, `Canopy is horizontally balanced around center (avgX = ${avgX.toFixed(2)})`);

  // Depth layering: blooms span both foreground and background
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  assert(minZ < -10, `Background blooms provide depth (minZ = ${minZ.toFixed(1)} < -10)`);
  assert(maxZ > 15, `Foreground blooms step forward towards camera (maxZ = ${maxZ.toFixed(1)} > 15)`);

  // Crown bloom stands highest, accent sits lowest
  const crown = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "crown")!;
  const focal = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "focal")!;
  const accent = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "accent")!;
  const rightMid = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "mid_right")!;
  const leftMid = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "mid_left")!;

  assert(crown.position.y === maxY, "Crown bloom is at the vertical apex of the bouquet");
  assert(focal.position.z === maxZ || focal.position.z >= 20, "Focal bloom steps forward");
  assert(accent.position.y === minY, "Accent bloom rests at lower foreground");

  // Pairwise separation: distinct identities without isolation
  const focalAccentDist = Math.hypot(focal.position.x - accent.position.x, focal.position.z - accent.position.z);
  assert(focalAccentDist >= 18, `Focal blooms form a lush pair with distinct identities (dist = ${focalAccentDist.toFixed(1)} >= 18)`);
  const leftMidDist = Math.hypot(leftMid.position.x - focal.position.x, leftMid.position.y - focal.position.y);
  assert(leftMidDist >= 18, `Supporting mid-left bloom has distinct separation (dist = ${leftMidDist.toFixed(1)} >= 18)`);
  const rightMidDist = Math.hypot(rightMid.position.x - accent.position.x, rightMid.position.y - accent.position.y);
  assert(rightMidDist >= 18, `Supporting mid-right bloom has distinct separation (dist = ${rightMidDist.toFixed(1)} >= 18)`);
}

// ============================================================================
console.log("\n── Test Group 2: Flower Orientation & Tilt Elimination ──");
// ============================================================================
{
  const focal = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "focal")!;
  const crown = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "crown")!;
  const rightMid = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "mid_right")!;
  const leftMid = BOUQUET_BLOOM_SLOTS.find((s) => s.role === "mid_left")!;

  // 1. Central focal bloom faces forward and slightly upward towards the camera
  assert(focal.rotation.x < 0, "Focal bloom tilts slightly upward towards camera");
  assert(crown.rotation.x < 0, "Crown bloom tilts gently upward");
  assert(Math.abs(focal.rotation.y) < 0.05, "Focal bloom has zero horizontal yaw deviation");
  assert(Math.abs(focal.rotation.z) < 0.05, "Focal bloom has zero side roll (no rightward lean)");

  // 2. Radial outward facing: right blooms face right, left blooms face left
  assert(rightMid.rotation.y > 0.2, "Right bloom yaws outward to the right");
  assert(rightMid.rotation.z < -0.2, "Right bloom rolls outward to the right");

  assert(leftMid.rotation.y < -0.2, "Left bloom yaws outward to the left");
  assert(leftMid.rotation.z > 0.2, "Left bloom rolls outward to the left");

  // 3. Complete elimination of universal rightward tilt
  const avgRollZ = BOUQUET_BLOOM_SLOTS.reduce((sum, s) => sum + s.rotation.z, 0) / BOUQUET_BLOOM_SLOTS.length;
  assert(Math.abs(avgRollZ) < 0.08, `Arrangement has no universal rightward tilt (avgRollZ = ${avgRollZ.toFixed(3)} ~ 0)`);

  const avgYawY = BOUQUET_BLOOM_SLOTS.reduce((sum, s) => sum + s.rotation.y, 0) / BOUQUET_BLOOM_SLOTS.length;
  assert(Math.abs(avgYawY) < 0.08, `Arrangement has no universal horizontal yaw bias (avgYawY = ${avgYawY.toFixed(3)} ~ 0)`);
}

// ============================================================================
console.log("\n── Test Group 3: Canonical Model Calibration ──");
// ============================================================================
{
  const flowerTypes = ["rose", "tulip", "lily", "daisy"] as const;
  for (const t of flowerTypes) {
    const calib = FLOWER_CALIBRATIONS[t];
    assert(calib !== undefined, `Calibration exists for ${t}`);
    assert(calib.scale > 0.5, `Scale factor is substantial for ${t} (got ${calib.scale})`);
    assert(calib.pivotY < 0, `Stem base pivot is registered at stem bottom for ${t}`);
    assert(typeof calib.straightZ === "number", `Straightening angle defined for ${t}`);
  }
}

// ============================================================================
console.log("\n── Test Group 4: Dual Flower Selection Reflection ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({ baseScale: 0.88 });

  // Scenario A: Participant selects Right=Rose, Left=Tulip
  composer.setFlowerTypes("rose", "tulip");
  const types = composer.getFlowerTypes();
  assert(types.primary === "rose", "Primary flower is rose");
  assert(types.secondary === "tulip", "Secondary flower is tulip");
  assert(composer.getBloomCount() === 6, "Bouquet contains 6 intentional blooms");
  assert(composer.group.children.length === 1, "BouquetRoot group mounted in scene");

  // Verify that slots have Points particles (from canonical models)
  const root = composer.group.children[0] as THREE.Group;
  let pointsMeshCount = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Points) {
      pointsMeshCount++;
    }
  });

  assert(pointsMeshCount >= 12, `Canonical Points flower models rendered (got ${pointsMeshCount} Points meshes)`);

  // Scenario B: Monochromatic bouquet when both hands have the same flower (e.g. Left=Tulip, Right=Tulip)
  composer.setFlowerTypes("tulip", "tulip");
  const typesB = composer.getFlowerTypes();
  assert(typesB.primary === "tulip", "Monochromatic primary is tulip");
  assert(typesB.secondary === "tulip", "Monochromatic secondary is tulip");
  assert(composer.getBloomCount() === 6, "All 6 blooms rendered for monochromatic bouquet");

  // Scenario C: Daisy + Lily combination
  composer.setFlowerTypes("daisy", "lily");
  const typesC = composer.getFlowerTypes();
  assert(typesC.primary === "daisy", "Primary is daisy");
  assert(typesC.secondary === "lily", "Secondary is lily");

  composer.dispose();
}

// ============================================================================
console.log("\n── Test Group 5: Restrained Greenery & Satin Ribbon ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer();
  composer.setFlowerTypes("rose", "tulip");

  const root = composer.group.children[0] as THREE.Group;
  let stemBundleFound = false;
  let collarFound = false;
  let ribbonFound = false;
  let fillerFound = false;

  root.children.forEach((child) => {
    if (child.name === "GatheredStemBundle") stemBundleFound = true;
    if (child.name === "RestrainedGreeneryCollar") collarFound = true;
    if (child.name === "RibbonTie") ribbonFound = true;
    if (child.name === "BabysBreathFiller") fillerFound = true;
  });

  assert(stemBundleFound, "Botanical gathered stem bundle forms cohesive tapered base through ribbon tie");
  assert(collarFound, "Eucalyptus greenery collar attached to frame bouquet silhouette");
  assert(ribbonFound, "Satin ribbon tie wrapped around base of bouquet");
  assert(fillerFound, "Delicate baby's breath filler clusters nestled between main blooms");

  composer.dispose();
}

// ============================================================================
console.log("\n── Test Group 6: Syncing Contributions & Empty State ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer();

  // Initial empty state
  assert(composer.getBloomCount() === 0, "Initial empty composer has 0 blooms");
  assert(composer.group.children.length === 0, "Group has 0 children initially");

  // Sync with contribution carrying Left=tulip, Right=rose
  const c1 = createBouquetContribution("rose", "alice", "Alice", 0, Date.now(), "tulip");
  composer.syncContributions([c1]);

  assert(composer.getBloomCount() === 6, "Composer built full 6-bloom bouquet upon first contribution");
  const types = composer.getFlowerTypes();
  assert(types.primary === "rose", "Contribution flower extracted as primary (rose)");
  assert(types.secondary === "tulip", "Contribution secondary flower extracted as secondary (tulip)");

  // Syncing empty array clears scene cleanly
  composer.syncContributions([]);
  assert(composer.getBloomCount() === 0, "Cleared composer has 0 blooms");
  assert(composer.group.children.length === 0, "Group children emptied on empty sync");

  composer.dispose();
}

// ============================================================================
console.log("\n── Test Group 7: Performance & GPU Sway Animation ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer({ enableSway: true });
  composer.setFlowerTypes("rose", "tulip");

  // Initial position
  const initialPosY = composer.group.position.y;
  const initialRotZ = composer.group.rotation.z;

  // Run update at t = 1.0s
  composer.update(1.0);
  assert(composer.group.position.y !== initialPosY, "Hovering bob applied to group position matrix");
  assert(composer.group.rotation.z !== initialRotZ, "Sway rotation applied to group rotation matrix");
  assert(Math.abs(composer.group.rotation.y) > 0.2, "Continuous rotation applied around central vertical axis");

  // Zero CPU vertex recalculation: verify root group preserved across animation frames
  const root = composer.group.children[0] as THREE.Group;
  composer.update(2.0);
  const rootAfter = composer.group.children[0] as THREE.Group;
  assert(root === rootAfter, "Root group preserved across animation frames without rebuilding");

  composer.dispose();
}

// ============================================================================
console.log("\n── Test Group 8: Resource Disposal & Memory Cleanup ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer();
  composer.setFlowerTypes("rose", "tulip");

  assert(composer.group.children.length > 0, "Scene has children before disposal");
  assert(composer.getBloomCount() === 6, "Bloom count is 6 before disposal");

  composer.dispose();

  assert(composer.group.children.length === 0, "Group children completely emptied after dispose()");
  assert(composer.getBloomCount() === 0, "Bloom count is 0 after dispose()");

  // Repeated dispose() is safe and idempotent
  let threw = false;
  try {
    composer.dispose();
  } catch {
    threw = true;
  }
  assert(!threw, "Repeated dispose() calls are safe and idempotent");
}

// ============================================================================
console.log("\n── Test Group 9: Bloom-Head Scaling & Stem Gathering Preservation ──");
// ============================================================================
{
  const flowerTypes = ["rose", "tulip", "lily", "daisy"] as const;
  for (const t of flowerTypes) {
    const model = createFlowerModel(t, { isGardenScene: false, bloomScale: 0.90 });
    assert(typeof model.setBloomScale === "function", `FlowerModel for ${t} provides setBloomScale method`);
    model.setBloomScale!(0.90);
    model.update(10.0);
    assert(model.group.children.length > 0, `Model for ${t} rendered successfully with bloomScale 0.90`);
    model.dispose();
  }

  // All 6 stem bases gather tightly inside radius <= 2.8 at ribbon level
  for (const slot of BOUQUET_BLOOM_SLOTS) {
    const rBase = Math.sqrt(slot.stemBase.x * slot.stemBase.x + slot.stemBase.z * slot.stemBase.z);
    assert(
      rBase <= 2.8,
      `Stem base for slot ${slot.index} (${slot.role}) gathers tightly inside ribbon tie (r = ${rBase.toFixed(2)} <= 2.8)`
    );
  }
}

// ============================================================================
console.log("\n── Test Group 10: Bloom-Head Collision Elimination Across All Combinations ──");
// ============================================================================
{
  const flowerTypes = ["rose", "tulip", "lily", "daisy"] as const;
  let allCombinationsCollisionFree = true;
  let testedCombos = 0;
  let minObservedClearance = Infinity;

  for (const prim of flowerTypes) {
    for (const sec of flowerTypes) {
      testedCombos++;
      // Slot assignments derived from slot definition isPrimary flag:
      const slotTypes = BOUQUET_BLOOM_SLOTS.map((s) => (s.isPrimary ? prim : sec));
      const positions: THREE.Vector3[] = [];
      const radii: number[] = [];

      for (let i = 0; i < BOUQUET_BLOOM_SLOTS.length; i++) {
        const slot = BOUQUET_BLOOM_SLOTS[i];
        const sp = slotTypes[i];
        const profile = SPECIES_PROFILES[sp];
        const pos = slot.position.clone();
        pos.y += profile.heightOffset;
        positions.push(pos);
        radii.push(profile.bloomRadius);
      }

      for (let i = 0; i < positions.length; i++) {
        for (let j = i + 1; j < positions.length; j++) {
          const dist = positions[i].distanceTo(positions[j]);
          const reqDist = radii[i] + radii[j];
          const clearance = dist - reqDist;
          if (clearance < minObservedClearance) {
            minObservedClearance = clearance;
          }
          if (dist < reqDist) {
            allCombinationsCollisionFree = false;
            console.error(
              `Collision detected for ${prim}+${sec} between slot ${i} and ${j}: dist=${dist.toFixed(1)}, req=${reqDist.toFixed(1)}`
            );
          }
        }
      }
    }
  }

  assert(testedCombos === 16, `Tested all 16 dynamic species combinations`);
  assert(
    allCombinationsCollisionFree,
    `Zero bloom-head intersections across all 16 combinations (min clearance = ${minObservedClearance.toFixed(1)} > 0)`
  );
  assert(minObservedClearance > 0, `Clearance margin is strictly positive (min = +${minObservedClearance.toFixed(1)} units)`);
}

// ============================================================================
console.log(`\n======================================================`);
console.log(`Canonical Model Shared Bouquet 3D Results: ${testsPassed} passed, ${testsFailed} failed`);
console.log(`======================================================\n`);

if (testsFailed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
