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
  /** Combined distance threshold to enter proximity (normalized coords, default 0.12) */
  entryThreshold?: number;
  /** Combined distance threshold to release proximity (normalized coords, default 0.18) */
  releaseThreshold?: number;
  /** Maximum allowable palm-to-palm distance on entry (default 0.14) */
  maxPalmDist?: number;
  /** Maximum allowable wrist-to-wrist distance on entry (default 0.15) */
  maxWristDist?: number;
  /** Number of consecutive proximity frames required before triggering (default 3) */
  minHoldFrames?: number;
  /** Cooldown in milliseconds after triggering before another trigger is possible (default 1500) */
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
  private wasInProximity = false;
  private hasTriggeredForCurrentProximity = false;
  private lastTriggerTimestamp = 0;
  private activeHandIds: [string | number, string | number] | null = null;

  constructor(config?: TwoHandDetectorConfig) {
    this.config = {
      entryThreshold: config?.entryThreshold ?? 0.220,
      releaseThreshold: config?.releaseThreshold ?? 0.300,
      maxPalmDist: config?.maxPalmDist ?? 0.240,
      maxWristDist: config?.maxWristDist ?? 0.280,
      minHoldFrames: config?.minHoldFrames ?? 3,
      cooldownMs: config?.cooldownMs ?? 2000,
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
      // Allow brief tracking dropout grace period (up to 2 frames ~70-100ms) when hands cup or occlude
      if (this.wasInProximity && this.consecutiveDropFrames < 2) {
        this.consecutiveDropFrames++;
        return {
          state: inCooldown ? "COOLDOWN" : (this.holdFrames >= this.config.minHoldFrames ? "HOLDING" : "APPROACHING"),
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
      this.holdFrames++;

      const isConfirmed = this.holdFrames >= this.config.minHoldFrames;

      if (isConfirmed) {
        if (!inCooldown && !this.hasTriggeredForCurrentProximity) {
          // Discrete trigger fired for exactly one frame!
          justTriggered = true;
          this.hasTriggeredForCurrentProximity = true;
          this.lastTriggerTimestamp = timestampMs;
          state = "TRIGGERED";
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
      // Proximity broken or released: reset hold counter and re-arm trigger
      this.holdFrames = 0;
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
    this.wasInProximity = false;
    this.hasTriggeredForCurrentProximity = false;
    this.lastTriggerTimestamp = 0;
    this.activeHandIds = null;
  }
}
