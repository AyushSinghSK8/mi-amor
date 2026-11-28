/**
 * mediapipeVisionRuntime.test.ts
 *
 * Automated Verification Suite for Phase 4.7.2:
 * - Shared MediaPipe WASM initialization (FilesetResolver.forVisionTasks called once per active runtime)
 * - Isolated consumer lease disposal (disposing face does not invalidate hand and vice versa)
 * - Mid-flight unmount/abort safety without leaking timers or corrupting sibling init
 * - Configurable hardware-adaptive GPU/CPU delegate selection (WebGL2, software renderer, SIMD, memory, cores — zero viewport assumptions)
 * - Serialized HandLandmarker -> FaceLandmarker model creation without overlap
 * - Bounded transient failure retry recovery + fallback ordering
 */

import * as fs from "fs";
import * as path from "path";
import type {
  FaceLandmarker,
  HandLandmarker,
} from "@mediapipe/tasks-vision";
import {
  buildModelAttempts,
  CDN_WASM_PATH,
  isMediaPipeAbortError,
  isSoftwareWebGLRenderer,
  LOCAL_WASM_PATH,
  MediaPipeHardwareCapabilities,
  MediaPipeVisionRuntime,
  selectMediaPipeDelegate,
  VisionWasmFileset,
} from "../src/lib/mediapipe/visionRuntime";
import {
  buildHandLandmarkerAttempts,
  CDN_HAND_MODEL_PATH,
  HandLandmarkerManager,
  LOCAL_HAND_MODEL_PATH,
} from "../src/lib/handTracking/handLandmarkerManager";
import {
  buildFaceLandmarkerAttempts,
  CDN_FACE_MODEL_PATH,
  FaceLandmarkerManager,
  LOCAL_FACE_MODEL_PATH,
} from "../src/lib/faceTracking/faceLandmarkerManager";

let passed = 0;
let failed = 0;

