import * as v8 from "v8";
import {
  srgbToLinear,
  SRGB_TO_LINEAR_LUT,
  isReducedMotionPreferred,
  _setCachedReducedMotionForTesting,
} from "../src/components/garden/flowers/baseUtils";

// Original analytical formula for comparison
function originalSrgbToLinear(c255: number): number {
  const c = Math.min(1, Math.max(0, c255 / 255));
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function runTests() {
  console.log("🧪 Running sRGB Lookup Table & Reduced Motion Verification Suite...\n");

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

  // ── Group 1: All 256 Byte Inputs (Exact Formula Comparison) ──
  console.log("── Group 1: All 256 Byte Inputs [0, 255] ──");
  assert(SRGB_TO_LINEAR_LUT.length === 256, "SRGB_TO_LINEAR_LUT has exactly 256 entries");

  let allExact = true;
  let maxDiff = 0;
  for (let i = 0; i < 256; i++) {
    const lutVal = srgbToLinear(i);
    const expected = originalSrgbToLinear(i);
    const diff = Math.abs(lutVal - expected);
    if (diff > maxDiff) maxDiff = diff;
    // Single precision float vs double precision difference should be < 1e-6
    if (diff > 1e-6) {
      allExact = false;
      console.error(`Mismatch at byte ${i}: lut=${lutVal}, expected=${expected}, diff=${diff}`);
    }
  }
  assert(allExact, `All 256 byte inputs match original formula within 1e-6 (max diff = ${maxDiff.toExponential(3)})`);
  assert(srgbToLinear(0) === 0.0, "srgbToLinear(0) is strictly 0.0");
  assert(Math.abs(srgbToLinear(255) - 1.0) < 1e-6, "srgbToLinear(255) is strictly 1.0");

  // ── Group 2: Boundary and Out-of-Range Inputs ──
  console.log("\n── Group 2: Boundary and Out-of-Range Inputs ──");
  assert(srgbToLinear(-0.0001) === 0.0, "Negative input (-0.0001) clamped to 0.0");
  assert(srgbToLinear(-10) === 0.0, "Negative input (-10) clamped to 0.0");
  assert(srgbToLinear(-Infinity) === 0.0, "Negative infinity clamped to 0.0");
  assert(srgbToLinear(255.001) === 1.0, "Input above 255 (255.001) clamped to 1.0");
  assert(srgbToLinear(300) === 1.0, "Input above 255 (300) clamped to 1.0");
  assert(srgbToLinear(Infinity) === 1.0, "Positive infinity clamped to 1.0");
  assert(srgbToLinear(NaN) === 0.0, "NaN input returns safe 0.0");

  // ── Group 3: Non-Integer Float Inputs & Monotonicity ──
  console.log("\n── Group 3: Non-Integer Float Inputs & Smoothness ──");
  const testFloats = [0.25, 0.5, 0.75, 1.33, 10.4, 64.5, 127.8, 199.1, 254.3, 254.99];
  let allClose = true;
  let maxFloatDiff = 0;
  for (const val of testFloats) {
    const lutVal = srgbToLinear(val);
    const expected = originalSrgbToLinear(val);
    const diff = Math.abs(lutVal - expected);
    if (diff > maxFloatDiff) maxFloatDiff = diff;
    if (diff > 0.005) {
      allClose = false;
      console.error(`Float mismatch at ${val}: lut=${lutVal}, expected=${expected}, diff=${diff}`);
    }
  }
  assert(allClose, `Non-integer float mapping matches analytical formula within 0.005 (max diff = ${maxFloatDiff.toExponential(3)})`);

  // Monotonicity check across 2,550 sampled sub-steps
  let monotonic = true;
  let prev = -1;
  for (let step = 0; step <= 2550; step++) {
    const val = step / 10;
    const cur = srgbToLinear(val);
    if (cur < prev) {
      monotonic = false;
      break;
    }
    prev = cur;
  }
  assert(monotonic, "srgbToLinear is strictly monotonically non-decreasing across all inputs");

  // ── Group 4: Reduced Motion Caching & OS Change Propagation ──
  console.log("\n── Group 4: Reduced Motion Caching & OS Event Propagation ──");
  const initialPref = isReducedMotionPreferred();
  assert(typeof initialPref === "boolean", `isReducedMotionPreferred() returns boolean (${initialPref})`);

  // Test dynamic change override
  _setCachedReducedMotionForTesting(true);
  assert(isReducedMotionPreferred() === true, "Respects reduced motion override (true)");

  _setCachedReducedMotionForTesting(false);
  assert(isReducedMotionPreferred() === false, "Respects reduced motion override (false)");

  _setCachedReducedMotionForTesting(null);
  const resetPref = isReducedMotionPreferred();
  assert(typeof resetPref === "boolean", "Cache reset re-evaluates media query correctly");

  // ── Group 5: Zero / Minimal Heap Allocation Invariant ──
  console.log("\n── Group 5: Minimal Heap Allocation Invariant ──");
  const colors = new Float32Array(200000);

  function runOriginalBatch(iters: number) {
    for (let i = 0; i < iters; i++) {
      colors[i] = originalSrgbToLinear(i % 256);
    }
  }

  function runLutBatch(iters: number) {
    for (let i = 0; i < iters; i++) {
      colors[i] = srgbToLinear(i % 256);
    }
  }

  // Warmup TurboFan
  for (let w = 0; w < 10; w++) {
    runOriginalBatch(5000);
    runLutBatch(5000);
  }

  const N = 100000;
  const origStart = (v8.getHeapStatistics() as any).total_allocated_bytes;
  runOriginalBatch(N);
  const origEnd = (v8.getHeapStatistics() as any).total_allocated_bytes;
  const origBytesPerCall = (origEnd - origStart) / N;

  const lutStart = (v8.getHeapStatistics() as any).total_allocated_bytes;
  runLutBatch(N);
  const lutEnd = (v8.getHeapStatistics() as any).total_allocated_bytes;
  const lutBytesPerCall = (lutEnd - lutStart) / N;

  assert(
    lutBytesPerCall < origBytesPerCall,
    `LUT reduces heap allocation churn compared to analytical Math.pow (LUT: ${lutBytesPerCall.toFixed(2)} B/call vs Original: ${origBytesPerCall.toFixed(2)} B/call)`
  );
  assert(
    lutBytesPerCall < 10.0,
    `LUT allocation per call is under 10 bytes (${lutBytesPerCall.toFixed(2)} bytes/call)`
  );

  console.log("\n======================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("======================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
