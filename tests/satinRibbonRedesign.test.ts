import * as THREE from "three";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";
import { FlowerType } from "../src/components/garden/flowers/types";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("🧪 Running Satin Ribbon Redesign Integration Verification Suite...\n");

// ── Test Group 1: Palette Coordination Across Flower Species ──
console.log("── Test Group 1: Palette Coordination ──");
const rosePalette = SharedBouquetComposer.getRibbonSatinPalette("rose", "rose");
assert(rosePalette.color === 0xfcf1f3, "Rose bouquet resolves Rose-Blush Pearl Satin color");
assert(rosePalette.sheenColor === 0xffeef2, "Rose bouquet resolves soft rose-gold sheen");

const lilyPalette = SharedBouquetComposer.getRibbonSatinPalette("lily", "lily");
assert(lilyPalette.color === 0xfbf8f5, "Lily bouquet resolves Alabaster Pearl Satin color");
assert(lilyPalette.sheenColor === 0xffffff, "Lily bouquet resolves pure pearl sheen");

const tulipPalette = SharedBouquetComposer.getRibbonSatinPalette("tulip", "tulip");
assert(tulipPalette.color === 0xfcf3ec, "Tulip bouquet resolves Warm Peach Silk color");
assert(tulipPalette.sheenColor === 0xfff6f0, "Tulip bouquet resolves warm coral sheen");

const daisyPalette = SharedBouquetComposer.getRibbonSatinPalette("daisy", "daisy");
assert(daisyPalette.color === 0xfbf6ed, "Daisy bouquet resolves French Cream Silk color");
assert(daisyPalette.sheenColor === 0xfffef7, "Daisy bouquet resolves sunlit pearl sheen");

const mixedPalette = SharedBouquetComposer.getRibbonSatinPalette("rose", "lily");
assert(mixedPalette.color === 0xfcf3f5, "Mixed rose+lily resolves universal blush ivory satin");

// ── Test Group 2: Ribbon Hierarchy & Geometry Structure ──
console.log("\n── Test Group 2: Ribbon Hierarchy & Geometry Structure ──");
const composer = new SharedBouquetComposer({
  baseScale: 1.0,
  enableSway: false,
});
composer.setFlowerTypes("rose", "lily");

const ribbonGroup = composer.group.getObjectByName("RibbonTie") as THREE.Group;
assert(ribbonGroup !== undefined && ribbonGroup !== null, "RibbonTie group is mounted");

// Check loop meshes
const primaryLeft = ribbonGroup.getObjectByName("RibbonLoop_PrimaryLeft") as THREE.Mesh;
const primaryRight = ribbonGroup.getObjectByName("RibbonLoop_PrimaryRight") as THREE.Mesh;
const innerLeft = ribbonGroup.getObjectByName("RibbonLoop_InnerLeft") as THREE.Mesh;
const innerRight = ribbonGroup.getObjectByName("RibbonLoop_InnerRight") as THREE.Mesh;

assert(primaryLeft !== undefined, "RibbonLoop_PrimaryLeft is present");
assert(primaryRight !== undefined, "RibbonLoop_PrimaryRight is present");
assert(innerLeft !== undefined, "RibbonLoop_InnerLeft is present");
assert(innerRight !== undefined, "RibbonLoop_InnerRight is present");

// Check tail meshes
const tailLeft = ribbonGroup.getObjectByName("RibbonTail_Left") as THREE.Mesh;
const tailRight = ribbonGroup.getObjectByName("RibbonTail_Right") as THREE.Mesh;

assert(tailLeft !== undefined, "RibbonTail_Left is present");
assert(tailRight !== undefined, "RibbonTail_Right is present");
assert(tailLeft.userData.baseRot !== undefined, "RibbonTail_Left has baseRot stored");
assert(tailRight.userData.baseRot !== undefined, "RibbonTail_Right has baseRot stored");

