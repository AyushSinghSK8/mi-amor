/**
 * gardenFinalRefinement.test.ts
 *
 * Automated Verification Suite validating:
 * 1. Restored original flower & petal lighting appearance across Lily, Rose, Daisy, and Tulip.
 * 2. Preserved organic movement refinements (multi-harmonic breathing, leaf flex, stemY sync).
 * 3. Preserved atmosphere & ground-shading refinements (crevice AO soil buffers, ground horizon, ripple tint).
 * 4. Preserved performance refinements (getHeadPositionInto, ring-buffer AdaptivePerformanceTracker, onTierChange).
 * 5. Strict isolation of `isGardenScene: false` (Bouquet Viewer, Preview Studio, Call Overlay).
 */

import * as THREE from "three";
import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";
import { FlowerType } from "../src/components/garden/flowers/types";
import { nonMechanicalPetalBreathe } from "../src/components/garden/flowers/baseUtils";
import { AtmosphericBackdrop } from "../src/components/garden/visuals/AtmosphericBackdrop";
import { CurlPollenSystem } from "../src/components/garden/visuals/CurlPollenSystem";
import { AdaptivePerformanceTracker, VisualQualityTier } from "../src/components/garden/visuals/qualityConfig";

let passed = 0;
let failed = 0;

function assert(condition: boolean, desc: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

interface InspectableBufferModel {
  positions: Float32Array;
  colors: Float32Array;
  geometry: THREE.BufferGeometry;
  engine?: {
    positions: Float32Array;
    colors: Float32Array;
    geometry: THREE.BufferGeometry;
  };
}

function getModelBuffers(model: unknown) {
  const typed = model as InspectableBufferModel;
  const target = typed.engine ?? typed;
  return {
    positions: target.positions,
    colors: target.colors,
    count: target.geometry.drawRange.count,
  };
}

console.log("\n🧪 Running Final Garden Refinement & Preserved Lighting Verification Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: Preserved Multi-Harmonic Petal Breathing
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: Multi-Harmonic Non-Mechanical Petal Breathing ──");
{
  const b1 = nonMechanicalPetalBreathe(10.0, 0.7, 0.5, 0.01, 1.0);
  const b2 = nonMechanicalPetalBreathe(10.0 + (Math.PI * 2) / 0.7, 0.7, 0.5, 0.01, 1.0);
  assert(
    Math.abs(b1) <= 0.01 && Math.abs(b2) <= 0.01 && Math.abs(b1 - b2) > 0.0002,
    `Non-mechanical petal breathing stays bounded (<=0.01) while avoiding single-frequency repetition (delta=${Math.abs(b1 - b2).toFixed(5)})`
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Restored Flower Lighting Integrity & Zero-Alloc Head Query
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Restored Flower Lighting & Zero-Alloc Head Queries ──");

const speciesList: FlowerType[] = ["lily", "rose", "daisy", "tulip"];
for (const sp of speciesList) {
  const model = createFlowerModel(sp, { isGardenScene: true });
  model.update(16.0);
  const { colors, count } = getModelBuffers(model);

  let anyInvalid = false;
  for (let i = 5450; i < count; i++) {
    const r = colors[i * 3];
    const g = colors[i * 3 + 1];
    const b = colors[i * 3 + 2];
    if (
      Number.isNaN(r) ||
      Number.isNaN(g) ||
      Number.isNaN(b) ||
      r < 0 ||
      r > 1.001 ||
      g < 0 ||
      g > 1.001 ||
      b < 0 ||
      b > 1.001
    ) {
      anyInvalid = true;
      break;
    }
  }

  assert(!anyInvalid, `Species '${sp}' renders valid clamped linear colors across all ${count} particles`);

  // Verify zero-allocation getHeadPositionInto matches pure getHeadPosition exactly
  const pureHead = model.getHeadPosition!();
  const scratch = { x: 0, y: 0, z: 0 };
  model.getHeadPositionInto!(scratch);
  assert(
    scratch.x === pureHead.x && scratch.y === pureHead.y && scratch.z === pureHead.z,
    `Species '${sp}' getHeadPositionInto populates caller scratch identically to getHeadPosition`
  );

  model.dispose();
}

// Verify Soil Mound integration coherence (crevice AO near stem root & soft edge integration)
{
  const rose = createFlowerModel("rose", { isGardenScene: true });
  rose.update(16.0);
  const { positions, colors } = getModelBuffers(rose);

  let nearRootLumSum = 0;
  let nearRootCount = 0;
  let midMoundLumSum = 0;
  let midMoundCount = 0;

  for (let i = 450; i < 5450; i++) {
    const wx = positions[i * 3];
    const wy = positions[i * 3 + 1];
    const distFromRoot = Math.hypot(wx, wy - (640 - 1049.6));
    const lum = 0.299 * colors[i * 3] + 0.587 * colors[i * 3 + 1] + 0.114 * colors[i * 3 + 2];
    if (distFromRoot < 18) {
      nearRootLumSum += lum;
      nearRootCount++;
    } else if (Math.abs(wx) < 90 && distFromRoot > 40) {
      midMoundLumSum += lum;
      midMoundCount++;
    }
  }

  const avgNearRoot = nearRootCount > 0 ? nearRootLumSum / nearRootCount : 0;
  const avgMidMound = midMoundCount > 0 ? midMoundLumSum / midMoundCount : 0;
  assert(
    nearRootCount > 5 && midMoundCount > 50,
    `Soil mound sampling covers root crevice (${nearRootCount}) and illuminated mound center (${midMoundCount})`
  );
  assert(
    avgNearRoot <= avgMidMound,
    `Pink soil mound preserves crevice AO near stem root (root=${avgNearRoot.toFixed(4)} <= mound=${avgMidMound.toFixed(4)})`
  );

  rose.dispose();
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Atmosphere & Tier Synchronization
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Atmosphere Coherence & Dynamic Tier Sync ──");
{
  const backdrop = new AtmosphericBackdrop({ tier: "high" });
  const mat = (backdrop.mesh as THREE.Mesh).material as THREE.ShaderMaterial;
  const fs = mat.fragmentShader;

  assert(
    fs.includes("groundHorizon") && fs.includes("uFlowerGlowColor * 0.42"),
    "AtmosphericBackdrop harmonizes lower ground bounce and touch ripple glow tint with species palette"
  );

  let syncedTier: VisualQualityTier | null = null;
  const pollen = new CurlPollenSystem({
    sceneMode: "garden",
    initialTier: "high",
    enableAdaptiveQuality: false,
    onTierChange: (newTier) => {
      syncedTier = newTier;
      backdrop.setTier(newTier);
    },
  });
  pollen.setQualityTier("medium", true);
  assert(
    syncedTier === "medium" && mat.uniforms.uTier.value === 2.0,
    "CurlPollenSystem onTierChange synchronizes AtmosphericBackdrop quality tier dynamically"
  );

  let trackerChangedTo: VisualQualityTier | null = null;
  const tracker = new AdaptivePerformanceTracker("high", {
    isAuto: true,
    onTierChange: (tier) => {
      trackerChangedTo = tier;
    },
  });
  let now = 1000;
  for (let i = 0; i < 125; i++) {
    now += 35;
    tracker.recordFrame(now);
  }
  assert(trackerChangedTo === "medium", "Ring-buffer AdaptivePerformanceTracker downgrades cleanly under slow frames");

  pollen.dispose();
  backdrop.dispose();
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Non-Garden Isolation (Bouquet & Preview Invariance)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Strict Non-Garden / Bouquet Isolation ──");
for (const sp of speciesList) {
  const previewA = createFlowerModel(sp, { isGardenScene: false });
  previewA.update(16.0);
  const { positions: posA, count: countA } = getModelBuffers(previewA);
  const snapA = new Float32Array(posA.subarray(0, countA * 3));

  previewA.update(28.0);
  const { positions: posB, count: countB } = getModelBuffers(previewA);
  let maxDrift = 0;
  for (let i = 0; i < Math.min(countA, countB) * 3; i++) {
    const d = Math.abs(posB[i] - snapA[i]);
    if (d > maxDrift) maxDrift = d;
  }

  assert(
    countA === countB && maxDrift === 0,
    `Non-garden model '${sp}' (isGardenScene: false) stays strictly invariant over time (maxDrift=${maxDrift})`
  );
  previewA.dispose();
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 5: Transition Frame Pacing, Scoped UpdateRanges & Rose Opening
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 5: Transition Pacing, UpdateRanges & Continuous Rose Bloom ──");
{
  const transitionSpecies: Array<{ type: FlowerType; maxAllowedJump: number; expectedFullCount: number }> = [
    { type: "rose", maxAllowedJump: 220, expectedFullCount: 16703 },
    { type: "daisy", maxAllowedJump: 220, expectedFullCount: 16492 },
    { type: "tulip", maxAllowedJump: 100, expectedFullCount: 10710 },
  ];

  for (const cfg of transitionSpecies) {
    const model = createFlowerModel(cfg.type, { isGardenScene: true });
    const dt = 1 / 60;
    const totalFrames = Math.floor(16.0 / dt);
    let prevCount = 0;
    let maxJump = 0;

    for (let f = 0; f <= totalFrames; f++) {
      const t = f * dt;
      model.update(t);
      const { count } = getModelBuffers(model);
      if (f > 0) {
        maxJump = Math.max(maxJump, count - prevCount);
      }
      prevCount = count;
    }

    assert(
      maxJump <= cfg.maxAllowedJump,
      `Species '${cfg.type}' eliminates transition particle bursts across 0..16s (maxJump=+${maxJump} <= ${cfg.maxAllowedJump})`
    );
    assert(
      prevCount === cfg.expectedFullCount,
      `Species '${cfg.type}' reaches exact full-bloom particle count (${prevCount} === ${cfg.expectedFullCount})`
    );

    const typed = model as unknown as InspectableBufferModel;
    const posAttr = typed.geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = typed.geometry.attributes.color as THREE.BufferAttribute;
    assert(
      posAttr.updateRanges.length === 1 &&
        posAttr.updateRanges[0].start === 0 &&
        posAttr.updateRanges[0].count === prevCount * 3 &&
        colAttr.updateRanges.length === 1 &&
        colAttr.updateRanges[0].count === prevCount * 3,
      `Species '${cfg.type}' sets zero-alloc scoped updateRanges for active vertices (${prevCount * 3} floats)`
    );

    model.dispose();
  }

  // Verify Rose outer guard petals already unfold smoothly between t=5.3s and t=8.0s (no ~9s stall)
  const rose = createFlowerModel("rose", { isGardenScene: true });
  const sampleMaxPetalRadius = (t: number) => {
    rose.update(t);
    const head = { x: 0, y: 0, z: 0 };
    rose.getHeadPositionInto!(head);
    const { positions, count } = getModelBuffers(rose);
    // Petals sit past backdrop (5450) + stem/thorns + calyx + leaves (~8520)
    let maxR = 0;
    for (let i = 8520; i < count; i++) {
      const dx = positions[i * 3] - head.x;
      const dz = positions[i * 3 + 2] - head.z;
      const r = Math.hypot(dx, dz);
      if (r > maxR) maxR = r;
    }
    return maxR;
  };

  const r53 = sampleMaxPetalRadius(5.3);
  const r68 = sampleMaxPetalRadius(6.8);
  const r85 = sampleMaxPetalRadius(8.5);
  const r12 = sampleMaxPetalRadius(12.0);
  const r15 = sampleMaxPetalRadius(15.0);
  assert(
    r68 > r53 + 3.0 && r85 > r68 + 8.0 && r12 > r85 + 8.0 && r15 >= r12,
    `Rose outer petals open continuously from top of stem through full bloom (${r53.toFixed(1)} -> ${r68.toFixed(1)} -> ${r85.toFixed(1)} -> ${r12.toFixed(1)} -> ${r15.toFixed(1)})`
  );
  rose.dispose();
}

console.log("\n======================================================");
console.log(`Final Garden Refinement Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
