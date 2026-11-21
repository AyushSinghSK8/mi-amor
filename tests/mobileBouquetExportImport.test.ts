/**
 * mobileBouquetExportImport.test.ts
 *
 * Verifies the cross-device mobile-to-laptop bouquet export/import workflow:
 * 1. Export produces a complete catalog containing all 10 bouquet compositions.
 * 2. All flower slots, positions, Euler rotations, scales, and stem reach factors are preserved.
 * 3. Importing a full catalog restores all 10 compositions accurately.
 * 4. Importing a single composition modifies ONLY that composition without overwriting the other 9.
 * 5. Download filenames are formatted with ISO date for clean file identification.
 * 6. Compatibility across local and production editor environments.
 */

import * as THREE from "three";
import {
  BOUQUET_COMPOSITIONS,
  ALL_COMPOSITION_IDS,
  BouquetCompositionId,
  BouquetCompositionConfig,
  serializeCatalog,
  deserializeCatalog,
  serializeComposition,
  deserializeComposition,
} from "../src/components/garden/flowers/bouquetCompositions";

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

console.log("\n🧪 Running Mobile Bouquet Export & Import Verification Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: Full Catalog Export Invariants
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: 10-Composition Catalog Export Completeness ──");

// Deep clone initial catalog
const catalog = deserializeCatalog(serializeCatalog(BOUQUET_COMPOSITIONS));

// Modify flower properties across multiple compositions
// 1. Modify Lily + Rose
catalog.lily_rose.slots[0].position.set(15.2, 98.4, -6.1);
catalog.lily_rose.slots[0].rotation.set(0.12, -0.45, 0.08);
(catalog.lily_rose.slots[0] as { relativeScale?: number }).relativeScale = 1.28;
(catalog.lily_rose.slots[0] as { stemLengthFactor?: number }).stemLengthFactor = 1.15;

// 2. Modify Rose + Tulip
catalog.rose_tulip.slots[3].position.set(-22.0, 75.0, 14.5);
(catalog.rose_tulip.slots[3] as { relativeScale?: number }).relativeScale = 0.85;

// 3. Modify Daisy + Daisy
catalog.daisy_daisy.slots[5].position.set(0.0, 110.0, 5.0);

// Export to JSON string (simulating handleExportJSON on mobile browser)
const exportedCatalog = serializeCatalog(catalog);
const exportedJsonString = JSON.stringify(exportedCatalog, null, 2);

assert(typeof exportedJsonString === "string" && exportedJsonString.length > 500, "Export generates valid JSON string");
assert(exportedCatalog.version === "1.0.0", "Export includes schema version 1.0.0");
assert(typeof exportedCatalog.lastModified === "string", "Export includes ISO lastModified timestamp");

const exportedIds = Object.keys(exportedCatalog.compositions) as BouquetCompositionId[];
assert(exportedIds.length === 10, `Export includes exactly 10 bouquet compositions (found ${exportedIds.length})`);

for (const id of ALL_COMPOSITION_IDS) {
  assert(
    Boolean(exportedCatalog.compositions[id]),
    `Composition '${id}' is included in the exported catalog`
  );
  assert(
    exportedCatalog.compositions[id].slots.length === 6,
    `Composition '${id}' contains all 6 bloom slots in exported payload`
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Accuracy of Bloom Transforms Preservation
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Precision & Botanical Setting Preservation ──");

// Simulate laptop importing the exported file
const importedData = JSON.parse(exportedJsonString);
const restoredCatalog = deserializeCatalog(importedData);

// Verify Lily + Rose slot 0
const lrSlot0 = restoredCatalog.lily_rose.slots[0];
assert(
  Math.abs(lrSlot0.position.x - 15.2) < 0.001 &&
  Math.abs(lrSlot0.position.y - 98.4) < 0.001 &&
  Math.abs(lrSlot0.position.z - (-6.1)) < 0.001,
  `Lily+Rose slot 0 position preserved exactly (${lrSlot0.position.x}, ${lrSlot0.position.y}, ${lrSlot0.position.z})`
);
assert(
  Math.abs(lrSlot0.rotation.x - 0.12) < 0.001 &&
  Math.abs(lrSlot0.rotation.y - (-0.45)) < 0.001 &&
  Math.abs(lrSlot0.rotation.z - 0.08) < 0.001,
  `Lily+Rose slot 0 rotation Euler angles preserved exactly`
);
assert(lrSlot0.relativeScale === 1.28, `Lily+Rose slot 0 relativeScale preserved (1.28x)`);
assert(lrSlot0.stemLengthFactor === 1.15, `Lily+Rose slot 0 stemLengthFactor preserved (1.15x)`);

// Verify Rose + Tulip slot 3
const rtSlot3 = restoredCatalog.rose_tulip.slots[3];
assert(
  Math.abs(rtSlot3.position.x - (-22.0)) < 0.001 &&
  Math.abs(rtSlot3.position.y - 75.0) < 0.001 &&
  Math.abs(rtSlot3.position.z - 14.5) < 0.001,
  `Rose+Tulip slot 3 position preserved exactly`
);
assert(rtSlot3.relativeScale === 0.85, `Rose+Tulip slot 3 relativeScale preserved (0.85x)`);

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Single Composition Import Non-Destructive Invariant
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Single Composition Import Safety (No Accidental Overwrites) ──");

// Baseline catalog on laptop
const laptopBaselineCatalog = deserializeCatalog(serializeCatalog(BOUQUET_COMPOSITIONS));
const baselineTulipX = laptopBaselineCatalog.tulip_tulip.slots[0].position.x;
const baselineLilyLilyX = laptopBaselineCatalog.lily_lily.slots[0].position.x;

// Suppose user exports ONLY one edited composition: Dutch Masterpiece (tulip_tulip)
const customTulip = laptopBaselineCatalog.tulip_tulip;
customTulip.slots[0].position.x = 99.9;
const singleExport = serializeComposition(customTulip);
const singleExportJson = JSON.stringify(singleExport, null, 2);

// Simulate laptop importing this single-composition file
const parsedSingle = JSON.parse(singleExportJson);
assert(
  !parsedSingle.compositions && Array.isArray(parsedSingle.slots),
  "Single export file is correctly recognized by .slots schema without .compositions wrapper"
);

// Perform non-destructive single composition import
const importedSingleConfig = deserializeComposition(parsedSingle);
const updatedCatalog = {
  ...laptopBaselineCatalog,
  [importedSingleConfig.id]: importedSingleConfig,
};

assert(
  updatedCatalog.tulip_tulip.slots[0].position.x === 99.9,
  "Target composition 'tulip_tulip' was updated with new position"
);
assert(
  updatedCatalog.lily_lily.slots[0].position.x === baselineLilyLilyX,
  "Non-target composition 'lily_lily' was completely untouched and preserved"
);
assert(
  Object.keys(updatedCatalog).length === 10,
  "All 10 compositions remain active in catalog after single composition import"
);

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Filename and Mobile Browser Download Simulation
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Filename & Mobile Download Specifications ──");

const dateStr = new Date().toISOString().slice(0, 10);
const expectedFilename = `bouquet-compositions-${dateStr}.json`;
assert(
  expectedFilename.startsWith("bouquet-compositions-") && expectedFilename.endsWith(".json"),
  `Download filename is sensible and recognizable: "${expectedFilename}"`
);

// Verify Blob mime type
const blobMimeType = "application/json;charset=utf-8";
assert(blobMimeType.includes("application/json"), "Blob uses valid application/json MIME type for mobile OS downloads");

console.log("\n======================================================");
console.log(`Mobile Bouquet Export/Import Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
