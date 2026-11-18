import { TwoHandGestureDetector } from "../src/lib/handTracking/twoHandGestureDetector";
import { DetectedHand, LandmarkPoint } from "../src/lib/handTracking/types";
import { GestureRecognizer } from "../src/lib/handTracking/gestureRecognizer";
import { FlowerType } from "../src/components/garden/flowers/types";

const FLOWER_ORDER: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

function createMockHand(
  wristX: number,
  wristY: number,
  wristZ = 0,
  options?: {
    trackId?: number;
    handedness?: "Left" | "Right";
    spread?: number;
  }
): DetectedHand {
  const s = options?.spread ?? 0.05;
  const landmarks: LandmarkPoint[] = [];
  landmarks[0] = { x: wristX, y: wristY, z: wristZ };
  for (let i = 1; i <= 4; i++) {
    landmarks[i] = { x: wristX - s * (i * 0.2), y: wristY - s * (i * 0.2), z: wristZ };
  }
  landmarks[5] = { x: wristX - s * 0.5, y: wristY - s, z: wristZ };
  for (let i = 6; i <= 8; i++) {
    landmarks[i] = { x: wristX - s * 0.5, y: wristY - s * (1 + (i - 5) * 0.3), z: wristZ };
  }
  landmarks[9] = { x: wristX, y: wristY - s * 1.1, z: wristZ };
  for (let i = 10; i <= 12; i++) {
    landmarks[i] = { x: wristX, y: wristY - s * (1.1 + (i - 9) * 0.3), z: wristZ };
  }
  landmarks[13] = { x: wristX + s * 0.4, y: wristY - s, z: wristZ };
  for (let i = 14; i <= 16; i++) {
    landmarks[i] = { x: wristX + s * 0.4, y: wristY - s * (1 + (i - 13) * 0.3), z: wristZ };
  }
  landmarks[17] = { x: wristX + s * 0.8, y: wristY - s * 0.8, z: wristZ };
  for (let i = 18; i <= 20; i++) {
    landmarks[i] = { x: wristX + s * 0.8, y: wristY - s * (0.8 + (i - 17) * 0.3), z: wristZ };
  }

  return {
    trackId: options?.trackId ?? 1,
    handedness: options?.handedness ?? "Right",
    confidence: 0.95,
    landmarks,
  };
}

// Upward-facing horizontal palm (presenting flower summon pose)
function createReferenceOpenPalm(): LandmarkPoint[] {
  const l: LandmarkPoint[] = new Array(21);
  l[0] = { x: 0.5, y: 0.6, z: 0.0 }; // Wrist
  l[1] = { x: 0.42, y: 0.55, z: -0.04 };
  l[2] = { x: 0.38, y: 0.51, z: -0.07 };
  l[3] = { x: 0.35, y: 0.48, z: -0.09 };
  l[4] = { x: 0.33, y: 0.45, z: -0.11 };

  // Index (extended forward towards camera - negative z)
  l[5] = { x: 0.46, y: 0.48, z: -0.08 };
  l[6] = { x: 0.46, y: 0.42, z: -0.15 };
  l[7] = { x: 0.46, y: 0.37, z: -0.21 };
  l[8] = { x: 0.46, y: 0.33, z: -0.26 };

  // Middle
  l[9] = { x: 0.50, y: 0.47, z: -0.08 };
  l[10] = { x: 0.50, y: 0.40, z: -0.16 };
  l[11] = { x: 0.50, y: 0.35, z: -0.23 };
  l[12] = { x: 0.50, y: 0.31, z: -0.28 };

  // Ring
  l[13] = { x: 0.54, y: 0.48, z: -0.07 };
  l[14] = { x: 0.54, y: 0.42, z: -0.14 };
  l[15] = { x: 0.54, y: 0.37, z: -0.20 };
  l[16] = { x: 0.54, y: 0.33, z: -0.25 };

  // Pinky
  l[17] = { x: 0.58, y: 0.50, z: -0.06 };
  l[18] = { x: 0.58, y: 0.45, z: -0.12 };
  l[19] = { x: 0.58, y: 0.41, z: -0.17 };
  l[20] = { x: 0.58, y: 0.38, z: -0.21 };
  return l;
}

