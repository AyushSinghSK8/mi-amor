/**
 * phase474EndToEndRuntimeValidation.test.ts
 *
 * Phase 4.7.4 End-to-End Runtime Validation (Simulated Node Environment)
 *
 * Explicitly verifies the integrated Phase 4.6 + 4.7.1 + 4.7.2 + 4.7.3 runtime pipeline:
 * 1. Runtime Lifecycle: repeated mount/unmount cycles, lease isolation, GPU -> CPU fallback, local asset usage.
 * 2. Camera & Gesture Pipeline: freshness + scheduler + PoutGestureDetector + PalmPoseValidator + TwoHandGestureDetector + track switches.
 * 3. Overlay Rendering: idle clear suppression, PiP <-> desktop resize DPR switching, composer cleanup.
 * 4. Two-Peer LiveKit Protocol Simulation: join -> gestures/flowers/kisses -> disconnect (preserving real ID) -> reconnect -> leave/rejoin.
 * 5. Development Diagnostics: numeric-only telemetry, dev-only guard, zero frame/landmark capture.
 */

import * as fs from "fs";
import * as path from "path";
import type { FaceLandmarker, HandLandmarker } from "@mediapipe/tasks-vision";
import {
  LOCAL_WASM_PATH,
  MediaPipeHardwareCapabilities,
  MediaPipeVisionRuntime,
  VisionWasmFileset,
} from "../src/lib/mediapipe/visionRuntime";
import { HandLandmarkerManager } from "../src/lib/handTracking/handLandmarkerManager";
import { FaceLandmarkerManager } from "../src/lib/faceTracking/faceLandmarkerManager";
import {
  createInferenceSchedulerState,
  planInferenceTick,
  recordFaceInferenceDuration,
  recordHandInferenceDuration,
} from "../src/lib/mediapipe/inferenceScheduler";
import {
  createVideoFrameFreshnessState,
  evaluateVideoFrameFreshness,
  resetVideoFrameFreshnessState,
} from "../src/lib/faceTracking/frameFreshness";
import { FACE_LM, PoutGestureDetector } from "../src/lib/faceTracking/poutGestureDetector";
import { FaceLandmarkPoint } from "../src/lib/faceTracking/types";
import { PalmPoseValidator } from "../src/lib/handTracking/palmPoseValidator";
import { TwoHandGestureDetector } from "../src/lib/handTracking/twoHandGestureDetector";
import { LandmarkPoint, DetectedHand } from "../src/lib/handTracking/types";
import {
  decodeFlyingKissMessage,
  encodeFlyingKissMessage,
  FlyingKissManager,
} from "../src/lib/call/kissSyncTypes";
import {
  decodeBouquetSyncMessage,
  encodeBouquetSyncMessage,
  SharedBouquetManager,
} from "../src/lib/call/bouquetSyncTypes";
import {
  decodeFlowerSyncMessage,
  encodeFlowerSyncMessage,
} from "../src/lib/call/flowerSyncTypes";
import {
  createOverlayIdleState,
  DESKTOP_BOUQUET_PIXEL_RATIO_CAP,
  markOverlayNeedsClear,
  MOBILE_BOUQUET_PIXEL_RATIO_CAP,
  resolveSharedBouquetRendererConfig,
  shouldSyncSharedBouquet,
  stepOverlayIdleTransition,
} from "../src/lib/call/overlayRenderPolicy";
import { resolveRemoteParticipantOnDisconnect } from "../src/hooks/useLiveKitRoom";

let passed = 0;
let failed = 0;

function assert(cond: boolean, desc: string, details?: string): void {
  if (cond) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

function makeFakeFileset(tag: string): VisionWasmFileset {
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
    webglRenderer: "ANGLE (NVIDIA GeForce RTX 3060)",
    simdSupported: true,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
    maxTextureSize: 16384,
    ...overrides,
  };
}

