import { PalmPoseValidator } from "../src/lib/handTracking/palmPoseValidator";
import { LandmarkPoint } from "../src/lib/handTracking/types";

function createPalmUpLandmarks(handedness: "Left" | "Right", tiltDeg = 20): LandmarkPoint[] {
  // Real webcam geometry:
  // Arm comes from bottom of frame (wrist at y=0.70, z=0.0)
  // Hand extends forward towards camera (z < 0) and slightly elevated (y < 0.70)
  const rad = (tiltDeg * Math.PI) / 180;
  const palmDist = 0.15;
  const fingerDist = 0.12;

  // Elevation angle above horizontal:
  // y decreases (moves up towards top of frame), z is negative (closer to camera)
  const middleMcpY = 0.70 - palmDist * Math.sin(rad);
  const middleMcpZ = -palmDist * Math.cos(rad);

  const middleTipY = middleMcpY - fingerDist * Math.sin(rad);
  const middleTipZ = middleMcpZ - fingerDist * Math.cos(rad);

  const lm: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: 0.5, y: middleMcpY, z: middleMcpZ }));

  // 0: Wrist
  lm[0] = { x: 0.5, y: 0.70, z: 0.0 };

  const isRight = handedness === "Right";
  // For Right Hand palm-up: Index MCP is to the left (-X), Pinky MCP is to the right (+X)
  // For Left Hand palm-up:  Index MCP is to the right (+X), Pinky MCP is to the left (-X)
  const indexX = isRight ? 0.44 : 0.56;
  const middleX = 0.50;
  const ringX = isRight ? 0.53 : 0.47;
  const pinkyX = isRight ? 0.56 : 0.44;

  // MCP Knuckles (5, 9, 13, 17)
  lm[5] = { x: indexX, y: middleMcpY, z: middleMcpZ + 0.01 };
  lm[9] = { x: middleX, y: middleMcpY, z: middleMcpZ };
  lm[13] = { x: ringX, y: middleMcpY, z: middleMcpZ + 0.01 };
  lm[17] = { x: pinkyX, y: middleMcpY, z: middleMcpZ + 0.02 };

  // Extended fingers pointing forward along same trajectory (low joint flexion)
  // Index
  lm[6] = { x: indexX, y: middleMcpY - 0.04 * Math.sin(rad), z: middleMcpZ - 0.04 * Math.cos(rad) };
  lm[7] = { x: indexX, y: middleMcpY - 0.08 * Math.sin(rad), z: middleMcpZ - 0.08 * Math.cos(rad) };
  lm[8] = { x: indexX, y: middleTipY, z: middleTipZ };

  // Middle
  lm[10] = { x: middleX, y: middleMcpY - 0.04 * Math.sin(rad), z: middleMcpZ - 0.04 * Math.cos(rad) };
  lm[11] = { x: middleX, y: middleMcpY - 0.08 * Math.sin(rad), z: middleMcpZ - 0.08 * Math.cos(rad) };
  lm[12] = { x: middleX, y: middleTipY, z: middleTipZ };

  // Ring
  lm[14] = { x: ringX, y: middleMcpY - 0.04 * Math.sin(rad), z: middleMcpZ - 0.04 * Math.cos(rad) };
  lm[15] = { x: ringX, y: middleMcpY - 0.08 * Math.sin(rad), z: middleMcpZ - 0.08 * Math.cos(rad) };
  lm[16] = { x: ringX, y: middleTipY, z: middleTipZ };

  // Pinky
  lm[18] = { x: pinkyX, y: middleMcpY - 0.03 * Math.sin(rad), z: middleMcpZ - 0.03 * Math.cos(rad) };
  lm[19] = { x: pinkyX, y: middleMcpY - 0.06 * Math.sin(rad), z: middleMcpZ - 0.06 * Math.cos(rad) };
  lm[20] = { x: pinkyX, y: middleTipY, z: middleTipZ + 0.01 };

  // Thumb extended outward
  lm[1] = { x: isRight ? 0.47 : 0.53, y: 0.66, z: -0.03 };
  lm[2] = { x: isRight ? 0.44 : 0.56, y: 0.63, z: -0.06 };
  lm[3] = { x: isRight ? 0.41 : 0.59, y: 0.60, z: -0.08 };
  lm[4] = { x: isRight ? 0.38 : 0.62, y: 0.58, z: -0.10 };

  return lm;
}

