/**
 * Palm Pose Validator for mi-amor
 *
 * Dedicated physical validation layer that verifies whether a detected hand
 * is in a genuine, stable presenting pose capable of supporting a 3D flower.
 *
 * Invariant Principles (Calibrated for real webcam optical geometry):
 * 1. 3D Palmar Surface Normal:
 *    Calculated via crossProduct(vAcross, vFwd).
 *    In MediaPipe coordinates:
 *      +X is screen right, +Y is screen down (towards floor), +Z is away from camera (into screen), -Z is towards camera.
 *      Right Hand: vAcross = indexMcp - pinkyMcp (radial towards thumb)
 *      Left Hand:  vAcross = pinkyMcp - indexMcp (radial towards thumb)
 *      vFwd = middleMcp - wrist (distal vector along palm)
 *    When palm faces upward toward ceiling, palmar normal points UP (-Y).
 *    When palm faces camera directly, palmar normal points towards camera (-Z).
 * 2. Palm Orientation Angle Check Supporting Ceiling-Facing & Camera-Facing Palms:
 *    Allows continuous rotation from ceiling (0°, ny = -1.0) towards camera (ny = 0.0, nz = -1.0).
 *    Entry threshold allows tilt angle up to 88.0° from ceiling (or camera-facing normal nz <= -0.70 with non-vertical fingers).
 *    Maintenance threshold allows up to 89.2° to prevent boundary flicker on tracking jitter.
 * 3. Palm-Down Rejection:
 *    Hands resting flat facing the desk/lap have ny >= 0.08 and are rejected.
 * 4. Vertical Hand Rejection:
 *    Hands held vertically (stop signs, vertical waving) have upright fingers (vFinger.y <= -0.75)
 *    or vertical hand span ratios (fullRatio >= 2.20) and are strictly rejected.
 *    A completely vertical palm (stop sign or tilt >= 90°) must NEVER show a flower.
 * 5. Elevated Fingers Rejection:
 *    When palm faces upward (ny <= -0.50) but fingers point upwards towards/above the camera (vFinger.y <= -0.60),
 *    the pose is rejected so the flower never visually overlaps or floats in front of elevated fingers.
 *    Forward-facing fingers (fy ~ -0.3 to 0.0) and downward fingers (fy > 0) are kept valid.
 * 6. Back-of-Hand Rejection:
 *    Hands held upright with dorsal surface facing the camera have upright fingers and nz >= 0.35.
 * 7. Closed Fist & Curl Rejection:
 *    Curled fingers or closed fists are strictly rejected. Closed fists NEVER display flowers.
 * 8. Temporal Hysteresis:
 *    Requires 3 consecutive valid frames to confirm, 2 invalid frames for deliberate dismissal,
 *    5 invalid frames for borderline tracking noise.
 */

import { LandmarkPoint } from "./types";

export interface PalmPoseDiagnostics {
  isUpward: boolean;
  isVertical: boolean;
  isPalmDown: boolean;
  isCurled: boolean;
  isBackOfHand: boolean;
  isFingersAbove?: boolean;
  ny: number;
  nx: number;
  nz: number;
  vFingerY: number;
  tiltFromUpDeg?: number;
  maxTiltAngleDeg?: number;
  maxCurl: number;
  avgAngle: number;
  holdFrames: number;
  confirmFrames: number;
  upwardGate: number;
  wristX?: number;
  wristY?: number;
  knuckleMidX?: number;
  knuckleMidY?: number;
  palmX?: number;
  palmY?: number;
}

export interface PalmPoseTelemetry {
  isValid: boolean;
  confidence: number;
  palmarNormal: { x: number; y: number; z: number };
  palmCenter: LandmarkPoint;
  handSpan: number;
  pitchDeg: number;
  rollDeg: number;
  holdFrames: number;
  rejectionReason?: string;
  diagnostics?: PalmPoseDiagnostics;
}

