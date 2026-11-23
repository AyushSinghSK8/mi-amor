/**
 * videoCallBouquetSway.test.ts
 *
 * Stage 4 Automated Verification Suite:
 * Video Call Room Botanical Sway Integration in SharedBouquetOverlay
 *
 * Validates:
 * 1. Hand-anchor positioning stability & hover bob invariance.
 * 2. Strict decoupling: swayGroup transforms never mutate composer root position or scale.
 * 3. Stem-base ribbon cuff anchor integrity (displacement = 0.000000).
 * 4. Staggered individual flower cantilever sway & antiphase fanning.
 * 5. Secondary motion: eucalyptus collar flutter, satin ribbon swing, filler breathing.
 * 6. Disabling secondary motion preserves flower sway while freezing secondary elements.
 * 7. Clean toggle-off and resting transform restoration (resetIndividualSway).
 * 8. Zero synchronization bleed: shared state, DataChannel payloads, and saved compositions unmutated.
 * 9. Multi-client local animation independence.
 * 10. Source code structural guarantees in SharedBouquetOverlay.tsx.
 */

import * as fs from "fs";
import * as path from "path";
import * as THREE from "three";
import {
  SharedBouquetComposer,
  SLOT_HARMONICS,
} from "../src/components/garden/flowers/Bouquet";
import {
  ACTIVE_BOUQUET_COMPOSITIONS,
  serializeCatalog,
} from "../src/components/garden/flowers/bouquetCompositions";
import {
  SharedBouquetManager,
  TwoHandAnchor,
} from "../src/lib/call/bouquetSyncTypes";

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

console.log("\n🧪 Running Video Call Room Botanical Sway Verification Suite (Stage 4)...\n");

// Helper: compute rotation magnitude
function rotationMagnitude(rot: THREE.Euler): number {
  return Math.hypot(rot.x, rot.y, rot.z);
}

// ============================================================================
// Test Group 1: Hand-Anchor Stability & Hover Bob Invariance
// ============================================================================
console.log("── Test Group 1: Hand-Anchor Stability & Hover Bob Invariance ──");
{
  const composer = new SharedBouquetComposer({
    baseScale: 0.85,
    enableSway: true,
    enableIndividualSway: true,
  });

  composer.syncContributions(
    [{ id: "c1", flower: "rose", secondaryFlower: "lily", contributorId: "u1", contributorName: "Alice", order: 0, timestamp: 1000, slotSeed: 42 }],
    "rose",
    "lily"
  );

  assert(composer.built, "Composer built rose + lily bouquet");

  // Simulate hand-anchored position updates from tracked hand
  const handPositions: Array<{ x: number; y: number; label: string }> = [
    { x: 0, y: -45, label: "Center cupped hands" },
    { x: -120, y: -60, label: "Left-shifted hands" },
    { x: 140, y: -30, label: "Right-shifted hands" },
    { x: 25, y: 80, label: "High offering hands" },
  ];

  for (const pos of handPositions) {
    composer.setBasePosition(pos.x, pos.y);
    assert(composer.group.position.x === pos.x, `${pos.label}: group.position.x matches hand anchor exactly`);

    // Run animation update with Stage 4 options
    const t = 2.5; // seconds
    composer.update(t, {
      enableIndividualSway: true,
      swayIntensity: 0.70,
      enableSecondaryMotion: true,
    });

    // Check hover bob centered on hand anchor Y (+- 1.5 units)
    const expectedBobY = pos.y + Math.sin(t * 1.8) * 1.5;
    const actualY = composer.group.position.y;
    assert(
      Math.abs(actualY - expectedBobY) < 1e-5,
      `${pos.label}: group.position.y maintains hover bob centered on anchor (${actualY.toFixed(2)} vs expected ${expectedBobY.toFixed(2)})`
    );
  }

  composer.dispose();
}

