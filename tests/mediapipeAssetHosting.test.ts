/**
 * mediapipeAssetHosting.test.ts
 *
 * Phase 4.7.1 Verification Suite — Local MediaPipe Asset Hosting & Caching Headers
 *
 * Verifies:
 * 1. Local model bundles (`hand_landmarker.task` and `face_landmarker.task`) exist on disk,
 *    have non-trivial sizes, and start with a valid ZIP/MediaPipe Task header (`PK`).
 * 2. All 4 WASM files under `public/mediapipe/wasm/` match installed `@mediapipe/tasks-vision`.
 * 3. `next.config.ts` serves `/mediapipe/:path*` with explicit `Cache-Control` and `nosniff` headers.
 * 4. `FaceLandmarkerManager` prefers local `/mediapipe/models/face_landmarker.task` first without
 *    issuing an extra `HEAD` preflight request, while preserving CDN fallback ordering.
 */

import * as fs from "fs";
import * as path from "path";
import nextConfig from "../next.config";
import {
  CDN_FACE_MODEL_PATH,
  FaceLandmarkerManager,
  LOCAL_FACE_MODEL_PATH,
  buildFaceLandmarkerAttempts,
} from "../src/lib/faceTracking/faceLandmarkerManager";

let passed = 0;
let failed = 0;

function assert(condition: boolean, desc: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

function verifyTaskBundleStructure(
  filePath: string,
  expectedEntries: string[],
): { hasArchiveHeader: boolean; hasCentralDirectory: boolean; hasExpectedEntries: boolean } {
  const size = fs.statSync(filePath).size;
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.alloc(Math.min(64, size));
    fs.readSync(fd, head, 0, head.length, 0);

    const tailSize = Math.min(4096, size);
    const tail = Buffer.alloc(tailSize);
    fs.readSync(fd, tail, 0, tailSize, size - tailSize);

    const hasArchiveHeader = head.includes(Buffer.from("504b0304", "hex"));
    const hasCentralDirectory = tail.includes(Buffer.from("504b0506", "hex"));
    const tailAscii = tail.toString("latin1");
    const hasExpectedEntries = expectedEntries.every((name) => tailAscii.includes(name));

    return { hasArchiveHeader, hasCentralDirectory, hasExpectedEntries };
  } finally {
    fs.closeSync(fd);
  }
}

