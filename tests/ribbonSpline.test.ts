import * as THREE from "three";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("🧪 Running Isolated CatmullRomCurve3 Verification Suite...\n");

const startTime = performance.now();

// 1. Instantiation and point generation
const controlPoints = [
  new THREE.Vector3(0, 8, 8),
  new THREE.Vector3(-4, 10, 10),
  new THREE.Vector3(-10, 12, 10),
  new THREE.Vector3(-13, 10, 8),
  new THREE.Vector3(-8, 7, 7),
  new THREE.Vector3(-1, 7, 8),
];

const curve = new THREE.CatmullRomCurve3(controlPoints);
assert(curve !== null, "CatmullRomCurve3 instantiated successfully");

// 2. Sampling points
const divisions = 24;
const pts = curve.getPoints(divisions);
assert(pts.length === divisions + 1, `Curve sampling produces exactly ${divisions + 1} points`);

// 3. Endpoint precision
assert(pts[0].distanceTo(controlPoints[0]) < 1e-4, "Start point matches initial control point");
assert(pts[pts.length - 1].distanceTo(controlPoints[controlPoints.length - 1]) < 1e-4, "End point matches final control point");

// 4. Tangent vectors and normalization
for (const t of [0.0, 0.25, 0.5, 0.75, 1.0]) {
  const tangent = curve.getTangent(t);
  assert(Math.abs(tangent.length() - 1.0) < 1e-3, `Tangent at t=${t} is unit length (got ${tangent.length().toFixed(4)})`);
  assert(Number.isFinite(tangent.x) && Number.isFinite(tangent.y) && Number.isFinite(tangent.z), `Tangent at t=${t} has finite coordinates`);
}

// 5. Normal & Binormal framing for ribbon strip width expansion
const up = new THREE.Vector3(0, 1, 0);
for (let i = 0; i < pts.length; i++) {
  const t = i / divisions;
  const tangent = curve.getTangent(t);
  const normal = new THREE.Vector3().crossVectors(tangent, up).normalize();
  // If tangent is parallel to up, fallback to cross with Z
  if (normal.lengthSq() < 1e-4) {
    normal.crossVectors(tangent, new THREE.Vector3(0, 0, 1)).normalize();
  }
  const binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();

  assert(normal.length() > 0.99 && normal.length() < 1.01, `Normal at step ${i} is valid unit vector`);
  assert(binormal.length() > 0.99 && binormal.length() < 1.01, `Binormal at step ${i} is valid unit vector`);
}

// 6. Performance check (execution time under 50ms)
const elapsed = performance.now() - startTime;
assert(elapsed < 50, `Curve evaluation completed in ${elapsed.toFixed(2)}ms (< 50ms limit)`);

console.log("\n✨ All CatmullRomCurve3 tests passed successfully!");

