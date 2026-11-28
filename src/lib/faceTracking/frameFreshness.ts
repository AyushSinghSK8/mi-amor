/**
 * frameFreshness.ts
 *
 * Tracks genuine video-frame progression across browsers with and without
 * `requestVideoFrameCallback` so repeated inference ticks on frozen video pixels
 * never advance face-gesture hold timers.
 */

export interface VideoFrameFreshnessState {
  lastVideoTime: number;
  lastPresentedFrames: number | null;
  lastDecodedFrames: number | null;
  lastProgressedAtMs: number;
  holdCanceledForCurrentStall: boolean;
}

export interface FrameFreshnessSample {
  currentVideoTime: number;
  hasHardwareFrame: boolean;
  presentedFrames?: number | null;
  decodedFrames?: number | null;
  nowMs: number;
  elapsedSinceInferenceMs: number;
  handHeartbeatMs?: number;
  freezeHoldResetMs?: number;
}

export interface FrameFreshnessEvaluation {
  hasFrameProgressed: boolean;
  shouldRunHands: boolean;
  shouldRunFace: boolean;
  shouldCancelPendingFaceHold: boolean;
}

const DEFAULT_HAND_HEARTBEAT_MS = 45;
const DEFAULT_FREEZE_HOLD_RESET_MS = 200;

export function createVideoFrameFreshnessState(): VideoFrameFreshnessState {
  return {
    lastVideoTime: -1,
    lastPresentedFrames: null,
    lastDecodedFrames: null,
    lastProgressedAtMs: 0,
    holdCanceledForCurrentStall: false,
  };
}

export function resetVideoFrameFreshnessState(state: VideoFrameFreshnessState): void {
  state.lastVideoTime = -1;
  state.lastPresentedFrames = null;
  state.lastDecodedFrames = null;
  state.lastProgressedAtMs = 0;
  state.holdCanceledForCurrentStall = false;
}

/**
 * Evaluates whether a video element has produced genuinely new pixels since the
 * last processed frame, separating face-tracking progression from hand heartbeat polling.
 */
export function evaluateVideoFrameFreshness(
  state: VideoFrameFreshnessState,
  sample: FrameFreshnessSample,
): FrameFreshnessEvaluation {
  const handHeartbeatMs = sample.handHeartbeatMs ?? DEFAULT_HAND_HEARTBEAT_MS;
  const freezeHoldResetMs = sample.freezeHoldResetMs ?? DEFAULT_FREEZE_HOLD_RESET_MS;

  const hasValidPresentedCount =
    typeof sample.presentedFrames === "number" && Number.isFinite(sample.presentedFrames);
  const isHardwareFrameNew =
    sample.hasHardwareFrame &&
    (!hasValidPresentedCount ||
      state.lastPresentedFrames === null ||
      (sample.presentedFrames as number) > state.lastPresentedFrames);

  const isVideoTimeNew =
    Number.isFinite(sample.currentVideoTime) && sample.currentVideoTime !== state.lastVideoTime;

  const hasValidDecodedCount =
    typeof sample.decodedFrames === "number" && Number.isFinite(sample.decodedFrames);
  const isDecodedCountNew =
    hasValidDecodedCount &&
    state.lastDecodedFrames !== null &&
    (sample.decodedFrames as number) > state.lastDecodedFrames;

  if (hasValidDecodedCount && state.lastDecodedFrames === null) {
    state.lastDecodedFrames = sample.decodedFrames as number;
  }

  const hasFrameProgressed = isHardwareFrameNew || isVideoTimeNew || isDecodedCountNew;

  if (hasFrameProgressed) {
    if (Number.isFinite(sample.currentVideoTime)) {
      state.lastVideoTime = sample.currentVideoTime;
    }
    if (hasValidPresentedCount) {
      state.lastPresentedFrames = sample.presentedFrames as number;
    }
    if (hasValidDecodedCount) {
      state.lastDecodedFrames = sample.decodedFrames as number;
    }
    state.lastProgressedAtMs = sample.nowMs;
    state.holdCanceledForCurrentStall = false;
  }

  let shouldCancelPendingFaceHold = false;
  if (
    !hasFrameProgressed &&
    state.lastProgressedAtMs > 0 &&
    !state.holdCanceledForCurrentStall &&
    sample.nowMs - state.lastProgressedAtMs >= freezeHoldResetMs
  ) {
    state.holdCanceledForCurrentStall = true;
    shouldCancelPendingFaceHold = true;
  }

  return {
    hasFrameProgressed,
    shouldRunHands: hasFrameProgressed || sample.elapsedSinceInferenceMs >= handHeartbeatMs,
    shouldRunFace: hasFrameProgressed,
    shouldCancelPendingFaceHold,
  };
}