async function run() {
  console.log("\n🧪 Running Phase 4.7.1 MediaPipe Asset Hosting Tests...\n");

  const rootDir = path.resolve(__dirname, "..");

  // ── 1. Local Model Bundles ──
  console.log("── Test Group 1: Local Model Asset Integrity ──");
  const handModelFile = path.join(rootDir, "public/mediapipe/models/hand_landmarker.task");
  const faceModelFile = path.join(rootDir, "public/mediapipe/models/face_landmarker.task");

  assert(fs.existsSync(handModelFile), "hand_landmarker.task is hosted in public/mediapipe/models/");
  assert(fs.existsSync(faceModelFile), "face_landmarker.task is hosted in public/mediapipe/models/");

  if (fs.existsSync(handModelFile)) {
    const handStats = fs.statSync(handModelFile);
    assert(handStats.size > 5_000_000, `hand_landmarker.task size is valid (${handStats.size} bytes)`);
    const handStruct = verifyTaskBundleStructure(handModelFile, ["hand_detector.tflite"]);
    assert(
      handStruct.hasArchiveHeader && handStruct.hasCentralDirectory && handStruct.hasExpectedEntries,
      "hand_landmarker.task has valid MediaPipe Task archive structure (PK header, EOCD, TFLite payload)",
    );
  }

  if (fs.existsSync(faceModelFile)) {
    const faceStats = fs.statSync(faceModelFile);
    assert(
      faceStats.size === 3_758_596,
      `face_landmarker.task matches official byte size (${faceStats.size} === 3758596)`,
    );
    const faceStruct = verifyTaskBundleStructure(faceModelFile, [
      "face_detector.tflite",
      "face_landmarks_detector.tflite",
      "face_blendshapes.tflite",
    ]);
    assert(
      faceStruct.hasArchiveHeader && faceStruct.hasCentralDirectory && faceStruct.hasExpectedEntries,
      "face_landmarker.task contains detector, landmarks, and blendshapes TFLite payloads",
    );
  }

  // ── 2. Self-Hosted WASM Runtime Parity ──
  console.log("\n── Test Group 2: Local WASM Runtime Parity with @mediapipe/tasks-vision ──");
  const wasmFiles = [
    "vision_wasm_internal.js",
    "vision_wasm_internal.wasm",
    "vision_wasm_nosimd_internal.js",
    "vision_wasm_nosimd_internal.wasm",
  ];

  for (const name of wasmFiles) {
    const publicWasm = path.join(rootDir, "public/mediapipe/wasm", name);
    const pkgWasm = path.join(rootDir, "node_modules/@mediapipe/tasks-vision/wasm", name);
    assert(fs.existsSync(publicWasm), `public/mediapipe/wasm/${name} exists`);
    if (fs.existsSync(publicWasm) && fs.existsSync(pkgWasm)) {
      const publicSize = fs.statSync(publicWasm).size;
      const pkgSize = fs.statSync(pkgWasm).size;
      assert(
        publicSize === pkgSize,
        `public/mediapipe/wasm/${name} matches @mediapipe/tasks-vision (${publicSize} bytes)`,
      );
    }
  }

  // ── 3. Next.js Caching Headers ──
  console.log("\n── Test Group 3: Next.js Static MediaPipe Asset Headers ──");
  assert(typeof nextConfig.headers === "function", "next.config.ts defines async headers()");
  if (typeof nextConfig.headers === "function") {
    const rules = await nextConfig.headers();
    const mpRule = rules.find((r) => r.source === "/mediapipe/:path*");
    assert(Boolean(mpRule), "Headers rule targets /mediapipe/:path*");
    const cacheHeader = mpRule?.headers.find((h) => h.key.toLowerCase() === "cache-control");
    const nosniffHeader = mpRule?.headers.find(
      (h) => h.key.toLowerCase() === "x-content-type-options",
    );
    assert(
      Boolean(cacheHeader?.value.includes("public") && cacheHeader.value.includes("max-age=")),
      `MediaPipe headers include public Cache-Control (${cacheHeader?.value})`,
    );
    assert(
      nosniffHeader?.value === "nosniff",
      "MediaPipe headers include X-Content-Type-Options: nosniff",
    );
  }

  // ── 4. FaceLandmarkerManager Local-First Attempt Matrix & No HEAD Probe ──
  console.log("\n── Test Group 4: FaceLandmarkerManager Local-First Ordering & No HEAD Probe ──");
  const faceMgrPath = path.join(rootDir, "src/lib/faceTracking/faceLandmarkerManager.ts");
  const faceMgrSrc = fs.readFileSync(faceMgrPath, "utf-8");
  assert(
    !faceMgrSrc.includes('method: "HEAD"') && !faceMgrSrc.includes("resolveModelPath"),
    "FaceLandmarkerManager removes redundant HEAD preflight probe",
  );

  const gpuAttempts = buildFaceLandmarkerAttempts("GPU");
  assert(
    gpuAttempts.length === 4 &&
      gpuAttempts[0].modelAssetPath === LOCAL_FACE_MODEL_PATH &&
      gpuAttempts[0].delegate === "GPU" &&
      gpuAttempts[0].source === "local" &&
      gpuAttempts[1].modelAssetPath === LOCAL_FACE_MODEL_PATH &&
      gpuAttempts[1].delegate === "CPU" &&
      gpuAttempts[1].source === "local" &&
      gpuAttempts[2].modelAssetPath === CDN_FACE_MODEL_PATH &&
      gpuAttempts[2].delegate === "GPU" &&
      gpuAttempts[2].source === "cdn" &&
      gpuAttempts[3].modelAssetPath === CDN_FACE_MODEL_PATH &&
      gpuAttempts[3].delegate === "CPU" &&
      gpuAttempts[3].source === "cdn",
    "GPU preference tries local GPU -> local CPU before CDN GPU -> CDN CPU fallback",
  );

  const cpuAttempts = buildFaceLandmarkerAttempts("CPU");
  assert(
    cpuAttempts.length === 4 &&
      cpuAttempts[0].modelAssetPath === LOCAL_FACE_MODEL_PATH &&
      cpuAttempts[0].delegate === "CPU" &&
      cpuAttempts[0].source === "local" &&
      cpuAttempts[1].source === "local" &&
      cpuAttempts[2].modelAssetPath === CDN_FACE_MODEL_PATH &&
      cpuAttempts[2].delegate === "CPU" &&
      cpuAttempts[2].source === "cdn",
    "CPU preference tries local CPU -> local GPU before CDN CPU -> CDN GPU fallback",
  );

  const mgr = FaceLandmarkerManager.getInstance();
  assert(mgr.getModelSource() === null, "FaceLandmarkerManager starts with modelSource === null");

  console.log("\n======================================================");
  console.log(`MediaPipe Asset Hosting Tests: ${passed} passed, ${failed} failed`);
  console.log("======================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

void run();
