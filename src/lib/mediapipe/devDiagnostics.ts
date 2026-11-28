/**
 * devDiagnostics.ts
 *
 * Strictly development-only runtime diagnostics aggregator for Phase 4.7 validation.
 * - No-ops completely in production builds (`process.env.NODE_ENV === "production"`).
 * - Stores ONLY numeric counters, delegates, and lifecycle statuses (never video frames,
 *   pixels, facial landmarks, or user identifiers).
 */

import {
  MediaPipeDelegate,
  MediaPipeModelSource,
  visionRuntime,
  VisionRuntimeStats,
} from "./visionRuntime";
import { InferenceSchedulerState } from "./inferenceScheduler";
import type { PoutDetectionState } from "@/lib/faceTracking/types";

export interface PoutTraceEntry {
  tMs: number;
  phase: string;
  emitted: boolean;
  timerAdvanced: boolean;
  isCandidate: boolean;
  headOrientation: string | null;
  headYawProxy: number | null;
  headPitchProxy: number | null;
  headRollDeg: number | null;
  poseYawDeg: number | null;
  posePitchDeg: number | null;
  selectedBaseOri: string | null;
  hasMatchedBase: boolean;
  orientStable: boolean;
  pitchAligned: boolean;
  mouthWidthNorm: number | null;
  aspectRatio: number | null;
  widthContractionRatio: number | null;
  aspectGainRatio: number | null;
  zProtrusionNorm: number | null;
  zProtrusionDelta: number | null;
  mouthPucker: number | null;
  mouthPuckerDelta: number | null;
  mouthFunnel: number | null;
  mouthSmile: number | null;
  jawOpen: number | null;
  poutConfidence: number;
  holdProgress: number;
  paths: {
    geom: boolean;
    hybrid: boolean;
    front: boolean;
    prot: boolean;
    cross: boolean;
  };
  rejectReason: string | null;
  calmRejectReason: string | null;
}

export interface PoutLiveDiagnostics {
  widthContractionRatio: number | null;
  aspectGainRatio: number | null;
  innerApertureNorm: number | null;
  zProtrusionNorm: number | null;
  zProtrusionDelta: number | null;
  mouthPucker: number | null;
  mouthPuckerDelta: number | null;
  mouthFunnel: number | null;
  mouthSmile: number | null;
  jawOpen: number | null;
  mouthWidthNorm: number | null;
  aspectRatio: number | null;
  poutConfidence: number;
  holdProgress: number;
  phase: string | null;
  headOrientation: string | null;
  headYawProxy: number | null;
  headPitchProxy: number | null;
  headRollDeg: number | null;
  poseYawDeg: number | null;
  posePitchDeg: number | null;
  selectedBaseOri: string | null;
  hasMatchedBase: boolean;
  orientStable: boolean;
  pitchAligned: boolean;
  paths: {
    geom: boolean;
    hybrid: boolean;
    front: boolean;
    prot: boolean;
    cross: boolean;
  };
  rejectReason: string | null;
  timerAdv: boolean;
  emitted: boolean;
}

export interface OverlayDiagnosticCounters {
  activeInstances: number;
  mountCount: number;
  disposeCount: number;
  renderCount: number;
  clearCount: number;
  idleSkipCount: number;
  visible: boolean;
  lastPixelRatio: number | null;
}