function createPalmOrientationLandmarks(
  handedness: "Left" | "Right",
  palmTiltDeg: number,
  fingerElevateDeg = 15 // fingers naturally forward (15 deg)
): LandmarkPoint[] {
  const palmRad = (palmTiltDeg * Math.PI) / 180;
  const palmDist = 0.15;
  const fingerDist = 0.12;

  // Wrist at (0.5, 0.70, 0.0)
  const middleMcpY = 0.70 - palmDist * Math.sin(palmRad);
  const middleMcpZ = -palmDist * Math.cos(palmRad);

  const isRight = handedness === "Right";
  const indexX = isRight ? 0.44 : 0.56;
  const middleX = 0.50;
  const ringX = isRight ? 0.53 : 0.47;
  const pinkyX = isRight ? 0.56 : 0.44;

  const lm: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: 0.5, y: middleMcpY, z: middleMcpZ }));
  lm[0] = { x: 0.5, y: 0.70, z: 0.0 };

  // Knuckles tilted according to palmTiltDeg
  lm[5] = { x: indexX, y: middleMcpY, z: middleMcpZ + 0.01 };
  lm[9] = { x: middleX, y: middleMcpY, z: middleMcpZ };
  lm[13] = { x: ringX, y: middleMcpY, z: middleMcpZ + 0.01 };
  lm[17] = { x: pinkyX, y: middleMcpY, z: middleMcpZ + 0.02 };

  // Finger direction evaluated independently:
  const fRad = (fingerElevateDeg * Math.PI) / 180;
  const middleTipY = middleMcpY - fingerDist * Math.sin(fRad);
  const middleTipZ = middleMcpZ - fingerDist * Math.cos(fRad);

  // Index
  lm[6] = { x: indexX, y: middleMcpY - 0.04 * Math.sin(fRad), z: middleMcpZ - 0.04 * Math.cos(fRad) };
  lm[7] = { x: indexX, y: middleMcpY - 0.08 * Math.sin(fRad), z: middleMcpZ - 0.08 * Math.cos(fRad) };
  lm[8] = { x: indexX, y: middleTipY, z: middleTipZ };

  // Middle
  lm[10] = { x: middleX, y: middleMcpY - 0.04 * Math.sin(fRad), z: middleMcpZ - 0.04 * Math.cos(fRad) };
  lm[11] = { x: middleX, y: middleMcpY - 0.08 * Math.sin(fRad), z: middleMcpZ - 0.08 * Math.cos(fRad) };
  lm[12] = { x: middleX, y: middleTipY, z: middleTipZ };

  // Ring
  lm[14] = { x: ringX, y: middleMcpY - 0.04 * Math.sin(fRad), z: middleMcpZ - 0.04 * Math.cos(fRad) };
  lm[15] = { x: ringX, y: middleMcpY - 0.08 * Math.sin(fRad), z: middleMcpZ - 0.08 * Math.cos(fRad) };
  lm[16] = { x: ringX, y: middleTipY, z: middleTipZ };

  // Pinky
  lm[18] = { x: pinkyX, y: middleMcpY - 0.03 * Math.sin(fRad), z: middleMcpZ - 0.03 * Math.cos(fRad) };
  lm[19] = { x: pinkyX, y: middleMcpY - 0.06 * Math.sin(fRad), z: middleMcpZ - 0.06 * Math.cos(fRad) };
  lm[20] = { x: pinkyX, y: middleTipY, z: middleTipZ + 0.01 };

  // Thumb extended outward
  lm[1] = { x: isRight ? 0.47 : 0.53, y: 0.66, z: -0.03 };
  lm[2] = { x: isRight ? 0.44 : 0.56, y: 0.63, z: -0.06 };
  lm[3] = { x: isRight ? 0.41 : 0.59, y: 0.60, z: -0.08 };
  lm[4] = { x: isRight ? 0.38 : 0.62, y: 0.58, z: -0.10 };

  return lm;
}

