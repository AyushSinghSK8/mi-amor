/**
 * Hand Gesture False-Positive & Spatial Validation Test Suite
 *
 * Verifies that the TwoHandGestureDetector strictly validates:
 * 1. Two distinct physical hands (rejects duplicate detections of a single hand < 5cm).
 * 2. Opposite handedness (rejects same-handedness detections).
 * 3. Rejects hands turned sideways towards camera.
 * 4. Rejects downward-facing palms.
 * 5. Rejects asymmetric vertical hand heights.
 * 6. Temporal stability requirement (requires stable hold before trigger).
 * 7. Genuine cupped offering hands activate smoothly and reliably.
 */

import { TwoHandGestureDetector } from "../src/lib/handTracking/twoHandGestureDetector";
import { DetectedHand, LandmarkPoint } from "../src/lib/handTracking/types";

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${details ? ` (${details})` : ""}`);
    failed++;
  }
}

console.log("\n🧪 Running Hand Gesture False-Positive & Reliability Tests...\n");

function createTestHand(
  wrist: LandmarkPoint,
  middleMcp: LandmarkPoint,
  handedness: "Left" | "Right",
  _normalZ = -1,
  normalX = 0,
  _normalY = 0
): DetectedHand {
  const landmarks: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ ...wrist }));
  landmarks[0] = wrist;
  landmarks[9] = middleMcp;
  // Index and pinky positioned based on handedness and desired normal
  const dx = 0.03;
  const dz = normalX * 0.02;
  if (handedness === "Left") {
    landmarks[5] = { x: wrist.x - dx, y: middleMcp.y, z: (middleMcp.z ?? 0) + dz };
    landmarks[17] = { x: wrist.x + dx, y: middleMcp.y, z: (middleMcp.z ?? 0) - dz };
  } else {
    landmarks[5] = { x: wrist.x + dx, y: middleMcp.y, z: (middleMcp.z ?? 0) - dz };
    landmarks[17] = { x: wrist.x - dx, y: middleMcp.y, z: (middleMcp.z ?? 0) + dz };
  }
  return {
    trackId: Math.floor(Math.random() * 1000),
    handedness,
    confidence: 0.95,
    landmarks,
  };
}

// ── Test 1: Duplicate Detections of a Single Hand (Wrists/Palms < 5cm) ──
console.log("── Test 1: Single-Hand Duplicate Detection (< 5cm) ──");
{
  const detector = new TwoHandGestureDetector();
  // Two hand detections centered almost at the same wrist (dx = 0.02, < 0.045)
  const h1 = createTestHand({ x: 0.50, y: 0.60, z: 0 }, { x: 0.50, y: 0.40, z: 0 }, "Left");
  const h2 = createTestHand({ x: 0.52, y: 0.60, z: 0 }, { x: 0.52, y: 0.40, z: 0 }, "Right");

  const res = detector.process({ hands: [h1, h2], timestampMs: 100 });
  assert(!res.isProximityDetected, "Duplicate single-hand detection is not considered in proximity");
  assert(!res.justTriggered, "Duplicate single-hand detection does not trigger bouquet");
  assert(
    res.rejectionReason?.includes("single hand duplicate detection") || false,
    "Rejection reason correctly identifies single hand duplicate detection"
  );
}

// ── Test 2: Same Handedness Rejection (Both Right Hands) ──
console.log("\n── Test 2: Same Handedness Rejection (Both Right Hands) ──");
{
  const detector = new TwoHandGestureDetector();
  // Two hands with reasonable separation, but both labeled "Right"
  const h1 = createTestHand({ x: 0.45, y: 0.60, z: 0 }, { x: 0.46, y: 0.40, z: 0 }, "Right");
  const h2 = createTestHand({ x: 0.55, y: 0.60, z: 0 }, { x: 0.54, y: 0.40, z: 0 }, "Right");

  const res = detector.process({ hands: [h1, h2], timestampMs: 200 });
  assert(!res.isProximityDetected, "Same-handedness pair rejected");
  assert(res.rejectionReason?.includes("same handedness") || false, "Rejection reason identifies same handedness");
}

// ── Test 3: Sideways Hand Rejection (Knife-Edge Palm) ──
console.log("\n── Test 3: Sideways Hand Rejection (Hand Turned Sideways) ──");
{
  const detector = new TwoHandGestureDetector();
  // Hand Left is normal, Hand Right is turned sideways (knuckles rotated 90 deg around Z, normal pointing in X)
  const hLeft = createTestHand({ x: 0.44, y: 0.60, z: 0 }, { x: 0.45, y: 0.40, z: 0 }, "Left");
  
  // Right hand turned sideways: index & pinky separated in Y instead of X
  const landmarksSideways: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: 0.56, y: 0.60, z: 0 }));
  landmarksSideways[0] = { x: 0.56, y: 0.60, z: 0 }; // Wrist
  landmarksSideways[9] = { x: 0.56, y: 0.40, z: 0 }; // Middle MCP
  landmarksSideways[5] = { x: 0.56, y: 0.40, z: 0.03 }; // Index MCP displaced in Z
  landmarksSideways[17] = { x: 0.56, y: 0.40, z: -0.03 }; // Pinky MCP displaced in -Z
  // This produces a palmar normal pointing purely in +X or -X (sideways)
  const hRightSideways: DetectedHand = {
    trackId: 2,
    handedness: "Right",
    confidence: 0.95,
    landmarks: landmarksSideways,
  };

  const res = detector.process({ hands: [hLeft, hRightSideways], timestampMs: 300 });
  assert(!res.isProximityDetected, "Sideways-turned hand rejected");
  assert(!res.justTriggered, "Sideways-turned hand does not trigger bouquet");
  assert(
    res.rejectionReason?.includes("sideways") || res.rejectionReason?.includes("orientation") || false,
    "Rejection reason identifies sideways/orientation issue"
  );
}

// ── Test 4: Downward Facing Palms Rejection ──
console.log("\n── Test 4: Downward Facing Palms Rejection ──");
{
  const detector = new TwoHandGestureDetector();
  // Hands pointing downward (wrist above middleMcp, dy > 0)
  const hLDown = createTestHand({ x: 0.44, y: 0.40, z: 0 }, { x: 0.45, y: 0.60, z: 0 }, "Left");
  const hRDown = createTestHand({ x: 0.56, y: 0.40, z: 0 }, { x: 0.55, y: 0.60, z: 0 }, "Right");

  const res = detector.process({ hands: [hLDown, hRDown], timestampMs: 400 });
  assert(!res.isProximityDetected, "Downward-pointing hands rejected");
  assert(!res.justTriggered, "Downward-pointing hands do not trigger bouquet");
}

// ── Test 5: Asymmetric Vertical Heights Rejection ──
console.log("\n── Test 5: Asymmetric Vertical Heights Rejection ──");
{
  const detector = new TwoHandGestureDetector();
  // One hand at chest (y: 0.40), other hand low at lap (y: 0.70)
  const hHigh = createTestHand({ x: 0.48, y: 0.40, z: 0 }, { x: 0.48, y: 0.25, z: 0 }, "Left");
  const hLow = createTestHand({ x: 0.52, y: 0.70, z: 0 }, { x: 0.52, y: 0.55, z: 0 }, "Right");

  const res = detector.process({ hands: [hHigh, hLow], timestampMs: 500 });
  assert(!res.isProximityDetected, "Asymmetric heights rejected");
  assert(!res.justTriggered, "Asymmetric heights do not trigger bouquet");
  assert(res.rejectionReason?.includes("asymmetric hand height") || false, "Rejection identifies asymmetric height");
}

// ── Test 6: Temporal Stability (Requires 6 consecutive frames) ──
console.log("\n── Test 6: Temporal Stability (Requires 6 consecutive frames) ──");
{
  const detector = new TwoHandGestureDetector({ minHoldFrames: 6 });
  const hL = createTestHand({ x: 0.44, y: 0.60, z: 0 }, { x: 0.45, y: 0.40, z: 0 }, "Left");
  const hR = createTestHand({ x: 0.56, y: 0.60, z: 0 }, { x: 0.55, y: 0.40, z: 0 }, "Right");

  // Frames 1 to 5: approaching, but NOT triggered
  for (let f = 1; f <= 5; f++) {
    const res = detector.process({ hands: [hL, hR], timestampMs: 600 + f * 33 });
    assert(res.isProximityDetected, `Frame ${f}: Proximity detected`);
    assert(!res.isConfirmed, `Frame ${f}: Not yet confirmed (< 6 frames)`);
    assert(!res.justTriggered, `Frame ${f}: Not triggered`);
  }

  // Frame 6: Confirms and triggers!
  const res6 = detector.process({ hands: [hL, hR], timestampMs: 600 + 6 * 33 });
  assert(res6.isConfirmed, "Frame 6: Confirmed after 6 consecutive frames");
  assert(res6.justTriggered, "Frame 6: Fires justTriggered exactly once");
  assert(res6.state === "TRIGGERED", "Frame 6: State is TRIGGERED");

  // Frame 7: Transitions to HOLDING
  const res7 = detector.process({ hands: [hL, hR], timestampMs: 600 + 7 * 33 });
  assert(!res7.justTriggered, "Frame 7: Does not re-trigger");
  assert(res7.state === "HOLDING", "Frame 7: State is HOLDING");
}

// ── Test 7: Tracking Loss Grace During Holding ──
console.log("\n── Test 7: Tracking Loss Grace During Holding ──");
{
  const detector = new TwoHandGestureDetector({ minHoldFrames: 3 });
  const hL = createTestHand({ x: 0.44, y: 0.60, z: 0 }, { x: 0.45, y: 0.40, z: 0 }, "Left");
  const hR = createTestHand({ x: 0.56, y: 0.60, z: 0 }, { x: 0.55, y: 0.40, z: 0 }, "Right");

  // Establish holding
  for (let i = 1; i <= 3; i++) {
    detector.process({ hands: [hL, hR], timestampMs: 1000 + i * 33 });
  }

  // Frame 4: Tracking drops to 1 hand (occlusion) -> Grace frame 1
  const drop1 = detector.process({ hands: [hL], timestampMs: 1133 });
  assert(drop1.isProximityDetected, "Drop frame 1: Proximity retained via grace");
  assert(drop1.state === "HOLDING", "Drop frame 1: State remains HOLDING");

  // Frame 5: Tracking drops to 0 hands -> Grace frame 2
  const drop2 = detector.process({ hands: [], timestampMs: 1166 });
  assert(drop2.isProximityDetected, "Drop frame 2: Proximity retained via grace");
  assert(drop2.state === "HOLDING", "Drop frame 2: State remains HOLDING");

  // Frame 6: Tracking recovers!
  const recovered = detector.process({ hands: [hL, hR], timestampMs: 1200 });
  assert(recovered.isProximityDetected, "Recovered frame: Proximity intact");
  assert(recovered.state === "HOLDING", "Recovered frame: Seamlessly returns to HOLDING");
}

// ── Test 8: Genuine Cupped Hands (Angled Inward 45°-60°, Touching along Edges) ──
console.log("\n── Test 8: Genuine Cupped Hands (Angled Inward, Touching) ──");
{
  const detector = new TwoHandGestureDetector({ minHoldFrames: 3 });
  // Cupped hands: palms tilted inward towards each other with lateral normal components
  // Left hand tilted towards right (+X normal), Right hand tilted towards left (-X normal)
  const hL = createTestHand({ x: 0.46, y: 0.60, z: 0 }, { x: 0.46, y: 0.42, z: 0 }, "Left", -0.7, 0.7, -0.1);
  const hR = createTestHand({ x: 0.54, y: 0.60, z: 0 }, { x: 0.54, y: 0.42, z: 0 }, "Right", -0.7, -0.7, -0.1);

  // Frame 1
  const f1 = detector.process({ hands: [hL, hR], timestampMs: 1300 });
  assert(f1.isProximityDetected, "Cupped hands frame 1: Proximity detected");
  assert(f1.state === "APPROACHING", "Cupped hands frame 1: State is APPROACHING");

  // Frame 2
  const f2 = detector.process({ hands: [hL, hR], timestampMs: 1333 });
  assert(f2.holdFrames === 2, "Cupped hands frame 2: Hold frames count is 2");

  // Frame 3: Confirms and triggers!
  const f3 = detector.process({ hands: [hL, hR], timestampMs: 1366 });
  assert(f3.isConfirmed, "Cupped hands frame 3: Confirmed!");
  assert(f3.justTriggered, "Cupped hands frame 3: Successfully triggers offering!");
  assert(f3.state === "TRIGGERED", "Cupped hands frame 3: State is TRIGGERED");
}

// ── Test 9: MediaPipe Handedness Swap Resilience During Cupping ──
console.log("\n── Test 9: MediaPipe Handedness Swap Resilience During Cupping ──");
{
  const detector = new TwoHandGestureDetector({ minHoldFrames: 3 });
  // Both hands misclassified by MediaPipe as "Right", but forming an opposing cupped pose
  const hL_misclassified = createTestHand({ x: 0.46, y: 0.60, z: 0 }, { x: 0.46, y: 0.42, z: 0 }, "Right", -0.7, 0.7, -0.1);
  const hR_normal = createTestHand({ x: 0.54, y: 0.60, z: 0 }, { x: 0.54, y: 0.42, z: 0 }, "Right", -0.7, -0.7, -0.1);

  for (let f = 1; f <= 3; f++) {
    const res = detector.process({ hands: [hL_misclassified, hR_normal], timestampMs: 1400 + f * 33 });
    if (f === 3) {
      assert(res.justTriggered, "MediaPipe swap: Cupped hands successfully trigger despite duplicate 'Right' label!");
      assert(res.isConfirmed, "MediaPipe swap: Gesture is confirmed");
    }
  }
}

// ── Test 10: Approach Dropout Grace (1 Frame Jitter During Approach) ──
console.log("\n── Test 10: Approach Dropout Grace (1 Frame Jitter) ──");
{
  const detector = new TwoHandGestureDetector({ minHoldFrames: 4 });
  const hL = createTestHand({ x: 0.46, y: 0.60, z: 0 }, { x: 0.46, y: 0.42, z: 0 }, "Left");
  const hR = createTestHand({ x: 0.54, y: 0.60, z: 0 }, { x: 0.54, y: 0.42, z: 0 }, "Right");

  // Frames 1 & 2: Approaching
  detector.process({ hands: [hL, hR], timestampMs: 1500 });
  const f2 = detector.process({ hands: [hL, hR], timestampMs: 1533 });
  assert(f2.holdFrames === 2, "Approaching frame 2: holdFrames = 2");

  // Frame 3: Momentary distance jitter (e.g. hands separated slightly beyond release threshold for 1 frame)
  const hLJitter = createTestHand({ x: 0.20, y: 0.60, z: 0 }, { x: 0.20, y: 0.42, z: 0 }, "Left");
  const f3 = detector.process({ hands: [hLJitter, hR], timestampMs: 1566 });
  assert(f3.holdFrames === 2, "Jitter frame 3: holdFrames retained via grace");
  assert(f3.state === "APPROACHING", "Jitter frame 3: State remains APPROACHING");

  // Frame 4 & 5: Hands steady again, counter continues smoothly!
  const f4 = detector.process({ hands: [hL, hR], timestampMs: 1600 });
  assert(f4.holdFrames === 3, "Recovered frame 4: holdFrames increments to 3");
  const f5 = detector.process({ hands: [hL, hR], timestampMs: 1633 });
  assert(f5.holdFrames === 4 && f5.justTriggered, "Frame 5: Confirms and triggers without restarting from 0!");
}

// ── Test 11: Bouquet Activation with Palms Facing Ceiling (Cupped Offering Pose) ──
console.log("\n── Test 11: Palms Facing Ceiling (Cupped Offering Pose) ──");
{
  const detector = new TwoHandGestureDetector({ minHoldFrames: 3 });

  // Cupped hands offering forward with palms facing ceiling:
  // Forearms angled forward into camera: middleMcp.y (0.64) is slightly lower on screen than wrist.y (0.58)
  // middleMcp.z (-0.06) is closer to camera in depth than wrist (0.00)
  // Palms face upward toward ceiling (palmar normal ny < -0.30)
  const leftHandLandmarks: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: 0.45, y: 0.58, z: 0 }));
  leftHandLandmarks[0] = { x: 0.45, y: 0.58, z: 0 }; // Wrist
  leftHandLandmarks[9] = { x: 0.45, y: 0.64, z: -0.06 }; // Middle MCP (forward & slight perspective drop)
  leftHandLandmarks[5] = { x: 0.48, y: 0.63, z: -0.06 }; // Index MCP (inside, towards right hand)
  leftHandLandmarks[17] = { x: 0.42, y: 0.63, z: -0.05 }; // Pinky MCP (outside)

  const rightHandLandmarks: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: 0.55, y: 0.58, z: 0 }));
  rightHandLandmarks[0] = { x: 0.55, y: 0.58, z: 0 }; // Wrist
  rightHandLandmarks[9] = { x: 0.55, y: 0.64, z: -0.06 }; // Middle MCP (forward & slight perspective drop)
  rightHandLandmarks[5] = { x: 0.52, y: 0.63, z: -0.06 }; // Index MCP (inside, towards left hand)
  rightHandLandmarks[17] = { x: 0.58, y: 0.63, z: -0.05 }; // Pinky MCP (outside)

  const hLeftCeiling: DetectedHand = {
    trackId: 101,
    handedness: "Left",
    confidence: 0.95,
    landmarks: leftHandLandmarks,
  };
  const hRightCeiling: DetectedHand = {
    trackId: 102,
    handedness: "Right",
    confidence: 0.95,
    landmarks: rightHandLandmarks,
  };

  // Frame 1
  const f1 = detector.process({ hands: [hLeftCeiling, hRightCeiling], timestampMs: 1700 });
  assert(f1.isProximityDetected, "Ceiling palms frame 1: Proximity detected");
  assert(f1.state === "APPROACHING", "Ceiling palms frame 1: State is APPROACHING");

  // Frame 2
  const f2 = detector.process({ hands: [hLeftCeiling, hRightCeiling], timestampMs: 1733 });
  assert(f2.holdFrames === 2, "Ceiling palms frame 2: Hold frames count is 2");

  // Frame 3: Confirms and triggers!
  const f3 = detector.process({ hands: [hLeftCeiling, hRightCeiling], timestampMs: 1766 });
  assert(f3.isConfirmed, "Ceiling palms frame 3: Confirmed!");
  assert(f3.justTriggered, "Ceiling palms frame 3: Successfully triggers offering!");
  assert(f3.state === "TRIGGERED", "Ceiling palms frame 3: State is TRIGGERED");
}

console.log(`\n══════════════════════════════════════════`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`══════════════════════════════════════════\n`);

if (failed > 0) {
  process.exit(1);
}