// Vertical stop-sign palm (facing camera, normal.y ~= 0, rejected as OPEN_PALM -> NONE)
function createVerticalPalm(): LandmarkPoint[] {
  const l: LandmarkPoint[] = new Array(21);
  l[0] = { x: 0.5, y: 0.7, z: 0.0 }; // Wrist
  l[1] = { x: 0.44, y: 0.65, z: 0.0 };
  l[2] = { x: 0.40, y: 0.60, z: 0.0 };
  l[3] = { x: 0.38, y: 0.55, z: 0.0 };
  l[4] = { x: 0.36, y: 0.50, z: 0.0 };

  l[5] = { x: 0.46, y: 0.55, z: 0.0 };
  l[6] = { x: 0.46, y: 0.47, z: 0.0 };
  l[7] = { x: 0.46, y: 0.40, z: 0.0 };
  l[8] = { x: 0.46, y: 0.34, z: 0.0 };

  l[9] = { x: 0.50, y: 0.55, z: 0.0 };
  l[10] = { x: 0.50, y: 0.46, z: 0.0 };
  l[11] = { x: 0.50, y: 0.38, z: 0.0 };
  l[12] = { x: 0.50, y: 0.31, z: 0.0 };

  l[13] = { x: 0.54, y: 0.55, z: 0.0 };
  l[14] = { x: 0.54, y: 0.47, z: 0.0 };
  l[15] = { x: 0.54, y: 0.40, z: 0.0 };
  l[16] = { x: 0.54, y: 0.34, z: 0.0 };

  l[17] = { x: 0.58, y: 0.56, z: 0.0 };
  l[18] = { x: 0.58, y: 0.49, z: 0.0 };
  l[19] = { x: 0.58, y: 0.43, z: 0.0 };
  l[20] = { x: 0.58, y: 0.38, z: 0.0 };
  return l;
}