// ── Test Group 3: Satin Material Properties ──
console.log("\n── Test Group 3: Satin Material Properties ──");
assert(primaryLeft.material instanceof THREE.MeshPhysicalMaterial, "Loop material is MeshPhysicalMaterial");
const satinMat = primaryLeft.material as THREE.MeshPhysicalMaterial;

assert(satinMat.sheen === 1.0, "Satin material has sheen layer enabled (sheen = 1.0)");
assert(satinMat.sheenRoughness > 0.2 && satinMat.sheenRoughness < 0.35, "Satin sheen roughness in optimal anisotropic range");
assert(satinMat.clearcoat >= 0.2, "Satin material has smooth clearcoat glint");
assert(satinMat.roughness >= 0.25 && satinMat.roughness <= 0.35, "Satin roughness in silk calendared range");
assert(satinMat.metalness <= 0.05, "Satin material is non-metallic textile dielectric (metalness <= 0.05)");
assert(satinMat.side === THREE.DoubleSide, "Satin material is DoubleSide for natural ribbon folds");

// ── Test Group 4: Swallowtail (V-Notch) Geometry Verification ──
console.log("\n── Test Group 4: Swallowtail Geometry ──");
const leftGeom = tailLeft.geometry;
assert(leftGeom.index !== null, "Tail geometry is indexed BufferGeometry");

// Inspect bottom vertices of left tail
const leftPos = leftGeom.attributes.position;
assert(leftPos.count > 100, `Left tail geometry has detailed mesh subdivisions (${leftPos.count} vertices)`);

const vertsPerRow = 5;
const lastRowOffset = leftPos.count - vertsPerRow;
const centerBottomY = leftPos.getY(lastRowOffset + 2); // Center vertex (u=0.5)
const edgeBottomY0 = leftPos.getY(lastRowOffset);      // Outer edge (u=0.0)
const edgeBottomY1 = leftPos.getY(lastRowOffset + 4);  // Outer edge (u=1.0)

assert(centerBottomY > edgeBottomY0, `Swallowtail cut notches upward at center (center Y ${centerBottomY.toFixed(2)} > outer edge Y ${edgeBottomY0.toFixed(2)})`);
assert(centerBottomY > edgeBottomY1, `Swallowtail cut notches upward at center (center Y ${centerBottomY.toFixed(2)} > outer edge Y ${edgeBottomY1.toFixed(2)})`);

// Verify all vertices are finite (no NaN, no Infinity)
let hasNonFinite = false;
ribbonGroup.traverse((child) => {
  if (child instanceof THREE.Mesh && child.geometry) {
    const p = child.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (!Number.isFinite(p.getX(i)) || !Number.isFinite(p.getY(i)) || !Number.isFinite(p.getZ(i))) {
        hasNonFinite = true;
      }
    }
  }
});
assert(!hasNonFinite, "All ribbon geometries have 100% finite coordinates (no NaN or Infinity)");

// ── Test Group 5: Animation & Secondary Motion ──
console.log("\n── Test Group 5: Animation & Secondary Motion ──");
const initialRotZ = tailLeft.rotation.z;
composer.update(1.5, { enableIndividualSway: true, enableSecondaryMotion: true });
const animatedRotZ = tailLeft.rotation.z;
assert(Math.abs(animatedRotZ - initialRotZ) > 1e-4, "Left ribbon tail sways smoothly under secondary motion");

// Reset secondary motion
composer.resetSecondaryMotion();
assert(Math.abs(tailLeft.rotation.z - (tailLeft.userData.baseRot as THREE.Euler).z) < 1e-6, "resetSecondaryMotion restores tail to base resting transform");

// ── Test Group 6: Clean Disposal ──
console.log("\n── Test Group 6: Clean Disposal ──");
composer.dispose();
assert(composer.group.children.length === 0, "Composer group children emptied on dispose");

console.log("\n✨ All Satin Ribbon Redesign verification tests passed successfully!");
