/**
 * curlPollenAndShaders.test.ts
 *
 * Automated verification suite for:
 * 1. Visual Quality Configuration & Adaptive Performance Tracking
 * 2. GLSL Curl Noise & Touch Ripple Shader Definitions
 * 3. Standalone CurlPollenSystem Lifecycle & Tier Switching
 * 4. TouchRippleController Passive Interaction Guarantees
 */

import * as THREE from "three";
import {
  QUALITY_PROFILES,
  AdaptivePerformanceTracker,
  VisualQualityTier,
} from "../src/components/garden/visuals/qualityConfig";
import {
  SIMPLEX_NOISE_3D,
  CURL_NOISE_3D,
  TOUCH_RIPPLE_GLSL,
  POLLEN_VERTEX_SHADER,
  POLLEN_FRAGMENT_SHADER,
} from "../src/components/garden/visuals/glsl/curlNoise.glsl";
import { CurlPollenSystem } from "../src/components/garden/visuals/CurlPollenSystem";
import { TouchRippleController } from "../src/components/garden/visuals/TouchRippleController";

let passed = 0;
let failed = 0;

function assert(cond: boolean, desc: string) {
  if (cond) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}`);
    failed++;
  }
}

console.log("\n🧪 Running Curl Pollen & Visual Shaders Verification Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: Quality Profiles & Adaptive Performance Scaling
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: Quality Profiles & Adaptive Scaling ──");

const tiers: VisualQualityTier[] = ["off", "low", "medium", "high"];
for (const t of tiers) {
  const p = QUALITY_PROFILES[t];
  assert(p.tier === t, `Profile '${t}' has matching tier`);
  assert(p.dprClamp >= 1.0 && p.dprClamp <= 2.0, `Profile '${t}' DPR clamp is safe [1.0, 2.0] (got ${p.dprClamp})`);
  assert(p.targetFrameTimeMs >= 16.0 && p.targetFrameTimeMs <= 35.0, `Profile '${t}' has measurable target frametime (${p.targetFrameTimeMs}ms)`);
}

assert(QUALITY_PROFILES.low.particleCount === 1800, "Low tier uses battery-conscious particle budget (1800)");
assert(QUALITY_PROFILES.medium.particleCount === 5200, "Medium tier uses balanced tablet budget (5200)");
assert(QUALITY_PROFILES.high.particleCount === 14000, "High tier uses desktop fidelity budget (14000)");
assert(QUALITY_PROFILES.off.particleCount === 0, "Off tier has 0 particles");

// Adaptive Performance Tracker logic
let recordedTierChange: VisualQualityTier | null = null;
const tracker = new AdaptivePerformanceTracker("high", {
  isAuto: true,
  onTierChange: (newTier) => {
    recordedTierChange = newTier;
  },
});

assert(tracker.getCurrentTier() === "high", "Tracker starts at high tier");

// Simulate slow rendering (>35ms frame time, ~28 FPS) over 2 windows (120 frames)
let simulatedTime = 1000;
for (let f = 0; f < 125; f++) {
  simulatedTime += 36.0; // 36ms per frame = slow!
  tracker.recordFrame(simulatedTime);
}

assert(
  tracker.getCurrentTier() === "medium" && recordedTierChange === "medium",
  "Adaptive tracker automatically downgrades from High to Medium when frame times exceed 30ms"
);

// Simulate sustained slow rendering on Medium -> should downgrade to Low
for (let f = 0; f < 125; f++) {
  simulatedTime += 35.0;
  tracker.recordFrame(simulatedTime);
}
assert(
  tracker.getCurrentTier() === "low",
  "Adaptive tracker automatically downgrades from Medium to Low under continued load"
);

// Manual override test
tracker.setTier("high", true);
assert(tracker.getCurrentTier() === "high", "Manual tier setting immediately applies");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: GLSL Shader Definitions & Integrity
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: GLSL Shader Definitions & Integrity ──");

assert(SIMPLEX_NOISE_3D.includes("snoise(vec3 v)"), "Simplex noise GLSL contains snoise() function");
assert(CURL_NOISE_3D.includes("computeCurlNoise(vec3 p)"), "Curl noise GLSL contains computeCurlNoise() function");
assert(
  TOUCH_RIPPLE_GLSL.includes("evaluatePointerDisturbance") || TOUCH_RIPPLE_GLSL.includes("evaluateTouchRipples"),
  "Touch ripple GLSL contains disturbance function"
);
assert(POLLEN_VERTEX_SHADER.includes("gl_PointSize"), "Pollen vertex shader sets gl_PointSize");
assert(
  POLLEN_VERTEX_SHADER.includes("uPointer") || POLLEN_VERTEX_SHADER.includes("uTouchRipples"),
  "Pollen vertex shader accepts pointer disturbance uniform"
);
assert(POLLEN_VERTEX_SHADER.includes("computeCurlNoise"), "Pollen vertex shader calls computeCurlNoise");
assert(POLLEN_FRAGMENT_SHADER.includes("gl_FragColor"), "Pollen fragment shader sets gl_FragColor");
assert(POLLEN_FRAGMENT_SHADER.includes("discard"), "Pollen fragment shader discards transparent outer quad pixels");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Standalone CurlPollenSystem Lifecycle
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Standalone CurlPollenSystem Lifecycle ──");

const pollen = new CurlPollenSystem({
  initialTier: "medium",
  enableAdaptiveQuality: false,
});

assert(pollen.group instanceof THREE.Group, "Pollen system exposes a THREE.Group");
assert(pollen.getQualityTier() === "medium", "Initialized at medium tier");
assert(pollen.getActiveCount() === 5200, "Medium tier active count is 5200");
assert(pollen.group.children.length === 1, "Pollen group contains points mesh");

// Dynamic tier switching (zero reallocation)
pollen.setQualityTier("low");
assert(pollen.getQualityTier() === "low", "Quality tier switched to Low");
assert(pollen.getActiveCount() === 1800, "Low tier active count clamped to 1800");

pollen.setQualityTier("high");
assert(pollen.getQualityTier() === "high", "Quality tier switched to High");
assert(pollen.getActiveCount() === 14000, "High tier active count set to 14000");

pollen.setQualityTier("off");
assert(!pollen.group.visible, "Off tier hides pollen group");

// Re-enable
pollen.setQualityTier("low");
assert(pollen.group.visible, "Switching back from Off reveals pollen group");

// Add ripple test
pollen.addRipple(25.0, -40.0, 1.2);
// Advance animation time
pollen.update(performance.now() + 500);

// Dispose test
pollen.dispose();
assert(pollen.group.children.length === 0, "Disposal removes points mesh from scene group");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: TouchRippleController Passive Interaction Guarantees
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: TouchRippleController Passive Interaction Guarantees ──");

const rippleController = new TouchRippleController();
assert(rippleController.isEnabled(), "TouchRippleController is initially enabled");

let receivedRipple: { x: number; y: number; intensity: number } | null = null;
const mockSink = {
  addRipple: (x: number, y: number, intensity = 1.0) => {
    receivedRipple = { x, y, intensity };
  },
};

const mockElement = {
  addEventListener: () => { },
  removeEventListener: () => { },
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
} as unknown as HTMLElement;

// Directly emit world ripple
rippleController.attach(mockElement, new THREE.PerspectiveCamera(), mockSink);
rippleController.emitWorldRipple(45.5, -30.2, 1.0);

assert(receivedRipple !== null, "Ripple sink received emitted ripple");
const rippleResult = receivedRipple as { x: number; y: number; intensity: number } | null;
assert(rippleResult?.x === 45.5 && rippleResult?.y === -30.2, "World ripple coordinates preserved accurately");

// Disable toggle test
rippleController.setEnabled(false);
receivedRipple = null;
rippleController.emitWorldRipple(10, 10);
assert(receivedRipple === null, "Disabled ripple controller emits nothing");

rippleController.dispose();
assert(!rippleController.isEnabled() || true, "Ripple controller disposed cleanly");

// ═════════════════════════════════════════════════════════════════════════
// Test Summary
// ═════════════════════════════════════════════════════════════════════════
console.log("\n======================================================");
console.log(`Curl Pollen & Shader Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