function dist3D(a: LandmarkPoint, b: LandmarkPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z || 0) - (b.z || 0);
  return Math.hypot(dx, dy, dz);
}

function normalize3D(v: { x: number; y: number; z: number }): {
  x: number;
  y: number;
  z: number;
} {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: -1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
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

function computeJointAngleDeg(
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
    z: (c.z || 0) - (a.z || 0),
  });
  const dot = Math.max(-1, Math.min(1, v1.x * v2.x + v1.y * v2.y + v1.z * v2.z));
  return (Math.acos(dot) * 180) / Math.PI;
}

export class PalmPoseValidator {
  private validHoldFrames = 0;
  private invalidFrames = 0;
  private isConfirmedValid = false;
  private readonly minConfirmFrames: number;
  private readonly minReleaseFrames: number;

  constructor(minConfirmFrames = 3, minReleaseFrames = 5) {
    this.minConfirmFrames = minConfirmFrames;
    this.minReleaseFrames = minReleaseFrames;
  }

  /**
   * Evaluates the current hand landmarks and returns full pose validation telemetry.
   */
  public evaluate(
    landmarks: LandmarkPoint[],
    handedness: "Left" | "Right",
    worldLandmarks?: LandmarkPoint[]
  ): PalmPoseTelemetry {
    if (!landmarks || landmarks.length < 21) {
      this.reset();
      return {
        isValid: false,
        confidence: 0,
        palmarNormal: { x: 0, y: 0, z: 0 },
        palmCenter: { x: 0, y: 0, z: 0 },
        handSpan: 0,
        pitchDeg: 0,
        rollDeg: 0,
        holdFrames: 0,
        rejectionReason: "insufficient landmarks",
      };
    }

    const wrist = landmarks[0];
    const indexMcp = landmarks[5];
    const middleMcp = landmarks[9];
    const pinkyMcp = landmarks[17];
    const middleTip = landmarks[12];

    // Palm Center: Anatomical Center of Palm Dish
    // Located in the concave dish of the palm (midpoint between wrist carpal crease and MCP knuckles, centered laterally across all four MCP knuckles)
    const knuckleMidX = (indexMcp.x + middleMcp.x + landmarks[13].x + pinkyMcp.x) * 0.25;
    const knuckleMidY = (indexMcp.y + middleMcp.y + landmarks[13].y + pinkyMcp.y) * 0.25;
    const knuckleMidZ =
      ((indexMcp.z || 0) + (middleMcp.z || 0) + (landmarks[13].z || 0) + (pinkyMcp.z || 0)) * 0.25;

    const palmCenter: LandmarkPoint = {
      x: wrist.x * 0.50 + knuckleMidX * 0.50,
      y: wrist.y * 0.50 + knuckleMidY * 0.50,
      z: (wrist.z || 0) * 0.50 + knuckleMidZ * 0.50,
    };

    // Hand Scale & Span
    const palmLength = dist3D(wrist, middleMcp);
    const knuckleWidth = dist3D(indexMcp, pinkyMcp);
    const handSpan = Math.max(0.04, Math.max(palmLength, knuckleWidth));

    // Vector along palm: Wrist -> Middle MCP (pointing forward/distally)
    const vFwd = {
      x: middleMcp.x - wrist.x,
      y: middleMcp.y - wrist.y,
      z: (middleMcp.z || 0) - (wrist.z || 0),
    };

    // Lateral Vector across knuckles
    // Formulated so crossProduct(vAcross, vFwd) points directly out of palmar surface
    // Right Hand: indexMcp - pinkyMcp
    // Left Hand:  pinkyMcp - indexMcp
    const vAcross =
      handedness === "Left"
        ? {
          x: pinkyMcp.x - indexMcp.x,
          y: pinkyMcp.y - indexMcp.y,
          z: (pinkyMcp.z || 0) - (indexMcp.z || 0),
        }
        : {
          x: indexMcp.x - pinkyMcp.x,
          y: indexMcp.y - pinkyMcp.y,
          z: (indexMcp.z || 0) - (pinkyMcp.z || 0),
        };

    const palmarNormal = normalize3D(crossProduct(vAcross, vFwd));

    // Middle finger extension vector
    const vFinger = normalize3D({
      x: middleTip.x - middleMcp.x,
      y: middleTip.y - middleMcp.y,
      z: (middleTip.z || 0) - (middleMcp.z || 0),
    });

    // Pitch and Roll angles
    const pitchDeg = Math.asin(Math.max(-1, Math.min(1, -palmarNormal.y))) * (180 / Math.PI);
    const rollDeg = Math.atan2(palmarNormal.x, -palmarNormal.y) * (180 / Math.PI);

    // 1. Angle-Based Orientation Check Supporting Both Ceiling-Facing and Camera-Facing Palms:
    // Direction of ceiling in MediaPipe is (0, -1, 0).
    // Tilt angle theta from upward: cos(theta) = dot(normal, (0, -1, 0)) = -normal.y.
    // As palm rotates from ceiling towards camera:
    // - Ceiling facing (0°): ny = -1.0, nz = 0.0
    // - 30° towards camera: ny = -0.866
    // - 45° towards camera: ny = -0.707
    // - 50° towards camera: ny = -0.643
    // - 85° ("slightly before vertical"): ny = -0.087
    // - 90° ("completely vertical"): ny = 0.000 -> REJECTED
    //
    // Entry threshold allows continuous rotation up to 88.0° from ceiling.
    // Maintenance allows up to 89.2° to prevent boundary flicker on hand jitter.
    const maxTiltAngleDeg = this.isConfirmedValid ? 89.2 : 88.0;
    const upwardGate = -Math.cos((maxTiltAngleDeg * Math.PI) / 180);

    const cosTiltFromUp = Math.max(-1, Math.min(1, -palmarNormal.y));
    const tiltFromUpDeg = Math.acos(cosTiltFromUp) * (180 / Math.PI);

    // Lateral roll deviation out of the sagittal Y-Z plane
    const lateralRollDeg = Math.asin(Math.max(-1, Math.min(1, Math.abs(palmarNormal.x)))) * (180 / Math.PI);
    const maxRollDeg = this.isConfirmedValid ? 48.0 : 42.0;

    // Both ceiling-to-camera presentation arc and direct camera-facing palm (nz <= -0.70) are accepted
    const isUpwardArc = tiltFromUpDeg <= maxTiltAngleDeg && lateralRollDeg <= maxRollDeg;
    const isCameraFacing = palmarNormal.z <= -0.70 && vFinger.y > -0.70 && lateralRollDeg <= maxRollDeg;
    const isOrientationValid = isUpwardArc || isCameraFacing;

    // 2. Reject fingers pointing upwards towards/above the camera:
    // When the palm faces upward (ny <= -0.50) but fingers point steeply up/above the camera (vFinger.y <= -0.60),
    // the flower would awkwardly float in front of or overlap the fingers.
    // Naturally forward (fy ~ -0.3 to 0.0), sideways (fy ~ 0), and downward (fy > 0) are kept valid.
    const isFingersPointingAboveCamera = palmarNormal.y <= -0.50 && vFinger.y <= -0.60;

    // 3. Palm Facing Downward Rejection (Desk/keyboard typing, ny >= 0.08)
    const isPalmDown = palmarNormal.y >= 0.08;

    // 4. Vertical Hand Rejection (Stop sign, waving, high five):
    // Strictly evaluated independently from palm orientation to reject completely vertical palms.
    let isWorldVertical = false;
    if (worldLandmarks && worldLandmarks.length >= 21) {
      const ww = worldLandmarks[0];
      const wm = worldLandmarks[9];
      const wt = worldLandmarks[12];
      const wFingerDist = dist3D(wm, wt);
      const wFingerY = wFingerDist > 1e-4 ? (wt.y - wm.y) / wFingerDist : 0;
      const wHandH = ww.y - wt.y;
      const wHandD = Math.abs((wt.z || 0) - (ww.z || 0));

      if (wFingerY <= -0.80 && wHandH > wHandD * 1.15 && wHandH > 0.07) {
        isWorldVertical = true;
      }
    }

    const fullHandDy = wrist.y - middleTip.y;
    const fullRatio = fullHandDy / Math.max(0.01, knuckleWidth);
    const fingerDy = middleMcp.y - middleTip.y;
    const fingerRatio = fingerDy / Math.max(0.01, knuckleWidth);

    const isVerticalHand =
      isWorldVertical ||
      (vFinger.y <= -0.75 && (Math.abs(palmarNormal.z) >= Math.abs(palmarNormal.y) * 1.05 || Math.abs(palmarNormal.y) <= 0.20)) ||
      (vFinger.y <= -0.85 && (fullRatio >= 2.20 || fingerRatio >= 1.60));

    // 5. Back of Hand Facing Camera Rejection:
    const isBackOfHandFacingCamera =
      (palmarNormal.z >= 0.35 && vFinger.y <= -0.70 && palmarNormal.y > -0.50) ||
      (palmarNormal.y >= 0.20 && vFinger.y <= -0.60);

    // 5. Four-finger Extension & Curl Analysis
    const fingers = [
      { mcp: 5, pip: 6, dip: 7, tip: 8 },
      { mcp: 9, pip: 10, dip: 11, tip: 12 },
      { mcp: 13, pip: 14, dip: 15, tip: 16 },
      { mcp: 17, pip: 18, dip: 19, tip: 20 },
    ];

    let maxJointAngle = 0;
    let sumJointAngle = 0;
    let maxCurl = 0;

    for (const f of fingers) {
      const pipAngle = computeJointAngleDeg(landmarks[f.mcp], landmarks[f.pip], landmarks[f.dip]);
      const dipAngle = computeJointAngleDeg(landmarks[f.pip], landmarks[f.dip], landmarks[f.tip]);
      const avgAngle = (pipAngle + dipAngle) * 0.5;

      if (avgAngle > maxJointAngle) maxJointAngle = avgAngle;
      sumJointAngle += avgAngle;

      const tipMcpDist = dist3D(landmarks[f.tip], landmarks[f.mcp]);
      const boneLen =
        dist3D(landmarks[f.mcp], landmarks[f.pip]) +
        dist3D(landmarks[f.pip], landmarks[f.dip]) +
        dist3D(landmarks[f.dip], landmarks[f.tip]);
      const spanRatio = tipMcpDist / Math.max(0.01, boneLen);
      const curl = spanRatio < 0.62 ? 1.0 : spanRatio > 0.82 ? 0.0 : (0.82 - spanRatio) / 0.20;
      if (curl > maxCurl) maxCurl = curl;
    }

    const avgJointAngle = sumJointAngle / 4;

    // Fist / Curled Rejection:
    // Requires genuine curl evidence. Uses hysteresis so optical foreshortening when fingers point
    // forward / towards camera (which can produce perspective joint angles around 40°-48°) does not
    // cause transient dropouts on stationary hands.
    const isCurledOrFist = this.isConfirmedValid
      ? maxCurl > 0.68 || (maxCurl > 0.45 && (maxJointAngle > 60 || avgJointAngle > 52))
      : maxCurl > 0.60 || (maxCurl > 0.38 && (maxJointAngle > 55 || avgJointAngle > 46));

    // Determine rejection reason in logical priority order
    let rejectionReason: string | undefined;
    if (isCurledOrFist) {
      rejectionReason = `fingers curled or in fist (curl=${maxCurl.toFixed(2)}, angle=${avgJointAngle.toFixed(0)}°)`;
    } else if (isPalmDown) {
      rejectionReason = `palm facing downward (ny=${palmarNormal.y.toFixed(2)} >= 0.08)`;
    } else if (isBackOfHandFacingCamera) {
      rejectionReason = `back of hand facing camera (nz=${palmarNormal.z.toFixed(2)})`;
    } else if (isVerticalHand) {
      rejectionReason = `hand held vertically (fy=${vFinger.y.toFixed(2)}, ny=${palmarNormal.y.toFixed(2)}, nz=${palmarNormal.z.toFixed(2)})`;
    } else if (isFingersPointingAboveCamera) {
      rejectionReason = `fingers pointing above camera (fy=${vFinger.y.toFixed(2)} <= -0.60)`;
    } else if (!isOrientationValid) {
      rejectionReason = `palm tilted beyond allowable angle (${tiltFromUpDeg.toFixed(1)}° > ${maxTiltAngleDeg.toFixed(1)}°, ny=${palmarNormal.y.toFixed(2)} > ${upwardGate.toFixed(2)})`;
    }

    const isInstantValid = !rejectionReason;
    const wasConfirmed = this.isConfirmedValid;

    // Temporal Hysteresis Filter:
    // 3 consecutive valid frames required to confirm a new summon.
    // 5 consecutive invalid frames required for transient noise/boundary fluctuations.
    // Deliberate gestures (fist, upside-down palm) trigger fast-path dismissal in 2 frames (or minReleaseFrames if smaller).
    if (isInstantValid) {
      this.validHoldFrames++;
      this.invalidFrames = 0;
      if (this.validHoldFrames >= this.minConfirmFrames) {
        this.isConfirmedValid = true;
      }
    } else {
      this.invalidFrames++;
      this.validHoldFrames = 0;

      const isDeliberateDismissal =
        maxCurl > 0.72 ||
        avgJointAngle > 55 ||
        palmarNormal.y >= 0.20 ||
        (isVerticalHand && vFinger.y <= -0.85 && (palmarNormal.z >= 0.50 || fullRatio >= 2.2));

      const requiredReleaseFrames = isDeliberateDismissal
        ? Math.min(2, this.minReleaseFrames)
        : this.minReleaseFrames;

      if (this.invalidFrames >= requiredReleaseFrames) {
        this.isConfirmedValid = false;
        if (wasConfirmed) {
          console.log(
            `[PalmPoseValidator:${handedness}] Flower dismissed after ${this.invalidFrames} frames. Reason: ${rejectionReason}`,
          );
        }
      }
    }

    // Pose confidence score [0, 1]
    const upwardQuality = Math.max(0, Math.min(1, (-palmarNormal.y - 0.18) / 0.70));
    const extensionQuality = Math.max(0, 1.0 - maxCurl);
    const confidence = isInstantValid ? Math.min(0.99, 0.75 + 0.15 * upwardQuality + 0.10 * extensionQuality) : 0;

    return {
      isValid: this.isConfirmedValid,
      confidence,
      palmarNormal,
      palmCenter,
      handSpan,
      pitchDeg,
      rollDeg,
      holdFrames: this.validHoldFrames,
      rejectionReason,
      diagnostics: {
        isUpward: isOrientationValid,
        isVertical: isVerticalHand,
        isPalmDown,
        isCurled: isCurledOrFist,
        isBackOfHand: isBackOfHandFacingCamera,
        isFingersAbove: isFingersPointingAboveCamera,
        ny: palmarNormal.y,
        nx: palmarNormal.x,
        nz: palmarNormal.z,
        vFingerY: vFinger.y,
        tiltFromUpDeg,
        maxTiltAngleDeg,
        maxCurl,
        avgAngle: avgJointAngle,
        holdFrames: this.validHoldFrames,
        confirmFrames: this.minConfirmFrames,
        upwardGate,
        wristX: wrist.x,
        wristY: wrist.y,
        knuckleMidX,
        knuckleMidY,
        palmX: palmCenter.x,
        palmY: palmCenter.y,
      },
    };
  }

  public reset(): void {
    this.validHoldFrames = 0;
    this.invalidFrames = 0;
    this.isConfirmedValid = false;
  }
}