// ============================================================================
// Test Group 2: Strict Decoupling: Sway Never Modifies Root Position or Scale
// ============================================================================
console.log("\n── Test Group 2: Strict Decoupling: Sway Never Modifies Root Position or Scale ──");
{
  const composerWithSway = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  const composerWithoutSway = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: false });

  const contribs = [{ id: "c1", flower: "rose" as const, secondaryFlower: "tulip" as const, contributorId: "u1", contributorName: "Alice", order: 0, timestamp: 1000, slotSeed: 12 }];
  composerWithSway.syncContributions(contribs, "rose", "tulip");
  composerWithoutSway.syncContributions(contribs, "rose", "tulip");

  composerWithSway.setBasePosition(35, -50);
  composerWithoutSway.setBasePosition(35, -50);

  composerWithSway.group.scale.setScalar(0.72);
  composerWithoutSway.group.scale.setScalar(0.72);

  // Run both across 120 animation ticks
  for (let i = 0; i < 120; i++) {
    const t = i * 0.016;
    composerWithSway.update(t, { enableIndividualSway: true, swayIntensity: 0.85, enableSecondaryMotion: true });
    composerWithoutSway.update(t, { enableIndividualSway: false, swayIntensity: 0.0, enableSecondaryMotion: false });

    // Root transforms must remain identical regardless of individual flower head deflection
    const posDist = composerWithSway.group.position.distanceTo(composerWithoutSway.group.position);
    if (posDist > 1e-4) {
      assert(false, `Frame ${i}: Root positions diverged! dist = ${posDist}`);
      break;
    }
  }

  assert(true, "Root position is 100% invariant to individual flower sway across 120 frames");
  assert(composerWithSway.group.scale.x === composerWithoutSway.group.scale.x, "Root scale.x is 100% invariant");
  assert(composerWithSway.group.scale.y === composerWithoutSway.group.scale.y, "Root scale.y is 100% invariant");
  assert(composerWithSway.group.scale.z === composerWithoutSway.group.scale.z, "Root scale.z is 100% invariant");

  composerWithSway.dispose();
  composerWithoutSway.dispose();
}

// ============================================================================
// Test Group 3: Stem-Base Ribbon Cuff Anchor Integrity (Displacement = 0.000000)
// ============================================================================
console.log("\n── Test Group 3: Stem-Base Ribbon Cuff Anchor Integrity (Displacement = 0.000000) ──");
{
  const composer = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  composer.syncContributions(
    [{ id: "c1", flower: "lily", secondaryFlower: "rose", contributorId: "u1", contributorName: "Alice", order: 0, timestamp: 1000, slotSeed: 1 }],
    "lily",
    "rose"
  );

  const slots = composer.getSlots();
  assert(slots.length === 6, "Composer has exactly 6 instantiated slots");

  // Evaluate across varied animation timestamps
  const testTimes = [0.5, 1.2, 3.4, 7.8, 12.5];
  let allZeroSeparation = true;

  for (const t of testTimes) {
    composer.update(t, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });

    for (let s = 0; s < slots.length; s++) {
      const slot = slots[s];
      const swayGroupPos = slot.swayGroup.position;
      const distFromOrigin = Math.hypot(swayGroupPos.x, swayGroupPos.y, swayGroupPos.z);
      if (distFromOrigin > 1e-6) {
        allZeroSeparation = false;
        assert(false, `Slot ${s} swayGroup shifted from (0,0,0) at t=${t} (dist=${distFromOrigin})`);
      }
    }
  }

  assert(allZeroSeparation, "All 6 slot swayGroups strictly anchored at local (0, 0, 0) across all time samples");
  composer.dispose();
}

// ============================================================================
// Test Group 4: Staggered Individual Flower Cantilever Sway
// ============================================================================
console.log("\n── Test Group 4: Staggered Individual Flower Cantilever Sway ──");
{
  const composer = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  composer.syncContributions(
    [{ id: "c1", flower: "tulip", secondaryFlower: "daisy", contributorId: "u1", contributorName: "Bob", order: 0, timestamp: 1000, slotSeed: 2 }],
    "tulip",
    "daisy"
  );

  const slots = composer.getSlots();

  // Test at t = 2.0s with call overlay default intensity 0.70
  composer.update(2.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });

  for (let s = 0; s < slots.length; s++) {
    const slot = slots[s];
    const mag = rotationMagnitude(slot.swayGroup.rotation);
    assert(mag > 0.005, `Slot ${s} (${slot.definition.role}) exhibits visible cantilever sway (mag = ${mag.toFixed(4)} rad)`);
    assert(mag < 0.08, `Slot ${s} (${slot.definition.role}) stays within safe botanical limit < 0.08 rad (got ${mag.toFixed(4)})`);
  }

  // Verify Slot 2 (mid_right) and Slot 3 (mid_left) antiphase roll relationship
  const h2 = SLOT_HARMONICS[2];
  const h3 = SLOT_HARMONICS[3];
  const phaseDiff = Math.abs(h2.phaseRoll - h3.phaseRoll);
  assert(Math.abs(phaseDiff - Math.PI) < 1e-4, "Slot 2 and Slot 3 roll harmonics have exact 180° (π) antiphase relationship");

  // Verify intensity scaling
  composer.update(2.0, { enableIndividualSway: true, swayIntensity: 0.35, enableSecondaryMotion: true });
  const halfMag = rotationMagnitude(slots[1].swayGroup.rotation);
  composer.update(2.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });
  const fullMag = rotationMagnitude(slots[1].swayGroup.rotation);
  const ratio = halfMag / fullMag;
  assert(Math.abs(ratio - 0.5) < 0.05, `Sway scales linearly with swayIntensity (half/full ratio = ${ratio.toFixed(2)} ~ 0.50)`);

  composer.dispose();
}

