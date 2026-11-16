/**
 * Hand Tracking Type Definitions for mi-amor
 * Operating strictly within the Video Call Room for MediaPipe hand tracking.
 */

export type HandTrackingStatus =
  | "loading"
  | "waiting-camera"
  | "ready"
  | "reacquiring"
  | "one-hand"
  | "two-hands"
  | "error";

export interface LandmarkPoint {
  x: number;
  y: number;
  z: number;
}

export type HandGesture = "NONE" | "OPEN_PALM" | "CLOSED_FIST";

export type GestureTriggerState = "READY" | "CONFIRMING" | "TRIGGERED" | "HOLDING" | "COOLDOWN";

export interface FingerDiagnosticMetric {
  curl: number;
  angleDeg: number;
  palmDist: number;
  span: number;
}

export interface GestureDiagnosticsInfo {
  summary: string;
  weightedFistScore: number;
  minFingerCurl: number;
  thumbScore: number;
  rejectionReason: string;
  palmOrientationScore?: number;
  fingerExtensionScore?: number;
  thumbContributionScore?: number;
  palmNormal?: { x: number; y: number; z: number };
  isFacingUpward?: boolean;
  palmRejectionReason?: string;
  rawHandedness?: "Left" | "Right";
  stabilizedHandedness?: "Left" | "Right";
  rawConfidence?: number;
  trackId?: number;
  trackState?: "new" | "continuing" | "reacquired";
  candidateGesture?: HandGesture;
  confirmedGesture?: HandGesture;
  middleForwardZ?: number;
  middleForwardY?: number;
  fingers: {
    index: FingerDiagnosticMetric;
    middle: FingerDiagnosticMetric;
    ring: FingerDiagnosticMetric;
    pinky: FingerDiagnosticMetric;
  };
}

export interface RecognizedGesture {
  name: HandGesture;
  confidence: number; // 0.0 - 1.0 raw classification confidence
  isConfirmed: boolean; // Held for minimum confirmation frames
  isTriggerEligible: boolean; // Ready to fire trigger (cooldown elapsed & not currently holding)
  justTriggered: boolean; // Fired exactly on this transition frame
  holdFrames: number; // Consecutive frames maintained
  statusMessage: string; // e.g. "READY", "CONFIRMING 2/3", "HOLDING", "COOLDOWN", "REACQUIRED"
  diagnostics?: string; // Concise diagnostic details
  diagnosticsInfo?: GestureDiagnosticsInfo; // Comprehensive diagnostic telemetry for webcam calibration
}

export interface DetectedHand {
  trackId?: number;
  trackState?: "new" | "continuing" | "reacquired";
  handedness: "Left" | "Right";
  confidence: number;
  rawHandedness?: "Left" | "Right";
  rawConfidence?: number;
  stabilizedHandedness?: "Left" | "Right";
  landmarks: LandmarkPoint[]; // 21 normalized landmarks [0, 1]
  worldLandmarks?: LandmarkPoint[]; // 3D metric landmarks in meters
  gesture?: RecognizedGesture;
}

export interface HandTrackingResult {
  hands: DetectedHand[];
  timestampMs: number;
  fps: number;
  inferenceDurationMs?: number;
  captureTimestampMs?: number;
  activeGesture?: HandGesture;
  isReacquiring?: boolean;
  trackingLossDurationMs?: number;
}

export type HandTrackingListener = (result: HandTrackingResult) => void;
