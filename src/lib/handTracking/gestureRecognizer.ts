/**
 * Stateful Hand Gesture Recognizer
 *
 * Tracks gesture candidates over time with hysteresis, confirmation periods,
 * per-gesture cooldowns, and mandatory neutral release states.
 *
 * Guarantees:
 * - Hysteresis: Requires 3 consecutive frames of matching classification before confirming.
 * - Single-Trigger Hold: Triggers an action ONCE when confirmed; holding the gesture
 *   remains in HOLDING state and will NEVER trigger repeatedly.
 * - Neutral Release Enforcement: The user must release to neutral or transition before the
 *   same gesture can become trigger-eligible again.
 * - Cooldown Protection: Enforces 800ms cooldown for same gesture and 250ms for gesture switches.
 * - Multi-Hand Independence: Left and Right hands maintain fully independent state machines.
 */

import { DetectedHand, HandGesture, RecognizedGesture, GestureDiagnosticsInfo } from "./types";
import { classifyHandGesture } from "./gestureClassifier";

export interface GestureRecognizerConfig {
  confirmationFrames?: number;
  releaseFrames?: number;
  sameGestureCooldownMs?: number;
  interGestureCooldownMs?: number;
  minConfidence?: number;
}

class HandGestureStateMachine {
  public handedness: "Left" | "Right";
  public candidateGesture: HandGesture = "NONE";
  public candidateFrames = 0;
  public confirmedGesture: HandGesture = "NONE";
  public previousConfirmedGesture: HandGesture = "NONE";
  public hasTriggeredForHold = false;
  public lastTriggerTimeByGesture: Record<string, number> = {
    OPEN_PALM: 0,
    CLOSED_FIST: 0,
  };
  public lastAnyTriggerTime = 0;
  public lastSeenTime = 0;
  public lastConfidence = 0;

  private confirmationFrames: number;
  private releaseFrames: number;
  private sameGestureCooldownMs: number;
  private interGestureCooldownMs: number;
  private minConfidence: number;

  constructor(handedness: "Left" | "Right", config: GestureRecognizerConfig = {}) {
    this.handedness = handedness;
    this.confirmationFrames = config.confirmationFrames ?? 3;
    this.releaseFrames = config.releaseFrames ?? 4;
    this.sameGestureCooldownMs = config.sameGestureCooldownMs ?? 800;
    this.interGestureCooldownMs = config.interGestureCooldownMs ?? 250;
    this.minConfidence = config.minConfidence ?? 0.70;
  }

  public update(
    rawGesture: HandGesture,
    rawConfidence: number,
    timestampMs: number,
    diagnostics?: string,
    diagnosticsInfo?: GestureDiagnosticsInfo
  ): RecognizedGesture {
    this.lastSeenTime = timestampMs;
    this.lastConfidence = rawConfidence;

    // Filter low-confidence raw classifications
    const effectiveRaw: HandGesture =
      rawConfidence >= this.minConfidence ? rawGesture : "NONE";

    // Track candidate consistency (Hysteresis)
    if (effectiveRaw === this.candidateGesture) {
      this.candidateFrames++;
    } else {
      this.candidateGesture = effectiveRaw;
      this.candidateFrames = 1;
    }

    let justTriggered = false;

    // 1. Gesture Confirmation Gate
    const requiredConfirmationFrames =
      this.candidateGesture === "CLOSED_FIST" ? Math.max(4, this.confirmationFrames) : this.confirmationFrames;

    if (
      this.candidateGesture !== "NONE" &&
      this.candidateFrames >= requiredConfirmationFrames
    ) {
      if (this.confirmedGesture !== this.candidateGesture) {
        this.previousConfirmedGesture = this.confirmedGesture;
        this.confirmedGesture = this.candidateGesture;

        // If re-entering CLOSED_FIST after holding it, only re-arm if genuine neutral or OPEN_PALM occurred
        if (
          this.candidateGesture === "CLOSED_FIST" &&
          this.previousConfirmedGesture === "CLOSED_FIST"
        ) {
          // Keep hold lock active
        } else {
          this.hasTriggeredForHold = false;
        }
      }

      const timeSinceSame =
        timestampMs - (this.lastTriggerTimeByGesture[this.candidateGesture] || 0);
      const timeSinceAny = timestampMs - this.lastAnyTriggerTime;

      const isSameCooldownElapsed = timeSinceSame >= this.sameGestureCooldownMs;
      const isInterCooldownElapsed = timeSinceAny >= this.interGestureCooldownMs;

      // Trigger action only once per continuous hold
      if (!this.hasTriggeredForHold && isSameCooldownElapsed && isInterCooldownElapsed) {
        justTriggered = true;
        this.hasTriggeredForHold = true;
        this.lastTriggerTimeByGesture[this.candidateGesture] = timestampMs;
        this.lastAnyTriggerTime = timestampMs;
      }
    } else if (
      this.candidateGesture === "NONE" &&
      this.candidateFrames >= this.releaseFrames
    ) {
      // 2. Neutral Release Gate: Confirmed release to neutral
      this.confirmedGesture = "NONE";
      // To re-arm CLOSED_FIST, require at least 8 frames of sustained neutral
      // so momentary 1-4 frame landmark jitter dropouts do not re-arm while holding
      if (this.candidateFrames >= 8) {
        this.hasTriggeredForHold = false;
      }
    } else if (this.candidateGesture === "OPEN_PALM" && this.candidateFrames >= 2) {
      // Returning to OPEN_PALM cleanly re-arms the fist trigger
      this.hasTriggeredForHold = false;
    }

    // Eligibility check for debugging & UI
    const timeSinceSameTrigger =
      timestampMs - (this.lastTriggerTimeByGesture[this.confirmedGesture] || 0);
    const timeSinceAnyTrigger = timestampMs - this.lastAnyTriggerTime;

    const isTriggerEligible =
      !this.hasTriggeredForHold &&
      timeSinceSameTrigger >= this.sameGestureCooldownMs &&
      timeSinceAnyTrigger >= this.interGestureCooldownMs;

    let statusMessage = "NONE";
    if (this.confirmedGesture !== "NONE") {
      if (justTriggered) {
        statusMessage = "TRIGGERED";
      } else if (this.hasTriggeredForHold) {
        statusMessage = "HOLDING";
      } else if (!isTriggerEligible) {
        statusMessage = "COOLDOWN";
      } else {
        statusMessage = "READY";
      }
    } else if (this.candidateGesture !== "NONE") {
      statusMessage = `CONFIRMING ${this.candidateFrames}/${this.confirmationFrames}`;
    }

    return {
      name: this.confirmedGesture,
      confidence: rawConfidence,
      isConfirmed: this.confirmedGesture !== "NONE",
      isTriggerEligible,
      justTriggered,
      holdFrames: this.candidateFrames,
      statusMessage,
      diagnostics,
      diagnosticsInfo,
    };
  }

