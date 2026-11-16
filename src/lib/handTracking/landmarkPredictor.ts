/**
 * Latency-Compensated Landmark Predictor
 *
 * Employs dead reckoning with smoothed instant velocity vectors to compensate
 * for the physical neural network inference delay (~45-65ms) on live video streams.
 *
 * Safety & Quality Guarantees:
 * - Stationary Deadband: Sub-threshold speeds (<0.025 norm/sec) produce zero projection,
 *   guaranteeing rock-solid stability without jitter when holding hands still.
 * - Reversal / Braking Damping: Velocity dot products detect sudden direction changes or
 *   stops and rapidly damp forward momentum, eliminating flying overshoot.
 * - Strictly Bounded Horizon: Prediction horizon is dynamically derived from measured
 *   pipeline latency (inferenceDurationMs + capture gap) and clamped between 20ms and 70ms.
 * - Displacement Clamping: Forward projection displacement is strictly clamped to max 6%
 *   of screen dimensions, ensuring landmarks never detach from physical hand boundaries.
 */

import { DetectedHand, LandmarkPoint } from "./types";

interface HandMotionHistory {
  prevLandmarks: LandmarkPoint[];
  prevTime: number;
  velocities: { vx: number; vy: number; vz: number }[];
}

export class LandmarkPredictor {
  private history: Map<string, HandMotionHistory> = new Map();

  /**
   * Predicts forward landmark coordinates to compensate for pipeline latency.
   *
   * @param hands Detected hands from MediaPipe inference
   * @param timestampMs Timestamp of the current inference frame
   * @param measuredLatencyMs Measured or estimated end-to-end pipeline latency in ms
   * @param enabled Whether prediction is active (pass false for A/B comparison)
   */
  public predict(
    hands: DetectedHand[],
    timestampMs: number,
    measuredLatencyMs = 50,
    enabled = true,
  ): DetectedHand[] {
    if (!enabled || hands.length === 0) {
      if (!enabled) this.history.clear();
      return hands;
    }

    // Conservative prediction horizon: dynamically clamped between 20ms and 70ms
    const horizonSec = Math.max(0.02, Math.min(0.07, measuredLatencyMs / 1000));

    return hands.map((hand) => {
      const key = hand.handedness;
      const prev = this.history.get(key);

      if (!prev || prev.prevLandmarks.length !== hand.landmarks.length) {
        this.history.set(key, {
          prevLandmarks: hand.landmarks.map((p) => ({ ...p })),
          prevTime: timestampMs,
          velocities: hand.landmarks.map(() => ({ vx: 0, vy: 0, vz: 0 })),
        });
        return hand;
      }

      const dt = (timestampMs - prev.prevTime) / 1000;
      // Guard against frame hitches or invalid dt
      if (dt < 0.008 || dt > 0.2) {
        prev.prevLandmarks = hand.landmarks.map((p) => ({ ...p }));
        prev.prevTime = timestampMs;
        return hand;
      }

      const predictedLandmarks: LandmarkPoint[] = hand.landmarks.map((currPt, i) => {
        const prevPt = prev.prevLandmarks[i];
        if (!prevPt) return currPt;

        const rawVx = (currPt.x - prevPt.x) / dt;
        const rawVy = (currPt.y - prevPt.y) / dt;
        const rawVz = (currPt.z - prevPt.z) / dt;

        const prevV = prev.velocities[i] || { vx: 0, vy: 0, vz: 0 };

        // 1. Reversal check: if raw velocity opposes previous velocity, hand changed direction
        const dotProd = rawVx * prevV.vx + rawVy * prevV.vy;
        const alpha = 0.65;
        let vx = alpha * rawVx + (1 - alpha) * prevV.vx;
        let vy = alpha * rawVy + (1 - alpha) * prevV.vy;
        let vz = alpha * rawVz + (1 - alpha) * prevV.vz;

        if (dotProd < 0) {
          // Rapidly decay velocity on sudden stops or reversals to eliminate overshoot
          vx = rawVx * 0.25;
          vy = rawVy * 0.25;
          vz = rawVz * 0.25;
        }

        // 2. Stationary Deadband: speeds below 0.025 screen/sec have 0 projection
        const speed = Math.hypot(vx, vy);
        const DEAD_ZONE = 0.025;
        const FULL_ZONE = 0.08;
        let deadbandScale = 1;
        if (speed < DEAD_ZONE) {
          deadbandScale = 0;
        } else if (speed < FULL_ZONE) {
          deadbandScale = (speed - DEAD_ZONE) / (FULL_ZONE - DEAD_ZONE);
        }

        vx *= deadbandScale;
        vy *= deadbandScale;
        vz *= deadbandScale;

        prev.velocities[i] = { vx, vy, vz };

        // 3. Strictly Bounded Displacement: clamp max projection to 6% screen
        const MAX_PROJECTION = 0.06;
        const dx = Math.max(-MAX_PROJECTION, Math.min(MAX_PROJECTION, vx * horizonSec));
        const dy = Math.max(-MAX_PROJECTION, Math.min(MAX_PROJECTION, vy * horizonSec));
        const dz = Math.max(-MAX_PROJECTION, Math.min(MAX_PROJECTION, vz * horizonSec));

        return {
          x: Math.max(0, Math.min(1, currPt.x + dx)),
          y: Math.max(0, Math.min(1, currPt.y + dy)),
          z: currPt.z + dz,
        };
      });

      prev.prevLandmarks = hand.landmarks.map((p) => ({ ...p }));
      prev.prevTime = timestampMs;

      return {
        ...hand,
        landmarks: predictedLandmarks,
      };
    });
  }

  public reset(): void {
    this.history.clear();
  }
}

export const landmarkPredictor = new LandmarkPredictor();
