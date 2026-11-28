/**
 * gardenNoPointerReaction.test.ts
 *
 * Verifies that pointer/hover/click/touch particle displacement, attraction, repulsion,
 * and ripple reactions are disabled in the Main Garden while preserving ambient curl-noise drift,
 * lighting, particle counts, colors, and the Flower Selection experience.
 */

import * as fs from "fs";
import * as path from "path";
import * as THREE from "three";
import { CurlPollenSystem, GARDEN_PARTICLE_COUNTS } from "../src/components/garden/visuals/CurlPollenSystem";
import { AtmosphericBackdrop } from "../src/components/garden/visuals/AtmosphericBackdrop";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("Running Garden Non-Interactive Particles & Ambient Preservation Tests...\n");

const rootDir = path.resolve(__dirname, "..");
const gardenSrc = fs.readFileSync(path.join(rootDir, "src/components/garden/FlowerGarden.tsx"), "utf8");
const selectionSrc = fs.readFileSync(path.join(rootDir, "src/components/selection/FlowerSelection.tsx"), "utf8");
const selectionCanvasSrc = fs.readFileSync(
  path.join(rootDir, "src/components/selection/FlowerPreviewCanvas.tsx"),
  "utf8",
);

// 1. FlowerGarden detaches all pointer/touch ripple reactions
assert(
  !gardenSrc.includes("TouchRippleController") &&
    !gardenSrc.includes("setPointerDisturbance") &&
    !gardenSrc.includes("addRipple") &&
    !gardenSrc.includes('touchAction = "none"'),
  "FlowerGarden attaches no TouchRippleController or pointer/touch reaction handlers",
);

// 2. Ambient particles & lighting remain mounted cleanly in FlowerGarden
assert(
  gardenSrc.includes("new CurlPollenSystem") &&
    gardenSrc.includes('sceneMode: "garden"') &&
    gardenSrc.includes("new AtmosphericBackdrop") &&
    gardenSrc.includes("backdrop.setFlowerIllumination") &&
    gardenSrc.includes("pollenSystem.update(now)"),
  "FlowerGarden preserves ambient CurlPollenSystem drift and AtmosphericBackdrop illumination",
);

// 3. CurlPollenSystem & AtmosphericBackdrop maintain inactive pointer uniforms without interaction
{
  const pollen = new CurlPollenSystem({
    sceneMode: "garden",
    initialTier: "high",
    enableAdaptiveQuality: false,
  });
  const backdrop = new AtmosphericBackdrop({ tier: "high" });

  assert(
    pollen.getActiveCount() === GARDEN_PARTICLE_COUNTS.high && GARDEN_PARTICLE_COUNTS.high === 1500,
    "Garden particle count stays unchanged (1500 on high)",
  );

  pollen.setBloomProgress(1.0);
  pollen.update(performance.now() + 100);
  backdrop.setBloomProgress(1.0);
  backdrop.update(performance.now() + 100);

  const pollenMat = (pollen.group.children[0] as THREE.Points).material as THREE.ShaderMaterial;
  const ptr = pollenMat.uniforms.uPointer.value as THREE.Vector3;
  assert(ptr.z === 0, "Garden pollen uPointer intensity stays 0 (no pointer attraction/repulsion/displacement)");

  const backdropMat = backdrop.mesh.material as THREE.ShaderMaterial;
  const ripples = backdropMat.uniforms.uTouchRipples.value as THREE.Vector4[];
  assert(
    ripples.every((r) => r.w === 0),
    "Garden backdrop uTouchRipples stay inactive (w === 0)",
  );

  pollen.dispose();
  backdrop.dispose();
}

// 4. Flower selection experience remains untouched
assert(
  selectionSrc.includes("FlowerPreviewCanvas") &&
    selectionCanvasSrc.includes("onPointerMove") &&
    selectionCanvasSrc.includes("onFlickNext"),
  "FlowerSelection & FlowerPreviewCanvas drag/flick selection remain untouched",
);

console.log("\n✅ All Garden Non-Interactive Particle tests passed!");
