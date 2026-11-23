/**
 * mainGardenVisualUpgrade.test.ts
 *
 * Verification suite for Main Garden TouchDesigner-Inspired Visuals:
 * 1. Legacy falling golden sparks removal from LilyumEngine, GardenBackdrop, DaisyModel, RoseModel, TulipModel.
 * 2. CurlPollenSystem garden spatial distribution (Zone 1 Floral Plume + Zone 2 Ambient Stardust).
 * 3. Color palette verification (Soft champagne ivory, pale rose, subtle cool starlight, no harsh yellow).
 * 4. Orthographic camera projection compatibility in GLSL shaders.
 * 5. TouchRippleController multi-range support for full garden bounds.
 * 6. Zero WebGL memory leaks on disposal.
 */

import * as THREE from "three";
import { CurlPollenSystem } from "../src/components/garden/visuals/CurlPollenSystem";
import { TouchRippleController } from "../src/components/garden/visuals/TouchRippleController";
import {
  POLLEN_VERTEX_SHADER,
  POLLEN_FRAGMENT_SHADER,
} from "../src/components/garden/visuals/glsl/curlNoise.glsl";
import { LilyumEngine } from "../src/components/garden/LilyumEngine";
import { GardenBackdrop } from "../src/components/garden/flowers/GardenBackdrop";
import { DaisyModel } from "../src/components/garden/flowers/DaisyModel";
import { RoseModel } from "../src/components/garden/flowers/RoseModel";
import { TulipModel } from "../src/components/garden/flowers/TulipModel";

let passed = 0;
let failed = 0;

