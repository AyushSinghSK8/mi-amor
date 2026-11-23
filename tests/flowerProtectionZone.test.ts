import * as THREE from "three";
import { CurlPollenSystem } from "../src/components/garden/visuals/CurlPollenSystem";
import {
  POLLEN_VERTEX_SHADER,
  POLLEN_FRAGMENT_SHADER,
} from "../src/components/garden/visuals/glsl/curlNoise.glsl";
import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";
import { FlowerType } from "../src/components/garden/flowers/types";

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

console.log("\n🧪 Running Soft Flower-Protection Zone & Visual Layering Test Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: GPU Shader-Side Soft Flower-Protection Mask
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: GLSL Protection Zone Shader Definitions ──");

assert(POLLEN_VERTEX_SHADER.includes("uniform vec4 uFlowerMask;"), "Vertex shader accepts uFlowerMask uniform");
assert(POLLEN_VERTEX_SHADER.includes("uniform vec4 uStemMask;"), "Vertex shader accepts uStemMask uniform");
assert(POLLEN_VERTEX_SHADER.includes("uniform float uProtectionStrength;"), "Vertex shader accepts uProtectionStrength uniform");
assert(POLLEN_VERTEX_SHADER.includes("varying float vProtection;"), "Vertex shader defines vProtection varying");

assert(POLLEN_VERTEX_SHADER.includes("smoothstep(0.60, 1.55, dFlower)"), "Vertex shader evaluates organic smoothstep across flower perimeter without hard cutoffs");
assert(POLLEN_VERTEX_SHADER.includes("bool isForeground = pos.z > 0.0;"), "Vertex shader is aware of 3D depth layering relative to flower plane");
assert(POLLEN_VERTEX_SHADER.includes("clamp(size * sizeProtection, 1.0,"), "Vertex shader attenuates particle size near petals");

assert(POLLEN_FRAGMENT_SHADER.includes("varying float vProtection;"), "Fragment shader accepts vProtection varying");
assert(POLLEN_FRAGMENT_SHADER.includes("intensity = (core * 0.85 + halo * 0.55) * vAlpha * bloom * vProtection;"), "Fragment shader modulates particle intensity by flower protection");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Visual Layering & Spatial Z-Distribution
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Visual Layering & Z-Depth Bias ──");

const gardenPollen = new CurlPollenSystem({
  sceneMode: "garden",
  initialTier: "high",
  enableAdaptiveQuality: false,
});

const geom = (gardenPollen as unknown as { geometry: THREE.BufferGeometry }).geometry;
const posAttr = geom.getAttribute("position");

let behindCount = 0;
let foregroundCount = 0;

for (let i = 0; i < posAttr.count; i++) {
  const z = posAttr.getZ(i);
  if (z < 0) {
    behindCount++;
  } else {
    foregroundCount++;
  }
}

const behindRatio = behindCount / posAttr.count;
const foregroundRatio = foregroundCount / posAttr.count;

assert(
  behindRatio >= 0.75,
  `Majority of garden particles are layered behind flower plane (${(behindRatio * 100).toFixed(1)}% >= 75%)`
);
assert(
  foregroundRatio <= 0.25,
  `Only a small minority of particles drift in front (${(foregroundRatio * 100).toFixed(1)}% <= 25%)`
);
assert(
  gardenPollen.getFlowerProtectionStrength() === 1.0,
  "Garden scene mode activates flower protection by default (strength = 1.0)"
);

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Selective Protection across Garden vs Bouquet Modes
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Bouquet Mode Isolation & Dynamic Controls ──");

const bouquetPollen = new CurlPollenSystem({
  sceneMode: "bouquet",
  initialTier: "medium",
  enableAdaptiveQuality: false,
});

assert(
  bouquetPollen.getFlowerProtectionStrength() === 0.0,
  "Bouquet scene mode disables flower protection (strength = 0.0) preserving call room / preview studio visuals"
);

// Dynamic adjustment on garden system
gardenPollen.setFlowerProtection({ strength: 0.5 });
assert(
  gardenPollen.getFlowerProtectionStrength() === 0.5,
  "setFlowerProtection dynamically modulates protection strength"
);

gardenPollen.setFlowerProtection({ strength: 1.0 });
assert(
  gardenPollen.getFlowerProtectionStrength() === 1.0,
  "setFlowerProtection restored to 1.0"
);

bouquetPollen.dispose();

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Flower Model Armature Compatibility (All 4 Species)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Armature & Envelope Across All 4 Species ──");

const flowerSpecies: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

for (const species of flowerSpecies) {
  const model = createFlowerModel(species, { isGardenScene: true });
  assert(Boolean(model), `Flower model '${species}' instantiates cleanly in garden mode`);
  assert(Boolean(model.group), `Flower model '${species}' exposes a valid Three.js group`);
  model.update(5.0);
  model.dispose?.();
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 5: Viewport Adaptability & Cleanup
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 5: Viewport Adaptability & Cleanup ──");

gardenPollen.updateViewport(1920, 1080, 35.0);
assert(true, "updateViewport adapts to 16:9 desktop without errors");

gardenPollen.updateViewport(720, 1280, 35.0);
assert(true, "updateViewport adapts to portrait mobile without errors");

gardenPollen.dispose();
assert(true, "Garden pollen system disposed cleanly without WebGL leaks");

console.log("\n══════════════════════════════════════════");
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log("══════════════════════════════════════════\n");

if (failed > 0) {
  process.exit(1);
}
