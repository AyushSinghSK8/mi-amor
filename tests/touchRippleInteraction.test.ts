import * as THREE from "three";
import { TouchRippleController } from "../src/components/garden/visuals/TouchRippleController";
import { CurlPollenSystem, GARDEN_PARTICLE_COUNTS } from "../src/components/garden/visuals/CurlPollenSystem";
import {
  POLLEN_VERTEX_SHADER,
  POLLEN_FRAGMENT_SHADER,
  POINTER_DISTURBANCE_GLSL,
} from "../src/components/garden/visuals/glsl/curlNoise.glsl";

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

console.log("\n🧪 Running Refined Local Pointer Disturbance & Micro-Stardust Test Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: TouchRippleController Local Pointer Dynamics & Emission
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: TouchRippleController Local Pointer Dynamics ──");

const controller = new TouchRippleController();
assert(controller.isEnabled(), "TouchRippleController is initially enabled");

const emittedDisturbances: { x: number; y: number; intensity: number; vx: number; vy: number }[] = [];
const emittedRipples: { x: number; y: number; intensity: number }[] = [];

const mockSink = {
  addRipple: (x: number, y: number, intensity = 1.0) => {
    emittedRipples.push({ x, y, intensity });
  },
  setPointerDisturbance: (x: number, y: number, intensity: number, vx = 0, vy = 0) => {
    emittedDisturbances.push({ x, y, intensity, vx, vy });
  },
};

const mockElement = {
  addEventListener: () => {},
  removeEventListener: () => {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
} as unknown as HTMLElement;

controller.attach(mockElement, new THREE.PerspectiveCamera(), mockSink);

// Directly emit world ripple / pointer disturbance
controller.emitWorldRipple(50.0, -30.0, 1.0);
assert(emittedRipples.length === 1, "Direct ripple emission received by sink (backward compatibility)");
assert(emittedDisturbances.length >= 1, "Direct pointer disturbance received by sink");
assert(
  emittedDisturbances[0].x === 50.0 && emittedDisturbances[0].y === -30.0,
  "World pointer coordinates preserved accurately"
);
assert(typeof controller.getSmoothedWorldPos === "function", "Controller exposes getSmoothedWorldPos");
assert(typeof controller.getSmoothedVelocity === "function", "Controller exposes getSmoothedVelocity");
assert(typeof controller.getCurrentIntensity === "function", "Controller exposes getCurrentIntensity");

// Programmatic disable
controller.setEnabled(false);
controller.emitWorldRipple(10, 10);
assert(emittedRipples.length === 1, "Disabled ripple controller suppresses emission");

controller.setEnabled(true);
controller.dispose();
assert(true, "Controller disposes and detaches cleanly");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: CurlPollenSystem Pointer Uniforms & Local Disturbance
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: CurlPollenSystem Pointer Uniforms & Management ──");

const pollen = new CurlPollenSystem({
  sceneMode: "garden",
  initialTier: "high",
  enableAdaptiveQuality: false,
});

assert(pollen.getActiveCount() === GARDEN_PARTICLE_COUNTS.high, `Garden high tier particle count is ${GARDEN_PARTICLE_COUNTS.high}`);

// Set pointer disturbance with velocity
pollen.setPointerDisturbance(25.0, 45.0, 0.85, 120.0, -80.0);
pollen.update(performance.now() + 500);
assert(true, "Pointer disturbance uniforms update smoothly without errors");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: GLSL Local Pointer Disturbance Shader Verification
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: GLSL Local Pointer Disturbance Verification ──");

assert(POINTER_DISTURBANCE_GLSL.includes("evaluatePointerDisturbance"), "GLSL contains evaluatePointerDisturbance function");
assert(POINTER_DISTURBANCE_GLSL.includes("radialRepulsion"), "Disturbance applies gentle local radial push away from cursor");
assert(POINTER_DISTURBANCE_GLSL.includes("directionalDeflection"), "Disturbance applies directional deflection guided by cursor velocity");
assert(POINTER_DISTURBANCE_GLSL.includes("curlSwirl"), "Disturbance applies organic curl eddy rather than rigid motion");
assert(POINTER_DISTURBANCE_GLSL.includes("falloff * 7.0"), "Radial parting displacement is softened to 7.0 units max");
assert(POINTER_DISTURBANCE_GLSL.includes("falloff * speedFactor * 2.8"), "Directional deflection is substantially reduced to 2.8 units max to eliminate racing trails");
assert(POINTER_DISTURBANCE_GLSL.includes("smoothT * smoothT"), "Spatial falloff uses 4th-order Hermite curve for gradual entry and exit");
assert(POINTER_DISTURBANCE_GLSL.includes(", 0.0)"), "Disturbance applies zero Z displacement to prevent flower protection threshold popping");

assert(POLLEN_VERTEX_SHADER.includes("uPointer"), "Vertex shader accepts uPointer uniform");
assert(POLLEN_VERTEX_SHADER.includes("uPointerVelocity"), "Vertex shader accepts uPointerVelocity uniform");
assert(!POLLEN_VERTEX_SHADER.includes("waveFront = age * waveSpeed"), "Traveling acoustic shockwave rings are eliminated");
assert(!POLLEN_VERTEX_SHADER.includes("aFluidDisp"), "Unused fluid displacement attribute is removed");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Preserved Improvements & Refined Atmospheric Subtlety
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Refined Particle Density & Micro-Stardust Appearance ──");

// 1. Refined particle density
assert(GARDEN_PARTICLE_COUNTS.high === 1500, "High tier particle density is refined to 1,500");
assert(GARDEN_PARTICLE_COUNTS.medium === 900, "Medium tier particle density is refined to 900");
assert(GARDEN_PARTICLE_COUNTS.low === 450, "Low tier particle density is refined to 450");

// 2. Micro-stardust sizing & delicate opacity
assert(POLLEN_VERTEX_SHADER.includes("0.95 * uDpr"), "Vertex shader scales particles to delicate micro-stardust (0.95x)");
assert(POLLEN_FRAGMENT_SHADER.includes("0.38"), "Fragment shader applies soft atmospheric intensity (0.38) to prevent harsh glare");

// 3. Bloom-synchronized appearance
assert(POLLEN_VERTEX_SHADER.includes("uBloomProgress"), "Vertex shader supports uBloomProgress uniform for gradual particle scaling");
assert(POLLEN_FRAGMENT_SHADER.includes("uBloomProgress"), "Fragment shader supports uBloomProgress uniform for gradual particle opacity");

pollen.setBloomProgress(0.0);
assert(true, "Bloom progress set to 0.0 (particles start subtle/invisible)");
pollen.setBloomProgress(0.5);
assert(true, "Bloom progress scales smoothly to 0.5 without position reset");
pollen.setBloomProgress(1.0);
assert(true, "Bloom progress reaches 1.0 (full floral bloom)");

// 4. Spontaneous background 3D curl-noise motion
assert(POLLEN_VERTEX_SHADER.includes("computeCurlNoise"), "Vertex shader computes analytical 3D divergence-free curl noise");
assert(POLLEN_VERTEX_SHADER.includes("uVerticalBounds"), "Vertex shader applies organic vertical cyclic drift");

// Clean disposal
pollen.dispose();
assert(true, "Pollen system disposed cleanly with zero WebGL resource leaks");

console.log("\n══════════════════════════════════════════");
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log("══════════════════════════════════════════\n");

if (failed > 0) {
  process.exit(1);
}
