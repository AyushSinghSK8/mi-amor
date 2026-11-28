/**
 * poutGestureDetector.ts
 *
 * Biomechanical, scale-invariant, adaptive-baseline facial gesture detector for
 * deliberate lip-pursing / pouting (blowing a flying kiss).
 *
 * Key Guarantees:
 * - Adaptive Neutral Baseline: Establishes each caller's neutral mouth width,
 *   lip aspect ratio, and resting corner height rather than relying on one hardcoded threshold.
 * - Distance & Lighting Invariant: All facial distances normalize against the rigid
 *   outer inter-ocular span (landmarks 33 & 263) and face-local coordinate axes.
 * - Speech & Smile Rejection: Rejects wide smiles, upturned mouth corners, jaw-open
 *   talking/yawning, and brief <200ms syllable shapes ("oo"/"oh").
 * - Anti-Spam & Duplicate Protection: Enforces sustained hold duration (200ms),
 *   cooldown interval (1800ms), and release-before-retrigger latching.
 */

import {
  FaceBlendshapeScores,
  FaceHeadPose,
  FaceLandmarkPoint,
  HeadOrientation,
  MouthOrigin,
  NeutralFaceBaseline,
  PoutDetectionState,
  PoutFrameMetrics,
  PoutPhase,
} from "./types";

// Canonical MediaPipe FaceMesh landmark indices
export const FACE_LM = {
  NOSE_TIP: 1,
  NOSE_BRIDGE: 6,
  FOREHEAD_CENTER: 10,
  CHIN_BOTTOM: 152,
  RIGHT_EYE_OUTER: 33,
  RIGHT_EYE_INNER: 133,
  LEFT_EYE_INNER: 362,
  LEFT_EYE_OUTER: 263,
  MOUTH_RIGHT_CORNER: 61,
  MOUTH_LEFT_CORNER: 291,
  UPPER_LIP_OUTER_CENTER: 0,
  LOWER_LIP_OUTER_CENTER: 17,
  UPPER_LIP_INNER_CENTER: 13,
  LOWER_LIP_INNER_CENTER: 14,
} as const;

export interface PoutGestureDetectorConfig {
  /** Minimum sustained duration (ms) to trigger a kiss (rejects transient speech) */
  requiredHoldMs?: number;
  /** Minimum cooldown (ms) between consecutive triggered kisses */
  cooldownMs?: number;
  /** Minimum non-pout duration (ms) required to unlatch before next trigger */
  releaseConfirmMs?: number;
  /** Maximum transient flicker gap (ms) tolerated during active pout hold */
  candidateGraceMs?: number;
  /** Minimum neutral frames required before calibration completes */
  minBaselineSamples?: number;
  /** Minimum elapsed duration (ms) across calm calibration samples */
  minCalibrationDurationMs?: number;
  /** Sustained calm rest duration (ms) required before bounded off-baseline re-centering */
  baselineRecoveryDelayMs?: number;
  /** Required mouth width contraction ratio relative to neutral baseline (e.g. 0.81 = 19% narrower) */
  widthContractThreshold?: number;
  /** Required lip aspect ratio (H/W) gain relative to neutral baseline */
  aspectGainThreshold?: number;
  /** Max normalized inner lip aperture allowed for a closed/pursed pout */
  maxInnerApertureNorm?: number;
}

