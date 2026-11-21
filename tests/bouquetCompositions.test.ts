/**
 * Automated Verification Suite for the 10 Art-Directed Bouquet Compositions
 *
 * Validates:
 * 1. All 10 unique flower species combinations are defined.
 * 2. Every composition contains exactly 6 intentional bloom slots.
 * 3. Pairwise physical clearances across all 15 bloom pairs are strictly positive (> 0)
 *    accounting for actual species dimensions (lily, rose, daisy, tulip).
 * 4. Foliage collar contains multi-tiered leaf placements.
 * 5. Deterministic lookup via getBouquetComposition(prim, sec).
 * 6. Instantiation and rendering with SharedBouquetComposer.
 */

import {
  BOUQUET_COMPOSITIONS,
  ALL_COMPOSITION_IDS,
  getBouquetComposition,
  verifyCompositionClearance,
} from "../src/components/garden/flowers/bouquetCompositions";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";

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

console.log("\n🧪 Running 10 Art-Directed Bouquet Compositions Test Suite...\n");

// ============================================================================
console.log("── Test Group 1: Catalog Integrity & Completeness ──");
// ============================================================================
{
  assert(ALL_COMPOSITION_IDS.length === 10, "Catalog defines exactly 10 unique compositions");

  for (const id of ALL_COMPOSITION_IDS) {
    const comp = BOUQUET_COMPOSITIONS[id];
    assert(comp !== undefined, `Composition ${id} is defined`);
    assert(comp.slots.length === 6, `Composition ${id} has exactly 6 intentional bloom slots`);
    assert(comp.foliagePlacements.length >= 18, `Composition ${id} has rich foliage collar (got ${comp.foliagePlacements.length} leaves)`);
    assert(comp.title.length > 0, `Composition ${id} has a florist title: "${comp.title}"`);
  }
}

// ============================================================================
console.log("\n── Test Group 2: Collision Elimination Across All 10 Compositions ──");
// ============================================================================
{
  for (const id of ALL_COMPOSITION_IDS) {
    const comp = BOUQUET_COMPOSITIONS[id];
    const clearance = verifyCompositionClearance(comp);

    assert(
      clearance.isCollisionFree,
      `Zero bloom collisions in ${id} (min clearance = +${clearance.minClearance} units)`,
      `Collision detected: slot ${clearance.worstPair.i} & ${clearance.worstPair.j}, dist=${clearance.worstPair.dist}, req=${clearance.worstPair.req}`
    );
    assert(
      clearance.minClearance >= 1.0,
      `Composition ${id} maintains positive clearance buffer (min clearance = ${clearance.minClearance} >= 1.0)`
    );
  }
}

// ============================================================================
console.log("\n── Test Group 3: Dynamic Lookup Resolution ──");
// ============================================================================
{
  // Monochromatic
  assert(getBouquetComposition("lily", "lily").id === "lily_lily", "lily + lily resolves to lily_lily");
  assert(getBouquetComposition("rose", "rose").id === "rose_rose", "rose + rose resolves to rose_rose");
  assert(getBouquetComposition("daisy", "daisy").id === "daisy_daisy", "daisy + daisy resolves to daisy_daisy");
  assert(getBouquetComposition("tulip", "tulip").id === "tulip_tulip", "tulip + tulip resolves to tulip_tulip");

  // Dual combinations (order-independent)
  assert(getBouquetComposition("lily", "rose").id === "lily_rose", "lily + rose resolves to lily_rose");
  assert(getBouquetComposition("rose", "lily").id === "lily_rose", "rose + lily resolves symmetrically to lily_rose");

  assert(getBouquetComposition("lily", "daisy").id === "lily_daisy", "lily + daisy resolves to lily_daisy");
  assert(getBouquetComposition("daisy", "lily").id === "lily_daisy", "daisy + lily resolves symmetrically to lily_daisy");

  assert(getBouquetComposition("lily", "tulip").id === "lily_tulip", "lily + tulip resolves to lily_tulip");
  assert(getBouquetComposition("tulip", "lily").id === "lily_tulip", "tulip + lily resolves symmetrically to lily_tulip");

  assert(getBouquetComposition("rose", "daisy").id === "rose_daisy", "rose + daisy resolves to rose_daisy");
  assert(getBouquetComposition("daisy", "rose").id === "rose_daisy", "daisy + rose resolves symmetrically to rose_daisy");

  assert(getBouquetComposition("rose", "tulip").id === "rose_tulip", "rose + tulip resolves to rose_tulip");
  assert(getBouquetComposition("tulip", "rose").id === "rose_tulip", "tulip + rose resolves symmetrically to rose_tulip");

  assert(getBouquetComposition("daisy", "tulip").id === "daisy_tulip", "daisy + tulip resolves to daisy_tulip");
  assert(getBouquetComposition("tulip", "daisy").id === "daisy_tulip", "tulip + daisy resolves symmetrically to daisy_tulip");
}

// ============================================================================
console.log("\n── Test Group 4: Composer Instantiation of All 10 Compositions ──");
// ============================================================================
{
  const composer = new SharedBouquetComposer();

  for (const id of ALL_COMPOSITION_IDS) {
    composer.setComposition(id);
    assert(composer.getBloomCount() === 6, `Composer successfully rendered 6 blooms for ${id}`);
    assert(composer.group.children.length === 1, `BouquetRoot mounted in scene for ${id}`);
    const active = composer.getActiveComposition();
    assert(active?.id === id, `Active composition matches ${id}`);
  }

  composer.dispose();
  assert(composer.group.children.length === 0, "Composer emptied scene on disposal");
}

// ============================================================================
console.log(`\n======================================================`);
console.log(`10 Art-Directed Bouquet Results: ${testsPassed} passed, ${testsFailed} failed`);
console.log(`======================================================\n`);

if (testsFailed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
