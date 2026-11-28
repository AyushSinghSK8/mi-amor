/**
 * inferenceScheduler.ts
 *
 * Coordinated, non-overlapping frame inference scheduler and adaptive performance controller
 * for MediaPipe HandLandmarker and FaceLandmarker inside the single rVFC + rAF video loop.
 *
 * Guarantees:
 * - Never executes overlapping hand and face inference passes.
 * - Staggers expensive hand and face inference across distinct fresh frames when combined load
 *   exceeds frame budget, preventing double-inference frame spikes.
 * - Tracks rolling EWMA inference durations for both hand and face models.
 * - Adapts face cadence monotonically within strict bounds [baseIntervalMs, maxFaceIntervalMs]
 *   so pout holds (200ms), candidate grace (110ms), baseline calibration, and cooldown tracking
 *   remain responsive even on constrained CPU/mobile devices.
 * - Strictly honors Phase 4.6 frame-freshness gates: never schedules face inference on stale frames.
 */

export const FACE_INFERENCE_INTERVAL_GPU_MS = 85;
export const FACE_INFERENCE_INTERVAL_CPU_MS = 120;
export const MAX_ADAPTIVE_FACE_INTERVAL_MS = 165;
export const ACTIVE_POUT_FACE_INTERVAL_CAP_MS = 105;

export interface InferenceSchedulerConfig {
  baseFaceIntervalGpuMs?: number;
  baseFaceIntervalCpuMs?: number;
  maxFaceIntervalMs?: number;
  activePoutFaceIntervalCapMs?: number;
  staggerCombinedBudgetMs?: number;
  expensiveFrameDurationMs?: number;
  maxFaceStaggerWaitMs?: number;
  maxHandSkipWaitMs?: number;
  ewmaAlpha?: number;
}

export const DEFAULT_INFERENCE_SCHEDULER_CONFIG: Required<InferenceSchedulerConfig> = {
  baseFaceIntervalGpuMs: FACE_INFERENCE_INTERVAL_GPU_MS,
  baseFaceIntervalCpuMs: FACE_INFERENCE_INTERVAL_CPU_MS,
  maxFaceIntervalMs: MAX_ADAPTIVE_FACE_INTERVAL_MS,
  activePoutFaceIntervalCapMs: ACTIVE_POUT_FACE_INTERVAL_CAP_MS,
  staggerCombinedBudgetMs: 12,
  expensiveFrameDurationMs: 10,
  maxFaceStaggerWaitMs: 155,
  maxHandSkipWaitMs: 70,
  ewmaAlpha: 0.25,
};

export interface InferenceSchedulerState {
  handAvgMs: number;
  faceAvgMs: number;
  lastHandDurationMs: number;
  lastFaceDurationMs: number;
  handSamples: number;
  faceSamples: number;
  lastHandRunAtMs: number | null;
  lastHandCompletedAtMs: number | null;
  lastFaceRunAtMs: number | null;
  lastFaceCadenceMs: number;
  lastPlannedFaceIntervalMs: number;
  skippedHandTicks: number;
  staggeredFaceTicks: number;
  overlapBlockedTicks: number;
  staleFrameTicks: number;
  staleHoldCancels: number;
  faceDeferredForStagger: boolean;
  consecutiveHandSkipsForFace: number;
  activeModel: "none" | "hand" | "face";
}

export interface InferenceTickPlanInput {
  nowMs: number;
  shouldRunHandsByFreshness: boolean;
  shouldRunFaceByFreshness: boolean;
  isHandModelReady: boolean;
  isFaceModelReady: boolean;
  isHandGpuActive: boolean;
  isFaceGpuActive: boolean;
  isPoutCandidateActive?: boolean;
}

export interface InferenceTickPlan {
  runHands: boolean;
  runFace: boolean;
  reason:
    | "idle"
    | "active-model-guard"
    | "hands-only"
    | "face-only-no-hands"
    | "both-within-budget"
    | "hands-priority-stagger-face"
    | "staggered-face-yield-hands"
    | "face-priority-yield-hands"
    | "both-slow-camera-starvation-guard"
    | "both-initial-or-starved";
  effectiveFaceIntervalMs: number;
  staggeredFace: boolean;
  skippedHandsForStaggeredFace: boolean;
}

