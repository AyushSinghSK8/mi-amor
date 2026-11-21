/**
 * Spatial Hand Tracker & Handedness Stabilizer
 *
 * Solves hand identity thrashing and handedness flipping in MediaPipe VIDEO tracking:
 * 1. Persistent Spatial Association: Associates hands across consecutive frames using
 *    continuous palm-center Euclidean distance with scale-adaptive matching gates.
 * 2. Handedness Temporal Filtering with Hysteresis: Prevents single-frame or transient
 *    handedness flips (especially common in presenting palm poses where dorsal/palmar
 *    visual features appear symmetrical to MediaPipe) by accumulating signed evidence.
 * 3. Track Lifecycle: Assigns persistent numeric track IDs and tracks lifecycle states
 *    ('new', 'continuing', 'reacquired') across short motion-blur dropouts (up to 250ms).
 * 4. Multi-Hand Independence: Supports up to 2 simultaneous independent hands without
 *    identity cross-talk.
 */

import { DetectedHand, LandmarkPoint } from "./types";

export interface HandTrack {
  id: number;
  center: LandmarkPoint;
  scale: number;
  rawHandedness: "Left" | "Right";
  rawConfidence: number;
  stabilizedHandedness: "Left" | "Right";
  stabilizedConfidence: number;
  evidence: number; // Signed accumulated evidence [-1.0, 1.0] (+ = Right, - = Left)
  lastSeenMs: number;
  framesTracked: number;
  missingFrames: number;
  state: "new" | "continuing" | "reacquired";
}

export interface RawHandDetection {
  handedness: "Left" | "Right";
  confidence: number;
  landmarks: LandmarkPoint[];
  worldLandmarks?: LandmarkPoint[];
}