const DEFAULT_CONFIG: Required<PoutGestureDetectorConfig> = {
  requiredHoldMs: 200,
  cooldownMs: 1800,
  releaseConfirmMs: 160,
  candidateGraceMs: 110,
  minBaselineSamples: 8,
  minCalibrationDurationMs: 600,
  baselineRecoveryDelayMs: 800,
  widthContractThreshold: 0.81,
  aspectGainThreshold: 1.22,
  maxInnerApertureNorm: 0.11,
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isValidLandmark(pt: FaceLandmarkPoint | undefined): pt is FaceLandmarkPoint {
  return Boolean(
    pt &&
    typeof pt.x === "number" &&
    typeof pt.y === "number" &&
    Number.isFinite(pt.x) &&
    Number.isFinite(pt.y),
  );
}

export class PoutGestureDetector {
  private readonly cfg: Required<PoutGestureDetectorConfig>;

  private baseline: NeutralFaceBaseline | null = null;
  private orientationBaselines: Partial<Record<HeadOrientation, NeutralFaceBaseline>> = {};
  private orientationCalStarts: Partial<Record<HeadOrientation, number>> = {};
  private phase: PoutPhase = "CALIBRATING";
  private lastTimestampMs: number | null = null;
  private holdElapsedMs = 0;
  private graceElapsedMs = 0;
  private releaseElapsedMs = 0;
  private lastTriggerTimestampMs = -Infinity;
  private requiresRelease = false;
  private lastMouthCenter: MouthOrigin | null = null;
  private lastMetrics: PoutFrameMetrics | null = null;
  private calibrationStartMs: number | null = null;
  private recoveryCalmStartMs: number | null = null;
  private lastRecoveryWidthNorm: number | null = null;
  private pendingRecalibCount = 0;
  private lastYawProxy: number | null = null;
  private lastPitchProxy: number | null = null;
  private lastRollDeg: number | null = null;
  private calAcceptedSamples = 0;
  private calRejectedFrames = 0;
  private calResetCount = 0;
  private calLastRejectReason: string | null = null;
  private lastHeadPose: FaceHeadPose | null = null;
  private prevHoldElapsedMs = 0;

  constructor(config?: PoutGestureDetectorConfig) {
    this.cfg = {
      ...DEFAULT_CONFIG,
      ...config,
    };
  }

  private getComparisonBaseline(
    headOrientation: HeadOrientation,
    headYawProxy: number,
  ): NeutralFaceBaseline | null {
    if (!this.baseline?.isCalibrated) return null;

    const primaryOri = this.baseline.calibratedOrientation ?? "front";
    if (headOrientation === primaryOri) {
      const yawDiff = Math.abs(headYawProxy - (this.baseline.calibratedYawProxy ?? headYawProxy));
      return yawDiff <= 0.18 ? this.baseline : null;
    }

    const sideBaseline = this.orientationBaselines[headOrientation];
    if (sideBaseline?.isCalibrated) {
      const yawDiff = Math.abs(headYawProxy - (sideBaseline.calibratedYawProxy ?? headYawProxy));
      return yawDiff <= 0.18 ? sideBaseline : null;
    }

    return null;
  }

  private createBaselineSnapshot(
    metrics: PoutFrameMetrics,
    headOrientation: HeadOrientation,
    headYawProxy: number,
    headPitchProxy: number,
    calibrated = false,
  ): NeutralFaceBaseline {
    return {
      mouthWidthNorm: metrics.mouthWidthNorm,
      outerHeightNorm: metrics.outerHeightNorm,
      aspectRatio: metrics.aspectRatio,
      cornerLiftNorm: metrics.cornerLiftNorm,
      zProtrusionNorm: metrics.zProtrusionNorm,
      ...(metrics.blendshapePucker !== null ? { puckerBaseline: metrics.blendshapePucker } : {}),
      calibratedOrientation: headOrientation,
      calibratedYawProxy: headYawProxy,
      calibratedPitchProxy: headPitchProxy,
      ...(typeof metrics.headPosePitchDeg === "number"
        ? { calibratedPitchDeg: metrics.headPosePitchDeg }
        : {}),
      sampleCount: 1,
      isCalibrated: calibrated,
    };
  }

  /**
   * Computes scale-invariant mouth geometry & expression discrimination metrics
   * from face landmarks, optional MediaPipe blendshapes, and optional 3D rigid head pose.
   */
  public extractMetrics(
    landmarks: FaceLandmarkPoint[] | null | undefined,
    blendshapes?: FaceBlendshapeScores | null,
    headPose?: FaceHeadPose | null,
  ): PoutFrameMetrics | null {
    if (!landmarks || landmarks.length <= FACE_LM.MOUTH_LEFT_CORNER) {
      return null;
    }

    const rEye = landmarks[FACE_LM.RIGHT_EYE_OUTER];
    const lEye = landmarks[FACE_LM.LEFT_EYE_OUTER];
    const rCorner = landmarks[FACE_LM.MOUTH_RIGHT_CORNER];
    const lCorner = landmarks[FACE_LM.MOUTH_LEFT_CORNER];
    const uOuter = landmarks[FACE_LM.UPPER_LIP_OUTER_CENTER];
    const lOuter = landmarks[FACE_LM.LOWER_LIP_OUTER_CENTER];
    const uInner = landmarks[FACE_LM.UPPER_LIP_INNER_CENTER];
    const lInner = landmarks[FACE_LM.LOWER_LIP_INNER_CENTER];

    if (
      !isValidLandmark(rEye) ||
      !isValidLandmark(lEye) ||
      !isValidLandmark(rCorner) ||
      !isValidLandmark(lCorner) ||
      !isValidLandmark(uOuter) ||
      !isValidLandmark(lOuter) ||
      !isValidLandmark(uInner) ||
      !isValidLandmark(lInner)
    ) {
      return null;
    }

    // Rigid bony reference scale: 2D span preserves calibrated width ratios while 3D span stabilizes depth under yaw
    const eyeDx = lEye.x - rEye.x;
    const eyeDy = lEye.y - rEye.y;
    const eyeDz = (lEye.z ?? 0) - (rEye.z ?? 0);
    const faceScale = Math.hypot(eyeDx, eyeDy);
    const faceScale3D = Math.hypot(eyeDx, eyeDy, eyeDz);
    if (!Number.isFinite(faceScale) || faceScale < 0.04 || faceScale > 0.92) {
      return null;
    }

    const headRollDeg = (Math.atan2(eyeDy, eyeDx) * 180) / Math.PI;
    const ux = eyeDx / faceScale;
    const uy = eyeDy / faceScale;
    const eyeMidX = (rEye.x + lEye.x) * 0.5;
    const eyeMidY = (rEye.y + lEye.y) * 0.5;

    const rEyeInner = landmarks[FACE_LM.RIGHT_EYE_INNER];
    const lEyeInner = landmarks[FACE_LM.LEFT_EYE_INNER];
    let eyeAsym = 0;
    if (
      isValidLandmark(rEyeInner) &&
      isValidLandmark(lEyeInner) &&
      (rEyeInner.x !== lEyeInner.x || rEyeInner.y !== lEyeInner.y)
    ) {
      const rightEyeSpan = Math.hypot(rEyeInner.x - rEye.x, rEyeInner.y - rEye.y);
      const leftEyeSpan = Math.hypot(lEye.x - lEyeInner.x, lEye.y - lEyeInner.y);
      eyeAsym = (leftEyeSpan - rightEyeSpan) / Math.max(0.01, leftEyeSpan + rightEyeSpan);
    }
    const eyeYawZ = ((lEye.z ?? 0) - (rEye.z ?? 0)) / Math.max(0.04, faceScale3D);
    // Turning toward camera-right moves lEye deeper (+Z => eyeYawZ > 0) while foreshortening
    // leftEyeSpan (eyeAsym < 0). Negating eyeAsym aligns both yaw cues instead of canceling them.
    const eyeAsymYaw = -eyeAsym;
    let headYawProxy =
      Math.abs(eyeYawZ) >= 0.02 ? eyeYawZ * 1.05 + eyeAsymYaw * 0.90 : eyeAsymYaw * 1.8;

    const noseTip = landmarks[FACE_LM.NOSE_TIP];
    const noseBridge = landmarks[FACE_LM.NOSE_BRIDGE];
    const forehead = landmarks[FACE_LM.FOREHEAD_CENTER];
    const chin = landmarks[FACE_LM.CHIN_BOTTOM];
    const hasRigidNose =
      isValidLandmark(noseTip) &&
      isValidLandmark(noseBridge) &&
      Math.hypot(noseTip.x - noseBridge.x, noseTip.y - noseBridge.y) >= faceScale * 0.08;
    const hasRigidSkull =
      hasRigidNose &&
      isValidLandmark(forehead) &&
      isValidLandmark(chin) &&
      Math.hypot(chin.x - forehead.x, chin.y - forehead.y) >= faceScale * 0.65 &&
      Math.hypot(noseBridge.x - forehead.x, noseBridge.y - forehead.y) >= faceScale * 0.12;

    if (hasRigidNose) {
      const noseYawRaw =
        (((noseTip.x - eyeMidX) * ux + (noseTip.y - eyeMidY) * uy) / faceScale) * 1.45;
      if (Math.abs(noseYawRaw) >= 0.10) {
        const yawSign = Math.abs(headYawProxy) >= 0.03 ? Math.sign(headYawProxy) : Math.sign(noseYawRaw);
        headYawProxy = yawSign * Math.max(Math.abs(headYawProxy), Math.abs(noseYawRaw));
      }
    }

    const matrixYawDeg = headPose?.source === "matrix" ? headPose.yawDeg : null;
    const matrixPitchDeg = headPose?.source === "matrix" ? headPose.pitchDeg : null;
    if (matrixYawDeg !== null && Number.isFinite(matrixYawDeg)) {
      const matrixYawMag = Math.abs(Math.sin((matrixYawDeg * Math.PI) / 180) * 1.15);
      if (matrixYawMag > Math.abs(headYawProxy)) {
        const yawSign =
          Math.abs(headYawProxy) >= 0.03 ? Math.sign(headYawProxy) : matrixYawDeg >= 0 ? 1 : -1;
        headYawProxy = yawSign * matrixYawMag;
      }
    }

    const headOrientation: HeadOrientation =
      Math.abs(headYawProxy) <= 0.16
        ? "front"
        : headYawProxy > 0
          ? "right"
          : "left";

    // Face-local downward unit vector (perpendicular to eye line, invariant to head roll & mirror flip)
    let downX = -uy;
    let downY = ux;
    if (downY < 0) {
      downX = -downX;
      downY = -downY;
    }

    // Normalized lip dimensions
    const mouthWidthNorm = Math.hypot(lCorner.x - rCorner.x, lCorner.y - rCorner.y) / faceScale;
    const outerHeightNorm = Math.hypot(lOuter.x - uOuter.x, lOuter.y - uOuter.y) / faceScale;
    const innerApertureNorm = Math.hypot(lInner.x - uInner.x, lInner.y - uInner.y) / faceScale;
    const aspectRatio = outerHeightNorm / Math.max(0.05, mouthWidthNorm);

    // Mouth corners' elevation relative to lip center along face-up direction (-down)
    const midCornerX = (rCorner.x + lCorner.x) * 0.5;
    const midCornerY = (rCorner.y + lCorner.y) * 0.5;
    const midLipX = (uOuter.x + lOuter.x) * 0.5;
    const midLipY = (uOuter.y + lOuter.y) * 0.5;
    const cornerDropNorm =
      ((midCornerX - midLipX) * downX + (midCornerY - midLipY) * downY) / faceScale;
    const cornerLiftNorm = -cornerDropNorm;

    // 3D forward lip protrusion & pitch proxy (3D eye scale stays constant across yaw turns)
    const eyeMidZ = ((rEye.z ?? 0) + (lEye.z ?? 0)) * 0.5;
    const cornerZ = ((rCorner.z ?? 0) + (lCorner.z ?? 0)) * 0.5;
    const centerZ = ((uOuter.z ?? 0) + (lOuter.z ?? 0)) * 0.5;
    const zProtrusionNorm = (cornerZ - centerZ) / Math.max(0.04, faceScale3D);
    const has3DDepth = Math.abs(eyeDz) > 1e-4 || Math.abs(eyeMidZ - cornerZ) > 1e-4;
    let headPitchProxy = has3DDepth
      ? (eyeMidZ - cornerZ) / Math.max(0.04, faceScale3D)
      : 0;
    if (hasRigidSkull && has3DDepth) {
      const skullScale3D = Math.hypot(
        noseBridge.x - forehead.x,
        noseBridge.y - forehead.y,
        (noseBridge.z ?? 0) - (forehead.z ?? 0),
      );
      const skullPitch =
        ((forehead.z ?? 0) - (noseBridge.z ?? 0)) / Math.max(0.04, skullScale3D);
      headPitchProxy = headPitchProxy * 0.5 + skullPitch * 0.5;
    }

    // Optional MediaPipe ARKit-style blendshape corroboration
    const blendshapePucker =
      typeof blendshapes?.mouthPucker === "number" && Number.isFinite(blendshapes.mouthPucker)
        ? clamp(blendshapes.mouthPucker, 0, 1)
        : null;
    const blendshapeFunnel =
      typeof blendshapes?.mouthFunnel === "number" && Number.isFinite(blendshapes.mouthFunnel)
        ? clamp(blendshapes.mouthFunnel, 0, 1)
        : null;
    const blendshapeJawOpen =
      typeof blendshapes?.jawOpen === "number" && Number.isFinite(blendshapes.jawOpen)
        ? clamp(blendshapes.jawOpen, 0, 1)
        : null;
    const hasSmileBlendshape =
      typeof blendshapes?.mouthSmileLeft === "number" ||
      typeof blendshapes?.mouthSmileRight === "number";
    const blendshapeSmile = hasSmileBlendshape
      ? clamp(
          ((blendshapes?.mouthSmileLeft ?? 0) + (blendshapes?.mouthSmileRight ?? 0)) * 0.5,
          0,
          1,
        )
      : null;
    const hasStretchBlendshape =
      typeof blendshapes?.mouthStretchLeft === "number" ||
      typeof blendshapes?.mouthStretchRight === "number";
    const blendshapeStretch = hasStretchBlendshape
      ? clamp(
          ((blendshapes?.mouthStretchLeft ?? 0) + (blendshapes?.mouthStretchRight ?? 0)) * 0.5,
          0,
          1,
        )
      : null;

    const mouthCenter: MouthOrigin = {
      x: clamp((rCorner.x + lCorner.x + uOuter.x + lOuter.x) * 0.25, 0.02, 0.98),
      y: clamp((rCorner.y + lCorner.y + uOuter.y + lOuter.y) * 0.25, 0.02, 0.98),
    };

    // Never compare sideways facial geometry against an unsuitable front-facing (or mismatched) baseline
    const isCalibrated = Boolean(this.baseline?.isCalibrated);
    const matchedBaseline = this.getComparisonBaseline(headOrientation, headYawProxy);
    const hasOrientationMatchedBaseline = Boolean(matchedBaseline);
    const propRef = matchedBaseline ?? (!isCalibrated ? this.baseline : null);

    const refWidth = propRef?.mouthWidthNorm ?? (isCalibrated ? mouthWidthNorm : clamp(mouthWidthNorm, 0.36, 0.68));
    const refAspect = propRef?.aspectRatio ?? (isCalibrated ? aspectRatio : clamp(aspectRatio, 0.18, 0.45));
    const refCornerLift = propRef?.cornerLiftNorm ?? cornerLiftNorm;
    const refZProtrusion = propRef?.zProtrusionNorm ?? zProtrusionNorm;

    const widthContractionRatio = mouthWidthNorm / Math.max(0.05, refWidth);
    const aspectGainRatio = aspectRatio / Math.max(0.05, refAspect);
    const cornerLiftDelta = cornerLiftNorm - refCornerLift;
    const zProtrusionDelta =
      propRef?.zProtrusionNorm !== undefined
        ? zProtrusionNorm - refZProtrusion
        : isCalibrated
          ? 0
          : zProtrusionNorm;

    const puckerRefSource =
      matchedBaseline?.puckerBaseline !== undefined
        ? matchedBaseline
        : this.baseline?.puckerBaseline !== undefined
          ? this.baseline
          : null;
    const hasPuckerBaseline = puckerRefSource?.puckerBaseline !== undefined;
    const refPuckerBaseline = puckerRefSource?.puckerBaseline ?? 0;
    const puckerDelta = blendshapePucker !== null ? blendshapePucker - refPuckerBaseline : 0;

    const isTalkingOrOpen =
      innerApertureNorm >= this.cfg.maxInnerApertureNorm + 0.015 ||
      (blendshapeJawOpen !== null && blendshapeJawOpen >= 0.32);

    const isSmiling =
      (blendshapeSmile !== null && blendshapeSmile >= 0.32) ||
      (hasOrientationMatchedBaseline &&
        (widthContractionRatio >= 1.07 ||
          (cornerLiftDelta >= 0.028 && widthContractionRatio >= 0.92))) ||
      (!hasOrientationMatchedBaseline &&
        isCalibrated &&
        (mouthWidthNorm >= 0.65 ||
          ((blendshapeSmile === null || blendshapeSmile >= 0.12) && cornerLiftNorm >= 0.042)));

    // Funnel is only supportive once genuine lip-pucker engagement is already present
    const allowFunnelSupport =
      blendshapePucker !== null &&
      blendshapePucker >= 0.24 &&
      (!hasPuckerBaseline || puckerDelta >= 0.12);
    const effectivePucker =
      blendshapePucker !== null
        ? clamp(
            allowFunnelSupport && blendshapeFunnel !== null
              ? Math.max(
                  blendshapePucker,
                  Math.min(blendshapePucker + 0.08, blendshapePucker * 0.85 + blendshapeFunnel * 0.22),
                )
              : blendshapePucker,
            0,
            1,
          )
        : null;

    const yawDelta =
      this.lastYawProxy !== null ? Math.abs(headYawProxy - this.lastYawProxy) : 0;
    const pitchDeltaFrame =
      this.lastPitchProxy !== null ? Math.abs(headPitchProxy - this.lastPitchProxy) : 0;
    const rollDeltaFrame =
      this.lastRollDeg !== null ? Math.abs(headRollDeg - this.lastRollDeg) : 0;
    const isOrientationStable =
      yawDelta <= 0.085 && pitchDeltaFrame <= 0.065 && rollDeltaFrame <= 7;

    const primaryLandmarkPitchDelta =
      this.baseline?.calibratedPitchProxy !== undefined
        ? Math.abs(headPitchProxy - this.baseline.calibratedPitchProxy)
        : 0;
    const matchedLandmarkPitchDelta =
      matchedBaseline?.calibratedPitchProxy !== undefined
        ? Math.abs(headPitchProxy - matchedBaseline.calibratedPitchProxy)
        : 0;
    const landmarkPitchDelta = Math.max(primaryLandmarkPitchDelta, matchedLandmarkPitchDelta);
    const primaryMatrixPitchDelta =
      matrixPitchDeg !== null && this.baseline?.calibratedPitchDeg !== undefined
        ? Math.abs(matrixPitchDeg - this.baseline.calibratedPitchDeg)
        : 0;
    const matchedMatrixPitchDelta =
      matrixPitchDeg !== null && matchedBaseline?.calibratedPitchDeg !== undefined
        ? Math.abs(matrixPitchDeg - matchedBaseline.calibratedPitchDeg)
        : 0;
    const matrixPitchDelta = Math.max(primaryMatrixPitchDelta, matchedMatrixPitchDelta);
    const pitchDeltaFromBaseline =
      matrixPitchDeg !== null &&
      (this.baseline?.calibratedPitchDeg !== undefined ||
        matchedBaseline?.calibratedPitchDeg !== undefined)
        ? matrixPitchDelta
        : landmarkPitchDelta;
    const isPitchAligned =
      landmarkPitchDelta <= 0.075 &&
      matrixPitchDelta <= 9.5 &&
      (matrixPitchDeg === null || Math.abs(matrixPitchDeg) <= 22);

    // Continuous geometric + blendshape pout confidence without orientation/perspective leakage
    const useGeometricEvidence =
      hasOrientationMatchedBaseline && isOrientationStable && isPitchAligned;
    const widthScore = useGeometricEvidence
      ? clamp((0.95 - widthContractionRatio) / (0.95 - 0.72), 0, 1)
      : 0;
    const rawAspectScore = useGeometricEvidence
      ? clamp((aspectGainRatio - 1.08) / (1.45 - 1.08), 0, 1)
      : 0;
    const hasPoutCorroboration =
      (useGeometricEvidence && widthContractionRatio <= 0.94) ||
      (blendshapePucker !== null &&
        blendshapePucker >= 0.28 &&
        (!hasPuckerBaseline || puckerDelta >= 0.14)) ||
      (useGeometricEvidence && zProtrusionDelta >= 0.026);
    const aspectScore = hasPoutCorroboration ? rawAspectScore : rawAspectScore * 0.25;
    const apertureGate = innerApertureNorm <= this.cfg.maxInnerApertureNorm ? 1.0 : 0.0;
    const zBonus =
      useGeometricEvidence && zProtrusionDelta > 0.015
        ? clamp((zProtrusionDelta - 0.015) / 0.07, 0, 0.22)
        : 0;

    const relativePuckerScore =
      blendshapePucker !== null
        ? clamp(
            (blendshapePucker - Math.max(0.12, refPuckerBaseline + 0.06)) / 0.42,
            0,
            1,
          )
        : 0;

    let poutConfidence = (widthScore * 0.48 + aspectScore * 0.40 + zBonus) * apertureGate;
    if (effectivePucker !== null && blendshapePucker !== null) {
      if (useGeometricEvidence) {
        const weighted = poutConfidence * 0.55 + relativePuckerScore * 0.45;
        const hybridConfidence =
          blendshapePucker >= 0.30 &&
          (!hasPuckerBaseline || puckerDelta >= 0.14) &&
          widthContractionRatio <= 0.98
            ? 0.28 + effectivePucker * 0.56 + widthScore * 0.10 + aspectScore * 0.12
            : weighted;
        poutConfidence = Math.max(weighted, hybridConfidence) * apertureGate;
        if (blendshapePucker < 0.20 || (hasPuckerBaseline && puckerDelta < 0.10)) {
          poutConfidence *= 0.25;
        }
      } else {
        poutConfidence = (isPitchAligned ? relativePuckerScore * 0.65 : relativePuckerScore * 0.20) * apertureGate;
      }
    }

    const isStretchedMouth = blendshapeStretch !== null && blendshapeStretch >= 0.22;
    const baseEligible =
      isCalibrated &&
      isOrientationStable &&
      !isSmiling &&
      !isStretchedMouth &&
      !isTalkingOrOpen &&
      innerApertureNorm <= this.cfg.maxInnerApertureNorm;

    const hasBlendshapePuckerIncrease =
      blendshapePucker === null ||
      (blendshapePucker >= 0.20 && (!hasPuckerBaseline || puckerDelta >= 0.10));

    // 1. Classic strong geometric contraction + rounding (same orientation & pitch aligned)
    const meetsGeometricPout =
      baseEligible &&
      hasOrientationMatchedBaseline &&
      isPitchAligned &&
      widthContractionRatio <= this.cfg.widthContractThreshold &&
      aspectGainRatio >= this.cfg.aspectGainThreshold &&
      aspectRatio >= 0.36 &&
      cornerLiftDelta <= 0.022 &&
      (blendshapeSmile === null || blendshapeSmile < 0.22) &&
      hasBlendshapePuckerIncrease;

    // 2. Orientation-matched blendshape-assisted pout (strictly pitch-aligned & meaningful narrowing+rounding)
    const meetsHybridPout =
      baseEligible &&
      hasOrientationMatchedBaseline &&
      isPitchAligned &&
      effectivePucker !== null &&
      blendshapePucker !== null &&
      effectivePucker >= 0.38 &&
      blendshapePucker >= 0.34 &&
      (!hasPuckerBaseline || puckerDelta >= 0.18) &&
      widthContractionRatio <= 0.93 &&
      aspectGainRatio >= 1.10 &&
      aspectRatio >= 0.36 &&
      cornerLiftDelta <= 0.022 &&
      (blendshapeSmile === null || blendshapeSmile < 0.20);

    // 3. Front-facing lip-rounding & pucker pout (strictly centered front orientation, pitch-aligned & front baseline)
    const yawDiffFromFront =
      matchedBaseline?.calibratedYawProxy !== undefined
        ? Math.abs(headYawProxy - matchedBaseline.calibratedYawProxy)
        : Math.abs(headYawProxy);
    const meetsFrontPout =
      baseEligible &&
      headOrientation === "front" &&
      Math.abs(headYawProxy) <= 0.14 &&
      yawDiffFromFront <= 0.14 &&
      hasOrientationMatchedBaseline &&
      isPitchAligned &&
      matchedBaseline?.calibratedOrientation !== "left" &&
      matchedBaseline?.calibratedOrientation !== "right" &&
      widthContractionRatio <= 1.00 &&
      aspectGainRatio >= 1.24 &&
      aspectRatio >= 0.50 &&
      cornerLiftDelta <= 0.018 &&
      (blendshapeSmile === null || blendshapeSmile < 0.18) &&
      (blendshapeJawOpen === null || blendshapeJawOpen < 0.18) &&
      (blendshapePucker !== null
        ? blendshapePucker >= 0.32 && (!hasPuckerBaseline || puckerDelta >= 0.18)
        : zProtrusionDelta >= 0.032 && widthContractionRatio <= 0.91);

    // 4. 3D lip protrusion + contraction fallback (strictly orientation-matched & pitch-aligned)
    const meetsProtrusionPout =
      baseEligible &&
      hasOrientationMatchedBaseline &&
      isPitchAligned &&
      zProtrusionDelta >= 0.028 &&
      widthContractionRatio <= 0.92 &&
      aspectGainRatio >= 1.12 &&
      aspectRatio >= 0.35 &&
      cornerLiftDelta <= 0.02 &&
      (blendshapeSmile === null || blendshapeSmile < 0.20) &&
      (blendshapePucker === null ||
        (blendshapePucker >= 0.22 && (!hasPuckerBaseline || puckerDelta >= 0.12)));

    // 5. Cross-orientation intentional pout (turned head without orientation-matched baseline):
    //    Requires strong pucker surge above baseline, true lip rounding above front rest, and pitch alignment.
    const hasNeutralZeroSmileBs = blendshapeSmile !== null && blendshapeSmile < 0.12;
    const crossCornerOk = hasNeutralZeroSmileBs ? cornerLiftNorm <= 0.065 : cornerLiftNorm <= 0.036;
    const primaryWidthRef = this.baseline?.mouthWidthNorm ?? 0.55;
    const primaryAspectRef = this.baseline?.aspectRatio ?? 0.45;
    const aspectGainVsPrimary = aspectRatio / Math.max(0.05, primaryAspectRef);
    // Both mouthWidth and 2D eye faceScale foreshorten together under cos(yaw), so comparing
    // against 0.94 * primaryWidthRef captures real horizontal pursing without over-penalizing rotation.
    const crossWidthLimit = Math.min(0.58, primaryWidthRef * 0.94);
    const meetsCrossOrientationPout =
      baseEligible &&
      !hasOrientationMatchedBaseline &&
      isPitchAligned &&
      headOrientation !== "front" &&
      blendshapePucker !== null &&
      blendshapePucker >= 0.45 &&
      (!hasPuckerBaseline || puckerDelta >= 0.24) &&
      aspectRatio >= 0.68 &&
      aspectGainVsPrimary >= 1.25 &&
      mouthWidthNorm <= crossWidthLimit &&
      innerApertureNorm <= 0.08 &&
      crossCornerOk &&
      (blendshapeSmile === null || blendshapeSmile < 0.16) &&
      (blendshapeJawOpen === null || blendshapeJawOpen < 0.16);

    if (meetsFrontPout || meetsCrossOrientationPout) {
      poutConfidence = Math.max(
        poutConfidence,
        (0.54 + (effectivePucker ?? 0) * 0.35 + aspectScore * 0.12) * apertureGate,
      );
    }
    if (isSmiling || isStretchedMouth || isTalkingOrOpen || !isOrientationStable || !isPitchAligned) {
      poutConfidence = 0;
    }
    poutConfidence = clamp(poutConfidence, 0, 1);

    const isPoutCandidate =
      meetsGeometricPout ||
      meetsHybridPout ||
      meetsFrontPout ||
      meetsProtrusionPout ||
      meetsCrossOrientationPout;

    let poseRejectionReason: string | null = null;
    if (!isPoutCandidate) {
      if (!isCalibrated) poseRejectionReason = "not-calibrated";
      else if (!isOrientationStable) poseRejectionReason = "orientation-moving";
      else if (!isPitchAligned) poseRejectionReason = "pitch-misaligned";
      else if (isSmiling) poseRejectionReason = "smiling";
      else if (isStretchedMouth) poseRejectionReason = "mouth-stretched";
      else if (isTalkingOrOpen) poseRejectionReason = "talking-or-open";
      else if (innerApertureNorm > this.cfg.maxInnerApertureNorm) poseRejectionReason = "aperture-open";
      else poseRejectionReason = "no-path-met";
    }

    return {
      faceScale,
      mouthWidthNorm,
      outerHeightNorm,
      innerApertureNorm,
      aspectRatio,
      widthContractionRatio,
      aspectGainRatio,
      cornerLiftNorm,
      cornerLiftDelta,
      zProtrusionNorm,
      zProtrusionDelta,
      blendshapePucker,
      blendshapeFunnel,
      blendshapeSmile,
      blendshapeJawOpen,
      blendshapeStretch,
      poutConfidence,
      isPoutCandidate,
      isTalkingOrOpen,
      isSmiling,
      mouthCenter,
      headOrientation,
      headYawProxy,
      headPitchProxy,
      headRollDeg,
      headPoseYawDeg: matrixYawDeg,
      headPosePitchDeg: matrixPitchDeg,
      pathDiagnostics: {
        meetsGeometricPout,
        meetsHybridPout,
        meetsFrontPout,
        meetsProtrusionPout,
        meetsCrossOrientationPout,
        selectedBaselineOrientation: matchedBaseline?.calibratedOrientation ?? null,
        hasMatchingBaseline: hasOrientationMatchedBaseline,
        isOrientationStable,
        isPitchAligned,
        puckerDelta,
        pitchDeltaFromBaseline,
        calmRejectReason: this.calLastRejectReason,
        poseRejectionReason,
      },
    };
  }

  private applyEmaToTarget(
    target: NeutralFaceBaseline,
    metrics: PoutFrameMetrics,
    alpha: number,
  ): void {
    target.mouthWidthNorm += (metrics.mouthWidthNorm - target.mouthWidthNorm) * alpha;
    target.outerHeightNorm += (metrics.outerHeightNorm - target.outerHeightNorm) * alpha;
    target.aspectRatio =
      target.outerHeightNorm / Math.max(0.05, target.mouthWidthNorm);
    target.cornerLiftNorm += (metrics.cornerLiftNorm - target.cornerLiftNorm) * alpha;
    const prevZ = target.zProtrusionNorm ?? metrics.zProtrusionNorm;
    target.zProtrusionNorm = prevZ + (metrics.zProtrusionNorm - prevZ) * alpha;
    if (metrics.blendshapePucker !== null) {
      const prevPucker = target.puckerBaseline ?? metrics.blendshapePucker;
      target.puckerBaseline = prevPucker + (metrics.blendshapePucker - prevPucker) * alpha;
    }
    if (metrics.headYawProxy !== undefined) {
      const prevYaw = target.calibratedYawProxy ?? metrics.headYawProxy;
      const nextYaw = prevYaw + (metrics.headYawProxy - prevYaw) * alpha;
      target.calibratedYawProxy = nextYaw;
      target.calibratedOrientation =
        Math.abs(nextYaw) <= 0.16 ? "front" : nextYaw > 0 ? "right" : "left";
    }
    if (metrics.headPitchProxy !== undefined) {
      const prevPitch = target.calibratedPitchProxy ?? metrics.headPitchProxy;
      target.calibratedPitchProxy = prevPitch + (metrics.headPitchProxy - prevPitch) * alpha;
    }
    if (typeof metrics.headPosePitchDeg === "number") {
      const prevPitchDeg = target.calibratedPitchDeg ?? metrics.headPosePitchDeg;
      target.calibratedPitchDeg = prevPitchDeg + (metrics.headPosePitchDeg - prevPitchDeg) * alpha;
    }
    target.sampleCount += 1;
  }

  private applyBaselineEmaStep(metrics: PoutFrameMetrics, alpha: number): void {
    if (!this.baseline) return;
    this.applyEmaToTarget(this.baseline, metrics, alpha);
  }

  private getCalmRejectionReason(
    metrics: PoutFrameMetrics,
    blendshapes: FaceBlendshapeScores | null | undefined,
  ): string | null {
    const {
      mouthWidthNorm,
      innerApertureNorm,
      aspectRatio,
      cornerLiftNorm,
      widthContractionRatio,
      blendshapePucker,
      blendshapeFunnel,
      blendshapeSmile,
      blendshapeJawOpen,
      poutConfidence,
      isTalkingOrOpen,
      isSmiling,
      isPoutCandidate,
      headYawProxy = 0,
      headPitchProxy = 0,
      headRollDeg = 0,
    } = metrics;

    const hasPressBlendshape =
      typeof blendshapes?.mouthPressLeft === "number" ||
      typeof blendshapes?.mouthPressRight === "number";
    const blendshapePress = hasPressBlendshape
      ? clamp(
          ((blendshapes?.mouthPressLeft ?? 0) + (blendshapes?.mouthPressRight ?? 0)) * 0.5,
          0,
          1,
        )
      : null;

    const yawStep =
      this.lastYawProxy !== null ? Math.abs(headYawProxy - this.lastYawProxy) : 0;
    const pitchStep =
      this.lastPitchProxy !== null ? Math.abs(headPitchProxy - this.lastPitchProxy) : 0;
    const rollStep =
      this.lastRollDeg !== null ? Math.abs(headRollDeg - this.lastRollDeg) : 0;
    if (yawStep > 0.085 || pitchStep > 0.065 || rollStep > 7) {
      return "head-turning";
    }

    const hasBlendshapes =
      blendshapePucker !== null || blendshapeSmile !== null || blendshapeJawOpen !== null;

    const maxCalmAperture =
      hasBlendshapes &&
      (blendshapeJawOpen === null || blendshapeJawOpen < 0.12) &&
      (blendshapePucker === null || blendshapePucker < 0.22) &&
      (blendshapeFunnel === null || blendshapeFunnel === undefined || blendshapeFunnel < 0.18) &&
      (blendshapeSmile === null || blendshapeSmile < 0.15)
        ? 0.095
        : 0.075;

    if (
      isTalkingOrOpen ||
      innerApertureNorm > maxCalmAperture ||
      (blendshapeJawOpen !== null && blendshapeJawOpen >= 0.20)
    ) {
      return "open-mouth";
    }

    if (
      isSmiling ||
      (blendshapeSmile !== null && blendshapeSmile >= 0.20) ||
      (blendshapePress !== null && blendshapePress >= 0.28) ||
      (metrics.blendshapeStretch !== null &&
        metrics.blendshapeStretch !== undefined &&
        metrics.blendshapeStretch >= 0.22)
    ) {
      return "smile";
    }

    const hasNeutralZeroSmileBlendshape =
      blendshapeSmile !== null && blendshapeSmile < 0.12;
    const hasSmileCornerLift = hasNeutralZeroSmileBlendshape
      ? cornerLiftNorm > 0.065
      : cornerLiftNorm > 0.036 || (cornerLiftNorm > 0.020 && mouthWidthNorm >= 0.54);
    if (hasSmileCornerLift) {
      return "corner-lift";
    }

    if (mouthWidthNorm < 0.34) {
      return "width-narrow";
    }

    const maxCalmWidth =
      hasBlendshapes && (blendshapeSmile === null || blendshapeSmile < 0.15) ? 0.68 : 0.58;
    if (mouthWidthNorm > maxCalmWidth) {
      return "width-wide";
    }

    if (aspectRatio < 0.21) {
      return "aspect-low";
    }

    // Real webcams with blendshapes can exhibit higher outer-lip H/W ratios at rest when front-facing
    // or close to the camera; when blendshapes confirm zero pucker/open-mouth, allow up to 0.82
    // while keeping strict <= 0.48 bounds when blendshapes are absent or mouth corners pull narrow.
    const maxCalmAspect =
      hasBlendshapes &&
      (blendshapePucker === null || blendshapePucker < 0.25) &&
      (blendshapeJawOpen === null || blendshapeJawOpen < 0.18) &&
      mouthWidthNorm >= 0.40
        ? 0.82
        : 0.48;
    if (aspectRatio > maxCalmAspect) {
      return "aspect-high";
    }

    if (blendshapeFunnel !== null && blendshapeFunnel !== undefined && blendshapeFunnel >= 0.20) {
      return "funnel-blendshape";
    }

    const isAlreadyCalibrated = Boolean(this.baseline?.isCalibrated);
    if (blendshapePucker !== null) {
      const refPucker = this.baseline?.puckerBaseline ?? 0;
      const postCalRelativePucker =
        isAlreadyCalibrated &&
        widthContractionRatio < 0.94 &&
        blendshapePucker - refPucker >= 0.14;
      if (blendshapePucker >= 0.25 || postCalRelativePucker) {
        return "pucker-blendshape";
      }
    }

    if (
      isPoutCandidate ||
      (isAlreadyCalibrated &&
        poutConfidence >= (blendshapePucker === null ? 0.35 : 0.38))
    ) {
      return "pout-confidence";
    }

    return null;
  }

  /**
   * Updates the adaptive personal neutral baseline ONLY on calm, relaxed frames
   * so active talking, smiling, tight-lipped grins, or pouting never corrupt resting proportions.
   */
  private updateBaselineIfCalm(
    metrics: PoutFrameMetrics,
    blendshapes: FaceBlendshapeScores | null | undefined,
    timestampMs: number,
  ): void {
    const {
      mouthWidthNorm,
      outerHeightNorm,
      aspectRatio,
      cornerLiftNorm,
      zProtrusionNorm,
      zProtrusionDelta = 0,
      blendshapePucker,
      headOrientation = "front",
      headYawProxy = 0,
      headPitchProxy = 0,
    } = metrics;

    const rejectReason = this.getCalmRejectionReason(metrics, blendshapes);
    if (rejectReason) {
      if (!this.baseline?.isCalibrated) {
        this.calRejectedFrames += 1;
        this.calLastRejectReason = rejectReason;
      }
      this.recoveryCalmStartMs = null;
      this.lastRecoveryWidthNorm = null;
      return;
    }

    if (!this.baseline) {
      this.calibrationStartMs = timestampMs;
      this.pendingRecalibCount = 0;
      this.calAcceptedSamples += 1;
      const initialCalibrated =
        this.cfg.minBaselineSamples <= 1 && this.cfg.minCalibrationDurationMs <= 0;
      this.baseline = this.createBaselineSnapshot(
        metrics,
        headOrientation,
        headYawProxy,
        headPitchProxy,
        initialCalibrated,
      );
      if (initialCalibrated) {
        this.orientationBaselines[headOrientation] = { ...this.baseline };
      }
      return;
    }

    if (!this.baseline.isCalibrated) {
      const relWidthDiff =
        Math.abs(mouthWidthNorm - this.baseline.mouthWidthNorm) /
        Math.max(0.05, this.baseline.mouthWidthNorm);
      const relAspectDiff =
        Math.abs(aspectRatio - this.baseline.aspectRatio) /
        Math.max(0.05, this.baseline.aspectRatio);

      if (relWidthDiff > 0.18 || relAspectDiff > 0.38) {
        // Guard against throwing away accumulated progress on isolated outlier jitter once >= 3 samples exist;
        // re-anchor only if the initial seed is tiny (<= 2) or 3 consecutive calm frames show a real posture shift.
        if (this.baseline.sampleCount <= 2) {
          this.calibrationStartMs = timestampMs;
          this.pendingRecalibCount = 0;
          this.calResetCount += 1;
          this.calLastRejectReason = "seed-reanchor";
          this.calAcceptedSamples += 1;
          this.baseline = this.createBaselineSnapshot(
            metrics,
            headOrientation,
            headYawProxy,
            headPitchProxy,
            false,
          );
          return;
        }

        this.pendingRecalibCount += 1;
        if (this.pendingRecalibCount >= 3) {
          this.calibrationStartMs = timestampMs;
          this.pendingRecalibCount = 0;
          this.calResetCount += 1;
          this.calLastRejectReason = "posture-shift-reanchor";
          this.calAcceptedSamples += 1;
          this.baseline = this.createBaselineSnapshot(
            metrics,
            headOrientation,
            headYawProxy,
            headPitchProxy,
            false,
          );
        } else {
          this.calRejectedFrames += 1;
          this.calLastRejectReason = "outlier-skipped";
        }
        return;
      }

      this.pendingRecalibCount = 0;
      this.calAcceptedSamples += 1;
      const nextCount = this.baseline.sampleCount + 1;
      this.applyBaselineEmaStep(metrics, 1.0 / nextCount);

      const calibElapsedMs =
        this.calibrationStartMs !== null ? Math.max(0, timestampMs - this.calibrationStartMs) : 0;
      if (
        this.baseline.sampleCount >= this.cfg.minBaselineSamples &&
        calibElapsedMs >= this.cfg.minCalibrationDurationMs
      ) {
        this.baseline.isCalibrated = true;
        this.orientationBaselines[this.baseline.calibratedOrientation ?? headOrientation] = {
          ...this.baseline,
        };
      }
      return;
    }

    // Track secondary orientation baselines separately so turned postures never corrupt the primary baseline
    const primaryOri = this.baseline.calibratedOrientation ?? "front";
    if (headOrientation !== primaryOri) {
      this.recoveryCalmStartMs = null;
      this.lastRecoveryWidthNorm = null;
      this.updateSecondaryOrientationBaseline(metrics, headOrientation, headYawProxy, headPitchProxy, timestampMs);
      return;
    }

    // Protect a calibrated front-facing baseline from drifting due to temporary side/pitched orientations
    const yawDiffFromBaseline = Math.abs(headYawProxy - (this.baseline.calibratedYawProxy ?? headYawProxy));
    const pitchDiffFromBaseline =
      this.baseline.calibratedPitchProxy !== undefined
        ? Math.abs(headPitchProxy - this.baseline.calibratedPitchProxy)
        : 0;
    const isOrientationCompatibleWithCalmEma =
      headOrientation === primaryOri && yawDiffFromBaseline <= 0.15 && pitchDiffFromBaseline <= 0.075;

    // Post-calibration: handle small resting shifts vs sustained off-baseline re-centering
    const isWithinCalmBand =
      isOrientationCompatibleWithCalmEma &&
      metrics.widthContractionRatio >= 0.91 &&
      metrics.widthContractionRatio <= 1.09 &&
      metrics.aspectGainRatio <= 1.14 &&
      zProtrusionDelta <= 0.015 &&
      Math.abs(metrics.cornerLiftDelta) <= 0.03;

    if (!isWithinCalmBand) {
      // Do not interpret side-turned orientation alone as a neutral shift away from front-facing rest
      if (!isOrientationCompatibleWithCalmEma) {
        this.recoveryCalmStartMs = null;
        this.lastRecoveryWidthNorm = null;
        return;
      }

      const hasBlendshapeSmileFree =
        metrics.blendshapeSmile !== null && metrics.blendshapeSmile < 0.12;
      const maxRecoveryAspect = blendshapePucker !== null ? 0.80 : 0.46;
      const maxRecoveryWidth = hasBlendshapeSmileFree ? 0.66 : 0.58;
      const allowMildRestingPucker =
        blendshapePucker === null ||
        (metrics.widthContractionRatio >= 0.92
          ? blendshapePucker < 0.24
          : blendshapePucker < 0.14);

      // Only permit gradual bounded re-centering when unambiguously idle and neutrally proportioned
      const isNeutralRestBand =
        this.phase === "IDLE" &&
        !this.requiresRelease &&
        mouthWidthNorm >= 0.38 &&
        mouthWidthNorm <= maxRecoveryWidth &&
        aspectRatio >= 0.22 &&
        aspectRatio <= maxRecoveryAspect &&
        zProtrusionDelta <= 0.015 &&
        (hasBlendshapeSmileFree ? cornerLiftNorm <= 0.065 : cornerLiftNorm <= 0.032) &&
        allowMildRestingPucker;

      if (!isNeutralRestBand) {
        this.recoveryCalmStartMs = null;
        this.lastRecoveryWidthNorm = null;
        return;
      }

      if (
        this.lastRecoveryWidthNorm !== null &&
        Math.abs(mouthWidthNorm - this.lastRecoveryWidthNorm) > 0.04
      ) {
        this.recoveryCalmStartMs = timestampMs;
        this.lastRecoveryWidthNorm = mouthWidthNorm;
        return;
      }

      if (this.recoveryCalmStartMs === null) {
        this.recoveryCalmStartMs = timestampMs;
      }
      this.lastRecoveryWidthNorm = mouthWidthNorm;

      if (timestampMs - this.recoveryCalmStartMs < this.cfg.baselineRecoveryDelayMs) {
        return;
      }

      const recoveryAlpha = 0.08;
      const dW = clamp((mouthWidthNorm - this.baseline.mouthWidthNorm) * recoveryAlpha, -0.008, 0.008);
      const dH = clamp((outerHeightNorm - this.baseline.outerHeightNorm) * recoveryAlpha, -0.006, 0.006);
      const dL = clamp((cornerLiftNorm - this.baseline.cornerLiftNorm) * recoveryAlpha, -0.004, 0.004);

      this.baseline.mouthWidthNorm = clamp(this.baseline.mouthWidthNorm + dW, 0.38, 0.66);
      this.baseline.outerHeightNorm = clamp(this.baseline.outerHeightNorm + dH, 0.11, 0.42);
      this.baseline.aspectRatio =
        this.baseline.outerHeightNorm / Math.max(0.05, this.baseline.mouthWidthNorm);
      this.baseline.cornerLiftNorm += dL;
      const prevZ = this.baseline.zProtrusionNorm ?? zProtrusionNorm;
      this.baseline.zProtrusionNorm = prevZ + (zProtrusionNorm - prevZ) * recoveryAlpha;
      if (blendshapePucker !== null) {
        const prevPucker = this.baseline.puckerBaseline ?? blendshapePucker;
        this.baseline.puckerBaseline = prevPucker + (blendshapePucker - prevPucker) * recoveryAlpha;
      }
      if (headOrientation === "front") {
        const prevYaw = this.baseline.calibratedYawProxy ?? headYawProxy;
        const nextYaw = prevYaw + (headYawProxy - prevYaw) * recoveryAlpha;
        this.baseline.calibratedYawProxy = nextYaw;
        this.baseline.calibratedOrientation =
          Math.abs(nextYaw) <= 0.16 ? "front" : nextYaw > 0 ? "right" : "left";
      }
      this.baseline.sampleCount += 1;
      return;
    }

    this.recoveryCalmStartMs = null;
    this.lastRecoveryWidthNorm = null;
    this.applyBaselineEmaStep(metrics, 0.02);
  }

  private updateSecondaryOrientationBaseline(
    metrics: PoutFrameMetrics,
    headOrientation: HeadOrientation,
    headYawProxy: number,
    headPitchProxy: number,
    timestampMs: number,
  ): void {
    // Reject frames with elevated lip-pucker, high aspect, or sharp pose tilt so strained poses never anchor a baseline
    if (
      (metrics.blendshapePucker !== null && metrics.blendshapePucker >= 0.20) ||
      (this.baseline?.calibratedPitchProxy !== undefined &&
        Math.abs(headPitchProxy - this.baseline.calibratedPitchProxy) > 0.085) ||
      (this.baseline?.calibratedPitchDeg !== undefined &&
        typeof metrics.headPosePitchDeg === "number" &&
        Math.abs(metrics.headPosePitchDeg - this.baseline.calibratedPitchDeg) > 10)
    ) {
      return;
    }

    const existing = this.orientationBaselines[headOrientation];
    if (!existing) {
      this.orientationCalStarts[headOrientation] = timestampMs;
      this.orientationBaselines[headOrientation] = this.createBaselineSnapshot(
        metrics,
        headOrientation,
        headYawProxy,
        headPitchProxy,
        false,
      );
      return;
    }

    const yawDiff = Math.abs(headYawProxy - (existing.calibratedYawProxy ?? headYawProxy));
    const pitchDiff =
      existing.calibratedPitchProxy !== undefined
        ? Math.abs(headPitchProxy - existing.calibratedPitchProxy)
        : 0;
    const relWidthDiff =
      Math.abs(metrics.mouthWidthNorm - existing.mouthWidthNorm) /
      Math.max(0.05, existing.mouthWidthNorm);

    if (!existing.isCalibrated) {
      if (yawDiff > 0.16 || pitchDiff > 0.08 || relWidthDiff > 0.14) {
        this.orientationCalStarts[headOrientation] = timestampMs;
        this.orientationBaselines[headOrientation] = this.createBaselineSnapshot(
          metrics,
          headOrientation,
          headYawProxy,
          headPitchProxy,
          false,
        );
        return;
      }
      const nextCount = existing.sampleCount + 1;
      this.applyEmaToTarget(existing, metrics, 1.0 / nextCount);
      const startMs = this.orientationCalStarts[headOrientation] ?? timestampMs;
      if (existing.sampleCount >= 6 && timestampMs - startMs >= 450) {
        existing.isCalibrated = true;
      }
      return;
    }

    if (yawDiff <= 0.14 && pitchDiff <= 0.07 && relWidthDiff <= 0.10) {
      this.applyEmaToTarget(existing, metrics, 0.04);
    }
  }

  /**
   * Process one video/landmark frame at `timestampMs` (ms).
   * Returns complete gesture state including `justTriggered` and `mouthCenter`.
   */
  public update(
    landmarks: FaceLandmarkPoint[] | null | undefined,
    blendshapes: FaceBlendshapeScores | null | undefined,
    timestampMs: number,
    headPose?: FaceHeadPose | null,
  ): PoutDetectionState {
    this.prevHoldElapsedMs = this.holdElapsedMs;
    this.lastHeadPose = headPose ?? null;
    const rawDt =
      this.lastTimestampMs !== null ? Math.max(0, timestampMs - this.lastTimestampMs) : 0;
    const isLargeGap = this.lastTimestampMs !== null && rawDt > 450;
    const dt = isLargeGap ? 0 : Math.min(rawDt, 200);
    this.lastTimestampMs = timestampMs;

    if (isLargeGap) {
      // Tracking was interrupted/stalled -> prevent stale partial hold or gapped calibration timer skew
      this.holdElapsedMs = 0;
      this.graceElapsedMs = 0;
      this.recoveryCalmStartMs = null;
      this.lastRecoveryWidthNorm = null;
      if (this.baseline && !this.baseline.isCalibrated) {
        if (rawDt > 3000) {
          this.baseline = null;
          this.calibrationStartMs = null;
          this.pendingRecalibCount = 0;
          this.calResetCount += 1;
          this.calLastRejectReason = "large-gap";
        } else if (this.calibrationStartMs !== null) {
          // Shift calibration window forward across moderate pauses so partial samples survive without counting stall time
          this.calibrationStartMs += rawDt;
          this.pendingRecalibCount = 0;
        }
      }
    }

    const cooldownRemainingMs =
      this.lastTriggerTimestampMs === -Infinity
        ? 0
        : Math.max(0, this.cfg.cooldownMs - (timestampMs - this.lastTriggerTimestampMs));

    const metrics = this.extractMetrics(landmarks, blendshapes, this.lastHeadPose);

    if (!metrics) {
      const wasCandidate = this.phase === "CANDIDATE";
      // Face lost or invalid frame: tolerate transient drops inside candidateGraceMs
      this.graceElapsedMs += dt;
      const graceExpired = this.graceElapsedMs > this.cfg.candidateGraceMs || isLargeGap;
      if (graceExpired) {
        this.holdElapsedMs = 0;
        this.recoveryCalmStartMs = null;
        this.lastRecoveryWidthNorm = null;
        if (this.requiresRelease && cooldownRemainingMs === 0) {
          this.releaseElapsedMs += dt;
          if (this.releaseElapsedMs >= this.cfg.releaseConfirmMs) {
            this.requiresRelease = false;
            this.releaseElapsedMs = 0;
          }
        }
      }
      this.lastMetrics = null;
      const preserveCandidate =
        wasCandidate &&
        !graceExpired &&
        Boolean(this.baseline?.isCalibrated) &&
        !this.requiresRelease &&
        cooldownRemainingMs === 0;
      this.phase = !this.baseline?.isCalibrated
        ? "CALIBRATING"
        : this.requiresRelease || cooldownRemainingMs > 0
          ? "COOLDOWN_LATCHED"
          : preserveCandidate
            ? "CANDIDATE"
            : "IDLE";

      return this.buildState(false, cooldownRemainingMs);
    }

    this.lastMouthCenter = metrics.mouthCenter;
    this.lastMetrics = metrics;

    // Update neutral baseline only when face is calm & neutral
    if (this.holdElapsedMs === 0) {
      this.updateBaselineIfCalm(metrics, blendshapes, timestampMs);
    }
    if (metrics.headYawProxy !== undefined) {
      this.lastYawProxy = metrics.headYawProxy;
    }
    if (metrics.headPitchProxy !== undefined) {
      this.lastPitchProxy = metrics.headPitchProxy;
    }
    if (metrics.headRollDeg !== undefined) {
      this.lastRollDeg = metrics.headRollDeg;
    }

    // Re-evaluate metrics if baseline just calibrated on this frame
    if (!this.baseline?.isCalibrated) {
      this.phase = "CALIBRATING";
      this.holdElapsedMs = 0;
      return this.buildState(false, cooldownRemainingMs);
    }

    // Explicit speech (jaw open) or smiling resets pout dwell immediately
    if (metrics.isTalkingOrOpen || metrics.isSmiling) {
      this.holdElapsedMs = 0;
      this.graceElapsedMs = 0;
      this.recoveryCalmStartMs = null;
      this.lastRecoveryWidthNorm = null;
      if (this.requiresRelease) {
        this.releaseElapsedMs += dt;
        if (this.releaseElapsedMs >= this.cfg.releaseConfirmMs) {
          this.requiresRelease = false;
          this.releaseElapsedMs = 0;
        }
      }
      this.phase =
        cooldownRemainingMs > 0 || this.requiresRelease ? "COOLDOWN_LATCHED" : "IDLE";
      return this.buildState(false, cooldownRemainingMs);
    }

    // Handle post-trigger latch: user must relax out of pout before next trigger can arm
    if (this.requiresRelease) {
      this.holdElapsedMs = 0;
      if (!metrics.isPoutCandidate) {
        this.releaseElapsedMs += dt;
        if (this.releaseElapsedMs >= this.cfg.releaseConfirmMs) {
          this.requiresRelease = false;
          this.releaseElapsedMs = 0;
        }
      } else {
        this.releaseElapsedMs = 0;
      }

      if (this.requiresRelease || cooldownRemainingMs > 0) {
        this.phase = "COOLDOWN_LATCHED";
        return this.buildState(false, cooldownRemainingMs);
      }
    }

    // Cooldown gate (even if released early, cannot trigger until cooldown finishes)
    if (cooldownRemainingMs > 0) {
      this.holdElapsedMs = 0;
      this.phase = "COOLDOWN_LATCHED";
      return this.buildState(false, cooldownRemainingMs);
    }

    // Active pout accumulation (measure duration starting from first detected pout frame, not prior idle interval)
    if (metrics.isPoutCandidate) {
      this.graceElapsedMs = 0;
      if (this.phase === "CANDIDATE") {
        this.holdElapsedMs += dt;
      } else {
        this.holdElapsedMs = 0;
      }

      if (this.holdElapsedMs >= this.cfg.requiredHoldMs) {
        this.holdElapsedMs = this.cfg.requiredHoldMs;
        this.lastTriggerTimestampMs = timestampMs;
        this.requiresRelease = true;
        this.releaseElapsedMs = 0;
        this.phase = "TRIGGERED";
        return this.buildState(true, this.cfg.cooldownMs);
      }

      this.phase = "CANDIDATE";
      return this.buildState(false, 0);
    }

    // Non-pout closed neutral frame: apply tiny grace tolerance during active candidate hold
    if (this.holdElapsedMs > 0) {
      this.graceElapsedMs += dt;
      if (this.graceElapsedMs > this.cfg.candidateGraceMs) {
        this.holdElapsedMs = 0;
        this.graceElapsedMs = 0;
        this.phase = "IDLE";
      } else {
        this.phase = "CANDIDATE";
      }
    } else {
      this.phase = "IDLE";
    }

    return this.buildState(false, 0);
  }

  private buildState(
    justTriggered: boolean,
    cooldownRemainingMs: number,
  ): PoutDetectionState {
    return {
      phase: this.phase,
      holdElapsedMs: this.holdElapsedMs,
      requiredHoldMs: this.cfg.requiredHoldMs,
      holdProgress: clamp(this.holdElapsedMs / Math.max(1, this.cfg.requiredHoldMs), 0, 1),
      cooldownRemainingMs,
      justTriggered,
      isPouting:
        this.phase === "CANDIDATE" ||
        this.phase === "TRIGGERED" ||
        Boolean(this.lastMetrics?.isPoutCandidate),
      timerAdvanced: justTriggered || this.holdElapsedMs > this.prevHoldElapsedMs,
      mouthCenter: this.lastMouthCenter ? { ...this.lastMouthCenter } : null,
      metrics: this.lastMetrics ? { ...this.lastMetrics } : null,
      baseline: this.baseline ? { ...this.baseline } : null,
      calibrationDiagnostics: {
        acceptedSamples: this.calAcceptedSamples,
        rejectedFrames: this.calRejectedFrames,
        resetCount: this.calResetCount,
        lastRejectReason: this.calLastRejectReason,
      },
    };
  }

  /**
   * Clears an incomplete candidate hold (e.g. when camera frames stall) while
   * preserving calibrated baseline, cooldown, and release latch.
   */
  public cancelPendingHold(): void {
    this.holdElapsedMs = 0;
    this.graceElapsedMs = 0;
    if (this.phase === "CANDIDATE") {
      this.phase = !this.baseline?.isCalibrated
        ? "CALIBRATING"
        : this.requiresRelease
          ? "COOLDOWN_LATCHED"
          : "IDLE";
    }
  }

  /**
   * Resets gesture hold/cooldown/baseline state (e.g. camera switch, permission revoke, unmount).
   */
  public reset(preserveBaseline = false): void {
    if (!preserveBaseline) {
      this.baseline = null;
      this.orientationBaselines = {};
      this.orientationCalStarts = {};
      this.calibrationStartMs = null;
      this.pendingRecalibCount = 0;
      this.lastYawProxy = null;
      this.lastPitchProxy = null;
      this.lastRollDeg = null;
      this.calAcceptedSamples = 0;
      this.calRejectedFrames = 0;
      this.calResetCount = 0;
      this.calLastRejectReason = null;
    }
    this.phase = this.baseline?.isCalibrated ? "IDLE" : "CALIBRATING";
    this.lastTimestampMs = null;
    this.holdElapsedMs = 0;
    this.prevHoldElapsedMs = 0;
    this.graceElapsedMs = 0;
    this.releaseElapsedMs = 0;
    this.lastTriggerTimestampMs = -Infinity;
    this.requiresRelease = false;
    this.lastMouthCenter = null;
    this.lastMetrics = null;
    this.lastHeadPose = null;
    this.recoveryCalmStartMs = null;
    this.lastRecoveryWidthNorm = null;
  }

  public getBaseline(): NeutralFaceBaseline | null {
    return this.baseline ? { ...this.baseline } : null;
  }
}
