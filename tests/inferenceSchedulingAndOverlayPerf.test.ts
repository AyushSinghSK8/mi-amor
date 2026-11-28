/**
 * inferenceSchedulingAndOverlayPerf.test.ts
 *
 * Automated Verification Suite for Phase 4.7.3:
 * - Non-overlapping hand/face inference scheduling and frame staggering
 * - Rolling EWMA duration tracking & bounded adaptive face throttling
 * - Preservation of pout hold (380ms), candidate grace (110ms), calibration, cooldown, and Phase 4.6 frame freshness
 * - Call-room Three.js overlay idle transition behavior (zero repeated idle renderer.clear() calls)
 * - Mobile GPU pixel-ratio cap and idle empty-bouquet skip in SharedBouquetOverlay
 */

import * as fs from "fs";
import * as path from "path";
import {
  ACTIVE_POUT_FACE_INTERVAL_CAP_MS,
  computeAdaptiveFaceIntervalMs,
  createInferenceSchedulerState,
  FACE_INFERENCE_INTERVAL_CPU_MS,
  FACE_INFERENCE_INTERVAL_GPU_MS,
  MAX_ADAPTIVE_FACE_INTERVAL_MS,
  planInferenceTick,
  recordFaceInferenceDuration,
  recordHandInferenceDuration,
} from "../src/lib/mediapipe/inferenceScheduler";
import {
  createOverlayIdleState,
  DESKTOP_BOUQUET_PIXEL_RATIO_CAP,
  markOverlayNeedsClear,
  MOBILE_BOUQUET_PIXEL_RATIO_CAP,
  resolveSharedBouquetRendererConfig,
  shouldSyncSharedBouquet,
  stepOverlayIdleTransition,
} from "../src/lib/call/overlayRenderPolicy";
import {
  createVideoFrameFreshnessState,
  evaluateVideoFrameFreshness,
} from "../src/lib/faceTracking/frameFreshness";
import { FACE_LM, PoutGestureDetector } from "../src/lib/faceTracking/poutGestureDetector";
import { FaceLandmarkPoint } from "../src/lib/faceTracking/types";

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