function dist2D(p1: LandmarkPoint, p2: LandmarkPoint): number {
  return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

function computePalmCenterAndScale(landmarks: LandmarkPoint[]): {
  center: LandmarkPoint;
  scale: number;
} {
  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const pinkyMcp = landmarks[17];

  const center: LandmarkPoint = {
    x: (wrist.x + indexMcp.x + middleMcp.x + pinkyMcp.x) * 0.25,
    y: (wrist.y + indexMcp.y + middleMcp.y + pinkyMcp.y) * 0.25,
    z: ((wrist.z || 0) + (indexMcp.z || 0) + (middleMcp.z || 0) + (pinkyMcp.z || 0)) * 0.25,
  };

  const lenWristMid = Math.hypot(
    wrist.x - middleMcp.x,
    wrist.y - middleMcp.y,
    (wrist.z || 0) - (middleMcp.z || 0)
  );
  const lenKnuckles = Math.hypot(
    indexMcp.x - pinkyMcp.x,
    indexMcp.y - pinkyMcp.y,
    (indexMcp.z || 0) - (pinkyMcp.z || 0)
  );
  const scale = Math.max(0.04, Math.max(lenWristMid, lenKnuckles));

  return { center, scale };
}

export class HandTracker {
  private static instance: HandTracker | null = null;
  private tracks: Map<number, HandTrack> = new Map();
  private nextTrackId = 1;
  private readonly maxTrackLossMs = 600; // 600ms grace period preserves track across low-FPS drops

  private constructor() {}

  public static getInstance(): HandTracker {
    if (!HandTracker.instance) {
      HandTracker.instance = new HandTracker();
    }
    return HandTracker.instance;
  }

  /**
   * Updates tracks with newly detected raw hands from MediaPipe.
   * Returns enriched DetectedHand[] with persistent trackId and stabilized handedness.
   */
  public update(rawDetections: RawHandDetection[], timestampMs: number): DetectedHand[] {
    // 1. Calculate geometry for each detected hand in the current frame
    const candidates = rawDetections.map((det) => {
      const { center, scale } = computePalmCenterAndScale(det.landmarks);
      return {
        ...det,
        center,
        scale,
      };
    });

    const existingTracks = Array.from(this.tracks.values());
    const matchedTrackIds = new Set<number>();
    const matchedCandidateIndices = new Set<number>();

    // 2. Spatial bipartite matching (Greedy optimal for <= 2 hands)
    type MatchCandidate = {
      candIdx: number;
      trackId: number;
      dist: number;
    };
    const possibleMatches: MatchCandidate[] = [];

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      for (const track of existingTracks) {
        const d = dist2D(cand.center, track.center);
        // Scale-adaptive matching gate: adapts search radius to hand distance from camera
        const maxDist = Math.max(0.18, Math.min(0.35, track.scale * 1.6));
        if (d <= maxDist) {
          possibleMatches.push({ candIdx: c, trackId: track.id, dist: d });
        }
      }
    }

    // Sort by distance ascending to greedily pair closest matches first
    possibleMatches.sort((a, b) => a.dist - b.dist);

    const results: DetectedHand[] = [];

    for (const match of possibleMatches) {
      if (
        matchedCandidateIndices.has(match.candIdx) ||
        matchedTrackIds.has(match.trackId)
      ) {
        continue;
      }

      matchedCandidateIndices.add(match.candIdx);
      matchedTrackIds.add(match.trackId);

      const cand = candidates[match.candIdx];
      const track = this.tracks.get(match.trackId)!;

      // Update track state
      const wasMissing = track.missingFrames > 0 || (timestampMs - track.lastSeenMs > 250);
      track.state = wasMissing ? "reacquired" : "continuing";
      track.missingFrames = 0;
      track.lastSeenMs = timestampMs;
      track.framesTracked++;

      // Smooth spatial center and scale
      track.center = {
        x: track.center.x * 0.7 + cand.center.x * 0.3,
        y: track.center.y * 0.7 + cand.center.y * 0.3,
        z: (track.center.z || 0) * 0.7 + (cand.center.z || 0) * 0.3,
      };
      track.scale = track.scale * 0.7 + cand.scale * 0.3;

      // Update Handedness with signed evidence accumulator and robust inertia
      track.rawHandedness = cand.handedness;
      track.rawConfidence = cand.confidence;

      // Only confident MediaPipe votes (>= 0.70) drive evidence accumulation;
      // Ambiguous votes near 0.50 contribute zero evidence to prevent flickering.
      const conf = cand.confidence;
      let rawVote = 0;
      if (conf >= 0.70) {
        const magnitude = (conf - 0.50) * 2.0;
        rawVote = cand.handedness === "Right" ? magnitude : -magnitude;
      }

      // Strong inertia (0.90) to prevent mid-air handedness flips on continuous tracks
      track.evidence = Math.max(-1.0, Math.min(1.0, track.evidence * 0.90 + rawVote * 0.10));

      // Hysteresis threshold: requires overwhelming sustained evidence (|evidence| > 0.65) to switch
      if (track.stabilizedHandedness === "Right") {
        if (track.evidence < -0.65) {
          track.stabilizedHandedness = "Left";
        }
      } else {
        if (track.evidence > 0.65) {
          track.stabilizedHandedness = "Right";
        }
      }

      track.stabilizedConfidence = Math.min(
        0.99,
        Math.max(0.70, Math.abs(track.evidence))
      );

      results.push({
        trackId: track.id,
        trackState: track.state,
        handedness: track.stabilizedHandedness,
        confidence: track.stabilizedConfidence,
        rawHandedness: track.rawHandedness,
        rawConfidence: track.rawConfidence,
        stabilizedHandedness: track.stabilizedHandedness,
        landmarks: cand.landmarks,
        worldLandmarks: cand.worldLandmarks,
      });
    }

    // 3. Register newly appeared hands as new tracks
    for (let c = 0; c < candidates.length; c++) {
      if (matchedCandidateIndices.has(c)) continue;

      const cand = candidates[c];
      const newId = this.nextTrackId++;

      // Robust initial handedness resolution:
      // A. If MediaPipe is highly confident (>= 0.70), trust it directly
      let initialHandedness: "Left" | "Right" = cand.handedness;
      let initialConfidence = cand.confidence;
      let initialEvidence = cand.confidence >= 0.70
        ? (cand.handedness === "Right" ? cand.confidence : -cand.confidence)
        : 0;

      if (cand.confidence < 0.70) {
        // B. If an existing active track already has confirmed handedness, assign the opposite
        const existingActive = existingTracks.find((t) => t.framesTracked >= 2);
        if (existingActive) {
          initialHandedness = existingActive.stabilizedHandedness === "Right" ? "Left" : "Right";
          initialEvidence = initialHandedness === "Right" ? 0.60 : -0.60;
          initialConfidence = 0.80;
        } else if (cand.center.x < 0.48) {
          // C. Spatial camera prior: Camera left (x < 0.48) is subject's physical Right hand
          initialHandedness = "Right";
          initialEvidence = 0.55;
          initialConfidence = 0.78;
        } else if (cand.center.x > 0.52) {
          // Camera right (x > 0.52) is subject's physical Left hand
          initialHandedness = "Left";
          initialEvidence = -0.55;
          initialConfidence = 0.78;
        }
      }

      const newTrack: HandTrack = {
        id: newId,
        center: cand.center,
        scale: cand.scale,
        rawHandedness: cand.handedness,
        rawConfidence: cand.confidence,
        stabilizedHandedness: initialHandedness,
        stabilizedConfidence: initialConfidence,
        evidence: initialEvidence,
        lastSeenMs: timestampMs,
        framesTracked: 1,
        missingFrames: 0,
        state: "new",
      };

      this.tracks.set(newId, newTrack);

      results.push({
        trackId: newId,
        trackState: "new",
        handedness: newTrack.stabilizedHandedness,
        confidence: newTrack.stabilizedConfidence,
        rawHandedness: newTrack.rawHandedness,
        rawConfidence: newTrack.rawConfidence,
        stabilizedHandedness: newTrack.stabilizedHandedness,
        landmarks: cand.landmarks,
        worldLandmarks: cand.worldLandmarks,
      });
    }

    // 4. Simultaneous Two-Hand Spatial Handedness Constraint:
    // If exactly 2 hands are detected, enforce spatial consistency:
    // In unmirrored camera coordinates, the hand with smaller x is the subject's Right hand,
    // and the hand with larger x is the subject's Left hand.
    if (results.length === 2) {
      // In unmirrored camera coordinates, the hand with smaller x is the subject's Right hand
      const x0 = results[0].landmarks[0]?.x ?? 0.5;
      const x1 = results[1].landmarks[0]?.x ?? 0.5;
      const rightIdx = x0 <= x1 ? 0 : 1;
      const leftIdx = rightIdx === 0 ? 1 : 0;

      results[rightIdx].handedness = "Right";
      results[rightIdx].stabilizedHandedness = "Right";
      results[leftIdx].handedness = "Left";
      results[leftIdx].stabilizedHandedness = "Left";

      const rId = results[rightIdx].trackId;
      const lId = results[leftIdx].trackId;
      if (typeof rId === "number") {
        const trRight = this.tracks.get(rId);
        if (trRight) {
          trRight.stabilizedHandedness = "Right";
          trRight.evidence = Math.max(0.50, trRight.evidence);
        }
      }
      if (typeof lId === "number") {
        const trLeft = this.tracks.get(lId);
        if (trLeft) {
          trLeft.stabilizedHandedness = "Left";
          trLeft.evidence = Math.min(-0.50, trLeft.evidence);
        }
      }
    }

    // 4. Update unmatched tracks (retain for grace period, then prune)
    for (const track of existingTracks) {
      if (!matchedTrackIds.has(track.id)) {
        track.missingFrames++;
        const elapsedSinceSeen = timestampMs - track.lastSeenMs;
        if (elapsedSinceSeen > this.maxTrackLossMs) {
          this.tracks.delete(track.id);
        }
      }
    }

    return results;
  }

  /**
   * Resets all internal tracking state.
   */
  public reset(): void {
    this.tracks.clear();
    this.nextTrackId = 1;
  }

  /**
   * Returns active track count.
   */
  public getActiveTrackCount(): number {
    return this.tracks.size;
  }

  /**
   * Returns current active track IDs.
   */
  public getActiveTrackIds(): number[] {
    return Array.from(this.tracks.keys());
  }
}

export const handTracker = HandTracker.getInstance();