export interface RuntimeDiagnosticsSnapshot {
  isDevEnabled: boolean;
  runtime: VisionRuntimeStats;
  lifecycle: {
    handInitCount: number;
    handDisposeCount: number;
    faceInitCount: number;
    faceDisposeCount: number;
  };
  models: {
    hand: {
      ready: boolean;
      delegate: MediaPipeDelegate | null;
      modelSource: MediaPipeModelSource | null;
    };
    face: {
      ready: boolean;
      unavailable: boolean;
      delegate: MediaPipeDelegate | null;
      modelSource: MediaPipeModelSource | null;
    };
  };
  scheduler: {
    handAvgMs: number;
    faceAvgMs: number;
    lastHandDurationMs: number;
    lastFaceDurationMs: number;
    lastFaceCadenceMs: number;
    effectiveFaceIntervalMs: number;
    skippedHandTicks: number;
    staggeredFaceTicks: number;
    overlapBlockedTicks: number;
    staleFrameTicks: number;
    staleHoldCancels: number;
  };
  overlays: {
    palmFlower: OverlayDiagnosticCounters;
    sharedBouquet: OverlayDiagnosticCounters;
  };
  facePipeline: {
    faceScheduledCount: number;
    faceSkippedCount: number;
    lastFaceSkipReason: string | null;
    faceSkipReasons: Record<string, number>;
    faceStartedCount: number;
    faceCompletedCount: number;
    faceNullResultCount: number;
    faceExceptionCount: number;
    lastFaceException: {
      name: string;
      message: string;
      stack: string | null;
    } | null;
    faceLandmarksDetectedCount: number;
    faceBlendshapesPresentCount: number;
    lastFaceTimestampMs: number | null;
    nonMonotonicTimestampCorrections: number;
    firstDetectForVideoCompleted: boolean;
    xnnpackBlendshapeInitNote: string;
    poutEvaluatedCount: number;
    poutCandidateEnteredCount: number;
    lastPoutPhase: string | null;
    flyingKissEmittedCount: number;
    calibration: {
      calibrated: boolean;
      sampleCount: number;
      baselineWidthNorm: number | null;
      baselineAspectRatio: number | null;
      calibratedOrientation: string | null;
      acceptedSamples: number;
      rejectedFrames: number;
      resetCount: number;
      lastRejectReason: string | null;
    };
    poutLive: PoutLiveDiagnostics;
  };
  liveKitSync: {
    kissPublishAttemptCount: number;
    kissPublishSuccessCount: number;
    kissPublishSkippedDisconnectedCount: number;
    kissPublishErrorCount: number;
    bouquetPublishAttemptCount: number;
    bouquetPublishSuccessCount: number;
    bouquetPublishSkippedDisconnectedCount: number;
    bouquetPublishErrorCount: number;
  };
}

function createEmptyPoutLive(): PoutLiveDiagnostics {
  return {
    widthContractionRatio: null,
    aspectGainRatio: null,
    innerApertureNorm: null,
    zProtrusionNorm: null,
    zProtrusionDelta: null,
    mouthPucker: null,
    mouthPuckerDelta: null,
    mouthFunnel: null,
    mouthSmile: null,
    jawOpen: null,
    mouthWidthNorm: null,
    aspectRatio: null,
    poutConfidence: 0,
    holdProgress: 0,
    phase: null,
    headOrientation: null,
    headYawProxy: null,
    headPitchProxy: null,
    headRollDeg: null,
    poseYawDeg: null,
    posePitchDeg: null,
    selectedBaseOri: null,
    hasMatchedBase: false,
    orientStable: true,
    pitchAligned: true,
    paths: { geom: false, hybrid: false, front: false, prot: false, cross: false },
    rejectReason: null,
    timerAdv: false,
    emitted: false,
  };
}

const MAX_POUT_TRACE_ENTRIES = 60;
const POUT_TRACE_THROTTLE_MS = 450;
const poutTraceBuffer: PoutTraceEntry[] = [];
let lastTraceRecordedAtMs = -Infinity;
let lastTraceKey = "";

function createEmptyOverlayCounters(): OverlayDiagnosticCounters {
  return {
    activeInstances: 0,
    mountCount: 0,
    disposeCount: 0,
    renderCount: 0,
    clearCount: 0,
    idleSkipCount: 0,
    visible: false,
    lastPixelRatio: null,
  };
}

