/**
 * cameraPoutKiss.test.ts
 *
 * Automated Verification Suite for Phase 4 — Camera-Detected Flying Kiss Interaction.
 *
 * Tests:
 * 1. Adaptive neutral facial proportion baseline & deliberate pout detection.
 * 2. Scale invariance (far vs close camera), head roll tilt, and naturally narrow mouths.
 * 3. Rejection of ordinary speech, open-jaw talking, brief "oo" syllables, and smiling.
 * 4. Sustained hold duration (380ms), release latch, cooldown enforcement, and camera stall guard.
 * 5. Duplicate-event prevention, origin sanitization, and LiveKit semantic-only sync.
 * 6. Mouth-origin coordinate projection across Desktop, Mobile PiP, mirroring, and object-cover.
 * 7. Camera unavailable handling, zero duplicate loops, and tracking resource cleanup.
 */

import * as fs from "fs";
import * as path from "path";
import { PoutGestureDetector, FACE_LM } from "../src/lib/faceTracking/poutGestureDetector";
import { FaceLandmarkerManager } from "../src/lib/faceTracking/faceLandmarkerManager";
import {
  createVideoFrameFreshnessState,
  evaluateVideoFrameFreshness,
} from "../src/lib/faceTracking/frameFreshness";
import { FaceBlendshapeScores, FaceLandmarkPoint } from "../src/lib/faceTracking/types";
import {
  FlyingKissManager,
  decodeFlyingKissMessage,
  encodeFlyingKissMessage,
  projectMouthOriginToArena,
} from "../src/lib/call/kissSyncTypes";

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

/**
 * Generates a realistic synthetic 468-landmark face array parameterized by
 * center, faceScale (outer eye distance), mouth ratios, corner lift, and head roll.
 */
function buildSyntheticFace(opts: {
  cx?: number;
  cy?: number;
  faceScale?: number;
  mouthWidthRatio?: number; // relative to faceScale (e.g. 0.52 neutral, 0.37 pout, 0.68 smile)
  outerHeightRatio?: number; // relative to faceScale (e.g. 0.16 neutral, 0.21 pout)
  innerApertureRatio?: number; // relative to faceScale (e.g. 0.015 closed, 0.18 talking)
  cornerLiftRatio?: number; // relative to faceScale (positive = corners up = smile)
  rollRad?: number;
  zProtrusion?: number;
}): FaceLandmarkPoint[] {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.45;
  const scale = opts.faceScale ?? 0.26;
  const wRatio = opts.mouthWidthRatio ?? 0.52;
  const hRatio = opts.outerHeightRatio ?? 0.16;
  const inRatio = opts.innerApertureRatio ?? 0.015;
  const lift = opts.cornerLiftRatio ?? 0.0;
  const roll = opts.rollRad ?? 0.0;
  const zProt = opts.zProtrusion ?? 0.0;

  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);

  const transform = (lx: number, ly: number, lz = 0): FaceLandmarkPoint => ({
    x: cx + (lx * cosR - ly * sinR) * scale,
    y: cy + (lx * sinR + ly * cosR) * scale,
    z: lz * scale,
  });

  // Allocate minimal array up to index 300 with zero fill, then populate canonical landmarks
  const landmarks: FaceLandmarkPoint[] = new Array(468);
  for (let i = 0; i < 468; i++) {
    landmarks[i] = transform(0, 0, 0);
  }

  // Eyes (centered around y = -0.25 * scale relative to face center, span = 1.0 * scale)
  landmarks[FACE_LM.RIGHT_EYE_OUTER] = transform(-0.5, -0.25, 0);
  landmarks[FACE_LM.RIGHT_EYE_INNER] = transform(-0.18, -0.25, 0);
  landmarks[FACE_LM.LEFT_EYE_INNER] = transform(0.18, -0.25, 0);
  landmarks[FACE_LM.LEFT_EYE_OUTER] = transform(0.5, -0.25, 0);

  // Mouth centered around y = +0.25 * scale relative to face center
  const mouthY = 0.25;
  const halfW = wRatio * 0.5;
  const halfH = hRatio * 0.5;
  const halfIn = inRatio * 0.5;

  landmarks[FACE_LM.MOUTH_RIGHT_CORNER] = transform(-halfW, mouthY - lift, 0.02);
  landmarks[FACE_LM.MOUTH_LEFT_CORNER] = transform(halfW, mouthY - lift, 0.02);
  landmarks[FACE_LM.UPPER_LIP_OUTER_CENTER] = transform(0, mouthY - halfH, 0.02 - zProt);
  landmarks[FACE_LM.LOWER_LIP_OUTER_CENTER] = transform(0, mouthY + halfH, 0.02 - zProt);
  landmarks[FACE_LM.UPPER_LIP_INNER_CENTER] = transform(0, mouthY - halfIn, 0.02 - zProt);
  landmarks[FACE_LM.LOWER_LIP_INNER_CENTER] = transform(0, mouthY + halfIn, 0.02 - zProt);

  return landmarks;
}

function feedNeutralBaseline(
  detector: PoutGestureDetector,
  faceOpts: Parameters<typeof buildSyntheticFace>[0],
  startMs = 0,
  frames = 8,
  stepMs = 90,
) {
  let state;
  for (let i = 0; i < frames; i++) {
    state = detector.update(buildSyntheticFace(faceOpts), null, startMs + i * stepMs);
  }
  return state!;
}

