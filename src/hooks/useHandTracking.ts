"use client";

import { useEffect, useRef, useState } from "react";
import {
  HandTrackingStatus,
  HandTrackingResult,
  HandTrackingListener,
  HandGesture,
} from "@/lib/handTracking/types";
import { handLandmarkerManager } from "@/lib/handTracking/handLandmarkerManager";
import {
  FaceTrackingResult,
  FaceTrackingStatus,
} from "@/lib/faceTracking/types";
import { faceLandmarkerManager } from "@/lib/faceTracking/faceLandmarkerManager";
import {
  createVideoFrameFreshnessState,
  evaluateVideoFrameFreshness,
  resetVideoFrameFreshnessState,
} from "@/lib/faceTracking/frameFreshness";
import {
  createInferenceSchedulerState,
  FACE_INFERENCE_INTERVAL_CPU_MS,
  FACE_INFERENCE_INTERVAL_GPU_MS,
  planInferenceTick,
  recordFaceInferenceDuration,
  recordHandInferenceDuration,
  resetInferenceSchedulerState,
} from "@/lib/mediapipe/inferenceScheduler";
import { isMediaPipeAbortError } from "@/lib/mediapipe/visionRuntime";
import {
  recordDevFaceException,
  recordDevFacePipelineEvent,
  recordDevFaceSkipped,
  recordDevLifecycleEvent,
  recordDevPoutEvaluation,
  syncDevSchedulerSnapshot,
  updateDevModelSnapshot,
} from "@/lib/mediapipe/devDiagnostics";

export interface UseHandTrackingOptions {
  videoElement: HTMLVideoElement | null;
  enabled: boolean;
  onResults?: HandTrackingListener;
  enableFaceTracking?: boolean;
  onFaceResults?: (result: FaceTrackingResult) => void;
}

export interface UseHandTrackingReturn {
  status: HandTrackingStatus;
  errorMessage: string | null;
  handsCount: number;
  fps: number;
  latestResultRef: React.RefObject<HandTrackingResult | null>;
  isGpuAccelerated: boolean;
  activeGesture: HandGesture;
  faceStatus: FaceTrackingStatus;
  latestFaceResultRef: React.RefObject<FaceTrackingResult | null>;
}

// Safety minimum interval (10ms ~ 100fps ceiling) to prevent runaway microtask loops
// while eliminating the 33ms quantisation cliff that previously delayed frame processing.
const SAFETY_MIN_INTERVAL_MS = 10;

const SCHEDULER_CONFIG = {
  baseFaceIntervalGpuMs: FACE_INFERENCE_INTERVAL_GPU_MS,
  baseFaceIntervalCpuMs: FACE_INFERENCE_INTERVAL_CPU_MS,
} as const;

