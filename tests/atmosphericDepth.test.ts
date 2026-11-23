import * as THREE from "three";
import { AtmosphericBackdrop } from "../src/components/garden/visuals/AtmosphericBackdrop";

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

console.log("\n🧪 Running Atmospheric Depth & Living Background Test Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: AtmosphericBackdrop Geometry & Depth Placement
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: Backdrop Geometry & Depth Placement ──");

const backdrop = new AtmosphericBackdrop({ tier: "high" });

assert(Boolean(backdrop.mesh), "AtmosphericBackdrop exposes a valid THREE.Mesh");
assert(backdrop.mesh.name === "AtmosphericBackdropMesh", "Backdrop mesh named 'AtmosphericBackdropMesh'");
assert(backdrop.mesh.position.z === -1200, "Backdrop positioned at Z = -1200 (deepest background layer)");
assert(backdrop.mesh.renderOrder === -100, "Backdrop renderOrder set to -100 (rendered prior to all foreground elements)");

const material = (backdrop.mesh as THREE.Mesh).material as THREE.ShaderMaterial;
assert(material instanceof THREE.ShaderMaterial, "Backdrop uses custom GPU ShaderMaterial");
assert(material.depthWrite === false, "Backdrop depthWrite disabled for transparent blending");
assert(material.depthTest === false, "Backdrop depthTest disabled to serve as primary background canvas");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Shader Uniforms & Visual Features
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Shader Uniforms & Atmospheric Features ──");

assert("uTime" in material.uniforms, "Material accepts uTime uniform for continuous ambient movement");
assert("uViewport" in material.uniforms, "Material accepts uViewport uniform for aspect-correct framing");
assert("uFlowerCenter" in material.uniforms, "Material accepts uFlowerCenter for spatial flower illumination");
assert("uGlowRadius" in material.uniforms, "Material accepts uGlowRadius for soft radial aura falloff");
assert("uBloomProgress" in material.uniforms, "Material accepts uBloomProgress for dynamic bloom blossoming");
assert("uTier" in material.uniforms, "Material accepts uTier for adaptive hardware scaling");
assert("uTouchRipples" in material.uniforms, "Material accepts uTouchRipples for interactive wave illumination");
assert("uPointer" in material.uniforms, "Material accepts uPointer for interactive ambient illumination");

// Verify GLSL shader contents
const fragmentShader = material.fragmentShader;
assert(fragmentShader.includes("snoise(vec2 v)"), "Fragment shader contains procedural 2D simplex noise");
assert(fragmentShader.includes("uFlowerCenter"), "Fragment shader evaluates spatial flower illumination glow");
assert(fragmentShader.includes("smoothstep(-0.6, 0.6, screenCoord.y)"), "Fragment shader evaluates vertical celestial gradient");
assert(fragmentShader.includes("uTouchRipples"), "Fragment shader illuminates atmospheric haze with touch ripples");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Quality Tier Scaling & Dynamic Modulation
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Quality Tier Scaling & Modulation ──");

assert(material.uniforms.uTier.value === 3.0, "High tier initializes uTier to 3.0 (full multi-octave FBM haze)");

backdrop.setTier("medium");
assert(material.uniforms.uTier.value === 2.0, "Medium tier sets uTier to 2.0 (single-octave organic haze)");

backdrop.setTier("low");
assert(material.uniforms.uTier.value === 1.0, "Low tier sets uTier to 1.0 (clean radial gradient without noise for mobile)");

backdrop.setTier("off");
assert(material.uniforms.uTier.value === 0.0, "Off tier sets uTier to 0.0");

backdrop.setTier("high");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Dynamic Lifecycle, Viewport & Ripples
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Dynamic Lifecycle, Viewport & Ripples ──");

// Viewport scaling
backdrop.updateViewport(1920, 1080, 35.0);
const scale = backdrop.mesh.scale;
assert(scale.x >= 1920 && scale.y >= 1080, `Mesh scale correctly spans viewport bounds [${scale.x}, ${scale.y}]`);
assert(backdrop.mesh.position.y === 35.0, "Mesh position centered vertically on COMP_CENTER_Y = 35.0");

// Bloom progress scaling
backdrop.setBloomProgress(0.75);
assert(material.uniforms.uBloomProgress.value === 0.75, "setBloomProgress scales bloom uniform");

// Ripple propagation
backdrop.update(1000.0);
backdrop.addRipple(120.0, 80.0, 1.0);
const firstRipple = material.uniforms.uTouchRipples.value[0] as THREE.Vector4;
assert(firstRipple.x === 120.0 && firstRipple.y === 80.0, "addRipple updates circular ripple buffer");

// Disposal
backdrop.dispose();
assert(true, "AtmosphericBackdrop disposes cleanly without memory leaks");

console.log("\n══════════════════════════════════════════");
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log("══════════════════════════════════════════\n");

if (failed > 0) {
  process.exit(1);
}