function createCameraFacingPalmLandmarks(handedness: "Left" | "Right"): LandmarkPoint[] {
  // Forearm horizontal across chest, palm presenting/facing directly towards camera.
  // In real webcam geometry, fingers point horizontally/sideways across chest:
  // For Right Hand: wrist at right, fingers point left (-X); Index MCP is above (+radial, smaller Y), Pinky MCP below.
  // For Left Hand:  wrist at left, fingers point right (+X); Index MCP is above (+radial, smaller Y), Pinky MCP below.
  // Produces palmar normal pointing directly into camera (nz = -1.0) with non-upright fingers (vFinger.y = 0.0).
  const isRight = handedness === "Right";
  const wristX = isRight ? 0.58 : 0.42;
  const midX = isRight ? 0.46 : 0.54;
  const idxY = 0.58;
  const midY = 0.64;
  const pkyY = 0.70;

  const lm: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: midX, y: midY, z: 0.0 }));
  lm[0] = { x: wristX, y: midY, z: 0.0 };

  // Knuckles
  lm[5] = { x: midX, y: idxY, z: 0.0 };
  lm[9] = { x: midX, y: midY, z: 0.0 };
  lm[13] = { x: midX, y: (idxY + pkyY) * 0.5, z: 0.0 };
  lm[17] = { x: midX, y: pkyY, z: 0.0 };

  // Fingers extending sideways (dx = -0.12 for right, +0.12 for left)
  const tipX = isRight ? midX - 0.12 : midX + 0.12;
  lm[12] = { x: tipX, y: midY, z: -0.02 };
  lm[8] = { x: tipX, y: idxY, z: -0.02 };
  lm[16] = { x: tipX, y: (idxY + pkyY) * 0.5, z: -0.02 };
  lm[20] = { x: tipX, y: pkyY, z: -0.02 };

  // Mid-joints
  for (const [mcp, tip, base] of [[5, 8, 6], [9, 12, 10], [13, 16, 14], [17, 20, 18]] as const) {
    lm[base] = { x: lm[mcp].x * 0.67 + lm[tip].x * 0.33, y: lm[mcp].y, z: -0.01 };
    lm[base + 1] = { x: lm[mcp].x * 0.33 + lm[tip].x * 0.67, y: lm[mcp].y, z: -0.015 };
  }

  // Thumb
  lm[1] = { x: isRight ? wristX - 0.03 : wristX + 0.03, y: 0.60, z: -0.02 };
  lm[2] = { x: isRight ? wristX - 0.05 : wristX + 0.05, y: 0.56, z: -0.04 };
  lm[3] = { x: isRight ? wristX - 0.07 : wristX + 0.07, y: 0.53, z: -0.06 };
  lm[4] = { x: isRight ? wristX - 0.09 : wristX + 0.09, y: 0.50, z: -0.08 };

  return lm;
}

function createVerticalStopLandmarks(): LandmarkPoint[] {
  // Hand held upright facing camera (stop sign)
  // Wrist at bottom (y = 0.70, z = 0.0), Middle Tip at top (y = 0.30, z = 0.0)
  const lm: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x: 0.5, y: 0.5, z: 0 }));
  lm[0] = { x: 0.5, y: 0.70, z: 0.0 };
  lm[5] = { x: 0.44, y: 0.55, z: 0.0 };
  lm[9] = { x: 0.50, y: 0.55, z: 0.0 };
  lm[17] = { x: 0.56, y: 0.57, z: 0.0 };

  // Fingers pointing straight up towards top of frame (-Y)
  lm[6] = { x: 0.44, y: 0.47, z: 0.0 };
  lm[7] = { x: 0.44, y: 0.39, z: 0.0 };
  lm[8] = { x: 0.44, y: 0.31, z: 0.0 };

  lm[10] = { x: 0.50, y: 0.46, z: 0.0 };
  lm[11] = { x: 0.50, y: 0.38, z: 0.0 };
  lm[12] = { x: 0.50, y: 0.30, z: 0.0 };

  lm[14] = { x: 0.53, y: 0.47, z: 0.0 };
  lm[15] = { x: 0.53, y: 0.39, z: 0.0 };
  lm[16] = { x: 0.53, y: 0.31, z: 0.0 };

  lm[18] = { x: 0.56, y: 0.50, z: 0.0 };
  lm[19] = { x: 0.56, y: 0.43, z: 0.0 };
  lm[20] = { x: 0.56, y: 0.36, z: 0.0 };

  return lm;
}


function createTiltedVerticalStopLandmarks(): LandmarkPoint[] {
  // Real webcam geometry: hand held upright at chest level with forearm tilted up,
  // causing normal.z to be dominant (> 0.50) while fingers point almost straight up (vFinger.y <= -0.90)
  const lm = createVerticalStopLandmarks();
  // Knuckles and fingertips closer to camera than wrist
  lm[5].z = -0.04;
  lm[9].z = -0.04;
  lm[17].z = -0.04;
  for (let i = 6; i <= 20; i++) {
    lm[i].z = -0.06;
  }
  return lm;
}


function createPalmUpDownwardFingersLandmarks(): LandmarkPoint[] {
  // Hand held palm-up, but fingers pointing slightly downward/forward towards desk (Frame 5 pose)
  // Low curl (< 0.20), but perspective joint angle ~47 deg
  const lm = createPalmUpLandmarks("Right", 10);
  // Tips slope downward (higher Y in screen coords)
  lm[8].y = lm[5].y + 0.04;
  lm[12].y = lm[9].y + 0.04;
  lm[16].y = lm[13].y + 0.04;
  lm[20].y = lm[17].y + 0.04;
  return lm;
}