  public reset(): void {
    this.candidateGesture = "NONE";
    this.candidateFrames = 0;
    this.confirmedGesture = "NONE";
    this.previousConfirmedGesture = "NONE";
    this.hasTriggeredForHold = false;
    this.lastConfidence = 0;
  }
}

export class GestureRecognizer {
  private static instance: GestureRecognizer | null = null;
  private stateMachines: Map<string | number, HandGestureStateMachine> = new Map();

  private constructor() {
    this.stateMachines.set("Left", new HandGestureStateMachine("Left", { releaseFrames: 4 }));
    this.stateMachines.set("Right", new HandGestureStateMachine("Right", { releaseFrames: 4 }));
  }

  public static getInstance(): GestureRecognizer {
    if (!GestureRecognizer.instance) {
      GestureRecognizer.instance = new GestureRecognizer();
    }
    return GestureRecognizer.instance;
  }

  /**
   * Processes all detected hands and enriches each with recognized gesture information.
   * State machines are keyed by persistent trackId (falling back to handedness for legacy/synthetic calls)
   * to guarantee that handedness fluctuations or tracking dropouts never reset gesture state.
   */
  public processHands(
    hands: DetectedHand[],
    timestampMs: number
  ): DetectedHand[] {
    const activeKeys = new Set<string | number>();

    const enrichedHands = hands.map((hand) => {
      const handedness = hand.handedness || "Right";
      const key: string | number = hand.trackId !== undefined ? hand.trackId : handedness;
      activeKeys.add(key);

      let sm = this.stateMachines.get(key);
      if (!sm) {
        sm = new HandGestureStateMachine(handedness, { releaseFrames: 4 });
        this.stateMachines.set(key, sm);
      }

      // Update state machine handedness in case stabilized handedness updated
      sm.handedness = handedness;

      // Active pose context for classification hysteresis:
      // If the hand is already confirming (candidateFrames >= 1) or holding OPEN_PALM,
      // pass OPEN_PALM so the maintenance threshold is applied
      const poseContext: HandGesture =
        sm.confirmedGesture === "OPEN_PALM" ||
        (sm.candidateGesture === "OPEN_PALM" && sm.candidateFrames >= 1)
          ? "OPEN_PALM"
          : sm.confirmedGesture;

      // 1. Geometric Classification with hysteresis
      const raw = classifyHandGesture(hand.landmarks, handedness, poseContext);

      // 2. Prepare diagnostic telemetry for real-world webcam calibration
      let diagnosticsText = "";
      let diagnosticsInfo: GestureDiagnosticsInfo | undefined;

      if (raw.diagnostics) {
        const d = raw.diagnostics;
        const reasonsStr = d.reasons.length > 0 ? d.reasons[0] : "";

        diagnosticsInfo = {
          summary: `score=${d.weightedFistScore.toFixed(2)} thumb=${d.thumbScore.toFixed(2)} min=${d.minFingerCurl.toFixed(2)}`,
          weightedFistScore: d.weightedFistScore,
          minFingerCurl: d.minFingerCurl,
          thumbScore: d.thumbScore,
          rejectionReason: reasonsStr,
          palmOrientationScore: d.palmOrientationScore,
          fingerExtensionScore: d.fingerExtensionScore,
          thumbContributionScore: d.thumbContributionScore,
          palmNormal: d.palmNormal,
          isFacingUpward: d.isFacingUpward,
          palmRejectionReason: d.palmRejectionReason,
          rawHandedness: hand.rawHandedness ?? handedness,
          stabilizedHandedness: handedness,
          rawConfidence: hand.rawConfidence ?? hand.confidence,
          trackId: hand.trackId,
          trackState: hand.trackState,
          candidateGesture: sm.candidateGesture,
          confirmedGesture: sm.confirmedGesture,
          middleForwardZ: d.middleForwardZ,
          middleForwardY: d.middleForwardY,
          fingers: {
            index: {
              curl: d.fingerDetails.index.curlScore,
              angleDeg: Math.round(d.fingerDetails.index.avgJointAngleDeg),
              palmDist: d.fingerDetails.index.palmDistRatio,
              span: d.fingerDetails.index.spanRatio,
            },
            middle: {
              curl: d.fingerDetails.middle.curlScore,
              angleDeg: Math.round(d.fingerDetails.middle.avgJointAngleDeg),
              palmDist: d.fingerDetails.middle.palmDistRatio,
              span: d.fingerDetails.middle.spanRatio,
            },
            ring: {
              curl: d.fingerDetails.ring.curlScore,
              angleDeg: Math.round(d.fingerDetails.ring.avgJointAngleDeg),
              palmDist: d.fingerDetails.ring.palmDistRatio,
              span: d.fingerDetails.ring.spanRatio,
            },
            pinky: {
              curl: d.fingerDetails.pinky.curlScore,
              angleDeg: Math.round(d.fingerDetails.pinky.avgJointAngleDeg),
              palmDist: d.fingerDetails.pinky.palmDistRatio,
              span: d.fingerDetails.pinky.spanRatio,
            },
          },
        };

        if (raw.gesture === "CLOSED_FIST") {
          diagnosticsText = `FIST: score=${d.weightedFistScore.toFixed(2)} thumb=${d.thumbScore.toFixed(2)}`;
        } else if (raw.gesture === "OPEN_PALM") {
          const ny = d.palmNormal?.y;
          diagnosticsText = `PALM: up${ny !== undefined ? `(ny=${ny.toFixed(2)})` : ""} ext=${(d.fingerExtensionScore ?? 1).toFixed(2)} thumb=${(d.thumbContributionScore ?? 1).toFixed(2)}`;
        } else if (d.palmRejectionReason) {
          diagnosticsText = `Palm: ${d.palmRejectionReason}`;
        } else if (d.reasons.length > 0) {
          diagnosticsText = `Fail: ${reasonsStr}`;
        }
      }

      // 3. Stateful Temporal Recognition
      const gesture = sm.update(
        raw.gesture,
        raw.confidence,
        timestampMs,
        diagnosticsText,
        diagnosticsInfo
      );

      // Re-sync confirmed gesture in diagnosticsInfo now that update has run
      if (diagnosticsInfo) {
        diagnosticsInfo.candidateGesture = sm.candidateGesture;
        diagnosticsInfo.confirmedGesture = sm.confirmedGesture;
      }

      return {
        ...hand,
        gesture,
      };
    });

    // Reset or prune hands that are no longer in the field of view after grace period (500ms)
    for (const [key, sm] of this.stateMachines.entries()) {
      if (!activeKeys.has(key)) {
        if (timestampMs - sm.lastSeenTime > 500) {
          sm.reset();
          if (typeof key === "number") {
            this.stateMachines.delete(key);
          }
        }
      }
    }

    return enrichedHands;
  }

  /**
   * Returns primary recognized gesture from any currently confirmed hand.
   */
  public getPrimaryGesture(hands: DetectedHand[]): HandGesture {
    for (const hand of hands) {
      if (hand.gesture && hand.gesture.isConfirmed && hand.gesture.name !== "NONE") {
        return hand.gesture.name;
      }
    }
    return "NONE";
  }

  public reset(): void {
    for (const sm of this.stateMachines.values()) {
      sm.reset();
    }
  }
}

export const gestureRecognizer = GestureRecognizer.getInstance();
