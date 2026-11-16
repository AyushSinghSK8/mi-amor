/**
 * MediaPipe Hand Landmarker Manager
 *
 * Manages the lifecycle and inference execution of Google MediaPipe Tasks Vision HandLandmarker.
 * - Asynchronously initializes WASM and model assets
 * - Prefers local self-hosted assets with graceful fallback
 * - Prefers GPU acceleration with safe CPU fallback
 * - Safe against overlapping initialization and disposal calls (including React StrictMode)
 * - Configures VIDEO running mode for up to 2 hands (21 landmarks each)
 */

import {
  HandLandmarker,
  FilesetResolver,
  HandLandmarkerResult,
} from "@mediapipe/tasks-vision";
import { HandTrackingResult, DetectedHand, LandmarkPoint, HandTrackingListener } from "./types";
import { gestureRecognizer } from "./gestureRecognizer";
import { handTracker } from "./handTracker";

const LOCAL_WASM_PATH = "/mediapipe/wasm";
const CDN_WASM_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";

const LOCAL_MODEL_PATH = "/mediapipe/models/hand_landmarker.task";
const CDN_MODEL_PATH =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

class HandLandmarkerManager {
  private static instance: HandLandmarkerManager | null = null;
  private landmarker: HandLandmarker | null = null;
  private initPromise: Promise<HandLandmarker> | null = null;
  private lastTimestampMs = 0;
  private isGpuSupported = true;
  private sessionId = 0;

  // Reusable offscreen canvas for downsampled inference (preserves video quality on display)
  private downsampleCanvas: HTMLCanvasElement | null = null;
  private downsampleCtx: CanvasRenderingContext2D | null = null;
  private lastDownsampleWidth = 0;
  private lastDownsampleHeight = 0;
  private listeners: Set<HandTrackingListener> = new Set();

  private constructor() {}

  public static getInstance(): HandLandmarkerManager {
    if (!HandLandmarkerManager.instance) {
      HandLandmarkerManager.instance = new HandLandmarkerManager();
    }
    return HandLandmarkerManager.instance;
  }

  /**
   * Initializes the HandLandmarker asynchronously.
   * Reuses ongoing promise if called multiple times concurrently.
   * Tracks session ID to prevent race conditions during unmount/dispose.
   */
  public async initialize(preferredDelegate: "GPU" | "CPU" = "GPU"): Promise<HandLandmarker> {
    if (this.landmarker) {
      return this.landmarker;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    if (typeof window === "undefined") {
      throw new Error("MediaPipe HandLandmarker can only be initialized in browser environments.");
    }

    const currentSession = ++this.sessionId;

    this.initPromise = (async () => {
      try {
        // Step 1: Initialize FilesetResolver (Local primary, CDN fallback)
        let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
        try {
          vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH);
        } catch (wasmLocalError) {
          console.warn("MediaPipe local WASM failed, falling back to CDN:", wasmLocalError);
          vision = await FilesetResolver.forVisionTasks(CDN_WASM_PATH);
        }

        // Check if disposal occurred while downloading WASM
        if (this.sessionId !== currentSession) {
          throw new Error("Initialization aborted: session disposed.");
        }

        // Step 2: Initialize HandLandmarker with requested delegate first
        const landmarker = await this.createLandmarkerWithFallback(vision, currentSession, preferredDelegate);

        // Check if disposal occurred while creating landmarker
        if (this.sessionId !== currentSession) {
          try {
            landmarker.close();
          } catch (e) {
            console.warn("Error closing aborted landmarker:", e);
          }
          throw new Error("Initialization aborted: session disposed.");
        }

        this.landmarker = landmarker;
        return landmarker;
      } catch (err) {
        if (this.sessionId === currentSession) {
          this.initPromise = null;
        }
        throw err;
      }
    })();

    return this.initPromise;
  }