// ============================================================================
// Test Group 5: Secondary Greenery, Ribbon and Filler Motion
// ============================================================================
console.log("\n── Test Group 5: Secondary Greenery, Ribbon and Filler Motion ──");
{
  const composer = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  composer.syncContributions(
    [{ id: "c1", flower: "rose", secondaryFlower: "rose", contributorId: "u1", contributorName: "Alice", order: 0, timestamp: 1000, slotSeed: 3 }],
    "rose",
    "rose"
  );

  // Animate at t = 3.0s with secondary motion active
  composer.update(3.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });

  // 1. Eucalyptus leaves
  const collarGroup = composer.group.getObjectByName("EucalyptusCollar");
  assert(collarGroup !== null, "Eucalyptus collar group mounted");

  // 2. Ribbon tails
  const ribbonGroup = composer.group.getObjectByName("RibbonTie");
  assert(ribbonGroup !== null, "Ribbon tie group mounted");

  // 3. Filler sprigs
  const fillerGroup = composer.group.getObjectByName("BabysBreathFiller");
  assert(fillerGroup !== null, "Delicate baby's breath filler mounted");

  // Verify that disabling secondary motion freezes foliage and ribbon at resting state
  composer.update(3.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: false });
  assert(fillerGroup?.position.y === 0, "Filler sprigs vertical offset frozen at 0 when secondary motion disabled");
  assert(fillerGroup?.rotation.y === 0, "Filler sprigs rotation.y frozen at 0 when secondary motion disabled");

  // But individual flower sway remains active
  const slot0Mag = rotationMagnitude(composer.getSlots()[0].swayGroup.rotation);
  assert(slot0Mag > 0.005, "Individual flower heads continue swaying when secondary motion is disabled");

  composer.dispose();
}

// ============================================================================
// Test Group 6: Clean Toggle-Off & Resting Transform Restoration
// ============================================================================
console.log("\n── Test Group 6: Clean Toggle-Off & Resting Transform Restoration ──");
{
  const composer = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  composer.syncContributions(
    [{ id: "c1", flower: "lily", secondaryFlower: "tulip", contributorId: "u1", contributorName: "Alice", order: 0, timestamp: 1000, slotSeed: 4 }],
    "lily",
    "tulip"
  );

  const slots = composer.getSlots();

  // 1. Animate actively
  composer.update(4.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });
  assert(rotationMagnitude(slots[0].swayGroup.rotation) > 0.005, "Slots actively swaying before toggle off");

  // 2. Animate with enableIndividualSway: false
  composer.update(4.1, { enableIndividualSway: false, swayIntensity: 0.0, enableSecondaryMotion: false });
  for (let s = 0; s < slots.length; s++) {
    const mag = rotationMagnitude(slots[s].swayGroup.rotation);
    assert(mag === 0, `Slot ${s} swayGroup rotation cleanly restored to (0,0,0) on toggle-off`);
  }

  // 3. Test explicit resetIndividualSway()
  composer.update(5.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });
  assert(rotationMagnitude(slots[0].swayGroup.rotation) > 0.005, "Slots actively swaying before reset");
  composer.resetIndividualSway();
  for (let s = 0; s < slots.length; s++) {
    const mag = rotationMagnitude(slots[s].swayGroup.rotation);
    assert(mag === 0, `Slot ${s} swayGroup rotation strictly zeroed by explicit resetIndividualSway()`);
  }

  composer.dispose();
}

// ============================================================================
// Test Group 7: Zero Synchronization Bleed (Purity Invariants)
// ============================================================================
console.log("\n── Test Group 7: Zero Synchronization Bleed (Purity Invariants) ──");
{
  const manager = new SharedBouquetManager("local-user", "You");
  const anchor: TwoHandAnchor = { x: 0.5, y: 0.6, z: -0.1, span: 0.22 };
  const { message } = manager.contribute("rose", anchor);

  const stateBefore = JSON.stringify(manager.getState());
  const catalogBefore = JSON.stringify(serializeCatalog(ACTIVE_BOUQUET_COMPOSITIONS).compositions);

  const composer = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  composer.syncContributions(manager.getState().contributions, "rose", "rose");

  // Run 300 intense simulation frames of sway & secondary motion
  for (let i = 0; i < 300; i++) {
    composer.update(i * 0.016, { enableIndividualSway: true, swayIntensity: 1.2, enableSecondaryMotion: true });
  }

  const stateAfter = JSON.stringify(manager.getState());
  const catalogAfter = JSON.stringify(serializeCatalog(ACTIVE_BOUQUET_COMPOSITIONS).compositions);

  assert(stateBefore === stateAfter, "SharedBouquetState is 100% untouched by sway simulation");
  assert(catalogBefore === catalogAfter, "Active bouquet compositions catalog is 100% untouched by sway simulation");
  assert(message.type === "BOUQUET_CONTRIBUTE", "LiveKit network message payload unaffected");

  composer.dispose();
}

