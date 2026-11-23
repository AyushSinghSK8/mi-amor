/**
 * Two-Hand Offering Gesture Detector
 *
 * Detects when both hands are brought together in an offering pose
 * to contribute a flower to the shared bouquet.
 *
 * Invariant Principles:
 * 1. Multi-Point Geometry: Evaluates both wrist-to-wrist and palm-to-palm
 *    distances across normalized 3D landmarks rather than wrist distance alone.
 * 2. Track ID Stability: Sorts and identifies hands deterministically by trackId
 *    or handedness, making detection invariant to MediaPipe array ordering.
 * 3. Hysteresis: Strict entry threshold (<= 0.20) and wider release threshold
 *    (>= 0.28) prevent boundary jitter and flickering.
 * 4. Temporal Confirmation: Requires sustained proximity across multiple consecutive frames.
 * 5. Discrete Trigger: Emits `justTriggered: true` for exactly one frame upon confirmation.
 * 6. Cooldown Protection: Blocks repeated triggers during a configurable cooldown window.
 * 7. Safe Tracking-Loss Reset: Safely resets confirmation counters if tracking is lost or interrupted.
 * 8. 3D Bouquet Anchor: Computes the midpoint between the two palms in normalized coordinates
 *    for anchoring the shared bouquet to the contributor's hands.
 */

import { HandTrackingResult, DetectedHand, LandmarkPoint } from "./types";

export type TwoHandGestureState =
  | "IDLE"
  | "APPROACHING"
  | "TRIGGERED"
  | "HOLDING"
  | "COOLDOWN";

export interface TwoHandDetectorConfig {
  /** Combined distance threshold to enter proximity (normalized coords, default 0.22) */
  entryThreshold?: number;
  /** Combined distance threshold to release proximity (normalized coords, default 0.30) */
  releaseThreshold?: number;
  /** Maximum allowable palm-to-palm distance on entry (default 0.25) */
  maxPalmDist?: number;
  /** Maximum allowable wrist-to-wrist distance on entry (default 0.28) */
  maxWristDist?: number;
  /** Minimum allowable palm separation to reject single-hand duplicate detections (default 0.032) */
  minPalmSeparation?: number;
  /** Minimum allowable wrist separation to reject single-hand duplicate detections (default 0.028) */
  minWristSeparation?: number;
  /** Maximum allowable vertical offset between palms (default 0.20) */
  maxVerticalOffset?: number;
  /** Maximum lateral normal X allowed before hand is classified as sideways (default 0.92) */
  maxLateralRoll?: number;
  /** Number of consecutive proximity frames required before triggering (default 3) */
  minHoldFrames?: number;
  /** Cooldown in milliseconds after triggering before another trigger is possible (default 2000) */
  cooldownMs?: number;
}

export interface TwoHandDistanceMetrics {
  wristDist: number;
  palmDist: number;
  combinedDist: number;
}

export interface TwoHandGestureStatus {
  state: TwoHandGestureState;
  isProximityDetected: boolean;
  isConfirmed: boolean;
  justTriggered: boolean;
  holdFrames: number;
  minHoldFrames: number;
  cooldownRemainingMs: number;
  isCooldownActive: boolean;
  distance: TwoHandDistanceMetrics | null;
  effectiveEntryThreshold: number;
  rejectionReason?: string;
  handIds: [string | number, string | number] | null;
  anchorPoint: LandmarkPoint | null;
}