  private async createLandmarkerWithFallback(
    vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    session: number,
    preferredDelegate: "GPU" | "CPU" = "GPU",
  ): Promise<HandLandmarker> {
    const baseConfig = {
      runningMode: "VIDEO" as const,
      numHands: 2,
      minHandDetectionConfidence: 0.30,
      minHandPresenceConfidence: 0.30,
      minTrackingConfidence: 0.25,
    };

    if (preferredDelegate === "CPU") {
      try {
        if (this.sessionId !== session) throw new Error("Initialization aborted");
        const landmarker = await HandLandmarker.createFromOptions(vision, {
          ...baseConfig,
          baseOptions: {
            modelAssetPath: LOCAL_MODEL_PATH,
            delegate: "CPU",
          },
        });
        this.isGpuSupported = false;
        return landmarker;
      } catch (cpuErr) {
        console.warn("Direct CPU initialization failed, trying GPU:", cpuErr);
      }
    }

    // Attempt 1: Local model + GPU
    try {
      if (this.sessionId !== session) throw new Error("Initialization aborted");
      const landmarker = await HandLandmarker.createFromOptions(vision, {
        ...baseConfig,
        baseOptions: {
          modelAssetPath: LOCAL_MODEL_PATH,
          delegate: "GPU",
        },
      });
      this.isGpuSupported = true;
      return landmarker;
    } catch (gpuError) {
      if (this.sessionId !== session) throw gpuError;
      console.warn("MediaPipe GPU delegate or local model failed; falling back to CPU:", gpuError);
      this.isGpuSupported = false;
    }

    // Attempt 2: Local model + CPU
    try {
      if (this.sessionId !== session) throw new Error("Initialization aborted");
      return await HandLandmarker.createFromOptions(vision, {
        ...baseConfig,
        baseOptions: {
          modelAssetPath: LOCAL_MODEL_PATH,
          delegate: "CPU",
        },
      });
    } catch (cpuError) {
      if (this.sessionId !== session) throw cpuError;
      console.warn("MediaPipe local model CPU initialization failed, trying CDN fallback:", cpuError);
    }

    // Attempt 3: CDN model + CPU (resilient backup)
    if (this.sessionId !== session) throw new Error("Initialization aborted");
    return await HandLandmarker.createFromOptions(vision, {
      ...baseConfig,
      baseOptions: {
        modelAssetPath: CDN_MODEL_PATH,
        delegate: "CPU",
      },
    });
  }

  /**
   * Run inference on the provided HTMLVideoElement.
   * Enforces ready video state, strictly increasing timestamps,
   * and optimal downsampled texture sizing to maximize FPS.
   */
  public detectVideo(
    video: HTMLVideoElement,
    timestampMs: number,
  ): HandTrackingResult | null {
    if (!this.landmarker) {
      return null;
    }

    // Strict video frame verification
    if (
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0 ||
      video.paused ||
      video.ended
    ) {
      return null;
    }

    // Ensure strictly monotonically increasing timestamp for MediaPipe VIDEO mode
    let effectiveTimestamp = timestampMs;
    if (effectiveTimestamp <= this.lastTimestampMs) {
      effectiveTimestamp = this.lastTimestampMs + 1;
    }
    this.lastTimestampMs = effectiveTimestamp;

    // Optimal inference resolution: downsample large camera streams (e.g. 720p/1080p)
    // to match MediaPipe's receptive field (~320px max) while preserving exact aspect ratio.
    const MAX_INFERENCE_DIM = 320;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    let inputSource: CanvasImageSource = video;

    if (vw > MAX_INFERENCE_DIM || vh > MAX_INFERENCE_DIM) {
      const scale = Math.min(MAX_INFERENCE_DIM / vw, MAX_INFERENCE_DIM / vh);
      const targetWidth = Math.round(vw * scale);
      const targetHeight = Math.round(vh * scale);

      if (!this.downsampleCanvas) {
        this.downsampleCanvas = document.createElement("canvas");
      }

      if (
        this.lastDownsampleWidth !== targetWidth ||
        this.lastDownsampleHeight !== targetHeight
      ) {
        this.downsampleCanvas.width = targetWidth;
        this.downsampleCanvas.height = targetHeight;
        this.lastDownsampleWidth = targetWidth;
        this.lastDownsampleHeight = targetHeight;
        this.downsampleCtx = this.downsampleCanvas.getContext("2d", { willReadFrequently: false });
        if (this.downsampleCtx) {
          this.downsampleCtx.imageSmoothingEnabled = false;
        }
      }

      if (this.downsampleCtx) {
        this.downsampleCtx.drawImage(video, 0, 0, targetWidth, targetHeight);
        inputSource = this.downsampleCanvas;
      }
    }

    const tStart = performance.now();
    let result: HandLandmarkerResult;
    try {
      result = this.landmarker.detectForVideo(inputSource, effectiveTimestamp);
    } catch (detectionErr) {
      // Catch transient errors (e.g. frame drop / WebGL reset during track changes)
      console.warn("MediaPipe detectForVideo transient error:", detectionErr);
      return null;
    }
    const inferenceDuration = performance.now() - tStart;

    const formatted = this.formatResult(result, effectiveTimestamp);
    formatted.inferenceDurationMs = inferenceDuration;
    formatted.captureTimestampMs = timestampMs;
    this.notifyListeners(formatted);
    return formatted;
  }