function assert(condition: boolean, desc: string, details?: string): void {
  if (condition) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

function makeFakeFileset(tag = "shared-wasm"): VisionWasmFileset {
  return {
    wasmLoaderPath: `/mediapipe/wasm/${tag}.js`,
    wasmBinaryPath: `/mediapipe/wasm/${tag}.wasm`,
  };
}

function makeCapabilities(
  overrides: Partial<MediaPipeHardwareCapabilities> = {},
): MediaPipeHardwareCapabilities {
  return {
    hasWebGL2: true,
    hasWebGL1: true,
    isSoftwareRenderer: false,
    webglRenderer: "ANGLE (NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)",
    simdSupported: true,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
    maxTextureSize: 16384,
    ...overrides,
  };
}

function makeDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function runTests(): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const hadWindow = Object.prototype.hasOwnProperty.call(g, "window");
  const originalWindow = g.window;

  const installFakeWindow = () => {
    g.window = {
      innerWidth: 390,
      innerHeight: 844,
    };
  };

  const restoreGlobals = () => {
    HandLandmarkerManager.getInstance().setTestingHooks(null);
    FaceLandmarkerManager.getInstance().setTestingHooks(null);
    if (hadWindow) {
      g.window = originalWindow;
    } else {
      delete g.window;
    }
  };

  try {
    installFakeWindow();

    // ═════════════════════════════════════════════════════════════════════
    // Group 1: Shared WASM Initialization & Single FilesetResolver Call
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Test Group 1: Shared WASM Initialization & Reuse ──");
    {
      let filesetCalls = 0;
      const requestedPaths: string[] = [];
      const sharedFileset = makeFakeFileset("v1");
      const seenHandFilesets: VisionWasmFileset[] = [];
      const seenFaceFilesets: VisionWasmFileset[] = [];

      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async (basePath) => {
          filesetCalls++;
          requestedPaths.push(basePath);
          return sharedFileset;
        },
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const handMgr = HandLandmarkerManager.getInstance();
      const faceMgr = FaceLandmarkerManager.getInstance();

      let handCreates = 0;
      let faceCreates = 0;

      handMgr.setTestingHooks({
        runtime,
        createLandmarker: async (fileset) => {
          handCreates++;
          seenHandFilesets.push(fileset);
          return { close: () => {} } as unknown as HandLandmarker;
        },
      });
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async (fileset) => {
          faceCreates++;
          seenFaceFilesets.push(fileset);
          return { close: () => {} } as unknown as FaceLandmarker;
        },
      });

      await Promise.all([
        handMgr.initialize("auto", { maxRetries: 0 }),
        faceMgr.initialize("auto", { maxRetries: 0 }),
      ]);

      assert(filesetCalls === 1, "FilesetResolver.forVisionTasks called exactly once across both managers", `calls=${filesetCalls}`);
      assert(requestedPaths[0] === LOCAL_WASM_PATH, "Primary WASM load prefers self-hosted /mediapipe/wasm");
      assert(handCreates === 1 && faceCreates === 1, "Each manager creates its own model instance exactly once");
      assert(
        seenHandFilesets[0] === sharedFileset && seenFaceFilesets[0] === sharedFileset,
        "HandLandmarker and FaceLandmarker receive identical shared WasmFileset instance",
      );
      assert(
        runtime.getStats().activeConsumers.length === 2,
        "Shared runtime tracks both active consumers",
      );

      // Concurrent duplicate initialize calls reuse cached model without rebuilding
      await Promise.all([
        handMgr.initialize(),
        handMgr.initialize(),
        faceMgr.initialize(),
      ]);
      assert(
        filesetCalls === 1 && handCreates === 1 && faceCreates === 1,
        "Repeated/concurrent initialize() calls after readiness perform zero redundant loads",
      );

      handMgr.dispose();
      faceMgr.dispose();
    }

    // ═════════════════════════════════════════════════════════════════════
    // Group 2: Isolated Partial Disposal & Mid-Flight Abort Safety
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Test Group 2: Partial Disposal Isolation & Mid-Flight Unmount Safety ──");
    {
      let filesetCalls = 0;
      const fileset1 = makeFakeFileset("session-1");
      const fileset2 = makeFakeFileset("session-2");
      let handCloseCount = 0;
      let faceCloseCount = 0;

      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async () => {
          filesetCalls++;
          return filesetCalls === 1 ? fileset1 : fileset2;
        },
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const handMgr = HandLandmarkerManager.getInstance();
      const faceMgr = FaceLandmarkerManager.getInstance();

      const seenFilesetsFace: VisionWasmFileset[] = [];

      handMgr.setTestingHooks({
        runtime,
        createLandmarker: async () =>
          ({
            close: () => {
              handCloseCount++;
            },
          }) as unknown as HandLandmarker,
      });
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async (fileset) => {
          seenFilesetsFace.push(fileset);
          return {
            close: () => {
              faceCloseCount++;
            },
          } as unknown as FaceLandmarker;
        },
      });

      await handMgr.initialize("auto", { maxRetries: 0 });
      await faceMgr.initialize("auto", { maxRetries: 0 });

      // Dispose ONLY face manager
      faceMgr.dispose();
      assert(faceCloseCount === 1, "Disposing FaceLandmarker closes face model instance");
      assert(handCloseCount === 0, "Disposing FaceLandmarker NEVER closes active HandLandmarker");
      assert(handMgr.isReady() === true, "HandLandmarker remains ready after face disposal");
      assert(
        runtime.getStats().hasCachedFileset === true &&
          runtime.getStats().activeConsumers.includes("hand") &&
          !runtime.getStats().activeConsumers.includes("face"),
        "Shared runtime retains cached WASM fileset for remaining active hand consumer",
      );

      // Re-initializing face while hand stays active reuses existing shared fileset
      await faceMgr.initialize("auto", { maxRetries: 0 });
      assert(
        filesetCalls === 1 && seenFilesetsFace[1] === fileset1,
        "Re-initializing FaceLandmarker while hand is active reuses cached WASM without reloading",
      );

      // Disposing BOTH tears down the shared lifecycle cleanly
      handMgr.dispose();
      faceMgr.dispose();
      assert(
        runtime.getStats().activeConsumers.length === 0 &&
          runtime.getStats().hasCachedFileset === false,
        "Disposing all active managers releases shared WASM lifecycle cleanly",
      );

      // Starting a new call room session cleanly initializes fresh fileset once
      await Promise.all([
        handMgr.initialize("auto", { maxRetries: 0 }),
        faceMgr.initialize("auto", { maxRetries: 0 }),
      ]);
      assert(
        filesetCalls === 2,
        "New lifecycle after full disposal initializes a fresh shared WASM runtime once",
      );
      handMgr.dispose();
      faceMgr.dispose();
    }

    // Mid-flight face abort must not corrupt hand init
    {
      const wasmGate = makeDeferred<VisionWasmFileset>();
      let handCreates = 0;
      let faceCreates = 0;

      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async () => wasmGate.promise,
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const handMgr = HandLandmarkerManager.getInstance();
      const faceMgr = FaceLandmarkerManager.getInstance();

      handMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          handCreates++;
          return { close: () => {} } as unknown as HandLandmarker;
        },
      });
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          faceCreates++;
          return { close: () => {} } as unknown as FaceLandmarker;
        },
      });

      const handPromise = handMgr.initialize("auto", { maxRetries: 0 });
      const facePromise = faceMgr.initialize("auto", { maxRetries: 0 });

      // Dispose face before WASM resolves
      await Promise.resolve();
      faceMgr.dispose();

      let faceAbortCaught = false;
      try {
        await facePromise;
      } catch (err) {
        faceAbortCaught = isMediaPipeAbortError(err);
      }

      wasmGate.resolve(makeFakeFileset("post-abort"));
      await handPromise;

      assert(faceAbortCaught, "Aborted mid-flight FaceLandmarker rejects cleanly with MediaPipeAbortError");
      assert(faceMgr.isUnavailable() === false, "Aborted face session is not marked permanently unavailable");
      assert(faceCreates === 0, "Aborted face session never instantiates FaceLandmarker");
      assert(handCreates === 1 && handMgr.isReady(), "Sibling HandLandmarker completes normally despite face abort");

      handMgr.dispose();
    }

    // ═════════════════════════════════════════════════════════════════════
    // Group 3: Hardware-Adaptive Configurable Delegate Selection
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Test Group 3: Capability-Based Delegate Selection (No Viewport Heuristic) ──");
    {
      const runtimeSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/lib/mediapipe/visionRuntime.ts"),
        "utf-8",
      );
      assert(
        !runtimeSrc.includes("innerWidth") &&
          !runtimeSrc.includes("innerHeight") &&
          !runtimeSrc.includes("matchMedia"),
        "visionRuntime contains zero viewport-dimension or media-query heuristics",
      );

      // Hardware WebGL2 + SIMD -> GPU (works equally well on mobile hardware GPUs!)
      const hwGpu = selectMediaPipeDelegate(makeCapabilities({
        webglRenderer: "Adreno (TM) 740",
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
        simdSupported: true,
      }));
      assert(
        hwGpu.primaryDelegate === "GPU" && hwGpu.reason === "hardware-webgl2-simd-ready",
        "Hardware mobile GPU with WebGL2 + SIMD selects GPU delegate",
      );

      // No WebGL2 + SIMD -> CPU
      const noWebGL2 = selectMediaPipeDelegate(makeCapabilities({
        hasWebGL2: false,
        simdSupported: true,
      }));
      assert(
        noWebGL2.primaryDelegate === "CPU" && noWebGL2.reason === "no-webgl2-wasm-simd",
        "Device without WebGL2 selects SIMD CPU delegate",
      );

      // Software WebGL renderer (SwiftShader / llvmpipe / Basic Render) -> CPU
      const swRenderer = selectMediaPipeDelegate(makeCapabilities({
        webglRenderer: "Google SwiftShader",
        simdSupported: true,
      }));
      assert(
        swRenderer.primaryDelegate === "CPU" &&
          swRenderer.reason === "software-webgl-prefer-wasm-simd" &&
          isSoftwareWebGLRenderer("llvmpipe (LLVM 15.0.7, 256 bits)"),
        "Software WebGL rasterizer selects WASM SIMD CPU delegate",
      );

      // Low memory (<2 GiB) -> CPU, while >=2 GiB -> GPU
      const lowMem = selectMediaPipeDelegate(makeCapabilities({
        deviceMemoryGb: 1,
        simdSupported: true,
      }));
      const mobileMidMem = selectMediaPipeDelegate(makeCapabilities({
        deviceMemoryGb: 4,
        simdSupported: true,
      }));
      assert(
        lowMem.primaryDelegate === "CPU" && lowMem.reason === "low-device-memory-wasm-simd",
        "Ultra-low RAM (<=1 GiB) chooses safe CPU primary delegate",
      );
      assert(
        mobileMidMem.primaryDelegate === "GPU",
        "4 GiB hardware-WebGL2 mobile device keeps GPU acceleration",
      );

      // SIMD breaks tie on 1-core CPU
      const oneCoreWithSimd = selectMediaPipeDelegate(makeCapabilities({
        hardwareConcurrency: 1,
        simdSupported: true,
      }));
      const oneCoreNoSimd = selectMediaPipeDelegate(makeCapabilities({
        hardwareConcurrency: 1,
        simdSupported: false,
      }));
      assert(
        oneCoreWithSimd.primaryDelegate === "CPU" && oneCoreNoSimd.primaryDelegate === "GPU",
        "SIMD capability directly informs delegate choice on constrained core counts",
      );

      // Configurability overrides + allowGpu=false
      const explicitCpu = selectMediaPipeDelegate(makeCapabilities(), { preferredDelegate: "CPU" });
      const gpuDisabled = selectMediaPipeDelegate(makeCapabilities(), { allowGpu: false });
      assert(
        explicitCpu.primaryDelegate === "CPU" && explicitCpu.source === "explicit",
        "Explicit CPU configuration overrides hardware capability probe",
      );
      assert(
        gpuDisabled.primaryDelegate === "CPU" &&
          gpuDisabled.allowGpu === false &&
          buildModelAttempts(LOCAL_HAND_MODEL_PATH, CDN_HAND_MODEL_PATH, "CPU", false).every(
            (a) => a.delegate === "CPU",
          ),
        "allowGpu=false restricts fallback attempts strictly to CPU",
      );

      // Measurability in runtime stats
      let nowTick = 100;
      const measuredRuntime = new MediaPipeVisionRuntime({
        probeHardwareCapabilities: async () => makeCapabilities(),
        now: () => {
          nowTick += 5;
          return nowTick;
        },
      });
      const plan = await measuredRuntime.resolveDelegatePlan("auto");
      const stats = measuredRuntime.getStats();
      assert(
        plan.probeDurationMs >= 0 && stats.lastDelegateSelection?.reason === "hardware-webgl2-simd-ready",
        "Delegate evaluation records measurable probe duration and telemetry in runtime stats",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // Group 4: Serialized Init Ordering & Model/WASM Fallback Behavior
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Test Group 4: Serialized Init Ordering & Local -> CDN Fallbacks ──");
    {
      const timeline: string[] = [];
      const handEnteredGate = makeDeferred<void>();
      const handGate = makeDeferred<HandLandmarker>();

      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async () => makeFakeFileset("serial"),
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const handMgr = HandLandmarkerManager.getInstance();
      const faceMgr = FaceLandmarkerManager.getInstance();

      handMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          timeline.push("hand-start");
          handEnteredGate.resolve();
          const result = await handGate.promise;
          timeline.push("hand-end");
          return result;
        },
      });
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          timeline.push("face-start");
          timeline.push("face-end");
          return { close: () => {} } as unknown as FaceLandmarker;
        },
      });

      const handInit = handMgr.initialize("auto", { maxRetries: 0 });
      const faceInit = faceMgr.initialize("auto", { maxRetries: 0 });

      await handEnteredGate.promise;
      // Allow any competing concurrent tasks a chance to run if queue were broken
      await new Promise((res) => setTimeout(res, 10));

      assert(
        timeline.length === 1 && timeline[0] === "hand-start",
        "While HandLandmarker is initializing, FaceLandmarker stays serialized in queue",
        `timeline=${JSON.stringify(timeline)}`,
      );

      handGate.resolve({ close: () => {} } as unknown as HandLandmarker);
      await Promise.all([handInit, faceInit]);

      assert(
        timeline.join(",") === "hand-start,hand-end,face-start,face-end",
        "Serialized init guarantees non-overlapping hand -> face initialization order",
        `timeline=${timeline.join(",")}`,
      );

      handMgr.dispose();
      faceMgr.dispose();
    }

    // WASM Local -> CDN fallback + Model GPU -> CPU & Local -> CDN fallback
    {
      const wasmTried: string[] = [];
      const modelTried: Array<{ path: string; delegate: string }> = [];

      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async (basePath) => {
          wasmTried.push(basePath);
          if (basePath === LOCAL_WASM_PATH) {
            throw new Error("Simulated missing local WASM");
          }
          return makeFakeFileset("cdn-fallback");
        },
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const handMgr = HandLandmarkerManager.getInstance();
      handMgr.setTestingHooks({
        runtime,
        createLandmarker: async (_vision, opts) => {
          const base = opts.baseOptions!;
          modelTried.push({
            path: base.modelAssetPath ?? "",
            delegate: base.delegate ?? "CPU",
          });
          // Fail local GPU and local CPU, succeed on CDN GPU
          if (base.modelAssetPath === LOCAL_HAND_MODEL_PATH) {
            throw new Error(`Local model error (${base.delegate})`);
          }
          return { close: () => {} } as unknown as HandLandmarker;
        },
      });

      await handMgr.initialize("GPU", { maxRetries: 0 });
      assert(
        wasmTried[0] === LOCAL_WASM_PATH && wasmTried[1] === CDN_WASM_PATH &&
          runtime.getStats().wasmSource === "cdn",
        "WASM loader falls back from /mediapipe/wasm to CDN when local WASM fails",
      );
      assert(
        modelTried.length === 3 &&
          modelTried[0].path === LOCAL_HAND_MODEL_PATH && modelTried[0].delegate === "GPU" &&
          modelTried[1].path === LOCAL_HAND_MODEL_PATH && modelTried[1].delegate === "CPU" &&
          modelTried[2].path === CDN_HAND_MODEL_PATH && modelTried[2].delegate === "GPU" &&
          handMgr.getModelSource() === "cdn" &&
          handMgr.getActiveDelegate() === "GPU",
        "HandLandmarker follows exact attempt order before succeeding on CDN fallback",
      );
      handMgr.dispose();

      // Also verify attempt builders preserve expected ordering
      const handGpuAttempts = buildHandLandmarkerAttempts("GPU");
      const faceCpuAttempts = buildFaceLandmarkerAttempts("CPU");
      assert(
        handGpuAttempts.length === 4 &&
          handGpuAttempts[0].modelAssetPath === LOCAL_HAND_MODEL_PATH &&
          faceCpuAttempts[0].modelAssetPath === LOCAL_FACE_MODEL_PATH &&
          faceCpuAttempts[0].delegate === "CPU" &&
          faceCpuAttempts[2].modelAssetPath === CDN_FACE_MODEL_PATH,
        "Hand and Face attempt builders keep local-first fallback ordering",
      );
    }

    // Verify useHandTracking.ts serializes hand before face & preserves Phase 4.6 invariants
    {
      const hookSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/hooks/useHandTracking.ts"),
        "utf-8",
      );
      const handAwaitIdx = hookSrc.indexOf("await handLandmarkerManager.initialize()");
      const faceAwaitIdx = hookSrc.indexOf("await faceLandmarkerManager.initialize()");
      assert(
        handAwaitIdx > 0 && faceAwaitIdx > handAwaitIdx,
        "useHandTracking awaits HandLandmarker initialization before starting FaceLandmarker",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // Group 5: Bounded Transient Failure Recovery & Cancelable Backoff
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Test Group 5: Bounded Transient Retries & Unmount Sleep Cancellation ──");
    {
      let passCount = 0;
      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async () => makeFakeFileset("retry"),
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const faceMgr = FaceLandmarkerManager.getInstance();
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          passCount++;
          // Succeed on the 2nd full retry pass (after all 4 attempts in pass 0 failed transiently -> attempts 1..4)
          if (passCount <= 4) {
            throw new Error(`Transient network hiccup #${passCount}`);
          }
          return { close: () => {} } as unknown as FaceLandmarker;
        },
      });

      await faceMgr.initialize("GPU", { maxRetries: 2, retryBaseDelayMs: 1 });
      assert(
        faceMgr.isInitialized() === true && faceMgr.isUnavailable() === false && passCount === 5,
        "FaceLandmarker recovers cleanly after transient full-pass initialization failure",
        `passCount=${passCount}`,
      );
      faceMgr.dispose();

      // Exhaustion stops at 1 + maxRetries passes and releases lease cleanly
      let permCalls = 0;
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          permCalls++;
          throw new Error("Permanent model load failure");
        },
      });

      let threwPerm = false;
      try {
        await faceMgr.initialize("GPU", { maxRetries: 2, retryBaseDelayMs: 1 });
      } catch {
        threwPerm = true;
      }
      // 3 total passes * 4 attempt slots = 12 invocations
      assert(
        threwPerm && permCalls === 12 && faceMgr.isUnavailable() === true &&
          runtime.getStats().activeConsumers.length === 0,
        "Permanent failure stops strictly at bounded retry limit and releases consumer lease",
        `permCalls=${permCalls}`,
      );
      faceMgr.dispose();
    }

    // Real timer cancellation when disposed during retry backoff sleep
    {
      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async () => makeFakeFileset("cancel-sleep"),
        probeHardwareCapabilities: async () => makeCapabilities(),
      });
      const faceMgr = FaceLandmarkerManager.getInstance();
      let attempts = 0;
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async () => {
          attempts++;
          throw new Error("Simulated transient error before backoff wait");
        },
      });

      const startMs = Date.now();
      const pending = faceMgr.initialize("GPU", {
        maxRetries: 2,
        retryBaseDelayMs: 1200,
      });

      // Let initial attempt matrix fail and enter backoff sleep
      await new Promise((res) => setTimeout(res, 15));
      faceMgr.dispose();

      let abortedQuickly = false;
      try {
        await pending;
      } catch (err) {
        abortedQuickly = isMediaPipeAbortError(err);
      }
      const elapsedMs = Date.now() - startMs;

      assert(
        abortedQuickly && elapsedMs < 400 && attempts === 4,
        "Calling dispose() during retry backoff cancels timer immediately without waiting full delay",
        `elapsedMs=${elapsedMs}, attempts=${attempts}`,
      );
    }
  } finally {
    restoreGlobals();
  }

  console.log(`\n══════════════════════════════════════════════════════════`);
  console.log(`MediaPipe Vision Runtime Results: ${passed} passed, ${failed} failed`);
  console.log(`══════════════════════════════════════════════════════════\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

runTests().catch((err) => {
  console.error("Unhandled test suite failure:", err);
  process.exitCode = 1;
});