const snapshot: RuntimeDiagnosticsSnapshot = {
  isDevEnabled: process.env.NODE_ENV !== "production",
  runtime: visionRuntime.getStats(),
  lifecycle: {
    handInitCount: 0,
    handDisposeCount: 0,
    faceInitCount: 0,
    faceDisposeCount: 0,
  },
  models: {
    hand: {
      ready: false,
      delegate: null,
      modelSource: null,
    },
    face: {
      ready: false,
      unavailable: false,
      delegate: null,
      modelSource: null,
    },
  },
  scheduler: {
    handAvgMs: 0,
    faceAvgMs: 0,
    lastHandDurationMs: 0,
    lastFaceDurationMs: 0,
    lastFaceCadenceMs: 0,
    effectiveFaceIntervalMs: 0,
    skippedHandTicks: 0,
    staggeredFaceTicks: 0,
    overlapBlockedTicks: 0,
    staleFrameTicks: 0,
    staleHoldCancels: 0,
  },
  overlays: {
    palmFlower: createEmptyOverlayCounters(),
    sharedBouquet: createEmptyOverlayCounters(),
  },
  facePipeline: {
    faceScheduledCount: 0,
    faceSkippedCount: 0,
    lastFaceSkipReason: null,
    faceSkipReasons: {},
    faceStartedCount: 0,
    faceCompletedCount: 0,
    faceNullResultCount: 0,
    faceExceptionCount: 0,
    lastFaceException: null,
    faceLandmarksDetectedCount: 0,
    faceBlendshapesPresentCount: 0,
    lastFaceTimestampMs: null,
    nonMonotonicTimestampCorrections: 0,
    firstDetectForVideoCompleted: false,
    xnnpackBlendshapeInitNote:
      "MediaPipe FaceBlendshapesGraph initializes its CPU XNNPACK delegate lazily on first detectForVideo() and emits a non-fatal native C++ stderr INFO line in dev mode; actual JS errors increment faceExceptionCount.",
    poutEvaluatedCount: 0,
    poutCandidateEnteredCount: 0,
    lastPoutPhase: null,
    flyingKissEmittedCount: 0,
    calibration: {
      calibrated: false,
      sampleCount: 0,
      baselineWidthNorm: null,
      baselineAspectRatio: null,
      calibratedOrientation: null,
      acceptedSamples: 0,
      rejectedFrames: 0,
      resetCount: 0,
      lastRejectReason: null,
    },
    poutLive: createEmptyPoutLive(),
  },
  liveKitSync: {
    kissPublishAttemptCount: 0,
    kissPublishSuccessCount: 0,
    kissPublishSkippedDisconnectedCount: 0,
    kissPublishErrorCount: 0,
    bouquetPublishAttemptCount: 0,
    bouquetPublishSuccessCount: 0,
    bouquetPublishSkippedDisconnectedCount: 0,
    bouquetPublishErrorCount: 0,
  },
};

function isDevBrowser(): boolean {
  return process.env.NODE_ENV !== "production" && typeof window !== "undefined";
}

function buildDiagnosticsCopy(): RuntimeDiagnosticsSnapshot {
  return {
    ...snapshot,
    runtime: visionRuntime.getStats(),
    lifecycle: { ...snapshot.lifecycle },
    models: {
      hand: { ...snapshot.models.hand },
      face: { ...snapshot.models.face },
    },
    scheduler: { ...snapshot.scheduler },
    overlays: {
      palmFlower: { ...snapshot.overlays.palmFlower },
      sharedBouquet: { ...snapshot.overlays.sharedBouquet },
    },
    facePipeline: {
      ...snapshot.facePipeline,
      lastFaceException: snapshot.facePipeline.lastFaceException
        ? { ...snapshot.facePipeline.lastFaceException }
        : null,
      faceSkipReasons: { ...snapshot.facePipeline.faceSkipReasons },
      calibration: { ...snapshot.facePipeline.calibration },
      poutLive: {
        ...snapshot.facePipeline.poutLive,
        paths: { ...snapshot.facePipeline.poutLive.paths },
      },
    },
    liveKitSync: { ...snapshot.liveKitSync },
  };
}

function getPoutTraceCopy(): PoutTraceEntry[] {
  return poutTraceBuffer.map((entry) => ({
    ...entry,
    paths: { ...entry.paths },
  }));
}