function dist3D(p1: LandmarkPoint, p2: LandmarkPoint): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  const dz = (p1.z ?? 0) - (p2.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

function normalize3D(v: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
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

function computePalmarNormal(
  landmarks: LandmarkPoint[],
  handedness: "Left" | "Right"
): { x: number; y: number; z: number } {
  const wrist = landmarks[0] || { x: 0, y: 0, z: 0 };
  const indexMcp = landmarks[5] || wrist;
  const middleMcp = landmarks[9] || wrist;
  const pinkyMcp = landmarks[17] || wrist;

  const vFwd = {
    x: middleMcp.x - wrist.x,
    y: middleMcp.y - wrist.y,
    z: (middleMcp.z ?? 0) - (wrist.z ?? 0),
  };

  const vAcross =
    handedness === "Left"
      ? {
          x: pinkyMcp.x - indexMcp.x,
          y: pinkyMcp.y - indexMcp.y,
          z: (pinkyMcp.z ?? 0) - (indexMcp.z ?? 0),
        }
      : {
          x: indexMcp.x - pinkyMcp.x,
          y: indexMcp.y - pinkyMcp.y,
          z: (indexMcp.z ?? 0) - (pinkyMcp.z ?? 0),
        };

  return normalize3D(crossProduct(vAcross, vFwd));
}

function computePalmCenter(landmarks: LandmarkPoint[]): LandmarkPoint {
  // Landmarks: 0: Wrist, 5: Index MCP, 9: Middle MCP, 17: Pinky MCP
  const p0 = landmarks[0] || { x: 0, y: 0, z: 0 };
  const p5 = landmarks[5] || p0;
  const p9 = landmarks[9] || p0;
  const p17 = landmarks[17] || p0;

  return {
    x: (p0.x + p5.x + p9.x + p17.x) / 4,
    y: (p0.y + p5.y + p9.y + p17.y) / 4,
    z: ((p0.z ?? 0) + (p5.z ?? 0) + (p9.z ?? 0) + (p17.z ?? 0)) / 4,
  };
}

function getHandSortKey(h: DetectedHand): string {
  if (h.trackId !== undefined) {
    return `track_${String(h.trackId).padStart(6, "0")}`;
  }
  if (h.stabilizedHandedness) {
    return `stab_${h.stabilizedHandedness}`;
  }
  if (h.handedness) {
    return `hand_${h.handedness}`;
  }
  return "unknown";
}

export class TwoHandGestureDetector {
  private readonly config: Required<TwoHandDetectorConfig>;
  private holdFrames = 0;
  private consecutiveDropFrames = 0;
  private approachDropFrames = 0;
  private wasInProximity = false;
  private hasTriggeredForCurrentProximity = false;
  private lastTriggerTimestamp = 0;
  private activeHandIds: [string | number, string | number] | null = null;

  constructor(config?: TwoHandDetectorConfig) {
    this.config = {
      entryThreshold: config?.entryThreshold ?? 0.220,
      releaseThreshold: config?.releaseThreshold ?? 0.300,
      maxPalmDist: config?.maxPalmDist ?? 0.250,
      maxWristDist: config?.maxWristDist ?? 0.280,
      minPalmSeparation: config?.minPalmSeparation ?? 0.032,
      minWristSeparation: config?.minWristSeparation ?? 0.028,
      maxVerticalOffset: config?.maxVerticalOffset ?? 0.200,
      maxLateralRoll: config?.maxLateralRoll ?? 0.920,
      minHoldFrames: config?.minHoldFrames ?? 3,
      cooldownMs: config?.cooldownMs ?? 2000,
    };
  }

  private rejectGesture(
    inCooldown: boolean,
    cooldownRemainingMs: number,
    effectiveEntry: number,
    distanceMetrics: TwoHandDistanceMetrics | null,
    reason: string
  ): TwoHandGestureStatus {
    this.holdFrames = 0;
    this.wasInProximity = false;
    this.hasTriggeredForCurrentProximity = false;

    return {
      state: inCooldown ? "COOLDOWN" : "IDLE",
      isProximityDetected: false,
      isConfirmed: false,
      justTriggered: false,
      holdFrames: 0,
      minHoldFrames: this.config.minHoldFrames,
      cooldownRemainingMs,
      isCooldownActive: inCooldown,
      distance: distanceMetrics,
      effectiveEntryThreshold: effectiveEntry,
      rejectionReason: reason,
      handIds: this.activeHandIds,
      anchorPoint: null,
    };
  }

  /**
   * Processes a hand tracking result frame and determines two-hand offering gesture status.
   */
  public process(
    result: HandTrackingResult | { hands: DetectedHand[]; timestampMs?: number }
  ): TwoHandGestureStatus {
    const timestampMs =
      result.timestampMs && result.timestampMs > 0
        ? result.timestampMs
        : typeof performance !== "undefined"
          ? performance.now()
          : Date.now();

    const inCooldown =
      this.lastTriggerTimestamp > 0 &&
      timestampMs - this.lastTriggerTimestamp < this.config.cooldownMs;
    const cooldownRemainingMs = inCooldown
      ? Math.max(0, this.config.cooldownMs - (timestampMs - this.lastTriggerTimestamp))
      : 0;

    // Check if at least 2 hands are detected
    if (!result.hands || result.hands.length < 2) {
      // Allow brief tracking dropout grace period (up to 3 frames ~100ms) when hands cup or occlude
      if (this.wasInProximity && this.consecutiveDropFrames < 3) {
        this.consecutiveDropFrames++;
        return {
          state: this.holdFrames >= this.config.minHoldFrames ? "HOLDING" : (inCooldown ? "COOLDOWN" : "APPROACHING"),
          isProximityDetected: true,
          isConfirmed: this.holdFrames >= this.config.minHoldFrames,
          justTriggered: false,
          holdFrames: this.holdFrames,
          minHoldFrames: this.config.minHoldFrames,
          cooldownRemainingMs,
          isCooldownActive: inCooldown,
          distance: null,
          effectiveEntryThreshold: this.config.entryThreshold,
          rejectionReason: "momentary tracking dropout grace",
          handIds: this.activeHandIds,
          anchorPoint: null,
        };
      }

      // Proximity broken or confirmed lost: safe reset
      this.holdFrames = 0;
      this.consecutiveDropFrames = 0;
      this.wasInProximity = false;
      this.hasTriggeredForCurrentProximity = false;
      this.activeHandIds = null;

      return {
        state: inCooldown ? "COOLDOWN" : "IDLE",
        isProximityDetected: false,
        isConfirmed: false,
        justTriggered: false,
        holdFrames: 0,
        minHoldFrames: this.config.minHoldFrames,
        cooldownRemainingMs,
        isCooldownActive: inCooldown,
        distance: null,
        effectiveEntryThreshold: this.config.entryThreshold,
        rejectionReason: !result.hands || result.hands.length === 0 ? "no hands detected" : "only 1 hand detected",
        handIds: null,
        anchorPoint: null,
      };
    }

    this.consecutiveDropFrames = 0;

    // Select top 2 hands and sort deterministically to eliminate array order dependency
    const candidates = result.hands.slice(0, 2);
    candidates.sort((a, b) => getHandSortKey(a).localeCompare(getHandSortKey(b)));
    const [handA, handB] = candidates;

    // Verify landmarks completeness
    if (!handA.landmarks || handA.landmarks.length < 21 || !handB.landmarks || handB.landmarks.length < 21) {
      this.holdFrames = 0;
      this.wasInProximity = false;
      this.hasTriggeredForCurrentProximity = false;
      this.activeHandIds = null;

      return {
        state: inCooldown ? "COOLDOWN" : "IDLE",
        isProximityDetected: false,
        isConfirmed: false,
        justTriggered: false,
        holdFrames: 0,
        minHoldFrames: this.config.minHoldFrames,
        cooldownRemainingMs,
        isCooldownActive: inCooldown,
        distance: null,
        effectiveEntryThreshold: this.config.entryThreshold,
        rejectionReason: "incomplete hand landmarks",
        handIds: null,
        anchorPoint: null,
      };
    }

    const handAId = handA.trackId !== undefined ? handA.trackId : handA.handedness;
    const handBId = handB.trackId !== undefined ? handB.trackId : handB.handedness;
    this.activeHandIds = [handAId, handBId];

    // Compute wrist and palm reference points
    const wristA = handA.landmarks[0];
    const wristB = handB.landmarks[0];
    const palmA = computePalmCenter(handA.landmarks);
    const palmB = computePalmCenter(handB.landmarks);

    // Scale adaptation based on user camera distance / hand size
    const spanA = dist3D(wristA, handA.landmarks[9]);
    const spanB = dist3D(wristB, handB.landmarks[9]);
    const avgSpan = Math.max(0.08, (spanA + spanB) / 2);
    // Relative scale factor around standard hand span (~0.20)
    const scaleFactor = Math.max(0.90, Math.min(1.45, avgSpan / 0.20));

    const effectiveEntry = this.config.entryThreshold * scaleFactor;
    const effectiveRelease = this.config.releaseThreshold * scaleFactor;
    const effectiveMaxPalm = this.config.maxPalmDist * scaleFactor;
    const effectiveMaxWrist = this.config.maxWristDist * scaleFactor;

    // Multi-point geometric distance evaluation
    // Palms are primary offering contact point (60% weight); wrists naturally angle in cupped poses (40% weight)
    const wristDist = dist3D(wristA, wristB);
    const palmDist = dist3D(palmA, palmB);
    const combinedDist = 0.60 * palmDist + 0.40 * wristDist;

    const distanceMetrics: TwoHandDistanceMetrics = {
      wristDist,
      palmDist,
      combinedDist,
    };

    // 1. Minimum physical separation to reject single-hand duplicate detections
    const thumbA = handA.landmarks[4] || wristA;
    const thumbB = handB.landmarks[4] || wristB;
    const thumbDist = dist3D(thumbA, thumbB);
    const indexA = handA.landmarks[8] || wristA;
    const indexB = handB.landmarks[8] || wristB;
    const indexDist = dist3D(indexA, indexB);

    const isSingleHandDuplicate =
      palmDist < this.config.minPalmSeparation ||
      wristDist < this.config.minWristSeparation ||
      (thumbDist < 0.035 && indexDist < 0.035 && palmDist < 0.040);

    if (isSingleHandDuplicate) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        `single hand duplicate detection (palmDist: ${palmDist.toFixed(3)}, wristDist: ${wristDist.toFixed(3)})`
      );
    }

    // 2. Handedness & Cupped Pair Validation
    // A genuine two-hand offering gesture requires opposing hands cupped together.
    // If MediaPipe labels both as 'Right' or both as 'Left' (frequent swap during cupping),
    // we evaluate both reported and spatial handedness.
    const handednessA = handA.stabilizedHandedness || handA.handedness;
    const handednessB = handB.stabilizedHandedness || handB.handedness;

    let effHandednessA: "Left" | "Right" = handednessA === "Left" ? "Left" : "Right";
    let effHandednessB: "Left" | "Right" = handednessB === "Left" ? "Left" : "Right";
    if (handednessA && handednessB && handednessA === handednessB) {
      effHandednessA = palmA.x <= palmB.x ? "Left" : "Right";
      effHandednessB = palmA.x <= palmB.x ? "Right" : "Left";
    }

    // Anatomical invariant for palms facing upward towards ceiling/camera:
    // Left hand index knuckle (5) is inside (towards right, x >= pinky.x - 0.02)
    // Right hand index knuckle (5) is inside (towards left, x <= pinky.x + 0.02)
    const leftHand = palmA.x <= palmB.x ? handA : handB;
    const rightHand = palmA.x <= palmB.x ? handB : handA;
    const leftIndex = leftHand.landmarks[5] || leftHand.landmarks[0];
    const leftPinky = leftHand.landmarks[17] || leftHand.landmarks[0];
    const rightIndex = rightHand.landmarks[5] || rightHand.landmarks[0];
    const rightPinky = rightHand.landmarks[17] || rightHand.landmarks[0];

    const isCeilingFacing =
      leftIndex.x >= leftPinky.x - 0.02 &&
      rightIndex.x <= rightPinky.x + 0.02;

    // Check if hands form an opposing inward cup (normals tilted towards each other)
    const normA_orig = computePalmarNormal(handA.landmarks, handednessA === "Left" ? "Left" : "Right");
    const normB_orig = computePalmarNormal(handB.landmarks, handednessB === "Left" ? "Left" : "Right");
    const normA_spatial = computePalmarNormal(handA.landmarks, effHandednessA);
    const normB_spatial = computePalmarNormal(handB.landmarks, effHandednessB);

    const isOpposingOrig =
      (normA_orig.x * normB_orig.x) < -0.05 ||
      (Math.abs(palmA.x - palmB.x) > 0.03 && normA_orig.x !== 0 && normB_orig.x !== 0 && (normA_orig.x * normB_orig.x) <= 0);
    const isOpposingSpatial =
      (normA_spatial.x * normB_spatial.x) < -0.05 ||
      (Math.abs(palmA.x - palmB.x) > 0.03 && normA_spatial.x !== 0 && normB_spatial.x !== 0 && (normA_spatial.x * normB_spatial.x) <= 0);

    const isOpposingCup = isOpposingOrig || isOpposingSpatial;

    // Reject same-handedness detections unless they form an opposing cup or ceiling-facing pair
    if (handednessA && handednessB && handednessA === handednessB && !isOpposingCup && !isCeilingFacing) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        `same handedness detected (${handednessA} + ${handednessB})`
      );
    }

    // 3. Directional & Vertical Symmetry Validation
    // Both hands must point generally forward/upward (middleMcp above or level with wrist, not pointing down)
    const vFwdAy = handA.landmarks[9].y - wristA.y;
    const vFwdBy = handB.landmarks[9].y - wristB.y;
    const vFwdAz = (handA.landmarks[9].z ?? 0) - (wristA.z ?? 0);
    const vFwdBz = (handB.landmarks[9].z ?? 0) - (wristB.z ?? 0);

    // Allow natural perspective foreshortening when palms are facing ceiling or projecting forward towards camera
    const isProjectingForward = vFwdAz < -0.03 && vFwdBz < -0.03;
    const isCeilingOffering = isCeilingFacing && (normA_spatial.y <= 0.15 || normA_orig.y <= 0.15);
    const maxFwdY = isCeilingOffering || isProjectingForward ? 0.22 : 0.08;

    if (vFwdAy > maxFwdY || vFwdBy > maxFwdY) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        "hands pointing downward"
      );
    }

    // Vertical symmetry: hands must be held at approximately the same height
    const verticalOffset = Math.abs(palmA.y - palmB.y);
    if (verticalOffset > this.config.maxVerticalOffset) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        `asymmetric hand height (offset: ${verticalOffset.toFixed(2)})`
      );
    }

    // 4. Palmar Surface Orientation Validation
    // Select best normal candidate between original and spatial handedness
    let normalA = normA_spatial.y <= normA_orig.y ? normA_spatial : normA_orig;
    let normalB = normB_spatial.y <= normB_orig.y ? normB_spatial : normB_orig;

    // If a normal is pointing backwards/downward due to MediaPipe handedness swap, test opposite chirality
    if (normalA.y > 0.25 && (normalA.z > 0.15 || Math.abs(normalA.x) < 0.3 || isCeilingFacing)) {
      const altA = computePalmarNormal(handA.landmarks, effHandednessA === "Left" ? "Right" : "Left");
      if (altA.y <= 0.25 || altA.y < normalA.y) {
        normalA = altA;
      }
    }
    if (normalB.y > 0.25 && (normalB.z > 0.15 || Math.abs(normalB.x) < 0.3 || isCeilingFacing)) {
      const altB = computePalmarNormal(handB.landmarks, effHandednessB === "Left" ? "Right" : "Left");
      if (altB.y <= 0.25 || altB.y < normalB.y) {
        normalB = altB;
      }
    }

    // Reject palms facing downward towards desk/lap (normal.y > 0.28)
    if (normalA.y > 0.28 || normalB.y > 0.28) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        "palm facing downward"
      );
    }

    // In legitimate cupped hands, palms angle inward at 45°-60° towards each other (opposing X components)
    const opposingCup = isOpposingCup || (normalA.x * normalB.x) < 0;

    // Reject hands turned sideways toward camera (knife-edge karate chop without an opposing cupped partner)
    const isSidewaysA = Math.abs(normalA.x) >= this.config.maxLateralRoll && normalA.y > -0.15 && !opposingCup && !isCeilingFacing;
    const isSidewaysB = Math.abs(normalB.x) >= this.config.maxLateralRoll && normalB.y > -0.15 && !opposingCup && !isCeilingFacing;
    if (isSidewaysA || isSidewaysB) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        "hand turned sideways toward camera"
      );
    }

    // Presentation Arc check: palms must face generally upward towards ceiling (ny <= 0.20) or towards camera (nz <= 0.15 or opposing cup)
    const isOrientedA = normalA.y <= 0.20 || normalA.z <= 0.15 || opposingCup || isCeilingFacing;
    const isOrientedB = normalB.y <= 0.20 || normalB.z <= 0.15 || opposingCup || isCeilingFacing;
    if (!isOrientedA || !isOrientedB) {
      return this.rejectGesture(
        inCooldown,
        cooldownRemainingMs,
        effectiveEntry,
        distanceMetrics,
        "palms not in upward/presenting offering orientation"
      );
    }

    // Calculate normalized 3D midpoint between the two palms for bouquet anchoring
    const anchorPoint: LandmarkPoint = {
      x: (palmA.x + palmB.x) / 2,
      y: (palmA.y + palmB.y) / 2,
      z: ((palmA.z ?? 0) + (palmB.z ?? 0)) / 2,
    };

    // Evaluate proximity with hysteresis
    let isCurrentlyInProximity: boolean;
    if (this.wasInProximity) {
      // Must separate beyond releaseThreshold to exit proximity
      isCurrentlyInProximity =
        combinedDist < effectiveRelease &&
        palmDist < (effectiveRelease + 0.04) &&
        wristDist < (effectiveRelease + 0.08);
    } else {
      // Must fall within entryThreshold to enter proximity
      isCurrentlyInProximity =
        combinedDist <= effectiveEntry &&
        palmDist <= effectiveMaxPalm &&
        wristDist <= effectiveMaxWrist;
    }

    let justTriggered = false;
    let state: TwoHandGestureState;

    if (isCurrentlyInProximity) {
      this.wasInProximity = true;
      this.approachDropFrames = 0;
      this.holdFrames++;

      const isConfirmed = this.holdFrames >= this.config.minHoldFrames;

      if (isConfirmed) {
        if (!inCooldown && !this.hasTriggeredForCurrentProximity) {
          // Discrete trigger fired for exactly one frame!
          justTriggered = true;
          this.hasTriggeredForCurrentProximity = true;
          this.lastTriggerTimestamp = timestampMs;
          state = "TRIGGERED";
        } else if (this.hasTriggeredForCurrentProximity) {
          state = "HOLDING";
        } else if (inCooldown) {
          state = "COOLDOWN";
        } else {
          state = "HOLDING";
        }
      } else {
        state = inCooldown ? "COOLDOWN" : "APPROACHING";
      }

      let rejectionReason = "confirmed offering";
      if (inCooldown) {
        rejectionReason = `cooldown active (${(cooldownRemainingMs / 1000).toFixed(1)}s)`;
      } else if (!isConfirmed) {
        rejectionReason = `approaching (${this.holdFrames}/${this.config.minHoldFrames}f)`;
      }

      return {
        state,
        isProximityDetected: true,
        isConfirmed,
        justTriggered,
        holdFrames: this.holdFrames,
        minHoldFrames: this.config.minHoldFrames,
        cooldownRemainingMs: inCooldown
          ? Math.max(0, this.config.cooldownMs - (timestampMs - this.lastTriggerTimestamp))
          : 0,
        isCooldownActive: inCooldown,
        distance: distanceMetrics,
        effectiveEntryThreshold: effectiveEntry,
        rejectionReason,
        handIds: this.activeHandIds,
        anchorPoint,
      };
    } else {
      // Allow momentary single-frame distance dip during approaching ONLY if hands remain nearby (jitter, not full separation)
      const isNearbyJitter = combinedDist <= effectiveRelease * 1.35 && palmDist <= (effectiveRelease + 0.12);
      if (this.wasInProximity && this.holdFrames > 0 && this.approachDropFrames < 1 && isNearbyJitter) {
        this.approachDropFrames++;
        return {
          state: inCooldown ? "COOLDOWN" : "APPROACHING",
          isProximityDetected: true,
          isConfirmed: false,
          justTriggered: false,
          holdFrames: this.holdFrames,
          minHoldFrames: this.config.minHoldFrames,
          cooldownRemainingMs,
          isCooldownActive: inCooldown,
          distance: distanceMetrics,
          effectiveEntryThreshold: effectiveEntry,
          rejectionReason: `momentary approach jitter grace (${this.holdFrames}/${this.config.minHoldFrames}f)`,
          handIds: this.activeHandIds,
          anchorPoint,
        };
      }

      // Proximity broken or released: reset hold counter and re-arm trigger
      this.holdFrames = 0;
      this.approachDropFrames = 0;
      this.wasInProximity = false;
      this.hasTriggeredForCurrentProximity = false;
      state = inCooldown ? "COOLDOWN" : "IDLE";

      let rejectionReason = "separated";
      if (inCooldown) {
        rejectionReason = `cooldown active (${(cooldownRemainingMs / 1000).toFixed(1)}s)`;
      } else if (palmDist > effectiveMaxPalm) {
        rejectionReason = `palms separated (${palmDist.toFixed(2)} > ${effectiveMaxPalm.toFixed(2)})`;
      } else if (wristDist > effectiveMaxWrist) {
        rejectionReason = `wrists separated (${wristDist.toFixed(2)} > ${effectiveMaxWrist.toFixed(2)})`;
      } else if (combinedDist > effectiveEntry) {
        rejectionReason = `combined dist (${combinedDist.toFixed(2)} > ${effectiveEntry.toFixed(2)})`;
      }

      return {
        state,
        isProximityDetected: false,
        isConfirmed: false,
        justTriggered: false,
        holdFrames: 0,
        minHoldFrames: this.config.minHoldFrames,
        cooldownRemainingMs,
        isCooldownActive: inCooldown,
        distance: distanceMetrics,
        effectiveEntryThreshold: effectiveEntry,
        rejectionReason,
        handIds: this.activeHandIds,
        anchorPoint,
      };
    }
  }

  /**
   * Resets internal detector state and cooldowns.
   */
  public reset(): void {
    this.holdFrames = 0;
    this.consecutiveDropFrames = 0;
    this.approachDropFrames = 0;
    this.wasInProximity = false;
    this.hasTriggeredForCurrentProximity = false;
    this.lastTriggerTimestamp = 0;
    this.activeHandIds = null;
  }
}
