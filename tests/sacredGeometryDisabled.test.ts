import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";
import { FlowerType } from "../src/components/garden/flowers/types";

function runTests() {
  console.log("🧪 Running Sacred Geometry Ring Removal Verification Suite (Step 1)...\n");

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

  const speciesList: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

  // ── Group 1: Verification Across All 4 Garden Flower Species ──
  console.log("── Group 1: Zero Sacred Geometry Points at Z = -900 / -450 (Main Garden) ──");

  for (const species of speciesList) {
    const model = createFlowerModel(species, { isGardenScene: true });
    model.update(15.0);

    const isLily = species === "lily";
    const positions = (isLily ? (model as any).engine.positions : (model as any).positions) as Float32Array;
    const geometry = isLily ? (model as any).engine.geometry : (model as any).geometry;
    const activeCount = geometry.drawRange.count as number;

    assert(activeCount > 0, `${species.toUpperCase()}: Model has active particles (got ${activeCount})`);

    // In LilyumEngine, canonical Z is multiplied by 0.5:
    //   - Rings: -900 * 0.5 = -450
    //   - Dust:  -1000 * 0.5 = -500
    //   - Soil:  -500 * 0.5 = -250
    // In Rose, Daisy, Tulip:
    //   - Rings: -900
    //   - Dust:  -1000
    //   - Soil:  -500
    const ringZ = isLily ? -450 : -900;
    const dustZ = isLily ? -500 : -1000;
    const soilZ = isLily ? -250 : -500;

    let ringPointsCount = 0;
    let soilPointsCount = 0;
    let dustPointsCount = 0;

    for (let i = 0; i < activeCount; i++) {
      const z = positions[i * 3 + 2];
      if (Math.abs(z - ringZ) < 1e-3) {
        ringPointsCount++;
      }
      if (Math.abs(z - soilZ) < 1e-3) {
        soilPointsCount++;
      }
      if (Math.abs(z - dustZ) < 1e-3) {
        dustPointsCount++;
      }
    }

    assert(
      ringPointsCount === 0,
      `${species.toUpperCase()}: Exactly 0 sacred geometry ring points at Z = ${ringZ} (was 2,660)`
    );
    assert(
      soilPointsCount === 5000,
      `${species.toUpperCase()}: Exactly 5,000 soil mound points strictly preserved at Z = ${soilZ}`
    );
    assert(
      dustPointsCount === 450,
      `${species.toUpperCase()}: Exactly 450 calibrated ambient dust points at Z = ${dustZ} (reduced from 750 for visual clarity)`
    );

    model.dispose();
  }

  // ── Group 2: Temporal Invariance Across Bloom Timeline ──
  console.log("\n── Group 2: Sacred Geometry Remains Zero Across All Lifecycle Timestamps ──");

  const testTimestamps = [0.0, 3.5, 7.0, 10.5, 14.0, 15.0, 25.0, 60.0];
  for (const species of speciesList) {
    const model = createFlowerModel(species, { isGardenScene: true });
    const isLily = species === "lily";
    const ringZ = isLily ? -450 : -900;
    let anyRingsFound = false;

    for (const t of testTimestamps) {
      model.update(t);
      const positions = (isLily ? (model as any).engine.positions : (model as any).positions) as Float32Array;
      const geometry = isLily ? (model as any).engine.geometry : (model as any).geometry;
      const count = geometry.drawRange.count as number;
      for (let i = 0; i < count; i++) {
        const z = positions[i * 3 + 2];
        if (Math.abs(z - ringZ) < 1e-3) {
          anyRingsFound = true;
          break;
        }
      }
      if (anyRingsFound) break;
    }

    assert(!anyRingsFound, `${species.toUpperCase()}: Zero rings generated across all timestamps t in [0s, 60s]`);
    model.dispose();
  }

  // ── Group 3: Bouquet Preview / Isolated Studio Compatibility ──
  console.log("\n── Group 3: Bouquet Preview / Isolated Studio Compatibility ──");

  for (const species of speciesList) {
    const previewModel = createFlowerModel(species, { isGardenScene: false });
    previewModel.update(10.0);
    const activeCount = (previewModel as any).geometry.drawRange.count as number || 0;
    assert(activeCount > 0, `${species.toUpperCase()} preview model instantiates and updates cleanly (got ${activeCount} particles)`);
    previewModel.dispose();
  }

  console.log("\n======================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("======================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