function createClosedFistLandmarks(): LandmarkPoint[] {
  const lm = createPalmUpLandmarks("Right", 20);
  // Curl all finger tips in toward MCP knuckles
  lm[8] = { ...lm[5] };
  lm[12] = { ...lm[9] };
  lm[16] = { ...lm[13] };
  lm[20] = { ...lm[17] };
  return lm;
}


function createBackOfHandVerticalLandmarks(): LandmarkPoint[] {
  // Hand held vertically with back facing camera
  const lm = createVerticalStopLandmarks();
  // For back of hand facing camera on right hand: index is on right (0.56), pinky on left (0.44)
  lm[5].x = 0.56;
  lm[17].x = 0.44;
  return lm;
}


function createPalmDownLandmarks(): LandmarkPoint[] {
  // Hand held horizontally with palm facing floor/desk
  const lm = createPalmUpLandmarks("Right", 10);
  // Invert orientation: index is on right (0.56), pinky on left (0.44)
  lm[5].x = 0.56;
  lm[17].x = 0.44;
  return lm;
}


function createBorderlineNoiseLandmarks(): LandmarkPoint[] {
  // Hand held edge-on where palmar normal is horizontal (ny ≈ 0.00),
  // but fingers are fully open (no curl, not vertical)
  const lm = createPalmUpLandmarks("Right", 15);
  lm[5].x = 0.50;
  lm[6].x = 0.50;
  lm[7].x = 0.50;
  lm[8].x = 0.50;

  lm[17].x = 0.50;
  lm[18].x = 0.50;
  lm[19].x = 0.50;
  lm[20].x = 0.50;

  lm[17].y += 0.03;
  lm[18].y += 0.03;
  lm[19].y += 0.03;
  lm[20].y += 0.03;
  return lm;
}


console.log("=== Running PalmPoseValidator Test Suite ===");

// Test 1: Upward facing palm confirms after 3 frames (Right hand)
{
  const validator = new PalmPoseValidator(3, 2);
  const lmRight = createPalmUpLandmarks("Right", 20);

  const f1 = validator.evaluate(lmRight, "Right");
  if (f1.isValid) throw new Error("Frame 1 should not yet confirm (hysteresis)");
  if (f1.rejectionReason) throw new Error(`Frame 1 instant should be valid, got rejection: ${f1.rejectionReason}`);

  const f2 = validator.evaluate(lmRight, "Right");
  if (f2.isValid) throw new Error("Frame 2 should not yet confirm");

  const f3 = validator.evaluate(lmRight, "Right");
  if (!f3.isValid) throw new Error(`Frame 3 should confirm valid palm, got rejection: ${f3.rejectionReason}`);
  if (f3.palmarNormal.y > -0.18) throw new Error(`Palmar normal Y should be <= -0.18, got: ${f3.palmarNormal.y}`);
  console.log(`✓ Test 1 Passed: Upward facing palm confirms after 3 frames (Right hand, ny=${f3.palmarNormal.y.toFixed(2)})`);
}

// Test 2: Upward facing palm confirms for Left hand
{
  const validator = new PalmPoseValidator(3, 2);
  const lmLeft = createPalmUpLandmarks("Left", 20);

  validator.evaluate(lmLeft, "Left");
  validator.evaluate(lmLeft, "Left");
  const f3 = validator.evaluate(lmLeft, "Left");
  if (!f3.isValid) throw new Error(`Left hand frame 3 should confirm valid palm, got: ${f3.rejectionReason}`);
  if (f3.palmarNormal.y > -0.18) throw new Error(`Left hand palmar normal Y should be <= -0.18, got: ${f3.palmarNormal.y}`);
  console.log(`✓ Test 2 Passed: Upward facing palm confirms after 3 frames (Left hand, ny=${f3.palmarNormal.y.toFixed(2)})`);
}

// Test 3: Slightly tilted upward palm (15 deg) passes
{
  const validator = new PalmPoseValidator(1, 1);
  const lmTilted = createPalmUpLandmarks("Right", 15);
  const res = validator.evaluate(lmTilted, "Right");
  if (!res.isValid) throw new Error(`Slightly tilted upward palm should pass, got: ${res.rejectionReason}`);
  console.log(`✓ Test 3 Passed: Slightly tilted upward palm (15 deg) passes cleanly (ny=${res.palmarNormal.y.toFixed(2)})`);
}