console.log("\n🧪 Running Phase 4 Camera-Detected Flying Kiss Test Suite...\n");

// ═════════════════════════════════════════════════════════════════════════
// Test Group 1: Adaptive Neutral Baseline & Deliberate Pout Detection
// ═════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: Adaptive Baseline & Deliberate Pout Detection ──");

{
  const detector = new PoutGestureDetector();
  const baseState = feedNeutralBaseline(detector, { cx: 0.44, cy: 0.52, faceScale: 0.26 }, 700, 8, 90);
  assert(Boolean(baseState.baseline?.isCalibrated), "Adaptive baseline calibrates cleanly after neutral frames");
  assert(
    Math.abs((baseState.baseline?.mouthWidthNorm ?? 0) - 0.52) < 0.01,
    "Calibrated neutral mouth width matches participant's proportions (~0.52)"
  );

  // Start deliberate pout at t = 1400ms (0.72x width contraction + pursed aspect + forward Z protrusion)
  const poutLm = buildSyntheticFace({
    cx: 0.44,
    cy: 0.52,
    faceScale: 0.26,
    mouthWidthRatio: 0.37,
    outerHeightRatio: 0.21,
    innerApertureRatio: 0.02,
    zProtrusion: 0.06,
  });

  // Hold below 200ms threshold -> should NOT trigger prematurely
  let state = detector.update(poutLm, { mouthPucker: 0.8 }, 1400);
  assert(!state.justTriggered && state.phase === "CANDIDATE", "Initial pout frame enters CANDIDATE without triggering");
  state = detector.update(poutLm, { mouthPucker: 0.82 }, 1550);
  assert(!state.justTriggered, "150ms hold does not trigger yet (< 200ms)");

  // Cross sustained hold threshold at t = 1620ms (220ms >= 200ms)
  state = detector.update(poutLm, { mouthPucker: 0.85 }, 1620);
  assert(state.justTriggered === true, "Deliberate sustained pout (>= 200ms) triggers kiss event");
  assert(state.phase === "TRIGGERED", "Detector transitions to TRIGGERED on trigger frame");
  assert(
    state.mouthCenter !== null &&
    Math.abs(state.mouthCenter.x - 0.44) < 0.02 &&
    Math.abs(state.mouthCenter.y - (0.52 + 0.25 * 0.26)) < 0.02,
    "Detected mouth origin matches sender's normalized lip center coordinates"
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 2: Distance, Head Roll & Naturally Narrow Mouth Invariance
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Distance, Head Roll & Personal Proportion Invariance ──");

{
  // Far-away camera (faceScale = 0.11 vs 0.26) AND tilted head (22 deg) AND naturally narrow resting mouth (0.42)
  const narrowDetector = new PoutGestureDetector();
  feedNeutralBaseline(
    narrowDetector,
    { cx: 0.5, cy: 0.48, faceScale: 0.11, mouthWidthRatio: 0.42, outerHeightRatio: 0.15, rollRad: 0.38 },
    0,
    8,
    90,
  );

  // Continuing resting at 0.42 must NEVER trigger (unlike a naive hardcoded <0.45 threshold!)
  let restTriggers = 0;
  for (let i = 0; i < 10; i++) {
    const s = narrowDetector.update(
      buildSyntheticFace({
        cx: 0.5,
        cy: 0.48,
        faceScale: 0.11,
        mouthWidthRatio: 0.415,
        outerHeightRatio: 0.155,
        rollRad: 0.38,
      }),
      null,
      700 + i * 90,
    );
    if (s.justTriggered) restTriggers++;
  }
  assert(restTriggers === 0, "Naturally narrow resting mouth does not false-trigger against adaptive baseline");

  // Same person pouts relative to their own 0.42 baseline (0.31 = 0.74x of personal width) while far away
  let poutTriggered = false;
  for (let i = 0; i < 8; i++) {
    const s = narrowDetector.update(
      buildSyntheticFace({
        cx: 0.5,
        cy: 0.48,
        faceScale: 0.11,
        mouthWidthRatio: 0.31,
        outerHeightRatio: 0.20,
        innerApertureRatio: 0.015,
        rollRad: 0.38,
      }),
      null,
      1700 + i * 90,
    );
    if (s.justTriggered) poutTriggered = true;
  }
  assert(poutTriggered, "Distant camera + tilted head + narrow-baseline pout triggers reliably");
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 3: Rejection of Normal Speech, Smiling, Laughing & Brief Moves
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Normal Speech, Smiling & Brief Movement Rejection ──");

{
  const detector = new PoutGestureDetector();
  feedNeutralBaseline(detector, { mouthWidthRatio: 0.52, outerHeightRatio: 0.16 }, 0, 8, 90);

  // 3A: Wide Smile & Grin (12 frames = > 1 second)
  let smileTriggers = 0;
  for (let i = 0; i < 14; i++) {
    const smileLm = buildSyntheticFace({
      mouthWidthRatio: 0.68,
      outerHeightRatio: 0.21,
      innerApertureRatio: 0.08,
      cornerLiftRatio: 0.06,
    });
    const smileBs: FaceBlendshapeScores = { mouthSmileLeft: 0.75, mouthSmileRight: 0.78, jawOpen: 0.1 };
    const s = detector.update(smileLm, smileBs, 700 + i * 90);
    if (s.justTriggered) smileTriggers++;
  }
  assert(smileTriggers === 0, "Big smile never triggers a flying kiss");

  // 3B: Closed Polite Smile (slightly lifted corners, minimal aperture)
  let politeSmileTriggers = 0;
  for (let i = 0; i < 10; i++) {
    const s = detector.update(
      buildSyntheticFace({
        mouthWidthRatio: 0.56,
        outerHeightRatio: 0.15,
        innerApertureRatio: 0.01,
        cornerLiftRatio: 0.045,
      }),
      { mouthSmileLeft: 0.45, mouthSmileRight: 0.42 },
      2200 + i * 90,
    );
    if (s.justTriggered) politeSmileTriggers++;
  }
  assert(politeSmileTriggers === 0, "Closed polite smile with upturned corners does not trigger");

  // 3C: Conversational Speech (rapid alternation of 'aa' open jaw, 'ee' wide, brief 180ms 'oo' syllables)
  let speechTriggers = 0;
  let ts = 3200;
  const speechSyllables = [
    { w: 0.52, h: 0.30, in: 0.20, jaw: 0.55 }, // "ah" open
    { w: 0.54, h: 0.28, in: 0.18, jaw: 0.45 }, // "ah"
    { w: 0.41, h: 0.22, in: 0.07, jaw: 0.08 }, // brief "oo" (~90ms)
    { w: 0.40, h: 0.22, in: 0.07, jaw: 0.08 }, // brief "oo" (~180ms)
    { w: 0.60, h: 0.18, in: 0.09, jaw: 0.15 }, // "ee" resets hold
    { w: 0.53, h: 0.26, in: 0.16, jaw: 0.40 }, // "eh" open jaw
    { w: 0.41, h: 0.21, in: 0.05, jaw: 0.05 }, // brief "w/m"
    { w: 0.55, h: 0.24, in: 0.15, jaw: 0.35 }, // open vowel
    { w: 0.52, h: 0.16, in: 0.015, jaw: 0.02 }, // pause
  ];
  for (let cycle = 0; cycle < 4; cycle++) {
    for (const syl of speechSyllables) {
      ts += 90;
      const s = detector.update(
        buildSyntheticFace({
          mouthWidthRatio: syl.w,
          outerHeightRatio: syl.h,
          innerApertureRatio: syl.in,
        }),
        { jawOpen: syl.jaw, mouthPucker: syl.w < 0.42 ? 0.55 : 0.05 },
        ts,
      );
      if (s.justTriggered) speechTriggers++;
    }
  }
  assert(speechTriggers === 0, "Continuous conversational speech with brief 'oo' syllables does not trigger");

  // 3D: Yawning / Surprised wide "O" mouth (narrower corners horizontally, huge inner aperture)
  let yawnTriggers = 0;
  for (let i = 0; i < 10; i++) {
    const s = detector.update(
      buildSyntheticFace({
        mouthWidthRatio: 0.39,
        outerHeightRatio: 0.42,
        innerApertureRatio: 0.28,
      }),
      { jawOpen: 0.85, mouthPucker: 0.1 },
      7000 + i * 90,
    );
    if (s.justTriggered) yawnTriggers++;
  }
  assert(yawnTriggers === 0, "Yawning / surprised open mouth is rejected cleanly");
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 4: Cooldown, Release-Before-Retrigger Latch & Stall Guard
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 4: Cooldown, Release Latch & Duplicate Event Prevention ──");

{
  const detector = new PoutGestureDetector({
    requiredHoldMs: 380,
    cooldownMs: 1800,
    releaseConfirmMs: 160,
  });
  feedNeutralBaseline(detector, {}, 0, 8, 90);

  const poutLm = buildSyntheticFace({
    mouthWidthRatio: 0.37,
    outerHeightRatio: 0.22,
    innerApertureRatio: 0.02,
  });

  // Trigger #1 while holding continuous pout over 3.5 seconds!
  let triggersDuringSingleLongHold = 0;
  for (let t = 700; t <= 4200; t += 90) {
    const s = detector.update(poutLm, { mouthPucker: 0.85 }, t);
    if (s.justTriggered) triggersDuringSingleLongHold++;
  }
  assert(
    triggersDuringSingleLongHold === 1,
    `Holding one continuous pout for 3.5s only triggers ONCE (got ${triggersDuringSingleLongHold})`
  );

  // Relax to neutral for only 90ms (below releaseConfirmMs = 160ms) -> stays latched
  const neutralLm = buildSyntheticFace({});
  detector.update(neutralLm, null, 4300);
  detector.update(neutralLm, null, 4380);

  // Relax properly for >= 180ms past cooldown, then perform second deliberate pout -> Trigger #2 succeeds!
  detector.update(neutralLm, null, 4470);
  let secondTrigger = false;
  for (let t = 4600; t <= 5300; t += 90) {
    const s = detector.update(poutLm, { mouthPucker: 0.85 }, t);
    if (s.justTriggered) secondTrigger = true;
  }
  assert(secondTrigger, "Second deliberate pout after relaxing & cooldown expiration triggers cleanly");

  // Camera lag / background stall guard: 200ms candidate -> 700ms freeze -> resumes on pout must NOT fake trigger immediately
  const stallDetector = new PoutGestureDetector({ requiredHoldMs: 380 });
  feedNeutralBaseline(stallDetector, {}, 0, 8, 90);
  stallDetector.update(poutLm, null, 700);
  stallDetector.update(poutLm, null, 800);
  const afterStall = stallDetector.update(poutLm, null, 1600); // 800ms jump > 450ms stall threshold
  assert(!afterStall.justTriggered && afterStall.holdElapsedMs === 0, "Large timestamp stall resets accumulated hold cleanly");
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 5: LiveKit Semantic Sync & Duplicate / Malformed Guard
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 5: LiveKit Semantic Sync & Origin Sanitization ──");

{
  const km = new FlyingKissManager(1500);
  const msg = km.createKissMessage("alice-1", "Alice", { x: 0.46, y: 0.58 }, 5000);
  assert(msg !== null, "FlyingKissManager creates outgoing kiss message with mouth origin");

  // Verify semantic-only payload contains NO camera frames, images, or raw landmark arrays
  const keys = msg ? Object.keys(msg) : [];
  assert(
    keys.every((k) => ["type", "senderId", "senderName", "timestamp", "seq", "origin"].includes(k)),
    "Payload transmits ONLY semantic kiss metadata and 2D normalized mouth origin"
  );

  const wire = encodeFlyingKissMessage(msg!);
  assert(wire.byteLength < 180, `Wire payload is ultra-compact semantic JSON (${wire.byteLength} bytes)`);

  const decoded = decodeFlyingKissMessage(wire);
  assert(decoded !== null && decoded.origin?.x === 0.46 && decoded.origin?.y === 0.58, "Decoded origin matches sender mouth");

  // Receiver deduplication
  assert(km.processIncomingKiss(decoded!, "alice-1") === true, "First incoming seq accepted on receiver");
  assert(km.processIncomingKiss(decoded!, "alice-1") === false, "Duplicate incoming seq rejected on receiver");

  // Out-of-bounds / NaN origin sanitization
  const maliciousPayload = new TextEncoder().encode(
    JSON.stringify({
      type: "FLYING_KISS",
      senderId: "peer-x",
      timestamp: 9000,
      seq: 1,
      origin: { x: 5.2, y: -0.4 },
    }),
  );
  const sanitized = decodeFlyingKissMessage(maliciousPayload);
  assert(
    sanitized !== null && sanitized.origin?.x === 1 && sanitized.origin?.y === 0,
    "Out-of-range incoming origin coordinates are clamped safely to [0, 1]"
  );

  const nanPayload = new TextEncoder().encode(
    JSON.stringify({
      type: "FLYING_KISS",
      senderId: "peer-y",
      timestamp: 9100,
      seq: 1,
      origin: { x: "bad", y: null },
    }),
  );
  const cleanedNan = decodeFlyingKissMessage(nanPayload);
  assert(
    cleanedNan !== null && cleanedNan.origin === undefined,
    "Malformed origin fields are stripped cleanly while keeping valid event delivery"
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 6: Mouth Origin Coordinate Projection Across Layouts
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 6: Mouth Origin Arena Projection (Mirroring & Layouts) ──");

{
  // Desktop local sender (mirrored left panel): camera right X=0.35 -> mirrored local panel X=0.65 -> left arena ~0.315
  const desktopLocal = projectMouthOriginToArena(
    { x: 0.35, y: 0.55 },
    { sender: "local", layout: "desktop", isMirrored: true },
  );
  assert(
    desktopLocal.originArena.x < 0.48 && desktopLocal.targetArena.x > 0.55,
    `Desktop local kiss travels left->right from mirrored mouth (${desktopLocal.originArena.x.toFixed(2)} -> ${desktopLocal.targetArena.x.toFixed(2)})`
  );

  // Desktop remote receiver (unmirrored right panel): sender X=0.35 stays 0.35 inside right panel (~0.68 arena) -> arrives left (~0.24 arena)
  const desktopRemote = projectMouthOriginToArena(
    { x: 0.35, y: 0.55 },
    { sender: "remote", layout: "desktop", isMirrored: false },
  );
  assert(
    desktopRemote.originArena.x > 0.55 && desktopRemote.targetArena.x < 0.45,
    `Desktop incoming remote kiss starts near remote mouth right->left (${desktopRemote.originArena.x.toFixed(2)} -> ${desktopRemote.targetArena.x.toFixed(2)})`
  );

  // Mobile object-cover crop preservation with real 16:9 camera in portrait 9:16 primary panel
  const mobileRemoteCrop = projectMouthOriginToArena(
    { x: 0.5, y: 0.5 },
    {
      sender: "remote",
      layout: "mobile",
      isMirrored: false,
      isMobilePiPSwapped: false,
      videoSize: { width: 1280, height: 720 },
      sourcePanelRect: { left: 0, top: 0, width: 390, height: 700 },
      targetPanelRect: { left: 270, top: 20, width: 100, height: 150 },
      arenaRect: { left: 0, top: 0, width: 390, height: 700 },
    },
  );
  assert(
    Math.abs(mobileRemoteCrop.originArena.x - 0.5) < 0.02 &&
    Math.abs(mobileRemoteCrop.originArena.y - 0.5) < 0.02 &&
    mobileRemoteCrop.targetArena.x > 0.7,
    "Mobile portrait object-cover preserves centered mouth origin and targets top-right local PiP"
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 7: Camera Unavailable Handling, Single Loop & Resource Cleanup
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 7: Camera Unavailable, Single-Loop & Cleanup Guarantees ──");

{
  // FaceLandmarkerManager safe when uninitialized / unavailable / SSR
  const flm = FaceLandmarkerManager.getInstance();
  assert(flm.isInitialized() === false, "FaceLandmarkerManager starts uninitialized cleanly");
  assert(
    flm.detectVideo({} as HTMLVideoElement, 1000) === null,
    "detectVideo safely returns null when camera/model unavailable without throwing"
  );

  let initThrewSsr = false;
  try {
    // Synchronous check that window undefined throws cleanly without hanging
    flm.resetDetector(false);
    flm.dispose();
    initThrewSsr = true;
  } catch {
    initThrewSsr = false;
  }
  assert(initThrewSsr, "resetDetector() and dispose() execute cleanly in camera-off / unmount paths");

  // Single tracking loop & zero duplicate camera requests check
  const useHandTrackingSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/hooks/useHandTracking.ts"),
    "utf-8",
  );
  const rvfcMatches = useHandTrackingSrc.match(/requestVideoFrameCallback\(/g) || [];
  assert(
    !useHandTrackingSrc.includes("getUserMedia"),
    "useHandTracking never opens a second camera stream (reuses existing videoElement)"
  );
  assert(
    useHandTrackingSrc.includes("faceLandmarkerManager.detectVideo") &&
    useHandTrackingSrc.includes("FACE_INFERENCE_INTERVAL_GPU_MS"),
    "Face tracking is throttled and scheduled inside the existing single tracking loop"
  );
  assert(
    useHandTrackingSrc.includes("faceLandmarkerManager.resetDetector") &&
    useHandTrackingSrc.includes("faceLandmarkerManager.dispose"),
    "Camera disable/switch resets pout detector and unmount disposes FaceLandmarker cleanly"
  );
  assert(rvfcMatches.length === 2, "Only one single rVFC loop scheduler exists across hand+face tracking");
  assert(
    useHandTrackingSrc.includes("evaluateVideoFrameFreshness") &&
    useHandTrackingSrc.includes("freshness.shouldRunFace"),
    "useHandTracking gates face tracking strictly on genuine frame progression (not elapsed >= 45)"
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 8: Phase 4.6 Audit Regression Checks
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 8: Phase 4.6 Correctness Regressions ──");

// 8A. Strict Camera Frame Freshness: frozen timestamps/pixels never advance pout hold duration
{
  const freshnessState = createVideoFrameFreshnessState();
  const detector = new PoutGestureDetector();
  feedNeutralBaseline(detector, {}, 0, 8, 90);

  const poutLm = buildSyntheticFace({
    mouthWidthRatio: 0.37,
    outerHeightRatio: 0.21,
    innerApertureRatio: 0.02,
  });

  // 1 genuinely progressed pout frame starts CANDIDATE (hold = 0ms)
  const firstFrame = evaluateVideoFrameFreshness(freshnessState, {
    currentVideoTime: 1.0,
    hasHardwareFrame: false,
    decodedFrames: 30,
    nowMs: 700,
    elapsedSinceInferenceMs: 90,
  });
  assert(firstFrame.shouldRunFace === true, "Initial progressed video frame permits face inference");
  let poutState = detector.update(poutLm, { mouthPucker: 0.85 }, 700);
  assert(poutState.phase === "CANDIDATE" && poutState.holdElapsedMs === 0, "First frame enters CANDIDATE cleanly");

  // Simulate 10 repeated rAF / elapsed>=45 polls on IDENTICAL frozen pixels (currentTime stays 1.0)
  let faceInferenceAttemptsOnFrozenPixels = 0;
  let canceledPendingHoldOnFreeze = false;
  for (let i = 1; i <= 10; i++) {
    const t = 700 + i * 50;
    const evalFrozen = evaluateVideoFrameFreshness(freshnessState, {
      currentVideoTime: 1.0,
      hasHardwareFrame: false,
      presentedFrames: null,
      decodedFrames: 30,
      nowMs: t,
      elapsedSinceInferenceMs: 50,
    });
    if (evalFrozen.shouldCancelPendingFaceHold) {
      canceledPendingHoldOnFreeze = true;
      detector.cancelPendingHold();
    }
    assert(evalFrozen.shouldRunHands === true, `Frozen tick ${i}: hand heartbeat cadence is preserved`);
    if (evalFrozen.shouldRunFace) {
      faceInferenceAttemptsOnFrozenPixels++;
      poutState = detector.update(poutLm, { mouthPucker: 0.85 }, t);
    }
  }
  assert(
    faceInferenceAttemptsOnFrozenPixels === 0 && !poutState.justTriggered,
    "Repeated frozen ticks (elapsed >= 45) never execute face detection or advance pout hold duration"
  );
  assert(
    canceledPendingHoldOnFreeze && detector.update(buildSyntheticFace({}), null, 1250).holdElapsedMs === 0,
    "Sustained video freeze cancels partial candidate hold instead of bridging frozen time"
  );

  // Verify rVFC metadata.presentedFrames deduplication & non-rVFC decoded frame progression
  const rvfcFresh1 = evaluateVideoFrameFreshness(freshnessState, {
    currentVideoTime: 1.0,
    hasHardwareFrame: true,
    presentedFrames: 45,
    nowMs: 1300,
    elapsedSinceInferenceMs: 50,
  });
  const rvfcDuplicate = evaluateVideoFrameFreshness(freshnessState, {
    currentVideoTime: 1.0,
    hasHardwareFrame: true,
    presentedFrames: 45,
    nowMs: 1350,
    elapsedSinceInferenceMs: 50,
  });
  const nonRvfcAdvanced = evaluateVideoFrameFreshness(freshnessState, {
    currentVideoTime: 1.033,
    hasHardwareFrame: false,
    decodedFrames: 31,
    nowMs: 1400,
    elapsedSinceInferenceMs: 50,
  });
  const nonRvfcDecodedOnly = evaluateVideoFrameFreshness(freshnessState, {
    currentVideoTime: 1.033,
    hasHardwareFrame: false,
    decodedFrames: 32,
    nowMs: 1450,
    elapsedSinceInferenceMs: 50,
  });
  assert(
    rvfcFresh1.shouldRunFace === true &&
    rvfcDuplicate.shouldRunFace === false &&
    nonRvfcAdvanced.shouldRunFace === true &&
    nonRvfcDecodedOnly.shouldRunFace === true,
    "Freshness tracker handles both rVFC (presentedFrames) and non-rVFC (currentTime / decodedFrames) browsers accurately"
  );
}

// 8B. Dropped face-landmark frame inside candidateGraceMs must preserve accumulated holdElapsedMs
{
  const graceDetector = new PoutGestureDetector({
    requiredHoldMs: 380,
    candidateGraceMs: 110,
    cooldownMs: 1800,
    releaseConfirmMs: 160,
  });
  feedNeutralBaseline(graceDetector, {}, 0, 8, 90);

  const poutLm = buildSyntheticFace({
    mouthWidthRatio: 0.37,
    outerHeightRatio: 0.21,
    innerApertureRatio: 0.02,
  });

  // Build hold up to 180ms
  graceDetector.update(poutLm, { mouthPucker: 0.82 }, 700); // hold = 0
  graceDetector.update(poutLm, { mouthPucker: 0.84 }, 790); // hold = 90
  const preDrop = graceDetector.update(poutLm, { mouthPucker: 0.84 }, 880); // hold = 180
  assert(
    preDrop.phase === "CANDIDATE" && preDrop.holdElapsedMs === 180,
    "Candidate hold accumulates to 180ms before transient landmark drop"
  );

  // Two brief dropped frames totaling 90ms (within candidateGraceMs = 110ms)
  const drop1 = graceDetector.update(null, null, 925); // dt = 45, grace = 45
  const drop2 = graceDetector.update(null, null, 970); // dt = 45, grace = 90 <= 110
  assert(
    drop1.phase === "CANDIDATE" &&
    drop2.phase === "CANDIDATE" &&
    drop2.holdElapsedMs === 180,
    "Missing landmark frames within grace preserve CANDIDATE phase and accumulated hold (180ms)"
  );

  // Resume valid pout and finish sustained hold (180 + 90 + 90 + 90 = 450 >= 380ms)
  const afterDrop1 = graceDetector.update(poutLm, { mouthPucker: 0.85 }, 1060); // 270ms
  assert(
    afterDrop1.phase === "CANDIDATE" && afterDrop1.holdElapsedMs === 270,
    "Hold resumes accumulating smoothly after transient dropped frames (270ms)"
  );
  graceDetector.update(poutLm, { mouthPucker: 0.85 }, 1150); // 360ms
  const triggeredAfterDrop = graceDetector.update(poutLm, { mouthPucker: 0.86 }, 1240); // >= 380ms
  assert(
    triggeredAfterDrop.justTriggered === true && triggeredAfterDrop.phase === "TRIGGERED",
    "Deliberate pout triggers reliably despite temporary dropped landmark frames inside grace window"
  );

  // Missing frame during cooldown/release stays latched and exceeding grace resets candidate cleanly
  const dropInCooldown = graceDetector.update(null, null, 1320);
  assert(
    dropInCooldown.phase === "COOLDOWN_LATCHED" && !dropInCooldown.justTriggered,
    "Dropped frame during cooldown preserves COOLDOWN_LATCHED"
  );

  const expiredGraceDetector = new PoutGestureDetector({ requiredHoldMs: 380, candidateGraceMs: 110 });
  feedNeutralBaseline(expiredGraceDetector, {}, 0, 8, 90);
  expiredGraceDetector.update(poutLm, { mouthPucker: 0.85 }, 700);
  expiredGraceDetector.update(poutLm, { mouthPucker: 0.85 }, 800); // hold = 100
  const expiredDrop = expiredGraceDetector.update(null, null, 960); // dt = 160 > 110ms grace
  assert(
    expiredDrop.phase === "IDLE" && expiredDrop.holdElapsedMs === 0,
    "Missing landmarks exceeding candidateGraceMs safely reset candidate hold to IDLE"
  );
}

// 8C. Robust neutral calibration: brief sampling guard, closed-smile rejection & bounded recovery
{
  const briefDetector = new PoutGestureDetector();
  // Only 3 samples or compressed 8 samples inside < 600ms must remain CALIBRATING
  const state3 = briefDetector.update(buildSyntheticFace({}), null, 0);
  briefDetector.update(buildSyntheticFace({}), null, 90);
  const state270ms = briefDetector.update(buildSyntheticFace({}), null, 180);
  assert(
    !state3.baseline?.isCalibrated && !state270ms.baseline?.isCalibrated && state270ms.phase === "CALIBRATING",
    "3 frames / 180ms are rejected as too brief to lock neutral baseline calibration"
  );

  const smileEntryDetector = new PoutGestureDetector();
  // User joins with a 1.1s closed-lip greeting smile (NO blendshapes!)
  let smileEntryTriggers = 0;
  for (let i = 0; i < 12; i++) {
    const s = smileEntryDetector.update(
      buildSyntheticFace({
        mouthWidthRatio: 0.63,
        outerHeightRatio: 0.14,
        innerApertureRatio: 0.01,
        cornerLiftRatio: 0.035,
      }),
      null,
      i * 90,
    );
    if (s.justTriggered) smileEntryTriggers++;
  }
  assert(
    smileEntryTriggers === 0 && !smileEntryDetector.getBaseline()?.isCalibrated,
    "Greeting closed-lip wide smile (without blendshapes) never poisons calibration"
  );

  // Also reject tight-lipped smile even when mouthSmile blendshapes are mild (< 0.28)
  for (let i = 12; i < 18; i++) {
    smileEntryDetector.update(
      buildSyntheticFace({
        mouthWidthRatio: 0.56,
        outerHeightRatio: 0.115,
        innerApertureRatio: 0.008,
        cornerLiftRatio: 0.025,
      }),
      { mouthSmileLeft: 0.24, mouthSmileRight: 0.24 },
      i * 90,
    );
  }
  assert(
    !smileEntryDetector.getBaseline()?.isCalibrated,
    "Tight-lipped smile with mild blendshapes does not lock calibration"
  );

  // Relax to genuine resting neutral -> calibrates cleanly around 0.52 with zero false triggers
  let neutralAfterSmileTriggers = 0;
  let lastNeutralState = null;
  for (let i = 18; i < 36; i++) {
    lastNeutralState = smileEntryDetector.update(
      buildSyntheticFace({ mouthWidthRatio: 0.52, outerHeightRatio: 0.16, cornerLiftRatio: 0 }),
      { mouthPucker: 0.03 },
      i * 90,
    );
    if (lastNeutralState.justTriggered) neutralAfterSmileTriggers++;
  }
  assert(
    neutralAfterSmileTriggers === 0 &&
    Boolean(lastNeutralState?.baseline?.isCalibrated) &&
    Math.abs((lastNeutralState?.baseline?.mouthWidthNorm ?? 0) - 0.52) < 0.015,
    "Relaxing to neutral after greeting smile calibrates accurately (~0.52) with 0 false kisses"
  );

  // Real pout triggers normally once calibrated cleanly
  let realPoutTriggered = false;
  for (let i = 36; i < 45; i++) {
    const s = smileEntryDetector.update(
      buildSyntheticFace({ mouthWidthRatio: 0.37, outerHeightRatio: 0.21, innerApertureRatio: 0.02 }),
      { mouthPucker: 0.85 },
      i * 90,
    );
    if (s.justTriggered) realPoutTriggered = true;
  }
  assert(realPoutTriggered, "Deliberate pout works cleanly after post-smile neutral calibration");

  // Bounded gradual recovery: calibrate on borderline tense neutral (0.57, AR ~0.24), then relax to 0.48
  const recoveryDetector = new PoutGestureDetector();
  feedNeutralBaseline(
    recoveryDetector,
    { mouthWidthRatio: 0.57, outerHeightRatio: 0.14, cornerLiftRatio: 0.015 },
    0,
    8,
    90,
  );
  const initialBaselineW = recoveryDetector.getBaseline()?.mouthWidthNorm ?? 0;
  assert(
    Boolean(recoveryDetector.getBaseline()?.isCalibrated) && Math.abs(initialBaselineW - 0.57) < 0.015,
    "Borderline slightly wide calm baseline (~0.57) calibrates cleanly"
  );

  let relaxTriggers = 0;
  for (let i = 0; i < 28; i++) {
    const s = recoveryDetector.update(
      buildSyntheticFace({ mouthWidthRatio: 0.48, outerHeightRatio: 0.155, cornerLiftRatio: 0 }),
      { mouthPucker: 0.02 },
      800 + i * 90,
    );
    if (s.justTriggered) relaxTriggers++;
  }
  const recoveredW = recoveryDetector.getBaseline()?.mouthWidthNorm ?? 1;
  assert(
    relaxTriggers === 0 && recoveredW < initialBaselineW - 0.03 && recoveredW >= 0.47,
    `Bounded recovery re-centers wide baseline toward true rest without false kisses (${initialBaselineW.toFixed(3)} -> ${recoveredW.toFixed(3)})`
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Test Group 9: Perspective & Orientation False-Positive Resistance
// ═════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 9: Perspective Distortion & Orientation Isolation ──");

{
  const buildTiltedFace = (opts: {
    yawDeg?: number;
    pitchDeg?: number;
    cheekCompress?: number;
    mouthWidthRatio?: number;
    outerHeightRatio?: number;
    innerApertureRatio?: number;
    cornerLiftRatio?: number;
    zProtrusion?: number;
  }): FaceLandmarkPoint[] => {
    const cx = 0.5;
    const cy = 0.48;
    const scale = 0.25;
    const yaw = ((opts.yawDeg ?? 0) * Math.PI) / 180;
    const pitch = ((opts.pitchDeg ?? 0) * Math.PI) / 180;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const tx = (lx: number, ly: number, lz = 0): FaceLandmarkPoint => {
      const py = ly * cosP + lz * sinP;
      const pz = -ly * sinP + lz * cosP;
      const yx = lx * cosY - pz * sinY;
      const yz = lx * sinY + pz * cosY;
      return { x: cx + yx * scale, y: cy + py * scale, z: yz * scale };
    };
    const lms: FaceLandmarkPoint[] = Array.from({ length: 468 }, () => tx(0, 0, 0));
    lms[FACE_LM.RIGHT_EYE_OUTER] = tx(-0.5, -0.25, 0.08);
    lms[FACE_LM.RIGHT_EYE_INNER] = tx(-0.18, -0.25, 0);
    lms[FACE_LM.LEFT_EYE_INNER] = tx(0.18, -0.25, 0);
    lms[FACE_LM.LEFT_EYE_OUTER] = tx(0.5, -0.25, 0.08);
    const mY = 0.25;
    const halfW = (opts.mouthWidthRatio ?? 0.53) * 0.5;
    const halfH = (opts.outerHeightRatio ?? 0.22) * 0.5;
    const halfIn = (opts.innerApertureRatio ?? 0.025) * 0.5;
    const lift = opts.cornerLiftRatio ?? 0;
    const zProt = opts.zProtrusion ?? 0.16;
    const shrink = 1 - Math.abs(Math.sin(yaw)) * (opts.cheekCompress ?? 0);
    lms[FACE_LM.MOUTH_RIGHT_CORNER] = tx(-halfW * (yaw < 0 ? shrink : 1), mY - lift, 0.02);
    lms[FACE_LM.MOUTH_LEFT_CORNER] = tx(halfW * (yaw >= 0 ? shrink : 1), mY - lift, 0.02);
    lms[FACE_LM.UPPER_LIP_OUTER_CENTER] = tx(0, mY - halfH, 0.02 - zProt);
    lms[FACE_LM.LOWER_LIP_OUTER_CENTER] = tx(0, mY + halfH, 0.02 - zProt);
    lms[FACE_LM.UPPER_LIP_INNER_CENTER] = tx(0, mY - halfIn, 0.02 - zProt);
    lms[FACE_LM.LOWER_LIP_INNER_CENTER] = tx(0, mY + halfIn, 0.02 - zProt);
    return lms;
  };

  const det = new PoutGestureDetector();
  const restLm = buildTiltedFace({ yawDeg: 0, pitchDeg: 0 });
  const restBs: FaceBlendshapeScores = { mouthPucker: 0.08, jawOpen: 0.01 };
  for (let i = 0; i < 9; i++) {
    det.update(restLm, restBs, i * 100);
  }
  assert(Boolean(det.getBaseline()?.isCalibrated), "Group 9 front baseline calibrated cleanly");

  // Sideways + upward head tilt without pout must keep defaults intact and emit 0 kisses
  let sideTiltTriggers = 0;
  for (let i = 0; i < 10; i++) {
    const s = det.update(
      buildTiltedFace({ yawDeg: 35, pitchDeg: 20, cheekCompress: 0.25, outerHeightRatio: 0.29 }),
      { mouthPucker: 0.14, mouthFunnel: 0.20, jawOpen: 0.02 },
      1000 + i * 100,
    );
    if (s.justTriggered) sideTiltTriggers++;
  }
  assert(sideTiltTriggers === 0, "Sideways turn + upward tilt without pout emits 0 false kisses");

  // Return smoothly to front-facing rest before testing the exact 200ms hold window
  det.update(restLm, restBs, 2100);

  // Intentional pout config defaults remain strictly unchanged (200ms hold, 110ms grace, 160ms release, 1800ms cooldown)
  const frontPoutLm = buildTiltedFace({
    yawDeg: 0,
    pitchDeg: 0,
    mouthWidthRatio: 0.45,
    outerHeightRatio: 0.30,
    zProtrusion: 0.19,
  });
  const s0 = det.update(frontPoutLm, { mouthPucker: 0.56, mouthFunnel: 0.22 }, 2200);
  const s190 = det.update(frontPoutLm, { mouthPucker: 0.56, mouthFunnel: 0.22 }, 2390);
  const s200 = det.update(frontPoutLm, { mouthPucker: 0.56, mouthFunnel: 0.22 }, 2400);
  const pdTrigger = s200.metrics?.pathDiagnostics;
  assert(
    s0.requiredHoldMs === 200 &&
      !s190.justTriggered &&
      s200.justTriggered &&
      s200.timerAdvanced === true &&
      Boolean(pdTrigger?.meetsGeometricPout || pdTrigger?.meetsHybridPout || pdTrigger?.meetsFrontPout),
    "Default 200ms hold timing & individual path diagnostics remain intact after head-pose guards",
  );
}

// ═════════════════════════════════════════════════════════════════════════
// Results Summary
// ═════════════════════════════════════════════════════════════════════════
console.log("\n======================================================");
console.log(`Camera-Detected Flying Kiss Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