function buildSyntheticFace(opts: {
  eyeSpan?: number;
  mouthWidthRatio?: number;
  outerHeightRatio?: number;
  innerApertureRatio?: number;
}): FaceLandmarkPoint[] {
  const pts: FaceLandmarkPoint[] = Array.from({ length: 468 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
  }));
  const eyeSpan = opts.eyeSpan ?? 0.24;
  const cx = 0.5;
  const eyeY = 0.38;
  pts[FACE_LM.RIGHT_EYE_OUTER] = { x: cx - eyeSpan / 2, y: eyeY, z: 0 };
  pts[FACE_LM.LEFT_EYE_OUTER] = { x: cx + eyeSpan / 2, y: eyeY, z: 0 };
  pts[FACE_LM.RIGHT_EYE_INNER] = { x: cx - eyeSpan * 0.22, y: eyeY, z: 0 };
  pts[FACE_LM.LEFT_EYE_INNER] = { x: cx + eyeSpan * 0.22, y: eyeY, z: 0 };

  const mouthY = 0.62;
  const halfW = (eyeSpan * (opts.mouthWidthRatio ?? 0.52)) / 2;
  const outerH = eyeSpan * (opts.outerHeightRatio ?? 0.16);
  const innerH = eyeSpan * (opts.innerApertureRatio ?? 0.015);
  pts[FACE_LM.MOUTH_RIGHT_CORNER] = { x: cx - halfW, y: mouthY, z: 0 };
  pts[FACE_LM.MOUTH_LEFT_CORNER] = { x: cx + halfW, y: mouthY, z: 0 };
  pts[FACE_LM.UPPER_LIP_OUTER_CENTER] = { x: cx, y: mouthY - outerH / 2, z: 0 };
  pts[FACE_LM.LOWER_LIP_OUTER_CENTER] = { x: cx, y: mouthY + outerH / 2, z: 0 };
  pts[FACE_LM.UPPER_LIP_INNER_CENTER] = { x: cx, y: mouthY - innerH / 2, z: 0 };
  pts[FACE_LM.LOWER_LIP_INNER_CENTER] = { x: cx, y: mouthY + innerH / 2, z: 0 };
  return pts;
}

function buildFlatPalmLandmarks(
  wristX = 0.5,
  wristY = 0.65,
  handedness: "Left" | "Right" = "Right",
): LandmarkPoint[] {
  const dir = handedness === "Right" ? 1 : -1;
  const lm: LandmarkPoint[] = Array.from({ length: 21 }, () => ({ x: wristX, y: wristY, z: 0 }));
  lm[0] = { x: wristX, y: wristY + 0.08, z: 0 };
  lm[5] = { x: wristX - 0.04 * dir, y: wristY - 0.02, z: 0 };
  lm[9] = { x: wristX, y: wristY - 0.03, z: 0 };
  lm[13] = { x: wristX + 0.03 * dir, y: wristY - 0.025, z: 0 };
  lm[17] = { x: wristX + 0.06 * dir, y: wristY - 0.015, z: 0 };
  // Extended fingertips upward (smaller y)
  lm[6] = { x: wristX - 0.04 * dir, y: wristY - 0.07, z: 0 };
  lm[7] = { x: wristX - 0.04 * dir, y: wristY - 0.10, z: 0 };
  lm[8] = { x: wristX - 0.04 * dir, y: wristY - 0.13, z: 0 };
  lm[10] = { x: wristX, y: wristY - 0.08, z: 0 };
  lm[11] = { x: wristX, y: wristY - 0.11, z: 0 };
  lm[12] = { x: wristX, y: wristY - 0.14, z: 0 };
  lm[14] = { x: wristX + 0.03 * dir, y: wristY - 0.075, z: 0 };
  lm[15] = { x: wristX + 0.03 * dir, y: wristY - 0.105, z: 0 };
  lm[16] = { x: wristX + 0.03 * dir, y: wristY - 0.13, z: 0 };
  lm[18] = { x: wristX + 0.06 * dir, y: wristY - 0.065, z: 0 };
  lm[19] = { x: wristX + 0.06 * dir, y: wristY - 0.09, z: 0 };
  lm[20] = { x: wristX + 0.06 * dir, y: wristY - 0.115, z: 0 };
  return lm;
}