function attachGlobalDiagnostics(): void {
  if (!isDevBrowser()) return;
  const win = window as unknown as {
    __miAmorRuntimeDiagnostics?: () => RuntimeDiagnosticsSnapshot;
    __miAmorPoutTrace?: () => PoutTraceEntry[];
  };
  if (!win.__miAmorRuntimeDiagnostics) {
    win.__miAmorRuntimeDiagnostics = buildDiagnosticsCopy;
  }
  if (!win.__miAmorPoutTrace) {
    win.__miAmorPoutTrace = getPoutTraceCopy;
  }
}

export function recordDevLifecycleEvent(
  event: "hand-init" | "hand-dispose" | "face-init" | "face-dispose",
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  snapshot.runtime = visionRuntime.getStats();
  if (event === "hand-init") snapshot.lifecycle.handInitCount += 1;
  else if (event === "hand-dispose") snapshot.lifecycle.handDisposeCount += 1;
  else if (event === "face-init") snapshot.lifecycle.faceInitCount += 1;
  else if (event === "face-dispose") snapshot.lifecycle.faceDisposeCount += 1;
}

export function updateDevModelSnapshot(
  model: "hand" | "face",
  info: {
    ready: boolean;
    unavailable?: boolean;
    delegate: MediaPipeDelegate | null;
    modelSource: MediaPipeModelSource | null;
  },
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  snapshot.runtime = visionRuntime.getStats();
  if (model === "hand") {
    snapshot.models.hand.ready = info.ready;
    snapshot.models.hand.delegate = info.delegate;
    snapshot.models.hand.modelSource = info.modelSource;
  } else {
    snapshot.models.face.ready = info.ready;
    snapshot.models.face.unavailable = Boolean(info.unavailable);
    snapshot.models.face.delegate = info.delegate;
    snapshot.models.face.modelSource = info.modelSource;
  }
}

export function syncDevSchedulerSnapshot(state: InferenceSchedulerState): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  snapshot.scheduler.handAvgMs = Number(state.handAvgMs.toFixed(2));
  snapshot.scheduler.faceAvgMs = Number(state.faceAvgMs.toFixed(2));
  snapshot.scheduler.lastHandDurationMs = Number(state.lastHandDurationMs.toFixed(2));
  snapshot.scheduler.lastFaceDurationMs = Number(state.lastFaceDurationMs.toFixed(2));
  snapshot.scheduler.lastFaceCadenceMs = Number(state.lastFaceCadenceMs.toFixed(1));
  snapshot.scheduler.effectiveFaceIntervalMs = state.lastPlannedFaceIntervalMs;
  snapshot.scheduler.skippedHandTicks = state.skippedHandTicks;
  snapshot.scheduler.staggeredFaceTicks = state.staggeredFaceTicks;
  snapshot.scheduler.overlapBlockedTicks = state.overlapBlockedTicks;
  snapshot.scheduler.staleFrameTicks = state.staleFrameTicks;
  snapshot.scheduler.staleHoldCancels = state.staleHoldCancels;
}

export function recordDevOverlayMount(
  overlay: "palmFlower" | "sharedBouquet",
  pixelRatio?: number,
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const entry = snapshot.overlays[overlay];
  entry.activeInstances += 1;
  entry.mountCount += 1;
  if (typeof pixelRatio === "number") {
    entry.lastPixelRatio = pixelRatio;
  }
}

export function recordDevOverlayDispose(overlay: "palmFlower" | "sharedBouquet"): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const entry = snapshot.overlays[overlay];
  entry.activeInstances = Math.max(0, entry.activeInstances - 1);
  entry.disposeCount += 1;
}

export function recordDevOverlayFrame(
  overlay: "palmFlower" | "sharedBouquet",
  outcome: "render" | "clear" | "idle-skip",
  pixelRatio?: number,
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const entry = snapshot.overlays[overlay];
  if (outcome === "render") {
    entry.renderCount += 1;
    entry.visible = true;
  } else if (outcome === "clear") {
    entry.clearCount += 1;
    entry.visible = false;
  } else {
    entry.idleSkipCount += 1;
  }
  if (typeof pixelRatio === "number") {
    entry.lastPixelRatio = pixelRatio;
  }
}

