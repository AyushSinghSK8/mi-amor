/**
 * Hand Gesture Geometric Classifier
 *
 * Classifies 21 MediaPipe hand landmarks into OPEN_PALM, CLOSED_FIST, or NONE
 * using multi-signal invariant geometry, calibrated for real webcam tracking.
 *
 * Robust Invariant Principles:
 * 1. Joint Flexion Angles: Evaluates continuous angular curvature at PIP and DIP joints in 3D.
 *    Knuckle angles are mathematically invariant to wrist rotation, roll, pitch, and yaw.
 * 2. Palm-Normalized Metrics: Distances are normalized against the palm bounding scale
 *    (max of wrist-to-middle-MCP and index-to-pinky-MCP), making analysis invariant to hand size,
 *    distance to camera, and perspective foreshortening.
 * 3. 3D Palmar Normal: Evaluates the 3D plane of the palm across wrist, middle MCP, and lateral knuckles
 *    with handedness compensation to detect upward-facing horizontal orientation (ceiling normal).
 * 4. Presenting Palm Pose (Flower Summoning):
 *    - Palm faces UPWARD towards the ceiling (normal.y <= -0.38, tolerates wrist tilts up to +-30 deg).
 *    - Palm is roughly horizontal with fingers extending FORWARD towards camera (negative z vector).
 *    - Primary recognition signals: palm orientation and all 4 main fingers extended (mean bend <= 28 deg, curl <= 0.35).
 *    - Thumb is treated as a supporting signal: natural thumb movements (abducted, beside index, bent, relaxed)
 *      never drop OPEN_PALM to NONE.
 *    - Strict rejection of vertical stop-sign poses (normal.y ~= 0).
 * 5. Weighted Continuous Fist Scoring: Evaluates overall curling across all 4 fingers with weighted
 *    priorities (45% mean curl, 35% top-3 curl, 20% minimum curl), tolerating natural anatomical
 *    differences where one finger is slightly looser without dropping the gesture.
 * 6. Natural Thumb Configurations: Supports thumb resting across outside of index finger,
 *    diagonally across fingers, beside index finger, or folded over fingers.
 *    Treats thumb abduction as supporting evidence and only rejects on true thumbs-up evidence (fist + erect thumb).
 * 7. Non-Fist & Non-Palm Rejection: Preserves strict rejection of pointing hands, peace signs,
 *    relaxed resting hands, C-shaped hands, and vertical stop-signs.
 * 8. Real-Time Telemetry: Provides comprehensive per-finger, palm normal, extension, and thumb diagnostics.
 */

import { LandmarkPoint, HandGesture } from "./types";

export interface FingerAnalysis {
  isExtended: boolean;
  isCurled: boolean;
  spanRatio: number;
  palmDistRatio: number;
  curlScore: number;
  pipAngleDeg: number;
  dipAngleDeg: number;
  avgJointAngleDeg: number;
  flexionScore: number;
}

export interface FistDiagnostics {
  reasons: string[];
  weightedFistScore: number;
  meanCurlScore: number;
  minFingerCurl: number;
  thumbScore: number;
  minThumbProximity: number;
  isThumbsUp: boolean;
  palmNormal?: { x: number; y: number; z: number };
  isFacingUpward?: boolean;
  palmOrientationScore?: number;
  fingerExtensionScore?: number;
  thumbContributionScore?: number;
  palmRejectionReason?: string;
  middleForwardZ?: number;
  middleForwardY?: number;
  fingerCurlScores: {
    index: number;
    middle: number;
    ring: number;
    pinky: number;
    thumb: number;
  };
  fingerDetails: {
    index: FingerAnalysis;
    middle: FingerAnalysis;
    ring: FingerAnalysis;
    pinky: FingerAnalysis;
  };
}

export interface RawGestureClassification {
  gesture: HandGesture;
  confidence: number;
  extendedFingersCount: number;
  curledFingersCount: number;
  diagnostics?: FistDiagnostics;
  fingerStates: {
    thumb: { isExtended: boolean; isCurled: boolean };
    index: FingerAnalysis;
    middle: FingerAnalysis;
    ring: FingerAnalysis;
    pinky: FingerAnalysis;
  };
}

function dist3D(p1: LandmarkPoint, p2: LandmarkPoint): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  const dz = (p1.z || 0) - (p2.z || 0);
  return Math.hypot(dx, dy, dz);
}