async function runTests(): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const hadWindow = Object.prototype.hasOwnProperty.call(g, "window");
  const originalWindow = g.window;
  g.window = { innerWidth: 1280, innerHeight: 800 };

  const handMgr = HandLandmarkerManager.getInstance();
  const faceMgr = FaceLandmarkerManager.getInstance();

  try {
    // ═════════════════════════════════════════════════════════════════════
    // 1. Runtime Lifecycle: 3x Call Enter/Leave Cycles, GPU->CPU Fallback, Local WASM
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Section 1: Runtime Lifecycle Across Repeated Mount/Unmount Cycles ──");
    {
      let filesetCalls = 0;
      const requestedWasmPaths: string[] = [];
      let activeModels = 0;
      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async (p) => {
          filesetCalls++;
          requestedWasmPaths.push(p);
          return makeFakeFileset(`cycle-${filesetCalls}`);
        },
        probeHardwareCapabilities: async () => makeCapabilities(),
        sleep: async () => {},
      });

      const orderLog: string[] = [];
      handMgr.setTestingHooks({
        runtime,
        createLandmarker: async (_vision, opts) => {
          orderLog.push(`hand:${opts.baseOptions?.delegate}`);
          // Simulate GPU failing for HandLandmarker -> falls back to CPU
          if (opts.baseOptions?.delegate === "GPU") {
            throw new Error("Simulated WebGL delegate failure");
          }
          activeModels++;
          return {
            close: () => {
              activeModels--;
            },
          } as unknown as HandLandmarker;
        },
      });
      faceMgr.setTestingHooks({
        runtime,
        createLandmarker: async (_vision, opts) => {
          orderLog.push(`face:${opts.baseOptions?.delegate}`);
          activeModels++;
          return {
            close: () => {
              activeModels--;
            },
          } as unknown as FaceLandmarker;
        },
      });

      for (let cycle = 1; cycle <= 3; cycle++) {
        // Sequential initialization matching useHandTracking.ts
        await handMgr.initialize("auto", { maxRetries: 0 });
        await faceMgr.initialize("auto", { maxRetries: 0 });

        assert(
          handMgr.getActiveDelegate() === "CPU" && handMgr.getModelSource() === "local",
          `Cycle ${cycle}: HandLandmarker fell back to local CPU after GPU init error`,
        );
        assert(
          faceMgr.getActiveDelegate() === "GPU" && faceMgr.getModelSource() === "local",
          `Cycle ${cycle}: FaceLandmarker initialized on local GPU cleanly`,
        );

        // Partial dispose of face must keep hand active
        faceMgr.dispose();
        assert(
          handMgr.isReady() === true && runtime.getStats().activeConsumers.length === 1,
          `Cycle ${cycle}: Disposing face keeps hand lease active`,
        );

        handMgr.dispose();
        assert(
          activeModels === 0 && runtime.getStats().activeConsumers.length === 0,
          `Cycle ${cycle}: Leaving call closes all models and releases all runtime leases (activeModels=${activeModels})`,
        );
      }

      assert(
        filesetCalls === 3 && requestedWasmPaths.every((p) => p === LOCAL_WASM_PATH),
        `Exactly 1 local WASM load per call cycle with zero CDN requests (calls=${filesetCalls})`,
      );
      assert(
        orderLog[0].startsWith("hand:") && orderLog.findIndex((e) => e.startsWith("face:")) > 1,
        "Sequential hand-before-face initialization preserved across lifecycles",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // 2. Integrated Camera -> Scheduler -> Hand/Face Gestures & Track Switch
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Section 2: Integrated Camera, Scheduler & Multi-Gesture Pipeline ──");
    {
      const freshness = createVideoFrameFreshnessState();
      const scheduler = createInferenceSchedulerState();
      const detector = new PoutGestureDetector();
      const palmLeft = new PalmPoseValidator(3, 5);
      const palmRight = new PalmPoseValidator(3, 5);
      const twoHandDetector = new TwoHandGestureDetector({ minHoldFrames: 4 });

      const neutralLm = buildSyntheticFace({});
      const poutLm = buildSyntheticFace({
        mouthWidthRatio: 0.37,
        outerHeightRatio: 0.21,
        innerApertureRatio: 0.02,
      });
      const leftHand = buildFlatPalmLandmarks(0.32, 0.62, "Left");
      const rightHand = buildFlatPalmLandmarks(0.68, 0.62, "Right");

      let kissesTriggered = 0;
      let offeringTriggered = false;
      let overlapDetected = false;
      let maxHandRunGap = 0;
      let framesSinceLastHand = 0;

      // 70 frames at 33ms (~2.3 seconds): calm neutral calibration -> concurrent cupped palms -> pout-to-kiss
      for (let f = 0; f < 70; f++) {
        const nowMs = f * 33;
        const fEval = evaluateVideoFrameFreshness(freshness, {
          currentVideoTime: nowMs / 1000,
          hasHardwareFrame: true,
          presentedFrames: f + 1,
          nowMs,
          elapsedSinceInferenceMs: 33,
        });

        const plan = planInferenceTick(scheduler, {
          nowMs,
          shouldRunHandsByFreshness: fEval.shouldRunHands,
          shouldRunFaceByFreshness: fEval.shouldRunFace,
          isHandModelReady: true,
          isFaceModelReady: true,
          isHandGpuActive: false, // Exercise CPU staggering & adaptive throttling
          isFaceGpuActive: true,
          isPoutCandidateActive: false,
        });

        if (plan.runHands && plan.runFace) {
          overlapDetected = true;
        }

        if (plan.runHands) {
          framesSinceLastHand = 0;
          // Feed open palms first, then cupped close two-hand offering after frame 35
          const lx = f >= 35 ? 0.44 : 0.28;
          const rx = f >= 35 ? 0.56 : 0.72;
          const lHand = f >= 35 ? buildFlatPalmLandmarks(lx, 0.62, "Left") : leftHand;
          const rHand = f >= 35 ? buildFlatPalmLandmarks(rx, 0.62, "Right") : rightHand;
          palmLeft.evaluate(lHand, "Left");
          palmRight.evaluate(rHand, "Right");
          const detectedHands: DetectedHand[] = [
            { handedness: "Left", confidence: 0.95, landmarks: lHand, trackId: 1 },
            { handedness: "Right", confidence: 0.95, landmarks: rHand, trackId: 2 },
          ];
          const thStatus = twoHandDetector.process({
            hands: detectedHands,
            timestampMs: nowMs,
          });
          if (thStatus.justTriggered) {
            offeringTriggered = true;
          }
          recordHandInferenceDuration(scheduler, 15, nowMs);
        } else {
          framesSinceLastHand++;
          maxHandRunGap = Math.max(maxHandRunGap, framesSinceLastHand);
        }

        if (plan.runFace) {
          const isPoutWindow = f >= 42 && f <= 62;
          const state = detector.update(
            isPoutWindow ? poutLm : neutralLm,
            { mouthPucker: isPoutWindow ? 0.86 : 0.02 },
            nowMs,
          );
          if (state.justTriggered) {
            kissesTriggered++;
          }
          recordFaceInferenceDuration(scheduler, 14, nowMs);
        }
      }

      assert(
        !overlapDetected,
        "Mixed CPU/GPU 30fps tracking prevents overlapping hand & face executions",
      );
      assert(
        maxHandRunGap <= 1,
        `Hand inference never starves during staggered face tracking (maxSkip=${maxHandRunGap})`,
      );
      assert(
        scheduler.skippedHandTicks > 0 && scheduler.lastFaceCadenceMs <= 165,
        `Adaptive scheduler records staggered skips (${scheduler.skippedHandTicks}) and responsive cadence (${scheduler.lastFaceCadenceMs}ms)`,
      );
      assert(
        offeringTriggered && kissesTriggered === 1,
        `Both two-hand offering (${offeringTriggered}) and deliberate flying kiss (${kissesTriggered}) succeed seamlessly`,
      );

      // Simulate camera track switch reset (same invariant as useHandTracking.ts line 274-284)
      resetVideoFrameFreshnessState(freshness);
      scheduler.lastFaceRunAtMs = null;
      scheduler.faceDeferredForStagger = false;
      scheduler.consecutiveHandSkipsForFace = 0;
      detector.reset(false);
      assert(
        detector.getBaseline() === null && scheduler.lastFaceRunAtMs === null,
        "Camera track switch resets freshness, scheduler stagger state, and pout calibration cleanly",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // 3. Overlay Lifecycle: Desktop -> Mobile PiP -> Hide -> Idle Transitions
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Section 3: Overlay Lifecycle Across Desktop, Mobile & PiP Resizes ──");
    {
      const palmIdle = createOverlayIdleState();
      const bouquetIdle = createOverlayIdleState();

      let palmRenders = 0;
      let palmClears = 0;
      let bouquetRenders = 0;
      let bouquetClears = 0;

      // 60 initial idle frames
      for (let i = 0; i < 60; i++) {
        const aP = stepOverlayIdleTransition(palmIdle, false);
        const aB = stepOverlayIdleTransition(bouquetIdle, false);
        if (aP.shouldRender) palmRenders++;
        if (aP.shouldClear) palmClears++;
        if (aB.shouldRender) bouquetRenders++;
        if (aB.shouldClear) bouquetClears++;
      }
      assert(
        palmRenders === 0 && palmClears === 0 && bouquetRenders === 0 && bouquetClears === 0,
        "Idle overlays emit 0 renders and 0 clears while hidden",
      );

      // Active resize across Desktop -> Mobile PiP -> Desktop while visible
      const desktopCfg = resolveSharedBouquetRendererConfig(
        {
          devicePixelRatio: 2,
          isCoarsePointer: false,
          hasFinePointer: true,
          maxTouchPoints: 0,
          screenShortSidePx: 1440,
        },
        640,
      );
      const pipCfg = resolveSharedBouquetRendererConfig(
        {
          devicePixelRatio: 2,
          isCoarsePointer: false,
          hasFinePointer: true,
          maxTouchPoints: 0,
          screenShortSidePx: 1440,
        },
        140,
      );
      const mobileCfg = resolveSharedBouquetRendererConfig(
        {
          devicePixelRatio: 3,
          isCoarsePointer: true,
          hasFinePointer: false,
          maxTouchPoints: 5,
          screenShortSidePx: 390,
        },
        390,
      );

      assert(
        desktopCfg.effectivePixelRatio === DESKTOP_BOUQUET_PIXEL_RATIO_CAP &&
          pipCfg.effectivePixelRatio === MOBILE_BOUQUET_PIXEL_RATIO_CAP &&
          mobileCfg.effectivePixelRatio === MOBILE_BOUQUET_PIXEL_RATIO_CAP,
        "Pixel ratio adapts cleanly across desktop (2), PiP (1.25), and mobile (1.25)",
      );

      // Visible frames + resize mark + transition to hidden
      stepOverlayIdleTransition(palmIdle, true);
      stepOverlayIdleTransition(bouquetIdle, true);
      markOverlayNeedsClear(bouquetIdle);
      stepOverlayIdleTransition(bouquetIdle, true); // still visible -> redraw continues
      const hidePalm = stepOverlayIdleTransition(palmIdle, false);
      const hideBouquet = stepOverlayIdleTransition(bouquetIdle, false);
      const idleAfterPalm = stepOverlayIdleTransition(palmIdle, false);
      const idleAfterBouquet = stepOverlayIdleTransition(bouquetIdle, false);

      assert(
        hidePalm.shouldClear === true &&
          hideBouquet.shouldClear === true &&
          idleAfterPalm.shouldClear === false &&
          idleAfterBouquet.shouldClear === false &&
          shouldSyncSharedBouquet({
            shouldBeVisible: false,
            currentScale: 0,
            composerBuilt: false,
            hasContributions: false,
            currentVersion: 5,
            lastSyncedVersion: 4,
          }) === false,
        "Overlays clear once on transition out, stay quiet afterwards, and skip empty bouquet syncs",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // 4. Simulated Two-Peer LiveKit Sync, Disconnect & Reconnect Identity Flow
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Section 4: Simulated Two-Peer LiveKit Protocol & Disconnect/Reconnect ──");
    {
      const aliceKiss = new FlyingKissManager();
      const bobKiss = new FlyingKissManager();
      const aliceBouquet = new SharedBouquetManager("alice-lk-1", "Alice");
      const bobBouquet = new SharedBouquetManager("bob-lk-2", "Bob");

      // Both exchange flowers & bouquets over encoded LiveKit DataChannel messages
      const bOut = aliceBouquet.contribute("lily", { x: 0.5, y: 0.6 }, 1000, "rose");
      const bWire = encodeBouquetSyncMessage(bOut.message);
      bobBouquet.processIncomingMessage(decodeBouquetSyncMessage(bWire)!);

      const fWire = encodeFlowerSyncMessage({
        type: "SUMMON",
        senderId: "bob-lk-2",
        hand: "Right",
        flower: "tulip",
        anchor: { x: 0.7, y: 0.6, span: 0.2 },
        timestamp: 1050,
        seq: 1,
      });
      const decodedFlower = decodeFlowerSyncMessage(fWire);
      assert(
        decodedFlower?.senderId === "bob-lk-2" && decodedFlower.flower === "tulip",
        "Flower sync packet round-trips cleanly between participants",
      );

      // Bob blows kiss seq=1 -> Alice accepts
      const k1 = bobKiss.createKissMessage("bob-lk-2", "Bob", { x: 0.45, y: 0.48 }, 2000)!;
      const k1Wire = encodeFlyingKissMessage(k1);
      const k1Parsed = decodeFlyingKissMessage(k1Wire)!;
      assert(
        aliceKiss.processIncomingKiss(k1Parsed) === true,
        "Alice accepts initial flying kiss from Bob (seq=1)",
      );

      // Simulate Bob disconnecting cleanly using resolveRemoteParticipantOnDisconnect
      const { departedIdentity, nextState } = resolveRemoteParticipantOnDisconnect(
        {
          id: "bob-lk-2",
          name: "Bob",
          isLocal: false,
          stream: null,
          hasAudio: true,
          hasVideo: true,
          connectionStatus: "connected",
        },
        undefined,
        "bob-lk-2",
      );
      assert(
        departedIdentity === "bob-lk-2" && nextState.id === "bob-lk-2",
        "Participant disconnect preserves real LiveKit peer identity for cleanup",
      );

      aliceKiss.resetPeer(departedIdentity!);
      bobKiss.reset();

      // Reconnected Bob reuses identical identity 'bob-lk-2' starting fresh at seq=1
      const kReconnect = bobKiss.createKissMessage("bob-lk-2", "Bob", { x: 0.48, y: 0.50 }, 5000)!;
      const kReconnectParsed = decodeFlyingKissMessage(encodeFlyingKissMessage(kReconnect))!;
      assert(
        kReconnectParsed.seq === 1 &&
          aliceKiss.processIncomingKiss(kReconnectParsed) === true,
        "Reconnecting Bob at fresh seq=1 is cleanly accepted by Alice without duplicate rejection",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // 5. Dev Diagnostics Guard & Privacy Check (Section 6)
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Section 5: Development Diagnostics Guard & Privacy Check ──");
    {
      const diagSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/lib/mediapipe/devDiagnostics.ts"),
        "utf-8",
      );
      const hasProdGuard = diagSrc.includes('process.env.NODE_ENV === "production"') ||
        diagSrc.includes('process.env.NODE_ENV !== "production"');
      const noFrameStorage =
        !diagSrc.includes("toDataURL") &&
        !diagSrc.includes("getImageData") &&
        !diagSrc.includes("fetch(");
      const coversRequiredMetrics =
        diagSrc.includes("activeInstances") &&
        diagSrc.includes("renderCount") &&
        diagSrc.includes("clearCount") &&
        diagSrc.includes("lastFaceCadenceMs") &&
        diagSrc.includes("skippedHandTicks") &&
        diagSrc.includes("staleFrameTicks") &&
        diagSrc.includes("delegate");

      assert(
        hasProdGuard && noFrameStorage && coversRequiredMetrics,
        "Dev diagnostics are strictly dev-guarded, privacy-safe, and track delegate/cadence/skips/stale/overlay counters",
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // 6. FaceLandmarkerManager.detectVideo Monotonic Timestamps, Blendshapes & Exception Capture
    // ═════════════════════════════════════════════════════════════════════
    console.log("\n── Section 6: FaceLandmarkerManager detectVideo & Timestamp Validation ──");
    {
      const hadHtmlMedia = Object.prototype.hasOwnProperty.call(g, "HTMLMediaElement");
      const origHtmlMedia = g.HTMLMediaElement;
      g.HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };

      try {
        const runtime = new MediaPipeVisionRuntime({
          loadFileset: async () => makeFakeFileset("detect-video"),
          probeHardwareCapabilities: async () => makeCapabilities(),
          sleep: async () => {},
        });

        const seenTimestamps: number[] = [];
        let shouldThrowOnce = false;
        const calmFace = buildSyntheticFace({});
        const poutFace = buildSyntheticFace({
          mouthWidthRatio: 0.37,
          outerHeightRatio: 0.21,
          innerApertureRatio: 0.02,
        });
        let usePoutFace = false;

        faceMgr.setTestingHooks({
          runtime,
          createLandmarker: async () =>
            ({
              detectForVideo: (_src: unknown, ts: number) => {
                if (shouldThrowOnce) {
                  shouldThrowOnce = false;
                  throw new Error("Simulated transient WASM failure");
                }
                seenTimestamps.push(ts);
                return {
                  faceLandmarks: [usePoutFace ? poutFace : calmFace],
                  faceBlendshapes: [
                    {
                      categories: [
                        {
                          categoryName: "mouthPucker",
                          score: usePoutFace ? 0.86 : 0.02,
                        },
                      ],
                    },
                  ],
                };
              },
              close: () => {},
            }) as unknown as FaceLandmarker,
        });

        await faceMgr.initialize("auto", { maxRetries: 0 });
        faceMgr.resetDetector(false);

        const fakeVideo = {
          readyState: 4,
          videoWidth: 320,
          videoHeight: 240,
          paused: false,
          ended: false,
        } as unknown as HTMLVideoElement;

        // Exercise monotonic, equal, backwards, and NaN timestamps -> all corrected strictly monotonic
        const r1 = faceMgr.detectVideo(fakeVideo, 1000);
        const rDup = faceMgr.detectVideo(fakeVideo, 1000);
        const rBack = faceMgr.detectVideo(fakeVideo, 950);
        const rNan = faceMgr.detectVideo(fakeVideo, Number.NaN);

        assert(
          seenTimestamps.length === 4 &&
            seenTimestamps[0] === 1000 &&
            seenTimestamps[1] === 1001 &&
            seenTimestamps[2] === 1002 &&
            seenTimestamps[3] === 1003,
          `Monotonic timestamp guard sanitizes equal/backward/NaN inputs (${seenTimestamps.join(",")})`,
        );
        assert(
          Boolean(r1?.landmarks) &&
            r1?.blendshapes?.mouthPucker === 0.02 &&
            Boolean(rDup?.poutState) &&
            Boolean(rBack?.poutState) &&
            Boolean(rNan?.poutState),
          "Valid detectForVideo results forward landmarks and blendshapes directly to PoutGestureDetector",
        );

        // Thrown exception returns null cleanly and leaves manager healthy for recovery
        shouldThrowOnce = true;
        const threwNull = faceMgr.detectVideo(fakeVideo, 1100);
        assert(
          threwNull === null,
          "detectForVideo exception is caught safely and returns null without crashing loop",
        );

        // Feed remaining calm calibration frames -> then pout hold -> triggers kiss cleanly
        for (let t = 1200; t <= 1700; t += 100) {
          faceMgr.detectVideo(fakeVideo, t);
        }
        usePoutFace = true;
        let triggered = false;
        for (let t = 1800; t <= 2400; t += 100) {
          const out = faceMgr.detectVideo(fakeVideo, t);
          if (out?.poutState.justTriggered) triggered = true;
        }
        assert(
          triggered,
          "Recovers cleanly after transient error and triggers flying kiss via detectVideo()",
        );

        const faceMgrSrc = fs.readFileSync(
          path.resolve(__dirname, "../src/lib/faceTracking/faceLandmarkerManager.ts"),
          "utf-8",
        );
        const diagSrc2 = fs.readFileSync(
          path.resolve(__dirname, "../src/lib/mediapipe/devDiagnostics.ts"),
          "utf-8",
        );
        const suppressesConsoleError =
          faceMgrSrc.includes("console.error =") || diagSrc2.includes("console.error =");
        assert(
          !suppressesConsoleError,
          "MediaPipe/Next.js console logs are never suppressed or monkey-patched",
        );
      } finally {
        faceMgr.dispose();
        if (hadHtmlMedia) {
          g.HTMLMediaElement = origHtmlMedia;
        } else {
          delete g.HTMLMediaElement;
        }
      }
    }
  } finally {
    handMgr.setTestingHooks(null);
    faceMgr.setTestingHooks(null);
    if (hadWindow) {
      g.window = originalWindow;
    } else {
      delete g.window;
    }
  }

  console.log(`\n══════════════════════════════════════════════════════════`);
  console.log(`Phase 4.7.4 E2E Runtime Validation: ${passed} passed, ${failed} failed`);
  console.log(`══════════════════════════════════════════════════════════\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

runTests().catch((err) => {
  console.error("Unhandled Phase 4.7.4 test error:", err);
  process.exitCode = 1;
});