// Test 4: Vertical stop sign hand is rejected
{
  const validator = new PalmPoseValidator(1, 1);
  const lmVertical = createVerticalStopLandmarks();
  const res = validator.evaluate(lmVertical, "Right");
  if (res.isValid) throw new Error("Vertical stop sign hand must be rejected");
  if (!res.rejectionReason?.includes("vertically") && !res.rejectionReason?.includes("upward") && !res.rejectionReason?.includes("camera")) {
    throw new Error(`Expected vertical rejection, got: ${res.rejectionReason}`);
  }
  console.log(`✓ Test 4 Passed: Vertical hand is rejected (${res.rejectionReason})`);
}

// Test 5: Back of hand facing camera is rejected
{
  const validator = new PalmPoseValidator(1, 1);
  const lmBack = createBackOfHandVerticalLandmarks();
  const res = validator.evaluate(lmBack, "Right");
  if (res.isValid) throw new Error("Back of hand facing camera must be rejected");
  console.log(`✓ Test 5 Passed: Back of hand facing camera is rejected (${res.rejectionReason})`);
}

// Test 6: Closed fist is rejected
{
  const validator = new PalmPoseValidator(1, 1);
  const lmFist = createClosedFistLandmarks();
  const res = validator.evaluate(lmFist, "Right");
  if (res.isValid) throw new Error("Closed fist must be rejected");
  if (!res.rejectionReason?.includes("curled")) {
    throw new Error(`Expected curl rejection, got: ${res.rejectionReason}`);
  }
  console.log(`✓ Test 6 Passed: Closed fist is rejected (${res.rejectionReason})`);
}

// Test 7: Palm facing floor/desk is rejected
{
  const validator = new PalmPoseValidator(1, 1);
  const lmDown = createPalmDownLandmarks();
  const res = validator.evaluate(lmDown, "Right");
  if (res.isValid) throw new Error("Palm facing floor must be rejected");
  if (!res.rejectionReason?.includes("downward") && !res.rejectionReason?.includes("upward")) {
    throw new Error(`Expected downward rejection, got: ${res.rejectionReason}`);
  }
  console.log(`✓ Test 7 Passed: Palm facing floor is rejected (${res.rejectionReason})`);
}

// Test 8: Release hysteresis requires 5 invalid frames to dismiss borderline noise
{
  const validator = new PalmPoseValidator(3, 5);
  const lmValid = createPalmUpLandmarks("Right", 20);
  const lmBorderline = createBorderlineNoiseLandmarks();

  // Confirm valid state
  validator.evaluate(lmValid, "Right");
  validator.evaluate(lmValid, "Right");
  const confirmed = validator.evaluate(lmValid, "Right");
  if (!confirmed.isValid) throw new Error("Should be confirmed valid");

  // 1 to 4 invalid borderline frames should be tolerated by hysteresis (minReleaseFrames = 5)
  for (let f = 1; f <= 4; f++) {
    const holdFrame = validator.evaluate(lmBorderline, "Right");
    if (!holdFrame.isValid) throw new Error(`Frame ${f} of borderline invalid pose should still be held valid by hysteresis`);
  }

  // 5th invalid frame releases confirmation
  const releasedFrame = validator.evaluate(lmBorderline, "Right");
  if (releasedFrame.isValid) throw new Error("5th invalid frame must release confirmation");
  console.log("✓ Test 8 Passed: Release hysteresis requires 5 invalid frames for borderline noise");
}

// Test 9: Reset immediately clears state
{
  const validator = new PalmPoseValidator(3, 5);
  const lmValid = createPalmUpLandmarks("Right", 20);
  validator.evaluate(lmValid, "Right");
  validator.evaluate(lmValid, "Right");
  validator.evaluate(lmValid, "Right");
  validator.reset();
  const res = validator.evaluate(lmValid, "Right");
  if (res.isValid) throw new Error("After reset, validator should require full 3 frames again");
  console.log("✓ Test 9 Passed: Reset immediately clears state");
}

// Test 10: Real webcam tilted vertical stop sign (with non-zero Z) is rejected
{
  const validator = new PalmPoseValidator(1, 1);
  const lmTiltedStop = createTiltedVerticalStopLandmarks();
  const res = validator.evaluate(lmTiltedStop, "Right");
  if (res.isValid) throw new Error("Real webcam tilted stop sign must be rejected");
  if (!res.rejectionReason?.includes("vertically") && !res.rejectionReason?.includes("camera")) {
    throw new Error(`Expected vertical/camera rejection, got: ${res.rejectionReason}`);
  }
  console.log(`✓ Test 10 Passed: Real webcam tilted stop sign is rejected (${res.rejectionReason})`);
}