export function createInferenceSchedulerState(): InferenceSchedulerState {
  return {
    handAvgMs: 0,
    faceAvgMs: 0,
    lastHandDurationMs: 0,
    lastFaceDurationMs: 0,
    handSamples: 0,
    faceSamples: 0,
    lastHandRunAtMs: null,
    lastHandCompletedAtMs: null,
    lastFaceRunAtMs: null,
    lastFaceCadenceMs: 0,
    lastPlannedFaceIntervalMs: FACE_INFERENCE_INTERVAL_GPU_MS,
    skippedHandTicks: 0,
    staggeredFaceTicks: 0,
    overlapBlockedTicks: 0,
    staleFrameTicks: 0,
    staleHoldCancels: 0,
    faceDeferredForStagger: false,
    consecutiveHandSkipsForFace: 0,
    activeModel: "none",
  };
}

export function resetInferenceSchedulerState(state: InferenceSchedulerState): void {
  state.handAvgMs = 0;
  state.faceAvgMs = 0;
  state.lastHandDurationMs = 0;
  state.lastFaceDurationMs = 0;
  state.handSamples = 0;
  state.faceSamples = 0;
  state.lastHandRunAtMs = null;
  state.lastHandCompletedAtMs = null;
  state.lastFaceRunAtMs = null;
  state.lastFaceCadenceMs = 0;
  state.lastPlannedFaceIntervalMs = FACE_INFERENCE_INTERVAL_GPU_MS;
  state.skippedHandTicks = 0;
  state.staggeredFaceTicks = 0;
  state.overlapBlockedTicks = 0;
  state.staleFrameTicks = 0;
  state.staleHoldCancels = 0;
  state.faceDeferredForStagger = false;
  state.consecutiveHandSkipsForFace = 0;
  state.activeModel = "none";
}

export function recordHandInferenceDuration(
  state: InferenceSchedulerState,
  durationMs: number,
  nowMs: number,
  config?: InferenceSchedulerConfig,
  completedAtMs?: number,
): void {
  const alpha = config?.ewmaAlpha ?? DEFAULT_INFERENCE_SCHEDULER_CONFIG.ewmaAlpha;
  const boundedSample =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
      ? Math.min(durationMs, 250)
      : 0;

  state.lastHandDurationMs = boundedSample;
  state.handAvgMs =
    state.handSamples === 0
      ? boundedSample
      : state.handAvgMs * (1 - alpha) + boundedSample * alpha;
  state.handSamples += 1;
  state.lastHandRunAtMs = nowMs;
  state.lastHandCompletedAtMs =
    typeof completedAtMs === "number" && Number.isFinite(completedAtMs)
      ? Math.max(nowMs, completedAtMs)
      : nowMs + boundedSample;
  state.consecutiveHandSkipsForFace = 0;
}

export function recordFaceInferenceDuration(
  state: InferenceSchedulerState,
  durationMs: number,
  nowMs: number,
  config?: InferenceSchedulerConfig,
): void {
  const alpha = config?.ewmaAlpha ?? DEFAULT_INFERENCE_SCHEDULER_CONFIG.ewmaAlpha;
  const boundedSample =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
      ? Math.min(durationMs, 250)
      : 0;

  state.lastFaceDurationMs = boundedSample;
  state.faceAvgMs =
    state.faceSamples === 0
      ? boundedSample
      : state.faceAvgMs * (1 - alpha) + boundedSample * alpha;
  state.faceSamples += 1;
  state.lastFaceCadenceMs =
    state.lastFaceRunAtMs !== null ? Math.max(0, nowMs - state.lastFaceRunAtMs) : 0;
  state.lastFaceRunAtMs = nowMs;
  state.faceDeferredForStagger = false;
}

/**
 * Computes bounded adaptive interval (ms) for face tracking using GPU/CPU delegate status,
 * rolling hand+face inference load, and active-pout responsiveness protection.
 */