export function recordDevFaceSkipped(reason: string): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const fp = snapshot.facePipeline;
  fp.faceSkippedCount += 1;
  fp.lastFaceSkipReason = reason;
  fp.faceSkipReasons[reason] = (fp.faceSkipReasons[reason] ?? 0) + 1;
}

export function recordDevFacePipelineEvent(
  event:
    | "scheduled"
    | "started"
    | "completed"
    | "null-result"
    | "exception"
    | "landmarks-detected"
    | "blendshapes-present",
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const fp = snapshot.facePipeline;
  if (event === "scheduled") fp.faceScheduledCount += 1;
  else if (event === "started") fp.faceStartedCount += 1;
  else if (event === "completed") fp.faceCompletedCount += 1;
  else if (event === "null-result") fp.faceNullResultCount += 1;
  else if (event === "exception") fp.faceExceptionCount += 1;
  else if (event === "landmarks-detected") fp.faceLandmarksDetectedCount += 1;
  else if (event === "blendshapes-present") fp.faceBlendshapesPresentCount += 1;
}

export function recordDevFaceException(error: unknown): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const fp = snapshot.facePipeline;
  fp.faceExceptionCount += 1;
  if (error instanceof Error) {
    fp.lastFaceException = {
      name: error.name || "Error",
      message: error.message || "Unknown error",
      stack: error.stack ? error.stack.slice(0, 1200) : null,
    };
  } else {
    fp.lastFaceException = {
      name: "NonErrorException",
      message: String(error),
      stack: null,
    };
  }
}

export function recordDevFaceTimestamp(timestampMs: number, wasCorrected: boolean): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const fp = snapshot.facePipeline;
  fp.lastFaceTimestampMs = Number(timestampMs.toFixed(2));
  if (wasCorrected) {
    fp.nonMonotonicTimestampCorrections += 1;
  }
}

function roundNum(val: number | null | undefined, digits = 3): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  const factor = Math.pow(10, digits);
  return Math.round(val * factor) / factor;
}

export function recordDevFirstFaceDetectCompleted(): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  snapshot.facePipeline.firstDetectForVideoCompleted = true;
}