// Test 11: Extended palm with fingers angled forward/downward passes (Fix for Problem 3)
{
  const validator = new PalmPoseValidator(1, 1);
  const lmDownFingers = createPalmUpDownwardFingersLandmarks();
  const res = validator.evaluate(lmDownFingers, "Right");
  if (!res.isValid) {
    throw new Error(`Extended palm with downward fingers should pass, got rejected: ${res.rejectionReason}`);
  }
  console.log(`✓ Test 11 Passed: Extended palm with downward-angled fingers passes cleanly (ny=${res.palmarNormal.y.toFixed(2)})`);
}

// Test 12: Metric 3D world landmarks vertical stop sign is rejected
{
  const validator = new PalmPoseValidator(1, 1);
  const lmStop = createVerticalStopLandmarks();
  const worldStop: LandmarkPoint[] = lmStop.map((pt) => ({
    x: (pt.x - 0.5) * 0.2,
    y: (pt.y - 0.7) * 0.2, // Wrist at 0, middle tip at -0.08m (upright in world)
    z: -0.02,
  }));
  const res = validator.evaluate(lmStop, "Right", worldStop);
  if (res.isValid) throw new Error("World landmarks vertical stop sign must be rejected");
  if (!res.rejectionReason?.includes("vertically") && !res.rejectionReason?.includes("camera")) {
    throw new Error(`Expected vertical rejection, got: ${res.rejectionReason}`);
  }
  console.log(`✓ Test 12 Passed: Metric 3D world landmarks vertical stop sign is rejected (${res.rejectionReason})`);
}

// Test 13: Stable palm-up pose held stationary for 90 frames (3 seconds) remains 100% valid
{
  const validator = new PalmPoseValidator();
  const lmStationary = createPalmUpLandmarks("Right", 20);
  for (let f = 1; f <= 90; f++) {
    const res = validator.evaluate(lmStationary, "Right");
    if (f >= 3 && !res.isValid) {
      throw new Error(`Stationary palm unexpectedly dropped valid status at frame ${f}`);
    }
  }
  console.log("✓ Test 13 Passed: Stationary palm held for 90 consecutive frames remains 100% valid");
}

// Test 14: Small normal fluctuations (ny between -0.20 and -0.07) while palm is held never drop confirmation
{
  const validator = new PalmPoseValidator();
  const lmBase = createPalmUpLandmarks("Right", 20);
  // Confirm pose
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");

  // Simulate webcam normal fluctuations near boundary (e.g. ny = -0.08, -0.06)
  for (let f = 1; f <= 30; f++) {
    const lmJitter = createPalmUpLandmarks("Right", f % 2 === 0 ? 12 : 18);
    const res = validator.evaluate(lmJitter, "Right");
    if (!res.isValid) {
      throw new Error(`Normal fluctuation at frame ${f} caused false dropout: ${res.rejectionReason}`);
    }
  }
  console.log("✓ Test 14 Passed: Small normal fluctuations while palm remains upward never drop pose");
}

// Test 15: Small curl fluctuations (curl peaking around 0.40) while fingers remain open never drop pose
{
  const validator = new PalmPoseValidator();
  const lmBase = createPalmUpLandmarks("Right", 20);
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");

  // Moderate knuckle bend or perspective foreshortening
  for (let f = 1; f <= 20; f++) {
    const lmCurlNoise = createPalmUpDownwardFingersLandmarks();
    const res = validator.evaluate(lmCurlNoise, "Right");
    if (!res.isValid) {
      throw new Error(`Curl fluctuation at frame ${f} caused false dropout: ${res.rejectionReason}`);
    }
  }
  console.log("✓ Test 15 Passed: Small curl/foreshortening fluctuations while open never drop pose");
}

// Test 16: Genuine transition from open palm to fist dismisses promptly (fast-path 2 frames)
{
  const validator = new PalmPoseValidator();
  const lmBase = createPalmUpLandmarks("Right", 20);
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");

  const lmFist = createClosedFistLandmarks();
  // Frame 1 of fist: invalid recorded
  const f1 = validator.evaluate(lmFist, "Right");
  if (!f1.isValid) {
    // Already released or held
  }
  // Frame 2 of fist: deliberate gesture must release promptly
  const f2 = validator.evaluate(lmFist, "Right");
  if (f2.isValid) {
    throw new Error("Genuine closed fist must release promptly within 2 frames");
  }
  console.log("✓ Test 16 Passed: Genuine transition to fist dismisses promptly in 2 frames");
}

// Test 17: Genuine transition from palm-up to vertical stop sign dismisses promptly
{
  const validator = new PalmPoseValidator();
  const lmBase = createPalmUpLandmarks("Right", 20);
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");
  validator.evaluate(lmBase, "Right");

  const lmVertical = createVerticalStopLandmarks();
  validator.evaluate(lmVertical, "Right");
  const f2 = validator.evaluate(lmVertical, "Right");
  if (f2.isValid) {
    throw new Error("Genuine vertical stop sign must dismiss promptly within 2 frames");
  }
  console.log("✓ Test 17 Passed: Genuine transition to vertical stop sign dismisses promptly");
}