export function useHandTracking({
  videoElement,
  enabled,
  onResults,
  enableFaceTracking = false,
  onFaceResults,
}: UseHandTrackingOptions): UseHandTrackingReturn {
  const [isModelReady, setIsModelReady] = useState<boolean>(false);
  const [internalStatus, setInternalStatus] = useState<HandTrackingStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [handsCount, setHandsCount] = useState<number>(0);
  const [fps, setFps] = useState<number>(0);
  const [isGpuAccelerated, setIsGpuAccelerated] = useState<boolean>(true);
  const [activeGesture, setActiveGesture] = useState<HandGesture>("NONE");
  const activeGestureRef = useRef<HandGesture>("NONE");

  // Coordinated FaceLandmarker state (shares the same camera & frame loop)
  const [isFaceModelReady, setIsFaceModelReady] = useState<boolean>(false);
  const [faceUnavailable, setFaceUnavailable] = useState<boolean>(false);
  const [internalFaceStatus, setInternalFaceStatus] = useState<FaceTrackingStatus>("loading");
  const currentFaceStatusRef = useRef<FaceTrackingStatus>("loading");
  const latestFaceResultRef = useRef<FaceTrackingResult | null>(null);
  const inferenceSchedulerRef = useRef(createInferenceSchedulerState());

  const onFaceResultsRef = useRef(onFaceResults);
  useEffect(() => {
    onFaceResultsRef.current = onFaceResults;
  }, [onFaceResults]);

  const latestResultRef = useRef<HandTrackingResult | null>(null);
  const onResultsRef = useRef(onResults);
  useEffect(() => {
    onResultsRef.current = onResults;
  }, [onResults]);

  const lastInferenceTimeRef = useRef<number>(0);
  const frameCountRef = useRef<number>(0);
  const lastFpsCalcTimeRef = useRef<number>(0);
  const fpsRef = useRef<number>(0);
  const isInferencingRef = useRef<boolean>(false);
  const frameFreshnessRef = useRef(createVideoFrameFreshnessState());
  const latestPresentedFramesRef = useRef<number | null>(null);
  const lastVideoTrackIdRef = useRef<string | null>(null);

  // Status stabilization refs (prevents React re-render thrashing during rapid hand movement)
  const currentStatusRef = useRef<HandTrackingStatus>("loading");
  const currentHandsCountRef = useRef<number>(0);
  const lastHandDetectedTimeRef = useRef<number>(0);
  const scheduledFrameTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Derive effective status to avoid cascading setState calls in effects
  const status: HandTrackingStatus =
    !enabled || !videoElement
      ? "waiting-camera"
      : !isModelReady
        ? "loading"
        : internalStatus;

  const faceStatus: FaceTrackingStatus = !enableFaceTracking
    ? "idle"
    : !enabled || !videoElement
      ? "waiting-camera"
      : faceUnavailable
        ? "unavailable"
        : !isFaceModelReady
          ? "loading"
          : internalFaceStatus;

  const effectiveHandsCount = !enabled || !videoElement || !isModelReady ? 0 : handsCount;

  // 1. Asynchronously initialize MediaPipe HandLandmarker and FaceLandmarker sequentially
  //    to share one WASM runtime without concurrent model/shader compilation spikes.
  useEffect(() => {
    let isCancelled = false;

    if (!enabled) {
      return;
    }

    const initializeSequentially = async () => {
      try {
        await handLandmarkerManager.initialize();
        if (isCancelled) return;
        setIsModelReady(true);
        setIsGpuAccelerated(handLandmarkerManager.getIsGpuActive());
        setErrorMessage(null);
        setInternalStatus("ready");
        recordDevLifecycleEvent("hand-init");
        updateDevModelSnapshot("hand", {
          ready: true,
          delegate: handLandmarkerManager.getActiveDelegate(),
          modelSource: handLandmarkerManager.getModelSource(),
        });
      } catch (err) {
        if (isCancelled) return;
        if (isMediaPipeAbortError(err)) return;
        console.error("MediaPipe initialization error:", err);
        updateDevModelSnapshot("hand", {
          ready: false,
          delegate: handLandmarkerManager.getActiveDelegate(),
          modelSource: handLandmarkerManager.getModelSource(),
        });
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Failed to initialize MediaPipe HandLandmarker.",
        );
        setInternalStatus("error");
      }

      if (isCancelled || !enableFaceTracking) {
        return;
      }

      try {
        await faceLandmarkerManager.initialize();
        if (isCancelled) return;
        setFaceUnavailable(false);
        setIsFaceModelReady(true);
        setInternalFaceStatus("ready");
        recordDevLifecycleEvent("face-init");
        updateDevModelSnapshot("face", {
          ready: true,
          unavailable: false,
          delegate: faceLandmarkerManager.getActiveDelegate(),
          modelSource: faceLandmarkerManager.getModelSource(),
        });
      } catch (err) {
        if (isCancelled) return;
        if (isMediaPipeAbortError(err)) return;
        console.warn("MediaPipe FaceLandmarker unavailable (hand tracking continues):", err);
        updateDevModelSnapshot("face", {
          ready: false,
          unavailable: true,
          delegate: faceLandmarkerManager.getActiveDelegate(),
          modelSource: faceLandmarkerManager.getModelSource(),
        });
        setFaceUnavailable(true);
        setInternalFaceStatus("unavailable");
      }
    };

    void initializeSequentially();

    return () => {
      isCancelled = true;
    };
  }, [enabled, enableFaceTracking]);

  // 2. Immediate-Dispatch Hardware Frame Inference Loop (Unified Hand + Throttled Face):
  // - Single rVFC + rAF loop reuses the existing local camera video element with zero competing loops.
  // - Resets facial pout baseline/hold state automatically on camera toggle, switch, or unmount.
  useEffect(() => {
    if (!enabled || !videoElement || (!isModelReady && (!enableFaceTracking || !isFaceModelReady))) {
      return;
    }

    let isRunning = true;
    let rvfcHandle: number | null = null;
    let rafHandle: number | null = null;
    let hasNewHardwareFrame = false;
    let hardwareFrameCaptureTime = performance.now();
    const freshnessState = frameFreshnessRef.current;
    const schedulerState = inferenceSchedulerRef.current;
    resetVideoFrameFreshnessState(freshnessState);
    resetInferenceSchedulerState(schedulerState);
    latestPresentedFramesRef.current = null;

    // Check if requestVideoFrameCallback is supported
    const hasRvfc =
      typeof (videoElement as unknown as { requestVideoFrameCallback?: unknown })
        .requestVideoFrameCallback === "function";

    // Core inference execution unit
    const runInference = (captureTime: number) => {
      if (!isRunning || isInferencingRef.current) return;

      const now = performance.now();
      const elapsed = now - lastInferenceTimeRef.current;
      if (elapsed < SAFETY_MIN_INTERVAL_MS) {
        // Schedule next hardware frame to execute as soon as safety interval elapses (never drop frames)
        if (hasNewHardwareFrame && !scheduledFrameTimeoutRef.current) {
          scheduledFrameTimeoutRef.current = setTimeout(() => {
            scheduledFrameTimeoutRef.current = null;
            if (isRunning && !isInferencingRef.current) {
              runInference(hardwareFrameCaptureTime);
            }
          }, SAFETY_MIN_INTERVAL_MS - elapsed);
        }
        return;
      }

      // Check if video element is ready for inference
      const isVideoValid =
        videoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        videoElement.videoWidth > 0 &&
        videoElement.videoHeight > 0 &&
        !videoElement.paused &&
        !videoElement.ended;

      if (!isVideoValid) {
        if (enableFaceTracking && isFaceModelReady) {
          recordDevFaceSkipped("video-not-ready");
        }
        return;
      }

      // Reset face detector cleanly if underlying live stream track swaps without disabling video
      const srcStream = videoElement.srcObject as MediaStream | null | undefined;
      const activeVideoTrackId =
        srcStream && typeof srcStream.getVideoTracks === "function"
          ? (srcStream.getVideoTracks()[0]?.id ?? null)
          : null;
      if (
        activeVideoTrackId !== null &&
        lastVideoTrackIdRef.current !== null &&
        activeVideoTrackId !== lastVideoTrackIdRef.current
      ) {
        resetVideoFrameFreshnessState(freshnessState);
        schedulerState.lastFaceRunAtMs = null;
        schedulerState.lastHandCompletedAtMs = null;
        schedulerState.faceDeferredForStagger = false;
        schedulerState.consecutiveHandSkipsForFace = 0;
        latestPresentedFramesRef.current = null;
        faceLandmarkerManager.resetDetector(false);
      }
      if (activeVideoTrackId !== null) {
        lastVideoTrackIdRef.current = activeVideoTrackId;
      }

      const decodedFrames =
        typeof (
          videoElement as HTMLVideoElement & {
            getVideoPlaybackQuality?: () => { totalVideoFrames?: number };
          }
        ).getVideoPlaybackQuality === "function"
          ? ((
            videoElement as HTMLVideoElement & {
              getVideoPlaybackQuality: () => { totalVideoFrames?: number };
            }
          ).getVideoPlaybackQuality()?.totalVideoFrames ?? null)
          : null;

      const freshness = evaluateVideoFrameFreshness(freshnessState, {
        currentVideoTime: videoElement.currentTime,
        hasHardwareFrame: hasNewHardwareFrame,
        presentedFrames: latestPresentedFramesRef.current,
        decodedFrames,
        nowMs: now,
        elapsedSinceInferenceMs: elapsed,
      });

      if (!freshness.hasFrameProgressed) {
        schedulerState.staleFrameTicks += 1;
      }

      if (enableFaceTracking && isFaceModelReady && freshness.shouldCancelPendingFaceHold) {
        schedulerState.staleHoldCancels += 1;
        faceLandmarkerManager.cancelPendingHold();
      }

      hasNewHardwareFrame = false;

      const isPoutCandidateActive =
        latestFaceResultRef.current?.poutState?.phase === "CANDIDATE";

      const tickPlan = planInferenceTick(
        schedulerState,
        {
          nowMs: now,
          shouldRunHandsByFreshness: freshness.shouldRunHands,
          shouldRunFaceByFreshness: freshness.shouldRunFace,
          isHandModelReady: isModelReady,
          isFaceModelReady: enableFaceTracking && isFaceModelReady,
          isHandGpuActive: handLandmarkerManager.getIsGpuActive(),
          isFaceGpuActive: faceLandmarkerManager.getIsGpuActive(),
          isPoutCandidateActive,
        },
        SCHEDULER_CONFIG,
      );

      if (enableFaceTracking && isFaceModelReady) {
        if (tickPlan.runFace) {
          recordDevFacePipelineEvent("scheduled");
        } else {
          const skipReason = !freshness.shouldRunFace
            ? "stale-frame"
            : tickPlan.reason === "active-model-guard"
              ? "active-model-guard"
              : tickPlan.staggeredFace
                ? "staggered-for-hands"
                : "interval-not-elapsed";
          recordDevFaceSkipped(skipReason);
        }
      }

      if (!tickPlan.runHands && !tickPlan.runFace) {
        syncDevSchedulerSnapshot(schedulerState);
        return;
      }

      isInferencingRef.current = true;
      lastInferenceTimeRef.current = now;

      try {
        if (tickPlan.runHands && schedulerState.activeModel === "none") {
          let result: HandTrackingResult | null = null;
          let handDurationMs = 0;
          let handEndTime = now;

          schedulerState.activeModel = "hand";
          try {
            const inferenceStartTime = performance.now();
            result = handLandmarkerManager.detectVideo(videoElement, captureTime);
            handEndTime = performance.now();
            handDurationMs = Math.max(0, handEndTime - inferenceStartTime);
          } finally {
            schedulerState.activeModel = "none";
          }

          recordHandInferenceDuration(
            schedulerState,
            handDurationMs,
            now,
            SCHEDULER_CONFIG,
            handEndTime,
          );

          if (result) {
            // Record empirical latency metrics on the result
            result.inferenceDurationMs = handDurationMs;
            result.captureTimestampMs = captureTime;

            // Calculate running FPS over 1-second window
            frameCountRef.current += 1;
            const fpsElapsed = now - lastFpsCalcTimeRef.current;
            if (fpsElapsed >= 1000) {
              const currentFps = Math.round((frameCountRef.current * 1000) / fpsElapsed);
              if (fpsRef.current !== currentFps) {
                fpsRef.current = currentFps;
                setFps(currentFps); // Update UI indicator only when value changes
              }
              frameCountRef.current = 0;
              lastFpsCalcTimeRef.current = now;
            }

            result.fps = fpsRef.current;

            const detectedCount = result.hands.length;

            // Bounded tracking-loss grace period:
            if (detectedCount > 0) {
              lastHandDetectedTimeRef.current = now;
              result.isReacquiring = false;
            } else {
              const timeSinceHand = lastHandDetectedTimeRef.current > 0 ? now - lastHandDetectedTimeRef.current : 9999;
              const isWithinGrace = timeSinceHand < 200;
              result.isReacquiring = isWithinGrace;
              result.trackingLossDurationMs = timeSinceHand;
            }

            // Store continuous landmarks in ref for 3D flowers
            latestResultRef.current = result;
            onResultsRef.current?.(result);

            // Synchronize active gesture state when it changes
            const nextGesture = result.activeGesture || "NONE";
            if (nextGesture !== activeGestureRef.current) {
              activeGestureRef.current = nextGesture;
              setActiveGesture(nextGesture);
            }

            // Stabilize discrete status badge updates with responsive reacquisition
            if (detectedCount > 0) {
              if (currentHandsCountRef.current !== detectedCount) {
                currentHandsCountRef.current = detectedCount;
                setHandsCount(detectedCount);
              }
              const nextStatus: HandTrackingStatus =
                detectedCount === 1 ? "one-hand" : "two-hands";
              if (currentStatusRef.current !== nextStatus) {
                currentStatusRef.current = nextStatus;
                setInternalStatus(nextStatus);
              }
            } else {
              if (currentHandsCountRef.current !== 0) {
                currentHandsCountRef.current = 0;
                setHandsCount(0);
              }
              const timeSinceHand = lastHandDetectedTimeRef.current > 0 ? now - lastHandDetectedTimeRef.current : 9999;
              if (timeSinceHand < 200) {
                if (currentStatusRef.current !== "reacquiring") {
                  currentStatusRef.current = "reacquiring";
                  setInternalStatus("reacquiring");
                }
              } else {
                if (currentStatusRef.current !== "ready") {
                  currentStatusRef.current = "ready";
                  setInternalStatus("ready");
                }
              }
            }
          }
        }

        // Staggered, non-overlapping adaptive face-landmark pout detection gated strictly on fresh frames
        if (tickPlan.runFace && schedulerState.activeModel === "none") {
          let faceResult: FaceTrackingResult | null = null;
          let faceDurationMs = 0;

          schedulerState.activeModel = "face";
          recordDevFacePipelineEvent("started");
          try {
            const faceStartTime = performance.now();
            const faceTimestampMs = tickPlan.runHands ? faceStartTime : now;
            faceResult = faceLandmarkerManager.detectVideo(videoElement, faceTimestampMs);
            faceDurationMs = Math.max(
              0,
              performance.now() - faceStartTime,
              faceResult?.inferenceDurationMs ?? 0,
            );
          } catch (faceErr) {
            recordDevFaceException(faceErr);
            throw faceErr;
          } finally {
            schedulerState.activeModel = "none";
          }

          recordFaceInferenceDuration(schedulerState, faceDurationMs, now, SCHEDULER_CONFIG);

          if (faceResult) {
            recordDevFacePipelineEvent("completed");
            if (faceResult.landmarks) {
              recordDevFacePipelineEvent("landmarks-detected");
            }
            recordDevPoutEvaluation(
              faceResult.poutState.phase,
              faceResult.poutState.justTriggered,
              faceResult.poutState,
            );

            latestFaceResultRef.current = faceResult;
            onFaceResultsRef.current?.(faceResult);

            const nextFaceStatus: FaceTrackingStatus = faceResult.landmarks
              ? "tracking"
              : "ready";
            if (currentFaceStatusRef.current !== nextFaceStatus) {
              currentFaceStatusRef.current = nextFaceStatus;
              setInternalFaceStatus(nextFaceStatus);
            }
          } else {
            recordDevFacePipelineEvent("null-result");
          }
        }
        syncDevSchedulerSnapshot(schedulerState);
      } catch (inferenceErr) {
        console.warn("Tracking frame inference error:", inferenceErr);
      } finally {
        isInferencingRef.current = false;

        // Immediately dispatch any newly decoded hardware frame, respecting the minimum safety gap
        if (isRunning && hasNewHardwareFrame) {
          const nowAfter = performance.now();
          const elapsedSinceStart = nowAfter - lastInferenceTimeRef.current;
          const waitMs = Math.max(0, SAFETY_MIN_INTERVAL_MS - elapsedSinceStart);

          if (waitMs <= 1) {
            queueMicrotask(() => {
              if (isRunning && !isInferencingRef.current && hasNewHardwareFrame) {
                runInference(hardwareFrameCaptureTime);
              }
            });
          } else if (!scheduledFrameTimeoutRef.current) {
            scheduledFrameTimeoutRef.current = setTimeout(() => {
              scheduledFrameTimeoutRef.current = null;
              if (isRunning && !isInferencingRef.current && hasNewHardwareFrame) {
                runInference(hardwareFrameCaptureTime);
              }
            }, waitMs);
          }
        }
      }
    };

    // Hardware frame notification (called by browser directly when a new frame is decoded)
    const onHardwareFrame = (
      now?: number,
      metadata?: { presentationTime?: number; presentedFrames?: number },
    ) => {
      if (!isRunning) return;
      hasNewHardwareFrame = true;
      latestPresentedFramesRef.current =
        typeof metadata?.presentedFrames === "number" ? metadata.presentedFrames : null;
      hardwareFrameCaptureTime = metadata?.presentationTime || now || performance.now();

      // If inference is currently idle, dispatch immediately without waiting for rAF
      if (!isInferencingRef.current) {
        runInference(hardwareFrameCaptureTime);
      }

      if (hasRvfc) {
        rvfcHandle = (
          videoElement as unknown as {
            requestVideoFrameCallback: (
              cb: (
                now: number,
                metadata: { presentationTime: number; presentedFrames?: number },
              ) => void,
            ) => number;
          }
        ).requestVideoFrameCallback(onHardwareFrame);
      }
    };

    if (hasRvfc) {
      rvfcHandle = (
        videoElement as unknown as {
          requestVideoFrameCallback: (cb: () => void) => number;
        }
      ).requestVideoFrameCallback(onHardwareFrame);
    }

    // Secondary rAF heartbeat: handles fallback without rVFC and cleans up if camera stalls
    const pollFrame = () => {
      if (!isRunning) return;

      if (!isInferencingRef.current) {
        const now = performance.now();
        // If not using rVFC, or if rVFC has stalled >50ms, check and run
        if (!hasRvfc || now - lastInferenceTimeRef.current >= 50) {
          runInference(now);
        }
      }

      if (isRunning) {
        rafHandle = requestAnimationFrame(pollFrame);
      }
    };

    // Kick off inference loop
    rafHandle = requestAnimationFrame(pollFrame);

    return () => {
      isRunning = false;
      isInferencingRef.current = false;
      if (
        hasRvfc &&
        rvfcHandle !== null &&
        typeof (videoElement as unknown as { cancelVideoFrameCallback?: (h: number) => void })
          .cancelVideoFrameCallback === "function"
      ) {
        (
          videoElement as unknown as { cancelVideoFrameCallback: (h: number) => void }
        ).cancelVideoFrameCallback(rvfcHandle);
      }
      if (rafHandle !== null) {
        cancelAnimationFrame(rafHandle);
      }
      if (scheduledFrameTimeoutRef.current) {
        clearTimeout(scheduledFrameTimeoutRef.current);
        scheduledFrameTimeoutRef.current = null;
      }
      latestResultRef.current = null;
      latestFaceResultRef.current = null;
      resetVideoFrameFreshnessState(freshnessState);
      resetInferenceSchedulerState(schedulerState);
      latestPresentedFramesRef.current = null;
      lastVideoTrackIdRef.current = null;
      faceLandmarkerManager.resetDetector(false);
    };
  }, [enabled, videoElement, isModelReady, enableFaceTracking, isFaceModelReady]);

  // Clean up MediaPipe resources when unmounting from call room
  useEffect(() => {
    return () => {
      handLandmarkerManager.dispose();
      faceLandmarkerManager.dispose();
      recordDevLifecycleEvent("hand-dispose");
      recordDevLifecycleEvent("face-dispose");
      updateDevModelSnapshot("hand", { ready: false, delegate: null, modelSource: null });
      updateDevModelSnapshot("face", { ready: false, unavailable: false, delegate: null, modelSource: null });
      setIsModelReady(false);
      setIsFaceModelReady(false);
    };
  }, []);

  return {
    status,
    errorMessage,
    handsCount: effectiveHandsCount,
    fps,
    latestResultRef,
    isGpuAccelerated,
    activeGesture: effectiveHandsCount === 0 ? "NONE" : activeGesture,
    faceStatus,
    latestFaceResultRef,
  };
}