function buildSyntheticFace(opts: {
  eyeSpan?: number;
  mouthWidthRatio?: number;
  outerHeightRatio?: number;
  innerApertureRatio?: number;
  cornerLiftRatio?: number;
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
  const liftY = eyeSpan * (opts.cornerLiftRatio ?? 0);

  pts[FACE_LM.MOUTH_RIGHT_CORNER] = { x: cx - halfW, y: mouthY - liftY, z: 0 };
  pts[FACE_LM.MOUTH_LEFT_CORNER] = { x: cx + halfW, y: mouthY - liftY, z: 0 };
  pts[FACE_LM.UPPER_LIP_OUTER_CENTER] = { x: cx, y: mouthY - outerH / 2, z: 0 };
  pts[FACE_LM.LOWER_LIP_OUTER_CENTER] = { x: cx, y: mouthY + outerH / 2, z: 0 };
  pts[FACE_LM.UPPER_LIP_INNER_CENTER] = { x: cx, y: mouthY - innerH / 2, z: 0 };
  pts[FACE_LM.LOWER_LIP_INNER_CENTER] = { x: cx, y: mouthY + innerH / 2, z: 0 };

  return pts;
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: Staggered Non-Overlapping Hand & Face Inference Scheduling
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 1: Staggered Non-Overlapping Inference Scheduling ──");
{
  // Re-entry / active model overlap guard
  const busyState = createInferenceSchedulerState();
  busyState.activeModel = "hand";
  const guardedPlan = planInferenceTick(busyState, {
    nowMs: 200,
    shouldRunHandsByFreshness: true,
    shouldRunFaceByFreshness: true,
    isHandModelReady: true,
    isFaceModelReady: true,
    isHandGpuActive: true,
    isFaceGpuActive: true,
  });
  assert(
    guardedPlan.runHands === false &&
      guardedPlan.runFace === false &&
      guardedPlan.reason === "active-model-guard",
    "Active model guard blocks overlapping hand/face execution cleanly",
  );

  // 30 FPS mobile GPU scenario where hand=14ms & face=15ms (combined 29ms > 12ms budget)
  const state = createInferenceSchedulerState();
  let overlapFrames = 0;
  let handRuns = 0;
  let faceRuns = 0;
  let consecutiveHandSkips = 0;
  let maxConsecutiveHandSkips = 0;

  for (let frame = 0; frame < 30; frame++) {
    const nowMs = frame * 33;
    const plan = planInferenceTick(state, {
      nowMs,
      shouldRunHandsByFreshness: true,
      shouldRunFaceByFreshness: true,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: true,
      isFaceGpuActive: true,
    });

    if (plan.runHands && plan.runFace) {
      overlapFrames++;
    }
    if (plan.runHands) {
      handRuns++;
      consecutiveHandSkips = 0;
      recordHandInferenceDuration(state, 14, nowMs);
    } else {
      consecutiveHandSkips++;
      maxConsecutiveHandSkips = Math.max(maxConsecutiveHandSkips, consecutiveHandSkips);
    }
    if (plan.runFace) {
      faceRuns++;
      recordFaceInferenceDuration(state, 15, nowMs);
    }
  }

  assert(
    overlapFrames === 0,
    "Staggering prevents same-frame hand+face spikes across all 30fps mobile GPU frames",
    `overlapFrames=${overlapFrames}`,
  );
  assert(
    maxConsecutiveHandSkips <= 1,
    "Hands never skip more than 1 frame in a row when yielding a slot to face inference",
    `maxConsecutiveHandSkips=${maxConsecutiveHandSkips}`,
  );
  assert(
    handRuns >= 20 && faceRuns >= 7,
    `Balanced responsive throughput maintained (handRuns=${handRuns}, faceRuns=${faceRuns})`,
  );

  // Ultra-fast desktop GPU (hand=3ms, face=3ms -> combined 6ms < 12ms) can run within single frame budget
  const fastState = createInferenceSchedulerState();
  for (let i = 0; i < 4; i++) {
    recordHandInferenceDuration(fastState, 3, i * 33);
    recordFaceInferenceDuration(fastState, 3, i * 100);
  }
  const fastPlan = planInferenceTick(fastState, {
    nowMs: 420,
    shouldRunHandsByFreshness: true,
    shouldRunFaceByFreshness: true,
    isHandModelReady: true,
    isFaceModelReady: true,
    isHandGpuActive: true,
    isFaceGpuActive: true,
  });
  assert(
    fastPlan.runHands && fastPlan.runFace && fastPlan.reason === "both-within-budget",
    "Ultra-fast hardware within 12ms combined budget avoids unnecessary frame deferral",
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Rolling Duration Tracking & Bounded Adaptive Throttling
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Bounded Adaptive Face Inference Throttling ──");
{
  const state = createInferenceSchedulerState();
  recordHandInferenceDuration(state, 8, 100);
  recordFaceInferenceDuration(state, 8, 100);
  const healthyGpuInterval = computeAdaptiveFaceIntervalMs(state, true, true, false);
  assert(
    healthyGpuInterval === FACE_INFERENCE_INTERVAL_GPU_MS,
    `Healthy GPU uses base interval (${healthyGpuInterval}ms === ${FACE_INFERENCE_INTERVAL_GPU_MS}ms)`,
  );

  // Heavy CPU / thermal throttling load: 30ms hand + 35ms face
  for (let i = 0; i < 8; i++) {
    recordHandInferenceDuration(state, 30, 200 + i * 33);
    recordFaceInferenceDuration(state, 35, 200 + i * 140);
  }
  const heavyCpuInterval = computeAdaptiveFaceIntervalMs(state, false, false, false);
  assert(
    heavyCpuInterval > FACE_INFERENCE_INTERVAL_CPU_MS &&
      heavyCpuInterval <= MAX_ADAPTIVE_FACE_INTERVAL_MS,
    `Heavy CPU adapts interval smoothly (${heavyCpuInterval}ms) without exceeding ${MAX_ADAPTIVE_FACE_INTERVAL_MS}ms bound`,
  );

  // Active CANDIDATE pout tightens interval to protect 380ms hold timing!
  const activePoutInterval = computeAdaptiveFaceIntervalMs(state, false, false, true);
  assert(
    activePoutInterval <= ACTIVE_POUT_FACE_INTERVAL_CAP_MS,
    `Active pout candidate clamps adaptive interval to <= ${ACTIVE_POUT_FACE_INTERVAL_CAP_MS}ms (${activePoutInterval}ms)`,
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: End-to-End Gesture Timing, Grace, Calibration & Stale Guard
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: End-to-End Pout Timing & Phase 4.6 Freshness Under Scheduler ──");
{
  const freshness = createVideoFrameFreshnessState();
  const scheduler = createInferenceSchedulerState();
  const detector = new PoutGestureDetector();

  const neutralLm = buildSyntheticFace({});
  const poutLm = buildSyntheticFace({
    mouthWidthRatio: 0.37,
    outerHeightRatio: 0.21,
    innerApertureRatio: 0.02,
  });

  // 1. Calm neutral calibration at 30 FPS camera while CPU delegate is sluggish (22ms hand, 26ms face)
  let t = 33;
  let lastFaceState = detector.update(neutralLm, { mouthPucker: 0.02 }, 0);
  recordFaceInferenceDuration(scheduler, 26, 0);

  for (let f = 1; f <= 42; f++) {
    t = f * 33;
    const fEval = evaluateVideoFrameFreshness(freshness, {
      currentVideoTime: t / 1000,
      hasHardwareFrame: true,
      presentedFrames: f,
      nowMs: t,
      elapsedSinceInferenceMs: 33,
    });
    const plan = planInferenceTick(scheduler, {
      nowMs: t,
      shouldRunHandsByFreshness: fEval.shouldRunHands,
      shouldRunFaceByFreshness: fEval.shouldRunFace,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: false,
      isFaceGpuActive: false,
      isPoutCandidateActive: lastFaceState.phase === "CANDIDATE",
    });

    if (plan.runHands) recordHandInferenceDuration(scheduler, 22, t);
    if (plan.runFace) {
      lastFaceState = detector.update(neutralLm, { mouthPucker: 0.02 }, t);
      recordFaceInferenceDuration(scheduler, 26, t);
    }
  }

  assert(
    Boolean(detector.getBaseline()?.isCalibrated) && lastFaceState.phase === "IDLE",
    "Calibration locks accurately under adaptive CPU scheduling with zero false kisses",
  );

  // 2. Camera freezes for 250ms before pout — verify ZERO face runs on stale pixels even if scheduled
  let staleFaceExecutions = 0;
  let cancelFired = false;
  const frozenVideoTime = t / 1000;
  for (let k = 1; k <= 6; k++) {
    const staleNow = t + k * 50;
    const fEval = evaluateVideoFrameFreshness(freshness, {
      currentVideoTime: frozenVideoTime,
      hasHardwareFrame: false,
      presentedFrames: 42,
      nowMs: staleNow,
      elapsedSinceInferenceMs: 50,
    });
    if (fEval.shouldCancelPendingFaceHold) {
      cancelFired = true;
      detector.cancelPendingHold();
    }
    const plan = planInferenceTick(scheduler, {
      nowMs: staleNow,
      shouldRunHandsByFreshness: fEval.shouldRunHands,
      shouldRunFaceByFreshness: fEval.shouldRunFace,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: false,
      isFaceGpuActive: false,
    });
    if (plan.runFace) staleFaceExecutions++;
  }
  assert(
    staleFaceExecutions === 0 && cancelFired,
    "Frozen frames never run face inference under adaptive scheduler and trigger freeze hold reset",
  );

  // 3. Resume live video and perform deliberate 450ms pout with 1 transient landmark drop
  let triggerCount = 0;
  let droppedOnce = false;
  const startResumeFrame = 55;
  for (let f = startResumeFrame; f < startResumeFrame + 22; f++) {
    const frameTime = f * 33;
    const fEval = evaluateVideoFrameFreshness(freshness, {
      currentVideoTime: frameTime / 1000,
      hasHardwareFrame: true,
      presentedFrames: f,
      nowMs: frameTime,
      elapsedSinceInferenceMs: 33,
    });
    const plan = planInferenceTick(scheduler, {
      nowMs: frameTime,
      shouldRunHandsByFreshness: fEval.shouldRunHands,
      shouldRunFaceByFreshness: fEval.shouldRunFace,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: false,
      isFaceGpuActive: false,
      isPoutCandidateActive: lastFaceState.phase === "CANDIDATE",
    });

    if (plan.runHands) recordHandInferenceDuration(scheduler, 22, frameTime);
    if (plan.runFace) {
      if (lastFaceState.phase === "CANDIDATE" && !droppedOnce) {
        droppedOnce = true;
        lastFaceState = detector.update(null, null, frameTime);
      } else {
        lastFaceState = detector.update(poutLm, { mouthPucker: 0.85 }, frameTime);
      }
      if (lastFaceState.justTriggered) {
        triggerCount++;
      }
      recordFaceInferenceDuration(scheduler, 26, frameTime);
    }
  }

  assert(
    triggerCount === 1,
    "Deliberate pout triggers once despite CPU adaptive scheduling and transient landmark drop",
    `triggerCount=${triggerCount}`,
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Call-Room Three.js Idle Clearing & Mobile GPU Policy
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Overlay Idle Renderer Transitions & Mobile Pixel Ratio Cap ──");
{
  const idleState = createOverlayIdleState();
  let renderCalls = 0;
  let clearCalls = 0;
  let domVisibility = "hidden";

  const stepMockFrame = (visible: boolean) => {
    const action = stepOverlayIdleTransition(idleState, visible);
    if (action.nextDomVisibility) domVisibility = action.nextDomVisibility;
    if (action.shouldRender) renderCalls++;
    if (action.shouldClear) clearCalls++;
  };

  // 120 idle frames on initial launch: ZERO renders, ZERO clears
  for (let i = 0; i < 120; i++) {
    stepMockFrame(false);
  }
  assert(
    renderCalls === 0 && clearCalls === 0 && domVisibility === "hidden",
    "Initial idle frames emit zero renderer.render() and zero renderer.clear() calls",
    `renders=${renderCalls}, clears=${clearCalls}`,
  );

  // Active frames 1..30
  for (let i = 0; i < 30; i++) {
    stepMockFrame(true);
  }
  assert(
    renderCalls === 30 && clearCalls === 0 && domVisibility === "visible",
    "Active visible frames render normally and transition visibility to visible",
  );

  // Fade-out completes -> transition into hidden performs ONE clear
  stepMockFrame(false);
  assert(
    clearCalls === 1 && domVisibility === "hidden",
    "Visible-to-hidden transition performs exactly one renderer.clear()",
    `clears=${clearCalls}`,
  );

  // Subsequent 120 idle frames emit ZERO additional clears
  for (let i = 0; i < 120; i++) {
    stepMockFrame(false);
  }
  assert(
    clearCalls === 1 && renderCalls === 30,
    "Staying hidden after transition emits zero repeated renderer.clear() calls",
    `clears=${clearCalls}`,
  );

  // Resize marking dirty when visible clears once when transitioning out
  stepMockFrame(true);
  markOverlayNeedsClear(idleState);
  stepMockFrame(false);
  assert(
    clearCalls === 2,
    "Post-resize transition into hidden clears cleanly once",
  );

  // Mobile vs Desktop vs Touchscreen Laptop pixel ratio caps
  const mobileCfg = resolveSharedBouquetRendererConfig({
    devicePixelRatio: 3,
    isCoarsePointer: true,
    hasFinePointer: false,
    maxTouchPoints: 5,
    screenShortSidePx: 390,
    hardwareConcurrency: 8,
    deviceMemoryGb: 6,
  });
  assert(
    mobileCfg.isMobileGpuConstrained === true &&
      mobileCfg.pixelRatioCap === MOBILE_BOUQUET_PIXEL_RATIO_CAP &&
      mobileCfg.effectivePixelRatio === MOBILE_BOUQUET_PIXEL_RATIO_CAP &&
      mobileCfg.powerPreference === "default" &&
      mobileCfg.precision === "mediump",
    `Mobile high-DPR phone caps pixel ratio cleanly (${mobileCfg.effectivePixelRatio}) and lowers GPU pressure`,
  );

  const desktopCfg = resolveSharedBouquetRendererConfig(
    {
      devicePixelRatio: 2,
      isCoarsePointer: false,
      hasFinePointer: true,
      maxTouchPoints: 0,
      screenShortSidePx: 1440,
      hardwareConcurrency: 12,
      deviceMemoryGb: 16,
    },
    640,
  );
  assert(
    desktopCfg.isMobileGpuConstrained === false &&
      desktopCfg.pixelRatioCap === DESKTOP_BOUQUET_PIXEL_RATIO_CAP &&
      desktopCfg.effectivePixelRatio === 2 &&
      desktopCfg.powerPreference === "high-performance" &&
      desktopCfg.precision === "highp",
    "Desktop high-DPR panel preserves crisp native 2x rendering configuration",
  );

  const touchLaptopCfg = resolveSharedBouquetRendererConfig(
    {
      devicePixelRatio: 1.5,
      isCoarsePointer: false,
      hasFinePointer: true,
      maxTouchPoints: 10,
      screenShortSidePx: 768,
      hardwareConcurrency: 8,
      deviceMemoryGb: 16,
    },
    600,
  );
  assert(
    touchLaptopCfg.isMobileGpuConstrained === false &&
      touchLaptopCfg.effectivePixelRatio === 1.5,
    "Fine-pointer touchscreen desktop laptop is not throttled like mobile",
  );

  const pipCfg = resolveSharedBouquetRendererConfig(
    {
      devicePixelRatio: 2,
      isCoarsePointer: false,
      hasFinePointer: true,
      maxTouchPoints: 0,
      screenShortSidePx: 1080,
      hardwareConcurrency: 8,
      deviceMemoryGb: 16,
    },
    140,
  );
  assert(
    pipCfg.effectivePixelRatio === MOBILE_BOUQUET_PIXEL_RATIO_CAP,
    "Compact PiP panel caps DPR at mobile threshold cleanly",
  );

  // SharedBouquetOverlay sync pruning when no bouquet present
  const skipEmptySync = shouldSyncSharedBouquet({
    shouldBeVisible: false,
    currentScale: 0,
    composerBuilt: false,
    hasContributions: false,
    currentVersion: 2,
    lastSyncedVersion: 1,
  });
  const allowActiveBuild = shouldSyncSharedBouquet({
    shouldBeVisible: true,
    currentScale: 0,
    composerBuilt: false,
    hasContributions: true,
    currentVersion: 1,
    lastSyncedVersion: 1,
  });
  const teardownEmptied = shouldSyncSharedBouquet({
    shouldBeVisible: false,
    currentScale: 0,
    composerBuilt: true,
    hasContributions: false,
    currentVersion: 3,
    lastSyncedVersion: 2,
  });
  assert(
    skipEmptySync === false && allowActiveBuild === true && teardownEmptied === true,
    "shouldSyncSharedBouquet skips idle empty state syncs while building active and clearing emptied bouquets",
  );

  // Structural verification of component wiring
  const palmSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/components/call/PalmFlowerOverlay.tsx"),
    "utf-8",
  );
  const bouquetSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/components/call/SharedBouquetOverlay.tsx"),
    "utf-8",
  );
  const hookSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/hooks/useHandTracking.ts"),
    "utf-8",
  );

  assert(
    palmSrc.includes("stepOverlayIdleTransition") &&
      palmSrc.includes("frameAction.shouldClear") &&
      bouquetSrc.includes("resolveSharedBouquetRendererConfig") &&
      bouquetSrc.includes("stepOverlayIdleTransition") &&
      hookSrc.includes("planInferenceTick") &&
      hookSrc.includes("recordHandInferenceDuration") &&
      hookSrc.includes("recordFaceInferenceDuration"),
    "Call-room components and tracking hook wire Phase 4.7.3 scheduling and idle policies directly",
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 5: Slow-Hand Starvation Regression (112–140ms Hand Calls)
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 5: Regression for 112–140ms Hand Duration Starvation Fix ──");
{
  // Reproduces exact reported runtime diagnostics: hand = 112.8..140ms (> maxHandSkipWaitMs = 70ms)
  const slowHandState = createInferenceSchedulerState();
  let clockMs = 0;
  let faceRuns = 0;
  let handRuns = 0;
  let overlaps = 0;

  for (let tick = 0; tick < 20; tick++) {
    const startMs = clockMs;
    const plan = planInferenceTick(slowHandState, {
      nowMs: startMs,
      shouldRunHandsByFreshness: true,
      shouldRunFaceByFreshness: true,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: true,
      isFaceGpuActive: true,
    });

    if (plan.runHands && plan.runFace) overlaps++;

    if (plan.runHands) {
      handRuns++;
      const dur = tick % 2 === 0 ? 140 : 112.8;
      clockMs += dur;
      recordHandInferenceDuration(slowHandState, dur, startMs, undefined, clockMs);
    }
    if (plan.runFace) {
      faceRuns++;
      clockMs += 26;
      recordFaceInferenceDuration(slowHandState, 26, startMs);
    }

    // Next fresh hardware frame arrives 16ms after synchronous inference finishes
    clockMs += 16;
  }

  assert(
    faceRuns >= 7 &&
      handRuns >= 10 &&
      overlaps === 0 &&
      slowHandState.staggeredFaceTicks === 1 &&
      slowHandState.skippedHandTicks === faceRuns &&
      slowHandState.faceAvgMs > 0 &&
      slowHandState.lastFaceCadenceMs > 0,
    `112–140ms hand duration alternates cleanly without starving face inference (hand=${handRuns}, face=${faceRuns}, staggered=${slowHandState.staggeredFaceTicks}, skippedHand=${slowHandState.skippedHandTicks})`,
  );

  // Even when idle gap after 135ms hand exceeds 70ms (e.g. 95ms between camera frames), face NEVER deadlocks
  const slowCamState = createInferenceSchedulerState();
  let camFaceRuns = 0;
  let camClock = 0;
  for (let i = 0; i < 10; i++) {
    const startMs = camClock;
    const plan = planInferenceTick(slowCamState, {
      nowMs: startMs,
      shouldRunHandsByFreshness: true,
      shouldRunFaceByFreshness: true,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: true,
      isFaceGpuActive: true,
    });
    if (plan.runHands) {
      camClock += 135;
      recordHandInferenceDuration(slowCamState, 135, startMs, undefined, camClock);
    }
    if (plan.runFace) {
      camFaceRuns++;
      camClock += 24;
      recordFaceInferenceDuration(slowCamState, 24, startMs);
    }
    camClock += 95; // 95ms > 70ms maxHandSkipWaitMs
  }
  assert(
    camFaceRuns >= 5 && slowCamState.staggeredFaceTicks <= 2,
    `Slow camera (>70ms gap after 135ms hands) still executes face reliably (camFaceRuns=${camFaceRuns})`,
  );

  // Full end-to-end pout calibration + 1.5s pout hold under continuous 115ms hand calls
  const freshness = createVideoFrameFreshnessState();
  const poutSched = createInferenceSchedulerState();
  const poutDetector = new PoutGestureDetector();
  const calmLm = buildSyntheticFace({});
  const kissLm = buildSyntheticFace({
    mouthWidthRatio: 0.37,
    outerHeightRatio: 0.21,
    innerApertureRatio: 0.02,
  });

  let simClock = 100;
  let lastPoutPhase = "IDLE";
  let kissEmitted = 0;
  for (let step = 0; step < 36; step++) {
    const nowMs = simClock;
    const fEval = evaluateVideoFrameFreshness(freshness, {
      currentVideoTime: nowMs / 1000,
      hasHardwareFrame: true,
      presentedFrames: step + 1,
      nowMs,
      elapsedSinceInferenceMs: 33,
    });
    const plan = planInferenceTick(poutSched, {
      nowMs,
      shouldRunHandsByFreshness: fEval.shouldRunHands,
      shouldRunFaceByFreshness: fEval.shouldRunFace,
      isHandModelReady: true,
      isFaceModelReady: true,
      isHandGpuActive: true,
      isFaceGpuActive: true,
      isPoutCandidateActive: lastPoutPhase === "CANDIDATE",
    });
    if (plan.runHands) {
      simClock += 115;
      recordHandInferenceDuration(poutSched, 115, nowMs, undefined, simClock);
    }
    if (plan.runFace) {
      const inPoutWindow = step >= 18;
      const poutRes = poutDetector.update(
        inPoutWindow ? kissLm : calmLm,
        { mouthPucker: inPoutWindow ? 0.86 : 0.02 },
        nowMs,
      );
      lastPoutPhase = poutRes.phase;
      if (poutRes.justTriggered) kissEmitted++;
      simClock += 22;
      recordFaceInferenceDuration(poutSched, 22, nowMs);
    }
    simClock += 16;
  }
  assert(
    Boolean(poutDetector.getBaseline()?.isCalibrated) && kissEmitted === 1,
    `Calibrates cleanly and triggers flying kiss during 1–2s pout hold under 115ms hand calls (kissEmitted=${kissEmitted})`,
  );

  // Late FaceLandmarker readiness after HandLandmarker has already run 10 slow (120ms) frames
  const lateFaceState = createInferenceSchedulerState();
  let lateClock = 0;
  for (let i = 0; i < 10; i++) {
    lateClock += 120;
    recordHandInferenceDuration(lateFaceState, 120, lateClock - 120, undefined, lateClock);
    lateClock += 20;
  }
  const lateFacePlan = planInferenceTick(lateFaceState, {
    nowMs: lateClock,
    shouldRunHandsByFreshness: true,
    shouldRunFaceByFreshness: true,
    isHandModelReady: true,
    isFaceModelReady: true,
    isHandGpuActive: true,
    isFaceGpuActive: true,
  });
  assert(
    lateFacePlan.runFace === true,
    `Late FaceLandmarker activation runs immediately instead of deadlocking behind slow hands (reason=${lateFacePlan.reason})`,
  );
}

console.log(`\n══════════════════════════════════════════════════════════`);
console.log(`Phase 4.7.3 Scheduling & Overlay Perf: ${passed} passed, ${failed} failed`);
console.log(`══════════════════════════════════════════════════════════\n`);

if (failed > 0) {
  process.exitCode = 1;
}