// Test 18: Angle-based palm orientation supports both ceiling-facing and camera-facing palms; continuous rotation up to 88° accepted; slightly before vertical (85°) accepted; completely vertical (90° / stop sign) rejected
{
  const validator = new PalmPoseValidator(1, 1);

  // A. Palm facing ceiling (0° tilt) -> accepted
  const lmCeiling = createPalmOrientationLandmarks("Right", 0, 15);
  const resCeiling = validator.evaluate(lmCeiling, "Right");
  if (!resCeiling.isValid) {
    throw new Error(`Palm facing ceiling must be accepted, got: ${resCeiling.rejectionReason}`);
  }

  // B. Palm tilted 30° towards camera -> accepted
  const lm30 = createPalmOrientationLandmarks("Right", 30, 15);
  const res30 = validator.evaluate(lm30, "Right");
  if (!res30.isValid) {
    throw new Error(`Palm tilted 30° towards camera must be accepted, got: ${res30.rejectionReason}`);
  }

  // C. Palm tilted 45° towards camera -> accepted
  const lm45 = createPalmOrientationLandmarks("Right", 45, 15);
  const res45 = validator.evaluate(lm45, "Right");
  if (!res45.isValid) {
    throw new Error(`Palm tilted 45° towards camera must be accepted, got: ${res45.rejectionReason}`);
  }

  // D. Palm tilted 50° towards camera -> accepted
  const lm50 = createPalmOrientationLandmarks("Right", 50, 15);
  const res50 = validator.evaluate(lm50, "Right");
  if (!res50.isValid) {
    throw new Error(`Palm tilted 50° towards camera must be accepted, got: ${res50.rejectionReason}`);
  }

  // E. Palm facing directly towards camera -> accepted
  const lmCamDirect = createCameraFacingPalmLandmarks("Right");
  const resCamDirect = validator.evaluate(lmCamDirect, "Right");
  if (!resCamDirect.isValid) {
    throw new Error(`Palm facing directly towards camera must be accepted, got: ${resCamDirect.rejectionReason}`);
  }

  // F. Palm slightly before completely vertical (85°) -> accepted
  const lm85 = createPalmOrientationLandmarks("Right", 85, 15);
  const res85 = validator.evaluate(lm85, "Right");
  if (!res85.isValid) {
    throw new Error(`Palm slightly before completely vertical (85°) must be accepted, got: ${res85.rejectionReason}`);
  }

  // G. Completely vertical palm: 90° tilt -> rejected on entry
  const entryValidator = new PalmPoseValidator(1, 1);
  const lm90 = createPalmOrientationLandmarks("Right", 90, 15);
  const res90 = entryValidator.evaluate(lm90, "Right");
  if (res90.isValid) {
    throw new Error("Completely vertical palm (90° tilt) must be rejected on entry");
  }

  // H. Completely vertical palm: vertical stop sign -> rejected
  const lmVertical = createVerticalStopLandmarks();
  const resVertical = entryValidator.evaluate(lmVertical, "Right");
  if (resVertical.isValid) {
    throw new Error("Completely vertical palm (stop sign) must NEVER show a flower");
  }

  // I. Hysteresis maintenance test: once confirmed, palm at 88.5° is maintained
  const maintValidator = new PalmPoseValidator(3, 2);
  const lmValid = createPalmOrientationLandmarks("Right", 75, 15);
  maintValidator.evaluate(lmValid, "Right");
  maintValidator.evaluate(lmValid, "Right");
  const initValid = maintValidator.evaluate(lmValid, "Right");
  if (!initValid.isValid) throw new Error("Initial pose must confirm valid");

  const lm88_5 = createPalmOrientationLandmarks("Right", 88.5, 15);
  const holdRes = maintValidator.evaluate(lm88_5, "Right");
  if (!holdRes.isValid) {
    throw new Error(`Palm at 88.5° should be held by maintenance hysteresis, got: ${holdRes.rejectionReason}`);
  }

  console.log(`✓ Test 18 Passed: Continuous rotation from ceiling (0°=${resCeiling.palmarNormal.y.toFixed(2)}) through camera (30°=${res30.palmarNormal.y.toFixed(2)}, 45°=${res45.palmarNormal.y.toFixed(2)}, 50°=${res50.palmarNormal.y.toFixed(2)}, camera-facing nz=${resCamDirect.palmarNormal.z.toFixed(2)}) up to 85° (${res85.palmarNormal.y.toFixed(2)}) accepted; vertical rejected (${res90.rejectionReason}); hysteresis verified at 88.5°`);
}

