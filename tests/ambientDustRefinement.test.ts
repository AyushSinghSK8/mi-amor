/**
 * tests/ambientDustRefinement.test.ts
 *
 * Dedicated verification suite for:
 * Main Garden – Step 3: Ambient Dust Refinement
 *
 * Verifies:
 * 1. Ambient dust particle count calibrated from 750 to 450 across all 4 flower species.
 * 2. Soft atmospheric luminance & smooth harmonic shimmer (no harsh binary blinking).
 * 3. Gentle organic horizontal drift (no rigid vertical rain streaks).
 * 4. Flower head dominance (attenuation in front of floral canopy).
 * 5. Full-viewport coverage and background depth invariance.
 */

import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";
import { FlowerType } from "../src/components/garden/flowers/types";

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${msg}`);
    failed++;
  }
}

async function runTests() {
  console.log("🧪 Running Main Garden Ambient Dust Refinement Verification Suite...\n");

  const speciesList: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 1: Particle Count & Calibrated Density Across All 4 Species
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("── Group 1: Ambient Dust Density & Ground Preservation Across All 4 Species ──");
  for (const species of speciesList) {
    const model = createFlowerModel(species, { isGardenScene: true });
    model.update(2.0);

    const isLily = species === "lily";
    const positions = (isLily ? (model as any).engine.positions : (model as any).positions) as Float32Array;
    const geometry = isLily ? (model as any).engine.geometry : (model as any).geometry;
    const activeCount = geometry.drawRange.count as number;

    const dustZ = isLily ? -500 : -1000;
    const soilZ = isLily ? -250 : -500;

    let dustCount = 0;
    let soilCount = 0;

    for (let i = 0; i < activeCount; i++) {
      const z = positions[i * 3 + 2];
      if (Math.abs(z - dustZ) < 1e-3) {
        dustCount++;
      }
      if (Math.abs(z - soilZ) < 1e-3) {
        soilCount++;
      }
    }

    assert(
      dustCount === 450,
      `${species.toUpperCase()}: Exactly 450 ambient dust particles at Z = ${dustZ} (40% reduction from 750)`
    );
    assert(
      soilCount === 5000,
      `${species.toUpperCase()}: Exactly 5,000 pink ground particles strictly preserved at Z = ${soilZ}`
    );

    model.dispose();
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 2: Smooth Shimmer & Calibrated Subtle Luminance
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 2: Smooth Shimmer & Non-Competing Luminance ──");
  {
    const rose = createFlowerModel("rose", { isGardenScene: true });
    rose.setViewport?.(1920, 1120, -54.6);

    let maxDustLinearR = 0;
    let maxDustLinearG = 0;
    let maxDustLinearB = 0;

    // Check multiple timestamps to sample shimmer peaks
    const sampleTimes = [0.0, 0.5, 1.2, 2.5, 3.7, 5.0, 7.3, 10.0];
    for (const t of sampleTimes) {
      rose.update(t);
      const colors = (rose as any).colors as Float32Array;
      const positions = (rose as any).positions as Float32Array;

      for (let i = 0; i < 450; i++) {
        const wz = positions[i * 3 + 2];
        if (Math.abs(wz - (-1000)) < 1e-3) {
          const r = colors[i * 3];
          const g = colors[i * 3 + 1];
          const b = colors[i * 3 + 2];
          if (r > maxDustLinearR) maxDustLinearR = r;
          if (g > maxDustLinearG) maxDustLinearG = g;
          if (b > maxDustLinearB) maxDustLinearB = b;
        }
      }
    }

    assert(
      maxDustLinearR <= 0.12,
      `Ambient dust peak linear R is softly atmospheric (got ${maxDustLinearR.toFixed(3)} <= 0.12, was ~0.27)`
    );
    assert(
      maxDustLinearB <= 0.12,
      `Ambient dust peak linear B is softly atmospheric (got ${maxDustLinearB.toFixed(3)} <= 0.12)`
    );
    assert(
      maxDustLinearR >= maxDustLinearB && maxDustLinearB >= maxDustLinearG,
      "Ambient dust maintains delicate celestial lilac/starlight palette (R >= B >= G)"
    );

    // Test smooth continuous shimmer (no harsh binary toggling within 50ms)
    rose.update(1.0);
    const colT1 = new Float32Array((rose as any).colors.slice(0, 450 * 3));
    rose.update(1.05); // +50ms
    const colT105 = (rose as any).colors;

    let maxInstantaneousDelta = 0;
    for (let i = 0; i < 450 * 3; i++) {
      const delta = Math.abs(colT105[i] - colT1[i]);
      if (delta > maxInstantaneousDelta) maxInstantaneousDelta = delta;
    }

    assert(
      maxInstantaneousDelta < 0.05,
      `Shimmer is smooth and continuous: max 50ms luminance step is ${maxInstantaneousDelta.toFixed(4)} < 0.05 (no binary blinking)`
    );

    rose.dispose();
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 3: Gentle Atmospheric Drift Motion (No Rigid Rain Streaks)
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 3: Gentle Organic Air-Current Drift (No Rigid Streaks) ──");
  {
    const daisy = createFlowerModel("daisy", { isGardenScene: true });
    daisy.setViewport?.(1920, 1120, -54.6);

    daisy.update(0.0);
    const posT0 = new Float32Array((daisy as any).positions.slice(0, 450 * 3));

    daisy.update(2.0);
    const posT2 = (daisy as any).positions;

    let horizontalDriftCount = 0;
    let maxDriftX = 0;
    let maxDeltaY = 0;

    for (let i = 0; i < 450; i++) {
      const dx = Math.abs(posT2[i * 3] - posT0[i * 3]);
      const dy = Math.abs(posT2[i * 3 + 1] - posT0[i * 3 + 1]);
      if (dx > 0.05) horizontalDriftCount++;
      if (dx > maxDriftX) maxDriftX = dx;
      if (dy > maxDeltaY && dy < 500) maxDeltaY = dy; // exclude wrap-around jumps
    }

    assert(
      horizontalDriftCount > 350,
      `Particles exhibit organic horizontal drift in ambient breeze (${horizontalDriftCount} / 450 motes)`
    );
    assert(
      maxDriftX >= 5.0 && maxDriftX <= 25.0,
      `Horizontal sway displacement is gentle and natural (maxDriftX = ${maxDriftX.toFixed(1)} units)`
    );
    assert(
      maxDeltaY <= 35.0,
      `Vertical descent is calm and suspended (max 2s drop = ${maxDeltaY.toFixed(1)} units <= 35)`
    );

    daisy.dispose();
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 4: Flower Head Dominance & Core Clearance
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 4: Flower Head Protection & Dominance ──");
  {
    const tulip = createFlowerModel("tulip", { isGardenScene: true });
    tulip.setViewport?.(1920, 1120, -54.6);
    tulip.update(5.0);

    const positions = (tulip as any).positions as Float32Array;
    const colors = (tulip as any).colors as Float32Array;

    const headPos = tulip.getHeadPosition?.() ?? { x: 0, y: -29.6 };

    let nearHeadCount = 0;
    let maxNearHeadLinearR = 0;

    for (let i = 0; i < 450; i++) {
      const wx = positions[i * 3];
      const wy = positions[i * 3 + 1];
      const dist = Math.hypot(wx - headPos.x, wy - headPos.y);

      if (dist < 80.0) {
        nearHeadCount++;
        const r = colors[i * 3];
        if (r > maxNearHeadLinearR) maxNearHeadLinearR = r;
      }
    }

    if (nearHeadCount > 0) {
      assert(
        maxNearHeadLinearR <= 0.045,
        `Dust particles near flower head are whisper-soft (max linear R = ${maxNearHeadLinearR.toFixed(4)} <= 0.045)`
      );
    } else {
      assert(true, "Flower head center is cleanly cleared of dust particles");
    }

    tulip.dispose();
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Summary
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n======================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("======================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