export function recordDevPoutEvaluation(
  phase: string,
  justTriggered: boolean,
  poutState?: PoutDetectionState | null,
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const fp = snapshot.facePipeline;
  fp.poutEvaluatedCount += 1;
  if (phase === "CANDIDATE" && fp.lastPoutPhase !== "CANDIDATE") {
    fp.poutCandidateEnteredCount += 1;
  }
  fp.lastPoutPhase = phase;
  if (justTriggered) {
    fp.flyingKissEmittedCount += 1;
  }

  if (poutState) {
    fp.calibration.calibrated = Boolean(poutState.baseline?.isCalibrated);
    fp.calibration.sampleCount = poutState.baseline?.sampleCount ?? 0;
    fp.calibration.baselineWidthNorm = roundNum(poutState.baseline?.mouthWidthNorm, 3);
    fp.calibration.baselineAspectRatio = roundNum(poutState.baseline?.aspectRatio, 3);
    fp.calibration.calibratedOrientation = poutState.baseline?.calibratedOrientation ?? null;
    if (poutState.calibrationDiagnostics) {
      fp.calibration.acceptedSamples = poutState.calibrationDiagnostics.acceptedSamples;
      fp.calibration.rejectedFrames = poutState.calibrationDiagnostics.rejectedFrames;
      fp.calibration.resetCount = poutState.calibrationDiagnostics.resetCount;
      fp.calibration.lastRejectReason = poutState.calibrationDiagnostics.lastRejectReason;
    }

    const m = poutState.metrics;
    const pd = m?.pathDiagnostics;
    const live = fp.poutLive;
    live.widthContractionRatio = roundNum(m?.widthContractionRatio, 3);
    live.aspectGainRatio = roundNum(m?.aspectGainRatio, 3);
    live.innerApertureNorm = roundNum(m?.innerApertureNorm, 3);
    live.zProtrusionNorm = roundNum(m?.zProtrusionNorm, 3);
    live.zProtrusionDelta = roundNum(m?.zProtrusionDelta, 3);
    live.mouthPucker = roundNum(m?.blendshapePucker, 3);
    live.mouthPuckerDelta = roundNum(pd?.puckerDelta, 3);
    live.mouthFunnel = roundNum(m?.blendshapeFunnel, 3);
    live.mouthSmile = roundNum(m?.blendshapeSmile, 3);
    live.jawOpen = roundNum(m?.blendshapeJawOpen, 3);
    live.mouthWidthNorm = roundNum(m?.mouthWidthNorm, 3);
    live.aspectRatio = roundNum(m?.aspectRatio, 3);
    live.poutConfidence = roundNum(m?.poutConfidence, 3) ?? 0;
    live.holdProgress = roundNum(poutState.holdProgress, 3) ?? 0;
    live.phase = poutState.phase;
    live.headOrientation = m?.headOrientation ?? null;
    live.headYawProxy = roundNum(m?.headYawProxy, 3);
    live.headPitchProxy = roundNum(m?.headPitchProxy, 3);
    live.headRollDeg = roundNum(m?.headRollDeg, 1);
    live.poseYawDeg = roundNum(m?.headPoseYawDeg, 1);
    live.posePitchDeg = roundNum(m?.headPosePitchDeg, 1);
    live.selectedBaseOri = pd?.selectedBaselineOrientation ?? null;
    live.hasMatchedBase = Boolean(pd?.hasMatchingBaseline);
    live.orientStable = pd?.isOrientationStable ?? true;
    live.pitchAligned = pd?.isPitchAligned ?? true;
    live.paths = {
      geom: Boolean(pd?.meetsGeometricPout),
      hybrid: Boolean(pd?.meetsHybridPout),
      front: Boolean(pd?.meetsFrontPout),
      prot: Boolean(pd?.meetsProtrusionPout),
      cross: Boolean(pd?.meetsCrossOrientationPout),
    };
    live.rejectReason = pd?.poseRejectionReason ?? null;
    live.timerAdv = Boolean(poutState.timerAdvanced);
    live.emitted = justTriggered;

    const nowTs = fp.lastFaceTimestampMs ?? Date.now();
    const traceKey = `${poutState.phase}|${live.headOrientation ?? ""}|${live.selectedBaseOri ?? ""}|${live.rejectReason ?? ""}|${Boolean(m?.isPoutCandidate)}`;
    const isInterestingEvent =
      justTriggered ||
      phase === "CANDIDATE" ||
      Boolean(m?.isPoutCandidate) ||
      live.timerAdv ||
      traceKey !== lastTraceKey;
    if (isInterestingEvent || nowTs - lastTraceRecordedAtMs >= POUT_TRACE_THROTTLE_MS) {
      lastTraceRecordedAtMs = nowTs;
      lastTraceKey = traceKey;
      poutTraceBuffer.push({
        tMs: Math.round(nowTs),
        phase: poutState.phase,
        emitted: justTriggered,
        timerAdvanced: live.timerAdv,
        isCandidate: Boolean(m?.isPoutCandidate),
        headOrientation: live.headOrientation,
        headYawProxy: live.headYawProxy,
        headPitchProxy: live.headPitchProxy,
        headRollDeg: live.headRollDeg,
        poseYawDeg: live.poseYawDeg,
        posePitchDeg: live.posePitchDeg,
        selectedBaseOri: live.selectedBaseOri,
        hasMatchedBase: live.hasMatchedBase,
        orientStable: live.orientStable,
        pitchAligned: live.pitchAligned,
        mouthWidthNorm: live.mouthWidthNorm,
        aspectRatio: live.aspectRatio,
        widthContractionRatio: live.widthContractionRatio,
        aspectGainRatio: live.aspectGainRatio,
        zProtrusionNorm: live.zProtrusionNorm,
        zProtrusionDelta: live.zProtrusionDelta,
        mouthPucker: live.mouthPucker,
        mouthPuckerDelta: live.mouthPuckerDelta,
        mouthFunnel: live.mouthFunnel,
        mouthSmile: live.mouthSmile,
        jawOpen: live.jawOpen,
        poutConfidence: live.poutConfidence,
        holdProgress: live.holdProgress,
        paths: { ...live.paths },
        rejectReason: live.rejectReason,
        calmRejectReason: pd?.calmRejectReason ?? null,
      });
      if (poutTraceBuffer.length > MAX_POUT_TRACE_ENTRIES) {
        poutTraceBuffer.shift();
      }
    }
  }
}