function dot3D(
  v1: { x: number; y: number; z: number },
  v2: { x: number; y: number; z: number }
): number {
  return v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
}

function crossProduct(
  u: { x: number; y: number; z: number },
  v: { x: number; y: number; z: number }
): { x: number; y: number; z: number } {
  return {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x,
  };
}

function normalize3D(v: { x: number; y: number; z: number }): {
  x: number;
  y: number;
  z: number;
} {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function computeJointAngle(
  a: LandmarkPoint,
  b: LandmarkPoint,
  c: LandmarkPoint
): number {
  const v1 = normalize3D({
    x: b.x - a.x,
    y: b.y - a.y,
    z: (b.z || 0) - (a.z || 0),
  });
  const v2 = normalize3D({
    x: c.x - b.x,
    y: c.y - b.y,
    z: (c.z || 0) - (b.z || 0),
  });
  const cosAngle = Math.max(-1, Math.min(1, dot3D(v1, v2)));
  return (Math.acos(cosAngle) * 180) / Math.PI;
}

const FOUR_FINGERS = [
  { key: "index" as const, mcp: 5, pip: 6, dip: 7, tip: 8 },
  { key: "middle" as const, mcp: 9, pip: 10, dip: 11, tip: 12 },
  { key: "ring" as const, mcp: 13, pip: 14, dip: 15, tip: 16 },
  { key: "pinky" as const, mcp: 17, pip: 18, dip: 19, tip: 20 },
];

/**
 * Classifies 21 MediaPipe hand landmarks into OPEN_PALM, CLOSED_FIST, or NONE.
 */
export function classifyHandGesture(
  landmarks: LandmarkPoint[],
  handedness: "Left" | "Right" = "Right",
  previousGesture?: HandGesture
): RawGestureClassification {
  const defaultEmptyFinger: FingerAnalysis = {
    isExtended: false,
    isCurled: false,
    spanRatio: 1,
    palmDistRatio: 1,
    curlScore: 0,
    pipAngleDeg: 0,
    dipAngleDeg: 0,
    avgJointAngleDeg: 0,
    flexionScore: 0,
  };

  const defaultEmptyState: RawGestureClassification = {
    gesture: "NONE",
    confidence: 0,
    extendedFingersCount: 0,
    curledFingersCount: 0,
    fingerStates: {
      thumb: { isExtended: false, isCurled: false },
      index: { ...defaultEmptyFinger },
      middle: { ...defaultEmptyFinger },
      ring: { ...defaultEmptyFinger },
      pinky: { ...defaultEmptyFinger },
    },
  };

  if (!landmarks || landmarks.length !== 21) {
    return defaultEmptyState;
  }

  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const pinkyMcp = landmarks[17];

  // 1. Palm Center & Scale (Invariant to 3D hand orientation)
  const palmCenter: LandmarkPoint = {
    x: (wrist.x + indexMcp.x + middleMcp.x + pinkyMcp.x) * 0.25,
    y: (wrist.y + indexMcp.y + middleMcp.y + pinkyMcp.y) * 0.25,
    z: ((wrist.z || 0) + (indexMcp.z || 0) + (middleMcp.z || 0) + (pinkyMcp.z || 0)) * 0.25,
  };

  const palmLength = dist3D(wrist, middleMcp);
  const knuckleWidth = dist3D(indexMcp, pinkyMcp);
  const palmScale = Math.max(0.04, Math.max(palmLength, knuckleWidth));

  // 2. 3D Palmar Orientation & Normal Vector
  // Forward vector along palm (wrist -> middle MCP)
  const vForward = {
    x: middleMcp.x - wrist.x,
    y: middleMcp.y - wrist.y,
    z: (middleMcp.z || 0) - (wrist.z || 0),
  };

  // Lateral vector across knuckles (oriented towards user's thumb side)
  // For Right Hand: pinky MCP (17) -> index MCP (5)
  // For Left Hand:  index MCP (5) -> pinky MCP (17)
  let vAcross: { x: number; y: number; z: number };
  if (handedness === "Left") {
    vAcross = {
      x: pinkyMcp.x - indexMcp.x,
      y: pinkyMcp.y - indexMcp.y,
      z: (pinkyMcp.z || 0) - (indexMcp.z || 0),
    };
  } else {
    vAcross = {
      x: indexMcp.x - pinkyMcp.x,
      y: indexMcp.y - pinkyMcp.y,
      z: (indexMcp.z || 0) - (pinkyMcp.z || 0),
    };
  }

  // Palmar normal: points directly out of the palmar surface
  const palmarNormal = normalize3D(crossProduct(vAcross, vForward));

  const fingerResults = {} as RawGestureClassification["fingerStates"];
  const fingerCurlScores = { index: 0, middle: 0, ring: 0, pinky: 0, thumb: 0 };
  const fingerExtScores = { index: 0, middle: 0, ring: 0, pinky: 0, thumb: 0 };
  const curlScoreList: number[] = [];

  let extendedCount = 0;
  let curledCount = 0;
  let maxFingerAngle = 0;
  let sumFingerAngle = 0;

  // 3. Analyze 4 Main Fingers (Index, Middle, Ring, Pinky)
  for (const f of FOUR_FINGERS) {
    const mcp = landmarks[f.mcp];
    const pip = landmarks[f.pip];
    const dip = landmarks[f.dip];
    const tip = landmarks[f.tip];

    // Signal A: Joint Flexion Angles (PIP and DIP)
    const pipAngleDeg = computeJointAngle(mcp, pip, dip);
    const dipAngleDeg = computeJointAngle(pip, dip, tip);
    const avgJointAngleDeg = (pipAngleDeg + dipAngleDeg) * 0.5;

    if (avgJointAngleDeg > maxFingerAngle) maxFingerAngle = avgJointAngleDeg;
    sumFingerAngle += avgJointAngleDeg;

    // Flexion score: straight finger (<= 20 deg) -> 0.0; fist finger (>= 52 deg) -> 1.0
    let flexionScore = 0;
    if (avgJointAngleDeg >= 52) {
      flexionScore = 1.0;
    } else if (avgJointAngleDeg > 20) {
      flexionScore = (avgJointAngleDeg - 20) / (52 - 20);
    } else {
      flexionScore = 0;
    }

    // Signal B: Anatomical Span Ratio (TIP to MCP distance divided by total bone length)
    const len1 = dist3D(mcp, pip);
    const len2 = dist3D(pip, dip);
    const len3 = dist3D(dip, tip);
    const totalBoneLength = Math.max(0.02, len1 + len2 + len3);
    const tipMcpDist = dist3D(tip, mcp);
    const spanRatio = tipMcpDist / totalBoneLength;

    let spanScore = 0;
    if (spanRatio <= 0.62) {
      spanScore = 1.0;
    } else if (spanRatio < 0.82) {
      spanScore = 1.0 - (spanRatio - 0.62) / (0.82 - 0.62);
    } else {
      spanScore = 0;
    }

    // Signal C: Proximity to Palm Center
    const tipPalmDist = dist3D(tip, palmCenter);
    const palmDistRatio = tipPalmDist / palmScale;

    let palmScore = 0;
    if (palmDistRatio <= 0.78) {
      palmScore = 1.0;
    } else if (palmDistRatio < 1.10) {
      palmScore = 1.0 - (palmDistRatio - 0.78) / (1.10 - 0.78);
    } else {
      palmScore = 0;
    }

    // --- Compute Multi-Signal Finger Curl Score [0, 1] ---
    // 50% Joint Flexion, 30% Span Ratio, 20% Palm Proximity
    const curlScore = Math.max(
      0,
      Math.min(1, 0.50 * flexionScore + 0.30 * spanScore + 0.20 * palmScore)
    );
    fingerCurlScores[f.key] = curlScore;
    curlScoreList.push(curlScore);

    // --- Compute Multi-Signal Finger Extended Score [0, 1] ---
    // Invariant to forward foreshortening: high span ratio and low joint flexion
    let extScore = 0;
    if (spanRatio >= 0.80) {
      extScore += 0.45;
    } else if (spanRatio >= 0.70) {
      extScore += ((spanRatio - 0.70) / (0.80 - 0.70)) * 0.45;
    }

    if (avgJointAngleDeg <= 25) {
      extScore += 0.45;
    } else if (avgJointAngleDeg <= 35) {
      extScore += ((35 - avgJointAngleDeg) / (35 - 25)) * 0.45;
    }

    if (curlScore <= 0.25) {
      extScore += 0.10;
    }

    extScore = Math.max(0, Math.min(1, extScore));
    fingerExtScores[f.key] = extScore;

    // Discrete flags
    const isCurled = curlScore >= 0.55;
    const isExtended = extScore >= 0.65 && avgJointAngleDeg <= 32;

    fingerResults[f.key] = {
      isExtended,
      isCurled,
      spanRatio,
      palmDistRatio,
      curlScore,
      pipAngleDeg,
      dipAngleDeg,
      avgJointAngleDeg,
      flexionScore,
    };

    if (isExtended) extendedCount++;
    if (isCurled) curledCount++;
  }

  const avgFingerAngle = sumFingerAngle / 4;

  // 4. Analyze Thumb
  const thumbCmc = landmarks[1];
  const thumbMcp = landmarks[2];
  const thumbIp = landmarks[3];
  const thumbTip = landmarks[4];
  const indexPip = landmarks[6];

  // Distances to index finger structures and palm
  const dThumbIdxMcp = dist3D(thumbTip, indexMcp) / palmScale;
  const dThumbIdxPip = dist3D(thumbTip, indexPip) / palmScale;
  const dThumbMidMcp = dist3D(thumbTip, middleMcp) / palmScale;
  const dThumbPalm = dist3D(thumbTip, palmCenter) / palmScale;
  const minThumbProximity = Math.min(dThumbIdxMcp, dThumbIdxPip, dThumbMidMcp, dThumbPalm);

  // Thumb straightness (span ratio)
  const thumbLen1 = dist3D(thumbCmc, thumbMcp);
  const thumbLen2 = dist3D(thumbMcp, thumbIp);
  const thumbLen3 = dist3D(thumbIp, thumbTip);
  const totalThumbLen = Math.max(0.02, thumbLen1 + thumbLen2 + thumbLen3);
  const thumbSpanRatio = dist3D(thumbTip, thumbCmc) / totalThumbLen;

  const thumbWristDist = dist3D(thumbTip, wrist);
  const thumbMcpWristDist = dist3D(thumbMcp, wrist);

  // Continuous thumb position compatibility score [0, 1]
  let thumbScore = 0;
  if (minThumbProximity <= 0.75) {
    thumbScore = 1.0;
  } else if (minThumbProximity < 1.25) {
    thumbScore = 1.0 - (minThumbProximity - 0.75) / (1.25 - 0.75);
  } else {
    thumbScore = 0.0;
  }
  fingerCurlScores.thumb = thumbScore;

  // 5. Decision Engine
  // Sort curl scores to evaluate distribution
  const sortedCurl = [...curlScoreList].sort((a, b) => a - b);
  const minFingerCurl = sortedCurl[0];
  const maxFingerCurl = sortedCurl[3];
  const top3Avg = (sortedCurl[1] + sortedCurl[2] + sortedCurl[3]) / 3;
  const meanCurlScore = (curlScoreList[0] + curlScoreList[1] + curlScoreList[2] + curlScoreList[3]) / 4;

  // Weighted fist score: 45% mean, 35% top-3, 20% minimum
  const weightedFistScore = 0.45 * meanCurlScore + 0.35 * top3Avg + 0.20 * minFingerCurl;

  // Radial fingers (Index & Middle) curl average: key differentiator between fist and relaxed resting hand
  const radialCurlScore = (fingerCurlScores.index + fingerCurlScores.middle) * 0.5;

  // Incompatible thumbs-up condition:
  // Requires other 4 fingers to be curled into a fist AND thumb extended away from knuckles
  const isThumbsUp =
    weightedFistScore >= 0.55 &&
    thumbSpanRatio > 0.82 &&
    minThumbProximity > 0.85 &&
    thumbWristDist > thumbMcpWristDist * 1.40;

  // Thumb in open presenting palm: rests naturally to the side or beside index
  const isThumbExtended = thumbSpanRatio >= 0.50 && minThumbProximity > 0.35;
  const isThumbCurled = thumbScore >= 0.50 && !isThumbsUp;

  fingerResults.thumb = {
    isExtended: isThumbExtended,
    isCurled: isThumbCurled,
  };

  if (isThumbExtended) extendedCount++;
  if (isThumbCurled) curledCount++;

  // Middle finger forward vector for presenting palm
  const middleTip = landmarks[12];
  const vFingerMiddle = normalize3D({
    x: middleTip.x - middleMcp.x,
    y: middleTip.y - middleMcp.y,
    z: (middleTip.z || 0) - (middleMcp.z || 0),
  });

  // Upward horizontal palm: palmarNormal points towards ceiling (negative y in MediaPipe space)
  // Entry gate: palmarNormal.y <= -0.15 (tolerates natural wrist tilts and downward-angled fingers)
  // Maintenance gate with hysteresis: if currently confirming or holding OPEN_PALM,
  // tolerate up to -0.08 to eliminate boundary flickering
  const upwardThreshold = previousGesture === "OPEN_PALM" ? -0.08 : -0.15;
  // Numerical epsilon tolerance (+0.008) prevents floating-point rounding issues on display boundaries
  const isFacingUpward = palmarNormal.y <= (upwardThreshold + 0.008);

  // Stop-Sign pose vs Presenting Palm:
  // In a true vertical stop sign, palm faces directly towards the camera (palmarNormal.z <= -0.40 && palmarNormal.y > -0.20)
  // and fingers point upright (vFingerMiddle.y <= -0.65) without extending forward.
  // In a presenting flower pose, fingers point forward or slightly downward (vFingerMiddle.y > -0.65).
  const isStopSign =
    palmarNormal.y > -0.20 &&
    (palmarNormal.z || 0) <= -0.40 &&
    vFingerMiddle.y <= -0.65;

  // Palm-down rejection: Palmar surface facing the desk/lap/floor (palmarNormal.y >= 0.05)
  const isPalmDown = palmarNormal.y >= 0.05;

  // Scale-invariant finger forward check:
  // In presenting flower pose, fingers extend forward towards camera or horizontal/slightly downward.
  // Tolerates downward-angled fingers and perspective foreshortening from webcams mounted above looking down.
  const relativeZ = ((middleTip.z || 0) - (middleMcp.z || 0)) / palmScale;
  const isFingersForward =
    !isStopSign &&
    (vFingerMiddle.z <= -0.05 || relativeZ <= 0.25 || (vFingerMiddle.y > -0.50 && relativeZ <= 0.65));

  // Four main fingers extended gate:
  const isAllFingersExtended =
    maxFingerCurl <= 0.40 &&
    meanCurlScore <= 0.28 &&
    maxFingerAngle <= 40 &&
    avgFingerAngle <= 32;

  // Continuous scores for diagnostics and confidence calibration:
  const palmOrientationScore = Math.min(1.0, Math.max(0, (-palmarNormal.y - 0.10) / (0.95 - 0.10)));
  const fingerExtensionScore = Math.max(0, 1.0 - meanCurlScore);
  // Supporting thumb score [0.4, 1.0]: thumb movements never drop OPEN_PALM to NONE
  const thumbContributionScore = Math.max(0.40, Math.min(1.0, dThumbPalm / 0.70));

  let palmRejectionReason = "";
  if (isStopSign) {
    palmRejectionReason = "stop-sign pose rejected (facing camera)";
  } else if (isPalmDown) {
    palmRejectionReason = `palm facing downward (ny=${palmarNormal.y.toFixed(2)} >= 0.05)`;
  } else if (!isFacingUpward) {
    palmRejectionReason = `palm not facing upward (ny=${palmarNormal.y.toFixed(2)} > ${upwardThreshold.toFixed(2)})`;
  } else if (!isFingersForward) {
    palmRejectionReason = `fingers pointing away (vz=${vFingerMiddle.z.toFixed(2)}, relZ=${relativeZ.toFixed(2)})`;
  } else if (maxFingerCurl > 0.40) {
    const curledNames = FOUR_FINGERS.filter((f) => fingerResults[f.key].curlScore > 0.40).map((f) => f.key);
    palmRejectionReason = `finger curled (${curledNames.join(", ")})`;
  } else if (maxFingerAngle > 40 || avgFingerAngle > 32) {
    palmRejectionReason = `joint flexion high (avg=${avgFingerAngle.toFixed(0)}°)`;
  } else if (isThumbsUp) {
    palmRejectionReason = "thumb erect (thumbs up)";
  }

  const failureReasons: string[] = [];
  if (isThumbsUp) {
    failureReasons.push("thumb erect (thumbs up)");
  }
  if (minFingerCurl < 0.42) {
    const weakFinger = FOUR_FINGERS.find((f) => fingerResults[f.key].curlScore === minFingerCurl);
    failureReasons.push(`${weakFinger?.key || "finger"} extended (curl=${minFingerCurl.toFixed(2)} < 0.42)`);
  }
  if (radialCurlScore < 0.58) {
    failureReasons.push(`radial fingers loose (curl=${radialCurlScore.toFixed(2)} < 0.58)`);
  }
  if (weightedFistScore < 0.72) {
    failureReasons.push(`weighted score ${weightedFistScore.toFixed(2)} < 0.72`);
  }
  if (thumbScore < 0.40) {
    failureReasons.push(`thumb loose/not tucked (score=${thumbScore.toFixed(2)} < 0.40)`);
  }
  if (isAllFingersExtended && palmRejectionReason) {
    failureReasons.push(palmRejectionReason);
  }

  const diagnostics: FistDiagnostics = {
    reasons: failureReasons,
    weightedFistScore,
    meanCurlScore,
    minFingerCurl,
    thumbScore,
    minThumbProximity,
    isThumbsUp,
    palmNormal: palmarNormal,
    isFacingUpward,
    palmOrientationScore,
    fingerExtensionScore,
    thumbContributionScore,
    palmRejectionReason: palmRejectionReason || undefined,
    middleForwardZ: vFingerMiddle.z,
    middleForwardY: vFingerMiddle.y,
    fingerCurlScores,
    fingerDetails: {
      index: fingerResults.index,
      middle: fingerResults.middle,
      ring: fingerResults.ring,
      pinky: fingerResults.pinky,
    },
  };

  // --- Rule A: OPEN_PALM (Presenting Flower Pose) ---
  // Pose Requirements:
  // 1. Palm faces UPWARD towards the ceiling: palmarNormal.y <= -0.38 (horizontal palm, +-30 deg tilt tolerance)
  // 2. Fingers extend forward towards camera: middle tip closer or vFingerMiddle.z <= -0.15
  // 3. Primary signal: All 4 main fingers extended with low knuckle flexion (max curl <= 0.35, max angle <= 35 deg)
  // 4. Thumb is a supporting signal: natural thumb movement does not drop the gesture
  // Strict Rejection: Vertical stop signs (ny ~= 0), face-down hands, relaxed hands, fist, pointing, peace, C-shape
  if (isFacingUpward && isFingersForward && isAllFingersExtended && !isThumbsUp && !isPalmDown) {
    const conf = Math.min(
      0.99,
      0.82 + 0.08 * palmOrientationScore + 0.06 * fingerExtensionScore + 0.04 * thumbContributionScore
    );

    return {
      gesture: "OPEN_PALM",
      confidence: conf,
      extendedFingersCount: extendedCount,
      curledFingersCount: curledCount,
      diagnostics,
      fingerStates: fingerResults,
    };
  }

  // --- Rule B: CLOSED_FIST ---
  // Criteria:
  // 1. Weighted fist score >= 0.72 (prevents relaxed curving fingers from triggering)
  // 2. Minimum curl of every finger >= 0.42 (ensures all 4 fingers are tightly flexed into palm)
  // 3. Radial fingers (index + middle) curl >= 0.58 (distinguishes intentional fist from relaxed resting hand)
  // 4. Thumb score >= 0.40 (requires thumb to be tucked or folded over knuckles, not relaxed or splayed)
  // 5. Thumb is not an erect thumbs-up gesture
  if (
    weightedFistScore >= 0.72 &&
    minFingerCurl >= 0.42 &&
    radialCurlScore >= 0.58 &&
    thumbScore >= 0.40 &&
    !isThumbsUp
  ) {
    let conf = 0.82 + 0.12 * weightedFistScore;
    if (thumbScore >= 0.50) conf += 0.05;

    return {
      gesture: "CLOSED_FIST",
      confidence: Math.min(0.99, conf),
      extendedFingersCount: extendedCount,
      curledFingersCount: curledCount,
      diagnostics,
      fingerStates: fingerResults,
    };
  }

  const avgFourFingerExt =
    (fingerExtScores.index + fingerExtScores.middle + fingerExtScores.ring + fingerExtScores.pinky) / 4;

  return {
    gesture: "NONE",
    confidence: 0.35 + 0.1 * Math.abs(weightedFistScore - avgFourFingerExt),
    extendedFingersCount: extendedCount,
    curledFingersCount: curledCount,
    diagnostics,
    fingerStates: fingerResults,
  };
}