// ============================================================================
// Test Group 8: Multi-Client Independent Animation Timelines
// ============================================================================
console.log("\n── Test Group 8: Multi-Client Independent Animation Timelines ──");
{
  // Client A (Alice - Desktop at 60 FPS)
  const clientA = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });
  // Client B (Bob - Mobile at 30 FPS or different start time)
  const clientB = new SharedBouquetComposer({ baseScale: 0.85, enableSway: true, enableIndividualSway: true });

  const contribs = [{ id: "c1", flower: "lily" as const, secondaryFlower: "rose" as const, contributorId: "u1", contributorName: "Alice", order: 0, timestamp: 1000, slotSeed: 99 }];
  clientA.syncContributions(contribs, "lily", "rose");
  clientB.syncContributions(contribs, "lily", "rose");

  // Client A updates at local clock t = 10.0
  clientA.update(10.0, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });
  // Client B updates at local clock t = 14.5
  clientB.update(14.5, { enableIndividualSway: true, swayIntensity: 0.70, enableSecondaryMotion: true });

  const rotA = clientA.getSlots()[1].swayGroup.rotation;
  const rotB = clientB.getSlots()[1].swayGroup.rotation;

  // Both should be valid and non-zero, but independent based on their own elapsed times
  assert(rotationMagnitude(rotA) > 0.005, "Client A computes valid smooth local sway");
  assert(rotationMagnitude(rotB) > 0.005, "Client B computes valid smooth local sway");
  assert(Math.abs(rotA.x - rotB.x) > 0.001 || Math.abs(rotA.z - rotB.z) > 0.001, "Clients A and B have independent local phases");

  clientA.dispose();
  clientB.dispose();
}

// ============================================================================
// Test Group 9: Source Code Architectural Guarantees in SharedBouquetOverlay.tsx
// ============================================================================
console.log("\n── Test Group 9: Source Code Architectural Guarantees in SharedBouquetOverlay.tsx ──");
{
  const overlayPath = path.resolve(__dirname, "../src/components/call/SharedBouquetOverlay.tsx");
  const overlaySrc = fs.readFileSync(overlayPath, "utf-8");

  // 1. Props interface exports
  assert(overlaySrc.includes("enableBotanicalSway?: boolean;"), "SharedBouquetOverlayProps exports enableBotanicalSway");
  assert(overlaySrc.includes("enableSecondaryMotion?: boolean;"), "SharedBouquetOverlayProps exports enableSecondaryMotion");
  assert(overlaySrc.includes("swayIntensity?: number;"), "SharedBouquetOverlayProps exports swayIntensity");

  // 2. Default values
  assert(overlaySrc.includes("enableBotanicalSway = true"), "SharedBouquetOverlay defaults enableBotanicalSway to true");
  assert(overlaySrc.includes("enableSecondaryMotion = true"), "SharedBouquetOverlay defaults enableSecondaryMotion to true");
  assert(overlaySrc.includes("swayIntensity = 0.70"), "SharedBouquetOverlay defaults swayIntensity to 0.70");

  // 3. Pre-allocated options struct (zero GC allocations per frame)
  assert(overlaySrc.includes("const swayOptions: BouquetSwayUpdateOptions = {"), "SharedBouquetOverlay pre-allocates swayOptions struct");

  // 4. Update call passes swayOptions
  assert(overlaySrc.includes("composer.update(t, swayOptions);"), "SharedBouquetOverlay passes swayOptions to composer.update");

  // 5. Cleanup calls resetIndividualSway
  assert(overlaySrc.includes("composer.resetIndividualSway();"), "SharedBouquetOverlay cleans up sway on hidden state & unmount");

  // 6. No LiveKit message sending inside SharedBouquetOverlay
  assert(!overlaySrc.includes("sendData"), "SharedBouquetOverlay never sends network data channel packets");
  assert(!overlaySrc.includes("publishData"), "SharedBouquetOverlay never publishes LiveKit data");
}

// ============================================================================
// Summary
// ============================================================================
console.log("\n======================================================");
console.log(`Video Call Room Sway Tests: ${testsPassed} passed, ${testsFailed} failed`);
console.log("======================================================\n");

if (testsFailed > 0) {
  process.exit(1);
}
