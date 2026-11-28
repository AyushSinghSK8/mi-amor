/**
 * types.ts
 *
 * Local facial landmark tracking and deliberate pout-to-kiss gesture types.
 * Keeps all facial landmark geometry strictly local to the device; only semantic
 * kiss trigger events and normalized mouth origin coordinates are transmitted.
 */

export type FaceTrackingStatus =
  | "idle"
  | "loading"
  | "waiting-camera"
  | "ready"
  | "tracking"
  | "unavailable"
  | "error";

export interface FaceLandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface FaceBlendshapeScores {
  mouthPucker?: number;
  mouthFunnel?: number;
  mouthSmileLeft?: number;
  mouthSmileRight?: number;
  jawOpen?: number;
  mouthClose?: number;
  mouthPressLeft?: number;
  mouthPressRight?: number;
  mouthStretchLeft?: number;
  mouthStretchRight?: number;
}

export interface FaceHeadPose {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  source: "matrix" | "landmarks";
}

export interface MouthOrigin {
  /** Normalized horizontal coordinate [0, 1] in raw unmirrored camera space */
  x: number;
  /** Normalized vertical coordinate [0, 1] in raw unmirrored camera space */
  y: number;
}

export type HeadOrientation = "front" | "left" | "right";

export interface NeutralFaceBaseline {
  mouthWidthNorm: number;
  outerHeightNorm: number;
  aspectRatio: number;
  cornerLiftNorm: number;
  zProtrusionNorm?: number;
  puckerBaseline?: number;
  calibratedOrientation?: HeadOrientation;
  calibratedYawProxy?: number;
  calibratedPitchProxy?: number;
  calibratedPitchDeg?: number;
  sampleCount: number;
  isCalibrated: boolean;
}

export interface PoutCalibrationDiagnostics {
  acceptedSamples: number;
  rejectedFrames: number;
  resetCount: number;
  lastRejectReason: string | null;
}

export interface PoutPathDiagnostics {
  meetsGeometricPout: boolean;
  meetsHybridPout: boolean;
  meetsFrontPout: boolean;
  meetsProtrusionPout: boolean;
  meetsCrossOrientationPout: boolean;
  selectedBaselineOrientation: HeadOrientation | null;
  hasMatchingBaseline: boolean;
  isOrientationStable: boolean;
  isPitchAligned: boolean;
  puckerDelta: number;
  pitchDeltaFromBaseline: number;
  calmRejectReason: string | null;
  poseRejectionReason: string | null;
}

export interface PoutFrameMetrics {
  faceScale: number;
  mouthWidthNorm: number;
  outerHeightNorm: number;
  innerApertureNorm: number;
  aspectRatio: number;
  widthContractionRatio: number;
  aspectGainRatio: number;
  cornerLiftNorm: number;
  cornerLiftDelta: number;
  zProtrusionNorm: number;
  zProtrusionDelta?: number;
  blendshapePucker: number | null;
  blendshapeFunnel?: number | null;
  blendshapeSmile: number | null;
  blendshapeJawOpen: number | null;
  blendshapeStretch?: number | null;
  poutConfidence: number;
  isPoutCandidate: boolean;
  isTalkingOrOpen: boolean;
  isSmiling: boolean;
  mouthCenter: MouthOrigin;
  headOrientation?: HeadOrientation;
  headYawProxy?: number;
  headPitchProxy?: number;
  headRollDeg?: number;
  headPoseYawDeg?: number | null;
  headPosePitchDeg?: number | null;
  pathDiagnostics?: PoutPathDiagnostics;
}

export type PoutPhase =
  | "IDLE"
  | "CALIBRATING"
  | "CANDIDATE"
  | "TRIGGERED"
  | "COOLDOWN_LATCHED";

export interface PoutDetectionState {
  phase: PoutPhase;
  holdElapsedMs: number;
  requiredHoldMs: number;
  holdProgress: number;
  cooldownRemainingMs: number;
  justTriggered: boolean;
  isPouting: boolean;
  timerAdvanced?: boolean;
  mouthCenter: MouthOrigin | null;
  metrics: PoutFrameMetrics | null;
  baseline: NeutralFaceBaseline | null;
  calibrationDiagnostics?: PoutCalibrationDiagnostics;
}

export interface FaceTrackingResult {
  landmarks: FaceLandmarkPoint[] | null;
  blendshapes: FaceBlendshapeScores | null;
  timestamp: number;
  poutState: PoutDetectionState;
  inferenceDurationMs?: number;
}