  public addListener(listener: HandTrackingListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public notifyListeners(result: HandTrackingResult): void {
    for (const listener of this.listeners) {
      try {
        listener(result);
      } catch (err) {
        console.warn("Hand tracking listener error:", err);
      }
    }
  }

  private formatResult(
    rawResult: HandLandmarkerResult,
    timestampMs: number,
  ): HandTrackingResult {
    const hands: DetectedHand[] = [];

    if (rawResult.landmarks && rawResult.landmarks.length > 0) {
      for (let i = 0; i < rawResult.landmarks.length; i++) {
        const rawLandmarks = rawResult.landmarks[i];
        if (!rawLandmarks || rawLandmarks.length !== 21) {
          continue;
        }

        const landmarks: LandmarkPoint[] = rawLandmarks.map((pt) => ({
          x: pt.x,
          y: pt.y,
          z: pt.z,
        }));

        let worldLandmarks: LandmarkPoint[] | undefined;
        if (rawResult.worldLandmarks && rawResult.worldLandmarks[i]) {
          worldLandmarks = rawResult.worldLandmarks[i].map((pt) => ({
            x: pt.x,
            y: pt.y,
            z: pt.z,
          }));
        }

        const cat = rawResult.handedness?.[i]?.[0];
        const handedness: "Left" | "Right" =
          cat?.categoryName === "Left" || cat?.displayName === "Left"
            ? "Left"
            : "Right";
        const confidence = typeof cat?.score === "number" ? cat.score : 0.8;

        hands.push({
          handedness,
          confidence,
          landmarks,
          worldLandmarks,
        });
      }
    }

    // 1. Spatially track hands and stabilize handedness across frames
    const trackedHands = handTracker.update(hands, timestampMs);

    // 2. Classify and recognize temporal gestures per persistent track
    const enrichedHands = gestureRecognizer.processHands(trackedHands, timestampMs);
    const activeGesture = gestureRecognizer.getPrimaryGesture(enrichedHands);

    return {
      hands: enrichedHands,
      timestampMs,
      fps: 0, // Computed by consumer loop
      activeGesture,
    };
  }

  public getIsGpuActive(): boolean {
    return this.isGpuSupported;
  }

  public getInferenceDimensions(): { width: number; height: number } {
    return {
      width: this.lastDownsampleWidth || 320,
      height: this.lastDownsampleHeight || 180,
    };
  }

  public isReady(): boolean {
    return this.landmarker !== null;
  }

  public dispose(): void {
    // Invalidate in-flight initialization
    this.sessionId++;
    this.initPromise = null;

    if (this.downsampleCanvas) {
      this.downsampleCanvas.width = 0;
      this.downsampleCanvas.height = 0;
      this.downsampleCanvas = null;
      this.downsampleCtx = null;
      this.lastDownsampleWidth = 0;
      this.lastDownsampleHeight = 0;
    }

    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch (err) {
        console.warn("Error closing MediaPipe HandLandmarker:", err);
      }
      this.landmarker = null;
    }
    this.lastTimestampMs = 0;
    handTracker.reset();
    gestureRecognizer.reset();
  }
}

export const handLandmarkerManager = HandLandmarkerManager.getInstance();

if (typeof window !== "undefined") {
  (
    window as unknown as { __handLandmarkerManager?: HandLandmarkerManager }
  ).__handLandmarkerManager = handLandmarkerManager;
}