// Test 19: Finger direction evaluated independently from palm orientation
{
  const validator = new PalmPoseValidator(1, 1);

  // A. Palm facing ceiling with fingers pointing above the camera (elevated 50°) -> rejected
  const lmAboveCamera = createPalmOrientationLandmarks("Right", 0, 50);
  const resAbove = validator.evaluate(lmAboveCamera, "Right");
  if (resAbove.isValid) {
    throw new Error("Palm facing ceiling with fingers pointing above camera must be rejected");
  }
  if (!resAbove.rejectionReason?.includes("above camera")) {
    throw new Error(`Expected 'above camera' rejection, got: ${resAbove.rejectionReason}`);
  }

  // B. Palm facing ceiling with fingers pointing naturally forward (15°) -> accepted
  const lmForward = createPalmOrientationLandmarks("Right", 0, 15);
  const resForward = validator.evaluate(lmForward, "Right");
  if (!resForward.isValid) {
    throw new Error(`Palm with naturally forward fingers must be accepted, got: ${resForward.rejectionReason}`);
  }

  // C. Palm facing ceiling with fingers pointing downward (-15°) -> accepted
  const lmDownward = createPalmOrientationLandmarks("Right", 0, -15);
  const resDownward = validator.evaluate(lmDownward, "Right");
  if (!resDownward.isValid) {
    throw new Error(`Palm with downward fingers must be accepted, got: ${resDownward.rejectionReason}`);
  }

  console.log(`✓ Test 19 Passed: Finger direction evaluated independently (above camera rejected: ${resAbove.rejectionReason}; forward & downward accepted)`);
}

// Test 20: Palm-center anchor projection calculates true anatomical palm dish
{
  const validator = new PalmPoseValidator(1, 1);
  const lm = createPalmUpLandmarks("Right", 20);
  const res = validator.evaluate(lm, "Right");

  const expectedKnuckleX = (lm[5].x + lm[9].x + lm[13].x + lm[17].x) * 0.25;
  const expectedKnuckleY = (lm[5].y + lm[9].y + lm[13].y + lm[17].y) * 0.25;
  const expectedPalmX = lm[0].x * 0.50 + expectedKnuckleX * 0.50;
  const expectedPalmY = lm[0].y * 0.50 + expectedKnuckleY * 0.50;

  if (Math.abs(res.palmCenter.x - expectedPalmX) > 1e-5 || Math.abs(res.palmCenter.y - expectedPalmY) > 1e-5) {
    throw new Error(`Palm center mismatch: got (${res.palmCenter.x}, ${res.palmCenter.y}), expected (${expectedPalmX}, ${expectedPalmY})`);
  }
  console.log(`✓ Test 20 Passed: Palm-center anchor projection calculates true anatomical palm dish at 50/50 wrist-knuckle center`);
}

// Test 21: Palm attachment during continuous movement tracks smoothly without detaching
{
  const validator = new PalmPoseValidator(3, 2);
  const baseLm = createPalmUpLandmarks("Right", 20);

  // Confirm initial pose
  validator.evaluate(baseLm, "Right");
  validator.evaluate(baseLm, "Right");
  const initRes = validator.evaluate(baseLm, "Right");
  if (!initRes.isValid) throw new Error("Initial pose must confirm valid");

  let prevCenterX = initRes.palmCenter.x;
  let prevCenterY = initRes.palmCenter.y;

  // Move hand across 15 frames
  for (let frame = 1; frame <= 15; frame++) {
    const movedLm = baseLm.map((pt) => ({
      x: pt.x + frame * 0.01,
      y: pt.y - frame * 0.005,
      z: pt.z,
    }));
    const moveRes = validator.evaluate(movedLm, "Right");
    if (!moveRes.isValid) {
      throw new Error(`Hand detached during movement at frame ${frame}: ${moveRes.rejectionReason}`);
    }

    const stepDx = moveRes.palmCenter.x - prevCenterX;
    const stepDy = moveRes.palmCenter.y - prevCenterY;
    if (Math.abs(stepDx - 0.01) > 1e-4 || Math.abs(stepDy - (-0.005)) > 1e-4) {
      throw new Error(`Palm anchor jumped during movement: step=(${stepDx}, ${stepDy})`);
    }
    prevCenterX = moveRes.palmCenter.x;
    prevCenterY = moveRes.palmCenter.y;
  }
  console.log("✓ Test 21 Passed: Palm attachment during continuous movement tracks smoothly without detaching");
}

console.log("==============================================");
console.log("All 21 PalmPoseValidator tests passed cleanly!");
console.log("==============================================");