export function recordDevDataPublishOutcome(
  channel: "kiss" | "bouquet",
  outcome: "attempt" | "sent" | "skipped-disconnected" | "error",
): void {
  if (!isDevBrowser()) return;
  attachGlobalDiagnostics();
  const lk = snapshot.liveKitSync;
  if (channel === "kiss") {
    if (outcome === "attempt") lk.kissPublishAttemptCount += 1;
    else if (outcome === "sent") lk.kissPublishSuccessCount += 1;
    else if (outcome === "skipped-disconnected") lk.kissPublishSkippedDisconnectedCount += 1;
    else lk.kissPublishErrorCount += 1;
  } else {
    if (outcome === "attempt") lk.bouquetPublishAttemptCount += 1;
    else if (outcome === "sent") lk.bouquetPublishSuccessCount += 1;
    else if (outcome === "skipped-disconnected") lk.bouquetPublishSkippedDisconnectedCount += 1;
    else lk.bouquetPublishErrorCount += 1;
  }
}

export function resetDevDiagnosticsForTests(): void {
  snapshot.lifecycle = {
    handInitCount: 0,
    handDisposeCount: 0,
    faceInitCount: 0,
    faceDisposeCount: 0,
  };
  snapshot.models = {
    hand: { ready: false, delegate: null, modelSource: null },
    face: { ready: false, unavailable: false, delegate: null, modelSource: null },
  };
  snapshot.scheduler = {
    handAvgMs: 0,
    faceAvgMs: 0,
    lastHandDurationMs: 0,
    lastFaceDurationMs: 0,
    lastFaceCadenceMs: 0,
    effectiveFaceIntervalMs: 0,
    skippedHandTicks: 0,
    staggeredFaceTicks: 0,
    overlapBlockedTicks: 0,
    staleFrameTicks: 0,
    staleHoldCancels: 0,
  };
  snapshot.overlays = {
    palmFlower: createEmptyOverlayCounters(),
    sharedBouquet: createEmptyOverlayCounters(),
  };
  snapshot.facePipeline = {
    faceScheduledCount: 0,
    faceSkippedCount: 0,
    lastFaceSkipReason: null,
    faceSkipReasons: {},
    faceStartedCount: 0,
    faceCompletedCount: 0,
    faceNullResultCount: 0,
    faceExceptionCount: 0,
    lastFaceException: null,
    faceLandmarksDetectedCount: 0,
    faceBlendshapesPresentCount: 0,
    lastFaceTimestampMs: null,
    nonMonotonicTimestampCorrections: 0,
    firstDetectForVideoCompleted: false,
    xnnpackBlendshapeInitNote: snapshot.facePipeline.xnnpackBlendshapeInitNote,
    poutEvaluatedCount: 0,
    poutCandidateEnteredCount: 0,
    lastPoutPhase: null,
    flyingKissEmittedCount: 0,
    calibration: {
      calibrated: false,
      sampleCount: 0,
      baselineWidthNorm: null,
      baselineAspectRatio: null,
      calibratedOrientation: null,
      acceptedSamples: 0,
      rejectedFrames: 0,
      resetCount: 0,
      lastRejectReason: null,
    },
    poutLive: createEmptyPoutLive(),
  };
  poutTraceBuffer.length = 0;
  lastTraceRecordedAtMs = -Infinity;
  lastTraceKey = "";
  snapshot.liveKitSync = {
    kissPublishAttemptCount: 0,
    kissPublishSuccessCount: 0,
    kissPublishSkippedDisconnectedCount: 0,
    kissPublishErrorCount: 0,
    bouquetPublishAttemptCount: 0,
    bouquetPublishSuccessCount: 0,
    bouquetPublishSkippedDisconnectedCount: 0,
    bouquetPublishErrorCount: 0,
  };
}
