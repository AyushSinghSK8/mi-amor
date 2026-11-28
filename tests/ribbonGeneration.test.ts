import * as THREE from "three";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("🧪 Running Ribbon Geometry & Material Generation Verification Suite...\n");

/**
 * Builds a curved ribbon strip BufferGeometry with transverse gutter curl and optional swallowtail notch.
 */
function buildRibbonStripGeometry(
  points: THREE.Vector3[],
  width: number,
  isClosedLoop: boolean,
  twistAngle: number = 0,
  notchDepth: number = 0
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const numLongitudinal = points.length;
  const numTransverse = 4; // 4 segments -> 5 vertices across width
  const vertices: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const up = new THREE.Vector3(0, 1, 0);

  // Compute tangent vectors
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < numLongitudinal; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(numLongitudinal - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(next, prev).normalize();
    if (t.lengthSq() < 1e-4) t.set(0, 1, 0);
    tangents.push(t);
  }

  // Generate vertices
  for (let i = 0; i < numLongitudinal; i++) {
    const pt = points[i];
    const tangent = tangents[i];
    const progress = i / (numLongitudinal - 1);

    // Progressive twist rotation around tangent
    const currentTwist = twistAngle * progress;

    // Orthogonal normal and binormal
    const norm = new THREE.Vector3().crossVectors(tangent, up).normalize();
    if (norm.lengthSq() < 1e-4) {
      norm.crossVectors(tangent, new THREE.Vector3(0, 0, 1)).normalize();
    }
    const binorm = new THREE.Vector3().crossVectors(tangent, norm).normalize();

    // Apply twist
    if (currentTwist !== 0) {
      const cosT = Math.cos(currentTwist);
      const sinT = Math.sin(currentTwist);
      const twistedNorm = norm.clone().multiplyScalar(cosT).add(binorm.clone().multiplyScalar(sinT));
      const twistedBinorm = binorm.clone().multiplyScalar(cosT).sub(norm.clone().multiplyScalar(sinT));
      norm.copy(twistedNorm);
      binorm.copy(twistedBinorm);
    }

    for (let j = 0; j <= numTransverse; j++) {
      const uFrac = j / numTransverse; // 0.0 to 1.0
      const uOffset = (uFrac - 0.5) * width;

      // Transverse gutter curl: soft arch across the ribbon tape
      const gutter = (0.25 - (uFrac - 0.5) * (uFrac - 0.5)) * 0.55;

      // Swallowtail V-notch at the bottom tip of tails
      let longitudinalShift = 0;
      if (notchDepth > 0 && progress > 0.82) {
        const notchFactor = (progress - 0.82) / 0.18;
        const centerDistance = Math.abs(uFrac - 0.5) * 2.0; // 0 at center, 1 at edges
        longitudinalShift = (1.0 - centerDistance) * notchDepth * notchFactor;
      }

      const vx = pt.x + binorm.x * uOffset + norm.x * gutter - tangent.x * longitudinalShift;
      const vy = pt.y + binorm.y * uOffset + norm.y * gutter - tangent.y * longitudinalShift;
      const vz = pt.z + binorm.z * uOffset + norm.z * gutter - tangent.z * longitudinalShift;

      vertices.push(vx, vy, vz);
      normals.push(norm.x, norm.y, norm.z);
      uvs.push(uFrac, progress);
    }
  }

  // Generate triangle indices
  const vertsPerRow = numTransverse + 1;
  for (let i = 0; i < numLongitudinal - 1; i++) {
    for (let j = 0; j < numTransverse; j++) {
      const a = i * vertsPerRow + j;
      const b = (i + 1) * vertsPerRow + j;
      const c = (i + 1) * vertsPerRow + (j + 1);
      const d = i * vertsPerRow + (j + 1);

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  return geom;
}

// ── Test 1: Geometry creation and finite coordinates ──
const samplePoints = [
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(-3, 2, 2),
  new THREE.Vector3(-8, 5, 2),
  new THREE.Vector3(-12, 3, 1),
  new THREE.Vector3(-7, 1, 0),
  new THREE.Vector3(0, 0, 0),
];
const loopGeom = buildRibbonStripGeometry(samplePoints, 6.4, true);
assert(loopGeom !== null, "Ribbon strip geometry created");
assert(loopGeom.index !== null, "Geometry has index buffer");

const posAttr = loopGeom.attributes.position;
assert(posAttr.count === samplePoints.length * 5, `Vertex count is ${samplePoints.length * 5}`);
let allFinite = true;
for (let i = 0; i < posAttr.count; i++) {
  if (!Number.isFinite(posAttr.getX(i)) || !Number.isFinite(posAttr.getY(i)) || !Number.isFinite(posAttr.getZ(i))) {
    allFinite = false;
    break;
  }
}
assert(allFinite, "All ribbon loop vertices have finite coordinates");

// ── Test 2: Swallowtail V-notch cut ──
const tailPoints = [
  new THREE.Vector3(0, 10, 0),
  new THREE.Vector3(1, 7, 1),
  new THREE.Vector3(2, 4, 2),
  new THREE.Vector3(3, 1, 3),
  new THREE.Vector3(4, -5, 4),
  new THREE.Vector3(5, -15, 5),
  new THREE.Vector3(6, -25, 6),
];
const tailGeom = buildRibbonStripGeometry(tailPoints, 6.6, false, 0.4, 3.6);
const tailPos = tailGeom.attributes.position;
const lastRowStart = (tailPoints.length - 1) * 5;
const centerTipY = tailPos.getY(lastRowStart + 2); // center (u=0.5)
const edgeTipY = tailPos.getY(lastRowStart);       // outer edge (u=0.0)
assert(centerTipY > edgeTipY, `Swallowtail notch creates inverted V (center Y ${centerTipY.toFixed(2)} > edge Y ${edgeTipY.toFixed(2)})`);

// ── Test 3: Material creation with sheen & clearcoat ──
const mat = new THREE.MeshPhysicalMaterial({
  color: 0xfcf1f3,
  roughness: 0.28,
  metalness: 0.04,
  clearcoat: 0.24,
  clearcoatRoughness: 0.32,
  sheen: 1.0,
  sheenColor: new THREE.Color(0xffeef2),
  sheenRoughness: 0.28,
  side: THREE.DoubleSide,
});
assert(mat.sheen === 1.0, "Material has sheen 1.0");
assert(mat.clearcoat === 0.24, "Material has clearcoat 0.24");
assert(mat.roughness === 0.28, "Material has roughness 0.28");
assert(mat.metalness === 0.04, "Material has non-metallic fabric metalness 0.04");
assert(mat.side === THREE.DoubleSide, "Material is DoubleSide for ribbon folds");

console.log("\n✨ Ribbon Geometry & Material generation tests passed successfully!");