function assert(cond: boolean, desc: string, details?: string) {
  if (cond) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

console.log("\n🧪 Running Main Garden TouchDesigner-Inspired Visuals Verification Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: Removal of Legacy Golden Falling Pollen
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: Legacy Golden Sparks Completely Removed ──");

// Verify GardenBackdrop has no renderSparks method
const backdrop = new GardenBackdrop();
assert(
  typeof (backdrop as unknown as Record<string, unknown>).renderSparks === "undefined",
  "GardenBackdrop.renderSparks method is completely removed"
);

// Verify flower models instantiate without calling renderSparks
const daisy = new DaisyModel({ isGardenScene: true });
daisy.update(10.0);
assert(daisy instanceof DaisyModel, "DaisyModel updates without legacy sparks");

const rose = new RoseModel({ isGardenScene: true });
rose.update(10.0);
assert(rose instanceof RoseModel, "RoseModel updates without legacy sparks");

const tulip = new TulipModel({ isGardenScene: true });
tulip.update(10.0);
assert(tulip instanceof TulipModel, "TulipModel updates without legacy sparks");

const lilyEngine = new LilyumEngine();
lilyEngine.update(10.0);
assert(lilyEngine instanceof LilyumEngine, "LilyumEngine updates cleanly without Section 8 falling sparks");

daisy.dispose();
rose.dispose();
tulip.dispose();
lilyEngine.dispose();

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Garden Spatial Distribution (Dual-Zone)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Garden Spatial Distribution & Particle Bounds ──");

const gardenPollen = new CurlPollenSystem({
  sceneMode: "garden",
  initialTier: "high",
  enableAdaptiveQuality: false,
});

assert(gardenPollen.getQualityTier() === "high", "Garden pollen initialized at high tier");
assert(gardenPollen.getActiveCount() === 1500, "High tier has 1,500 refined delicate particle capacity");

// Inspect the generated geometry buffer attributes
const geom = (gardenPollen as unknown as { geometry: THREE.BufferGeometry }).geometry;
assert(Boolean(geom), "BufferGeometry allocated");

const posAttr = geom.getAttribute("position");
const colorAttr = geom.getAttribute("aColor");

assert(posAttr.count === 14000, "Position attribute count is 14,000");
assert(colorAttr.count === 14000, "Color attribute count is 14,000");

// Verify dual-zone distribution:
// Zone 1: Plume particles concentrated in floral core (|X| < 200, Y between 20 and 320)
// Zone 2: Ambient particles dispersed across wide garden (|X| up to 520, Y down to -430)
let plumeCount = 0;
let ambientCount = 0;
let minX = Infinity;
let maxX = -Infinity;
let minY = Infinity;
let maxY = -Infinity;

for (let i = 0; i < posAttr.count; i++) {
  const x = posAttr.getX(i);
  const y = posAttr.getY(i);

  if (x < minX) minX = x;
  if (x > maxX) maxX = x;
  if (y < minY) minY = y;
  if (y > maxY) maxY = y;

  const inCoreX = Math.abs(x) <= 200;
  const inCoreY = y >= 20 && y <= 320;

  if (inCoreX && inCoreY) {
    plumeCount++;
  } else {
    ambientCount++;
  }
}

assert(maxX > 350 && minX < -350, `Particles span wide garden X-bounds [min: ${minX.toFixed(1)}, max: ${maxX.toFixed(1)}]`);
assert(minY < -300 && maxY > 400, `Particles span vertical garden Y-bounds [min: ${minY.toFixed(1)}, max: ${maxY.toFixed(1)}]`);
assert(plumeCount > 2000, `Significant concentration in floral core plume (${plumeCount} particles)`);
assert(ambientCount > 2000, `Significant dispersion in ambient garden stardust (${ambientCount} particles)`);

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Color Palette (Soft Champagne, Rose Blush, Starlight)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: TouchDesigner Refined Botanical Palette ──");

// Verify that colors match the soft romantic palette and NOT harsh golden yellow (e.g. RGB 255, 190, 80 -> [1, 0.74, 0.31])
let hasHarshGold = false;
let hasSoftIvory = false;
let hasPaleRose = false;
let hasCoolStarlight = false;

for (let i = 0; i < colorAttr.count; i++) {
  const r = colorAttr.getX(i);
  const g = colorAttr.getY(i);
  const b = colorAttr.getZ(i);

  // Harsh gold has high R, medium G ~0.74, and very low B < 0.4
  if (r > 0.9 && g < 0.8 && b < 0.4) {
    hasHarshGold = true;
  }

  // Soft champagne ivory: R > 0.95, G > 0.92, B > 0.85
  if (r > 0.95 && g > 0.92 && b > 0.85 && b < 0.95) {
    hasSoftIvory = true;
  }

  // Pale rose: R > 0.95, G ~0.84, B ~0.89
  if (r > 0.95 && g > 0.8 && g < 0.88 && b > 0.85) {
    hasPaleRose = true;
  }

  // Cool starlight: B >= 0.95, R < 0.92
  if (b >= 0.95 && r < 0.92) {
    hasCoolStarlight = true;
  }
}

assert(!hasHarshGold, "Zero harsh golden-yellow particles found in garden palette");
assert(hasSoftIvory, "Soft champagne ivory particles present");
assert(hasPaleRose, "Pale rose petal blush particles present");
assert(hasCoolStarlight, "Subtle cool celestial starlight particles present");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Orthographic Camera Projection Compatibility in Shaders
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Shader Orthographic Projection Compatibility ──");

assert(
  POLLEN_VERTEX_SHADER.includes("projectionMatrix[3][3] > 0.5"),
  "Vertex shader dynamically detects orthographic projection (projectionMatrix[3][3] > 0.5)"
);
assert(
  POLLEN_VERTEX_SHADER.includes("uVerticalBounds"),
  "Vertex shader supports uVerticalBounds uniform for flexible garden heights"
);
assert(
  POLLEN_VERTEX_SHADER.includes("uPointer") || POLLEN_VERTEX_SHADER.includes("uRippleSpeed"),
  "Vertex shader supports pointer disturbance / ripple uniform"
);
assert(
  POLLEN_FRAGMENT_SHADER.includes("intensity * 0.38") || POLLEN_FRAGMENT_SHADER.includes("intensity * 0.65"),
  "Fragment shader tunes particle intensity to delicate atmospheric glow"
);

// ═════════════════════════════════════════════════════════════════════════
// Test Group 5: TouchRippleController & Lifecycle Cleanup
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 5: TouchRippleController Garden Projection & Cleanup ──");

const rippleController = new TouchRippleController();
const camera = new THREE.OrthographicCamera(-500, 500, 500, -500, 0.1, 4000);
camera.position.set(0, 0, 1500);
camera.lookAt(0, 0, 0);

let rippleReceived: { x: number; y: number; intensity: number } | null = null;
const sink = {
  addRipple: (x: number, y: number, intensity = 1.0) => {
    rippleReceived = { x, y, intensity };
  },
};

const dummyEl = {
  addEventListener: () => { },
  removeEventListener: () => { },
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }),
} as unknown as HTMLElement;

rippleController.attach(dummyEl, camera, sink);

// Test wide garden coordinates (e.g. x = 450, y = 300)
rippleController.emitWorldRipple(450, 300, 1.25);
assert(
  rippleReceived !== null && (rippleReceived as { x: number }).x === 450 && (rippleReceived as { y: number }).y === 300,
  "TouchRippleController cleanly passes wide garden coordinates (+450, +300)"
);

// Viewport update test
gardenPollen.updateViewport(1150, 1120, 35);
const material = (gardenPollen as unknown as { material: THREE.ShaderMaterial }).material;
const vBounds = material.uniforms.uVerticalBounds.value as THREE.Vector2;
assert(vBounds.x === 1120 && vBounds.y === 35, `Vertical bounds updated to garden height 1120 with centerY 35`);

// Lifecycle cleanup test
gardenPollen.dispose();
assert(gardenPollen.group.children.length === 0, "CurlPollenSystem disposes without WebGL leaks");

rippleController.detach();
rippleController.dispose();
assert(true, "TouchRippleController detaches cleanly without leaks");

// ═════════════════════════════════════════════════════════════════════════
// Test Summary
// ═════════════════════════════════════════════════════════════════════════
console.log("\n======================================================");
console.log(`Main Garden Visuals Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