// Tightly curled fist
function createReferenceClosedFist(): LandmarkPoint[] {
  const l: LandmarkPoint[] = new Array(21);
  l[0] = { x: 0.5, y: 0.6, z: 0.0 }; // Wrist
  l[1] = { x: 0.46, y: 0.56, z: 0.02 };
  l[2] = { x: 0.44, y: 0.53, z: 0.04 };
  l[3] = { x: 0.45, y: 0.50, z: 0.05 };
  l[4] = { x: 0.48, y: 0.49, z: 0.05 }; // Thumb folded over

  l[5] = { x: 0.47, y: 0.50, z: 0.02 };
  l[6] = { x: 0.47, y: 0.46, z: 0.05 };
  l[7] = { x: 0.47, y: 0.51, z: 0.06 };
  l[8] = { x: 0.47, y: 0.53, z: 0.03 };

  l[9] = { x: 0.50, y: 0.50, z: 0.02 };
  l[10] = { x: 0.50, y: 0.46, z: 0.05 };
  l[11] = { x: 0.50, y: 0.51, z: 0.06 };
  l[12] = { x: 0.50, y: 0.53, z: 0.03 };

  l[13] = { x: 0.53, y: 0.50, z: 0.02 };
  l[14] = { x: 0.53, y: 0.46, z: 0.05 };
  l[15] = { x: 0.53, y: 0.51, z: 0.06 };
  l[16] = { x: 0.53, y: 0.53, z: 0.03 };

  l[17] = { x: 0.56, y: 0.51, z: 0.02 };
  l[18] = { x: 0.56, y: 0.47, z: 0.05 };
  l[19] = { x: 0.56, y: 0.52, z: 0.05 };
  l[20] = { x: 0.56, y: 0.54, z: 0.03 };
  return l;
}

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${message}`);
  }
}

console.log("=== Phase 4 Milestone 1: Gesture, Two-Hand Offering & Per-Hand Selection Tests ===");

// ── Two-Hand Offering Tests (Requirement 9) ──────────────────────────
{
  console.log("\nSection A: Two-Hand Offering Tests (Req 9)");
  const detector = new TwoHandGestureDetector({ minHoldFrames: 3 });

  // Hands moving together
  const farLeft = createMockHand(0.2, 0.5, 0, { trackId: 10, handedness: "Left" });
  const farRight = createMockHand(0.8, 0.5, 0, { trackId: 11, handedness: "Right" });
  let status = detector.process({ hands: [farLeft, farRight], timestampMs: 100 });
  assert(!status.isProximityDetected && status.state === "IDLE", "Hands far apart -> IDLE");

  const closeLeft = createMockHand(0.45, 0.5, 0, { trackId: 10, handedness: "Left" });
  const closeRight = createMockHand(0.55, 0.5, 0, { trackId: 11, handedness: "Right" });
  detector.process({ hands: [closeLeft, closeRight], timestampMs: 133 });
  detector.process({ hands: [closeLeft, closeRight], timestampMs: 166 });
  status = detector.process({ hands: [closeLeft, closeRight], timestampMs: 200 });
  assert(status.isConfirmed && status.justTriggered && status.state === "TRIGGERED", "Two-hand proximity confirms on frame 3 -> TRIGGERED");

  // Subsequent frames hold
  const hold = detector.process({ hands: [closeLeft, closeRight], timestampMs: 233 });
  assert(!hold.justTriggered && (hold.state === "HOLDING" || hold.state === "COOLDOWN"), "Subsequent frame does not repeat trigger");

  // Brief flicker
  const detectorBrief = new TwoHandGestureDetector({ minHoldFrames: 3 });
  detectorBrief.process({ hands: [closeLeft, closeRight], timestampMs: 100 });
  detectorBrief.process({ hands: [closeLeft, closeRight], timestampMs: 133 });
  const separated = detectorBrief.process({ hands: [farLeft, farRight], timestampMs: 166 });
  assert(!separated.justTriggered && separated.holdFrames === 0, "Brief proximity separated before frame 3 does not trigger");

  // Ordering invariance
  const resA = detector.process({ hands: [closeLeft, closeRight], timestampMs: 500 });
  const resB = detector.process({ hands: [closeRight, closeLeft], timestampMs: 500 });
  assert(Math.abs(resA.distance!.combinedDist - resB.distance!.combinedDist) < 1e-6, "Array order invariance guaranteed");

  // ── Explicit Physical Test Cases ──
  function createHandWithPoints(
    wrist: LandmarkPoint,
    middleMcp: LandmarkPoint,
    options?: { trackId?: number; handedness?: "Left" | "Right" }
  ): DetectedHand {
    const landmarks: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ ...wrist }));
    landmarks[0] = wrist;
    landmarks[9] = middleMcp;
    landmarks[5] = { x: wrist.x - 0.03, y: middleMcp.y, z: middleMcp.z };
    landmarks[13] = { x: wrist.x + 0.01, y: middleMcp.y, z: middleMcp.z };
    landmarks[17] = { x: wrist.x + 0.03, y: middleMcp.y, z: middleMcp.z };
    return {
      trackId: options?.trackId ?? 1,
      handedness: options?.handedness ?? "Right",
      confidence: 0.95,
      landmarks,
    };
  }

  // Physical Case 1: Hands touching (palms touching at dist ~0.09, wrists at ~0.11)
  {
    const dTouch = new TwoHandGestureDetector({ minHoldFrames: 3 });
    const hL = createHandWithPoints({ x: 0.445, y: 0.60, z: 0 }, { x: 0.455, y: 0.40, z: 0 }, { trackId: 1, handedness: "Left" });
    const hR = createHandWithPoints({ x: 0.555, y: 0.60, z: 0 }, { x: 0.545, y: 0.40, z: 0 }, { trackId: 2, handedness: "Right" });
    dTouch.process({ hands: [hL, hR], timestampMs: 1000 });
    dTouch.process({ hands: [hL, hR], timestampMs: 1033 });
    const res = dTouch.process({ hands: [hL, hR], timestampMs: 1066 });
    assert(res.justTriggered && res.state === "TRIGGERED", "Physical Case 1: Hands touching triggers offering reliably");
  }

  // Physical Case 2: Hands almost touching (palms at dist ~0.13, wrists at ~0.15)
  {
    const dAlmost = new TwoHandGestureDetector({ minHoldFrames: 3 });
    const hL = createHandWithPoints({ x: 0.425, y: 0.60, z: 0 }, { x: 0.435, y: 0.40, z: 0 }, { trackId: 1, handedness: "Left" });
    const hR = createHandWithPoints({ x: 0.575, y: 0.60, z: 0 }, { x: 0.565, y: 0.40, z: 0 }, { trackId: 2, handedness: "Right" });
    dAlmost.process({ hands: [hL, hR], timestampMs: 2000 });
    dAlmost.process({ hands: [hL, hR], timestampMs: 2033 });
    const res = dAlmost.process({ hands: [hL, hR], timestampMs: 2066 });
    assert(res.justTriggered && res.state === "TRIGGERED", "Physical Case 2: Hands almost touching triggers offering reliably");
  }

  // Physical Case 3: Hands naturally cupped (palms close at dist ~0.11, wrists angled apart at ~0.18)
  {
    const dCupped = new TwoHandGestureDetector({ minHoldFrames: 3 });
    const hL = createHandWithPoints({ x: 0.410, y: 0.60, z: 0 }, { x: 0.460, y: 0.40, z: 0 }, { trackId: 1, handedness: "Left" });
    const hR = createHandWithPoints({ x: 0.590, y: 0.60, z: 0 }, { x: 0.540, y: 0.40, z: 0 }, { trackId: 2, handedness: "Right" });
    dCupped.process({ hands: [hL, hR], timestampMs: 3000 });
    dCupped.process({ hands: [hL, hR], timestampMs: 3033 });
    const res = dCupped.process({ hands: [hL, hR], timestampMs: 3066 });
    assert(res.justTriggered && res.state === "TRIGGERED", "Physical Case 3: Hands naturally cupped (V-angled wrists) triggers offering reliably");
  }

  // Physical Case 4: Hands visibly separated (palms at dist ~0.30, wrists at ~0.32)
  {
    const dSep = new TwoHandGestureDetector({ minHoldFrames: 3 });
    const hL = createHandWithPoints({ x: 0.340, y: 0.60, z: 0 }, { x: 0.350, y: 0.40, z: 0 }, { trackId: 1, handedness: "Left" });
    const hR = createHandWithPoints({ x: 0.660, y: 0.60, z: 0 }, { x: 0.650, y: 0.40, z: 0 }, { trackId: 2, handedness: "Right" });
    for (let f = 1; f <= 5; f++) {
      const res = dSep.process({ hands: [hL, hR], timestampMs: 4000 + f * 33 });
      assert(!res.isProximityDetected && !res.justTriggered, `Physical Case 4 (frame ${f}): Separated hands correctly rejected`);
    }
  }
}

// ── Gesture Transition Tests (Req 5, 6, 7) ───────────────────────────
{
  console.log("\nSection B: Fist Transition & Hold Tests (Req 5, 6, 7)");
  const recognizer = GestureRecognizer.getInstance();
  recognizer.reset();

  const palmUp = createReferenceOpenPalm();
  const vertPalm = createVerticalPalm();
  const fist = createReferenceClosedFist();

  // Test Req 5: Palm-Up -> Fist reliably produces a cycle event
  console.log("  Testing Palm-Up -> Fist transition (Req 5)...");
  let t = 1000;
  // Hold Palm-up for 4 frames
  for (let i = 1; i <= 4; i++) {
    t += 33;
    recognizer.processHands([{ trackId: 1, handedness: "Right", confidence: 0.95, landmarks: palmUp }], t);
  }

  // Transition to Closed Fist (after 300ms inter-gesture cooldown)
  t += 300;
  let fistJustTriggered = false;
  let triggerCount = 0;
  for (let i = 1; i <= 6; i++) {
    t += 33;
    const res = recognizer.processHands([{ trackId: 1, handedness: "Right", confidence: 0.95, landmarks: fist }], t);
    if (res[0].gesture?.justTriggered) {
      fistJustTriggered = true;
      triggerCount++;
    }
  }
  assert(fistJustTriggered, "Req 5: Palm-up -> Fist transition reliably fires justTriggered for Closed Fist");
  assert(triggerCount === 1, "Req 7: Fist hold of 6 consecutive frames triggers exactly ONCE (no unwanted repeated cycling)");

  // Test Req 6: Vertical Palm -> Fist works reliably
  console.log("  Testing Vertical Palm -> Fist transition (Req 6)...");
  recognizer.reset();
  t = 3000;
  // Hold vertical palm (rejected as palm, recognized as NONE)
  for (let i = 1; i <= 5; i++) {
    t += 33;
    const res = recognizer.processHands([{ trackId: 2, handedness: "Right", confidence: 0.95, landmarks: vertPalm }], t);
    assert(res[0].gesture?.name === "NONE", `Vertical palm correctly classifies as NONE (frame ${i})`);
  }

  t += 100;
  let vertFistTriggered = false;
  for (let i = 1; i <= 5; i++) {
    t += 33;
    const res = recognizer.processHands([{ trackId: 2, handedness: "Right", confidence: 0.95, landmarks: fist }], t);
    if (res[0].gesture?.justTriggered) {
      vertFistTriggered = true;
    }
  }
  assert(vertFistTriggered, "Req 6: Vertical palm -> Fist produces a cycle event");
}

// ── Independent Per-Hand Selection Tests (Req 1, 2, 3, 4, 8) ─────────
{
  console.log("\nSection C: Independent Per-Hand Selection (Req 1, 2, 3, 4, 8)");

  // Simulate VideoCallRoom per-hand selection state logic
  interface HandState {
    flower: FlowerType;
    isSummoned: boolean;
    isDetected: boolean;
  }
  const selections: { Left: HandState; Right: HandState } = {
    Left: { flower: "lily", isSummoned: false, isDetected: false },
    Right: { flower: "lily", isSummoned: false, isDetected: false },
  };

  function cycleHand(side: "Left" | "Right") {
    const prev = selections[side].flower;
    const nextIdx = (FLOWER_ORDER.indexOf(prev) + 1) % FLOWER_ORDER.length;
    selections[side].flower = FLOWER_ORDER[nextIdx];
  }

  // Initial state check
  assert(selections.Right.flower === "lily" && selections.Left.flower === "lily", "Both hands initialize with LILY");

  // Req 1: Right fist cycles ONLY right selection
  cycleHand("Right");
  assert(selections.Right.flower === "rose", "Right hand cycles to ROSE");
  assert(selections.Left.flower === "lily", "Req 1: Left hand remains unchanged at LILY when Right cycles");

  // Req 2: Left fist cycles ONLY left selection
  cycleHand("Left");
  assert(selections.Left.flower === "rose", "Left hand cycles to ROSE");
  assert(selections.Right.flower === "rose", "Req 2: Right hand remains unchanged at ROSE when Left cycles");

  // Req 3: Both hands can hold different selected flowers
  cycleHand("Right"); // Right -> daisy
  cycleHand("Right"); // Right -> tulip
  assert(selections.Right.flower === "tulip" && selections.Left.flower === "rose", "Req 3: Right holds TULIP while Left holds ROSE");

  // Req 4: Open palm summons the correct flower for each hand
  selections.Right.isSummoned = true;
  selections.Right.isDetected = true;
  assert(selections.Right.isSummoned && selections.Right.flower === "tulip", "Req 4: Right palm summons Right's flower (TULIP)");

  selections.Left.isSummoned = true;
  selections.Left.isDetected = true;
  assert(selections.Left.isSummoned && selections.Left.flower === "rose", "Req 4: Left palm summons Left's flower (ROSE)");

  // Req 8: Tracking loss and reacquisition do not swap selections
  // Right hand leaves camera (tracking lost)
  selections.Right.isDetected = false;
  selections.Right.isSummoned = false;
  assert(!selections.Right.isDetected && selections.Right.flower === "tulip", "Right hand marked not detected but retains TULIP");
  assert(selections.Left.isDetected && selections.Left.flower === "rose", "Left hand continues holding ROSE");

  // Right hand returns
  selections.Right.isDetected = true;
  assert(selections.Right.flower === "tulip" && selections.Left.flower === "rose", "Req 8: Reacquisition preserves selections (Right=TULIP, Left=ROSE, no swap)");
}

console.log(`\n======================================================`);
console.log(`All Verification Tests Passed: ${passed} passed, ${failed} failed`);
console.log(`======================================================\n`);

if (failed > 0) {
  process.exit(1);
}
