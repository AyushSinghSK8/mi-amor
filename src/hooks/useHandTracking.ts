"use client";

import { useEffect, useRef, useState } from "react";
import {
  HandTrackingStatus,
  HandTrackingResult,
  HandTrackingListener,
  HandGesture,
} from "@/lib/handTracking/types";
import { handLandmarkerManager } from "@/lib/handTracking/handLandmarkerManager";

export interface UseHandTrackingOptions {
  videoElement: HTMLVideoElement | null;
  enabled: boolean;
  onResults?: HandTrackingListener;
}

export interface UseHandTrackingReturn {
  status: HandTrackingStatus;
  errorMessage: string | null;
  handsCount: number;
  fps: number;
  latestResultRef: React.RefObject<HandTrackingResult | null>;
  isGpuAccelerated: boolean;
  activeGesture: HandGesture;
}

// Safety minimum interval (10ms ~ 100fps ceiling) to prevent runaway microtask loops
// while eliminating the 33ms quantisation cliff that previously delayed frame processing.
const SAFETY_MIN_INTERVAL_MS = 10;

export function useHandTracking({
  videoElement,
  enabled,
  onResults,
}: UseHandTrackingOptions): UseHandTrackingReturn {
  const [isModelReady, setIsModelReady] = useState<boolean>(false);
  const [internalStatus, setInternalStatus] = useState<HandTrackingStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [handsCount, setHandsCount] = useState<number>(0);
  const [fps, setFps] = useState<number>(0);
  const [isGpuAccelerated, setIsGpuAccelerated] = useState<boolean>(true);
  const [activeGesture, setActiveGesture] = useState<HandGesture>("NONE");
  const activeGestureRef = useRef<HandGesture>("NONE");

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
  const lastVideoTimeRef = useRef<number>(-1);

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

  const effectiveHandsCount = !enabled || !videoElement || !isModelReady ? 0 : handsCount;

  // 1. Asynchronously initialize MediaPipe HandLandmarker when enabled
  useEffect(() => {
    let isCancelled = false;

    if (!enabled) {
      return;
    }

    handLandmarkerManager
      .initialize()
      .then(() => {
        if (isCancelled) return;
        setIsModelReady(true);
        setIsGpuAccelerated(handLandmarkerManager.getIsGpuActive());
        setInternalStatus("ready");
      })
      .catch((err) => {
        if (isCancelled) return;
        // Do not surface aborted session as error
        if (err?.message?.includes("aborted")) return;
        console.error("MediaPipe initialization error:", err);
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Failed to initialize MediaPipe HandLandmarker.",
        );
        setInternalStatus("error");
      });

    return () => {
      isCancelled = true;
    };
  }, [enabled]);

  // 2. Immediate-Dispatch Hardware Frame Inference Loop:
  // - rVFC immediately dispatches inference as soon as a new camera frame is decoded by hardware.
  // - Eliminates the 33ms interval barrier: when inference is idle and a frame is ready, inference starts in 0ms.
  // - Pending hardware frames are automatically dispatched in a microtask when active inference completes.
  // - Non-overlapping guarantee: guarded strictly by isInferencingRef.
  // - Secondary rAF heartbeat ensures browsers without rVFC or stalled streams keep tracking smoothly.
  useEffect(() => {
    if (!enabled || !videoElement || !isModelReady) {
      return;
    }

    let isRunning = true;
    let rvfcHandle: number | null = null;
    let rafHandle: number | null = null;
    let hasNewHardwareFrame = true;
    let hardwareFrameCaptureTime = performance.now();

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

      if (!isVideoValid) return;

      const currentVideoTime = videoElement.currentTime;
      const isFresh =
        hasNewHardwareFrame ||
        currentVideoTime !== lastVideoTimeRef.current ||
        elapsed >= 45;

      if (!isFresh) return;

      hasNewHardwareFrame = false;
      isInferencingRef.current = true;
      lastInferenceTimeRef.current = now;
      lastVideoTimeRef.current = currentVideoTime;

      try {
        const inferenceStartTime = performance.now();
        const result = handLandmarkerManager.detectVideo(videoElement, captureTime);
        const inferenceEndTime = performance.now();
        const inferenceDuration = inferenceEndTime - inferenceStartTime;

        if (result) {
          // Record empirical latency metrics on the result
          result.inferenceDurationMs = inferenceDuration;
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
          // Fast hand movement can cause 1-2 frames of transient loss (motion blur).
          // If a hand was actively tracked within the last 200ms, retain the reacquisition state
          // instead of abruptly clearing UI badges or causing flicker.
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

          // Stabilize discrete status badge updates with responsive reacquisition (avoid redundant setState)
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
      } catch (inferenceErr) {
        console.warn("Hand tracking frame inference error:", inferenceErr);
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
    const onHardwareFrame = (now?: number, metadata?: { presentationTime?: number }) => {
      if (!isRunning) return;
      hasNewHardwareFrame = true;
      hardwareFrameCaptureTime = metadata?.presentationTime || now || performance.now();

      // If inference is currently idle, dispatch immediately without waiting for rAF
      if (!isInferencingRef.current) {
        runInference(hardwareFrameCaptureTime);
      }

      if (hasRvfc) {
        rvfcHandle = (
          videoElement as unknown as {
            requestVideoFrameCallback: (cb: (now: number, metadata: { presentationTime: number }) => void) => number;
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
    };
  }, [enabled, videoElement, isModelReady]);

  // Clean up MediaPipe resources when unmounting from call room
  useEffect(() => {
    return () => {
      handLandmarkerManager.dispose();
      setIsModelReady(false);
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
  };
}