export function computeAdaptiveFaceIntervalMs(
  state: Pick<
    InferenceSchedulerState,
    "handAvgMs" | "faceAvgMs" | "lastHandDurationMs" | "handSamples" | "faceSamples"
  >,
  isHandGpuActive: boolean,
  isFaceGpuActive: boolean,
  isPoutCandidateActive = false,
  partialConfig?: InferenceSchedulerConfig,
): number {
  const cfg = { ...DEFAULT_INFERENCE_SCHEDULER_CONFIG, ...partialConfig };
  const bothGpu = isHandGpuActive && isFaceGpuActive;
  const baseIntervalMs = bothGpu ? cfg.baseFaceIntervalGpuMs : cfg.baseFaceIntervalCpuMs;

  const hasRollingMetrics = state.handSamples > 0 || state.faceSamples > 0;
  let intervalMs = baseIntervalMs;

  if (hasRollingMetrics) {
    const combinedLoadMs = state.handAvgMs + state.faceAvgMs;
    const targetLoadBudgetMs = bothGpu ? 16 : 24;
    const overloadMs = Math.max(0, combinedLoadMs - targetLoadBudgetMs);
    const singleHandExcessMs = Math.max(0, state.lastHandDurationMs - 16);
    const effectiveExcessMs = Math.max(overloadMs, singleHandExcessMs);

    if (effectiveExcessMs > 0) {
      intervalMs = baseIntervalMs + effectiveExcessMs * 1.5;
    }
  }

  // Strictly clamp so pout holds, candidate grace windows, and calibration stay accurate
  let clampedMs = Math.max(baseIntervalMs, Math.min(cfg.maxFaceIntervalMs, Math.round(intervalMs)));

  // Protect active CANDIDATE pout hold timing against overly slow face sampling
  if (isPoutCandidateActive) {
    clampedMs = Math.min(clampedMs, cfg.activePoutFaceIntervalCapMs);
  }

  return clampedMs;
}

/**
 * Plans whether hand inference, face inference, or an alternating staggered turn should execute
 * on the current tick while never running face inference without genuine video frame progression.
 */
export function planInferenceTick(
  state: InferenceSchedulerState,
  input: InferenceTickPlanInput,
  partialConfig?: InferenceSchedulerConfig,
): InferenceTickPlan {
  const cfg = { ...DEFAULT_INFERENCE_SCHEDULER_CONFIG, ...partialConfig };
  const effectiveFaceIntervalMs = computeAdaptiveFaceIntervalMs(
    state,
    input.isHandGpuActive,
    input.isFaceGpuActive,
    Boolean(input.isPoutCandidateActive),
    cfg,
  );
  state.lastPlannedFaceIntervalMs = effectiveFaceIntervalMs;

  if (state.activeModel !== "none") {
    state.overlapBlockedTicks += 1;
    return {
      runHands: false,
      runFace: false,
      reason: "active-model-guard",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: false,
    };
  }

  const handEligible = input.isHandModelReady && input.shouldRunHandsByFreshness;
  // Phase 4.6 invariant: NEVER run face detection unless frame pixels genuinely progressed
  const faceFreshEligible = input.isFaceModelReady && input.shouldRunFaceByFreshness;
  const faceElapsedMs =
    state.lastFaceRunAtMs !== null ? input.nowMs - state.lastFaceRunAtMs : Infinity;
  const faceDue = faceFreshEligible && faceElapsedMs >= effectiveFaceIntervalMs;

  if (!handEligible && !faceDue) {
    return {
      runHands: false,
      runFace: false,
      reason: "idle",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: false,
    };
  }

  if (handEligible && !faceDue) {
    state.consecutiveHandSkipsForFace = 0;
    return {
      runHands: true,
      runFace: false,
      reason: "hands-only",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: false,
    };
  }

  if (!handEligible && faceDue) {
    state.faceDeferredForStagger = false;
    return {
      runHands: false,
      runFace: true,
      reason: "face-only-no-hands",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: false,
    };
  }

  // Both hand and face are eligible & due: stagger when combined load or delegate profile benefits
  const hasMeasurements = state.handSamples > 0 && state.faceSamples > 0;
  const combinedRollingCostMs = state.handAvgMs + state.faceAvgMs;
  const needsStagger =
    !hasMeasurements ||
    !input.isHandGpuActive ||
    !input.isFaceGpuActive ||
    combinedRollingCostMs >= cfg.staggerCombinedBudgetMs ||
    state.lastHandDurationMs >= cfg.expensiveFrameDurationMs ||
    state.lastFaceDurationMs >= cfg.expensiveFrameDurationMs ||
    state.faceAvgMs >= cfg.expensiveFrameDurationMs;

  if (!needsStagger) {
    state.faceDeferredForStagger = false;
    state.consecutiveHandSkipsForFace = 0;
    return {
      runHands: true,
      runFace: true,
      reason: "both-within-budget",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: false,
    };
  }

  if (state.lastHandRunAtMs === null) {
    state.faceDeferredForStagger = true;
    state.consecutiveHandSkipsForFace = 0;
    state.staggeredFaceTicks += 1;
    return {
      runHands: true,
      runFace: false,
      reason: "hands-priority-stagger-face",
      effectiveFaceIntervalMs,
      staggeredFace: true,
      skippedHandsForStaggeredFace: false,
    };
  }

  const idleSinceHandCompletedMs =
    state.lastHandCompletedAtMs !== null
      ? Math.max(0, input.nowMs - state.lastHandCompletedAtMs)
      : Infinity;

  // Guarantee a previously deferred face tick ALWAYS executes on its next eligible fresh turn
  if (state.faceDeferredForStagger) {
    state.faceDeferredForStagger = false;
    if (state.consecutiveHandSkipsForFace === 0 && idleSinceHandCompletedMs < cfg.maxHandSkipWaitMs) {
      state.consecutiveHandSkipsForFace = 1;
      state.skippedHandTicks += 1;
      return {
        runHands: false,
        runFace: true,
        reason: "staggered-face-yield-hands",
        effectiveFaceIntervalMs,
        staggeredFace: false,
        skippedHandsForStaggeredFace: true,
      };
    }

    state.consecutiveHandSkipsForFace = 0;
    return {
      runHands: true,
      runFace: true,
      reason: "both-slow-camera-starvation-guard",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: false,
    };
  }

  if (state.consecutiveHandSkipsForFace === 0 && idleSinceHandCompletedMs < cfg.maxHandSkipWaitMs) {
    // Hand finished recently while face is now due: give this single fresh frame strictly to face
    state.faceDeferredForStagger = false;
    state.consecutiveHandSkipsForFace = 1;
    state.skippedHandTicks += 1;
    return {
      runHands: false,
      runFace: true,
      reason: "face-priority-yield-hands",
      effectiveFaceIntervalMs,
      staggeredFace: false,
      skippedHandsForStaggeredFace: true,
    };
  }

  const faceStarvationDeadlineMs = input.isPoutCandidateActive
    ? Math.min(cfg.maxFaceStaggerWaitMs, effectiveFaceIntervalMs + 25)
    : Math.min(cfg.maxFaceStaggerWaitMs, effectiveFaceIntervalMs + 45);

  // Never defer face if it has not yet completed an initial calibration sample after Tick 0
  if (state.lastFaceRunAtMs !== null && faceElapsedMs < faceStarvationDeadlineMs) {
    state.faceDeferredForStagger = true;
    state.consecutiveHandSkipsForFace = 0;
    state.staggeredFaceTicks += 1;
    return {
      runHands: true,
      runFace: false,
      reason: "hands-priority-stagger-face",
      effectiveFaceIntervalMs,
      staggeredFace: true,
      skippedHandsForStaggeredFace: false,
    };
  }

  // Both hand and face waited past starvation thresholds (e.g. slow camera): execute sequentially
  state.faceDeferredForStagger = false;
  state.consecutiveHandSkipsForFace = 0;
  return {
    runHands: true,
    runFace: true,
    reason: "both-slow-camera-starvation-guard",
    effectiveFaceIntervalMs,
    staggeredFace: false,
    skippedHandsForStaggeredFace: false,
  };
}
