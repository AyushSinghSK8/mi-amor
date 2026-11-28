/**
 * MediaPipe Hand Landmarker Manager
 *
 * Manages the lifecycle and inference execution of Google MediaPipe Tasks Vision HandLandmarker.
 * - Uses shared MediaPipeVisionRuntime (local /mediapipe/wasm once, CDN fallback, consumer lease isolation)
 * - Prefers local self-hosted model assets with graceful CDN fallback
 * - Uses configurable hardware-adaptive GPU/CPU delegate selection with safe fallback & bounded retries
 * - Safe against overlapping initialization and disposal calls (including React StrictMode)
 * - Configures VIDEO running mode for up to 2 hands (21 landmarks each)
 */

import {
  HandLandmarker,
  HandLandmarkerOptions,
  HandLandmarkerResult,
} from "@mediapipe/tasks-vision";
import { HandTrackingResult, DetectedHand, LandmarkPoint, HandTrackingListener } from "./types";
import { gestureRecognizer } from "./gestureRecognizer";
import { handTracker } from "./handTracker";
import {
  buildModelAttempts,
  CDN_WASM_PATH,
  createMediaPipeAbortError,
  DEFAULT_INIT_RETRY_OPTIONS,
  InitializeWithRecoveryOptions,
  isMediaPipeAbortError,
  LOCAL_WASM_PATH,
  MediaPipeDelegate,
  MediaPipeDelegatePreference,
  MediaPipeModelAttempt,
  MediaPipeModelSource,
  MediaPipeVisionRuntime,
  visionRuntime as defaultVisionRuntime,
  VisionRuntimeLease,
  VisionWasmFileset,
} from "@/lib/mediapipe/visionRuntime";

export { LOCAL_WASM_PATH, CDN_WASM_PATH };
export type { MediaPipeModelSource };

export const LOCAL_HAND_MODEL_PATH = "/mediapipe/models/hand_landmarker.task";
export const CDN_HAND_MODEL_PATH =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export type HandLandmarkerAttempt = MediaPipeModelAttempt;

/**
 * Builds the ordered initialization fallback sequence: always prefers locally hosted
 * `/mediapipe/models/hand_landmarker.task` before falling back to GCS CDN.
 */
export function buildHandLandmarkerAttempts(
  preferredDelegate: MediaPipeDelegate = "GPU",
  allowGpu = true,
): HandLandmarkerAttempt[] {
  return buildModelAttempts(LOCAL_HAND_MODEL_PATH, CDN_HAND_MODEL_PATH, preferredDelegate, allowGpu);
}

type CreateHandLandmarkerFn = (
  fileset: VisionWasmFileset,
  options: HandLandmarkerOptions,
) => Promise<HandLandmarker>;

export interface HandLandmarkerTestingHooks {
  runtime?: MediaPipeVisionRuntime;
  createLandmarker?: CreateHandLandmarkerFn;
}

class HandLandmarkerManager {
  private static instance: HandLandmarkerManager | null = null;
  private landmarker: HandLandmarker | null = null;
  private initPromise: Promise<HandLandmarker> | null = null;
  private initAbortController: AbortController | null = null;
  private runtimeLease: VisionRuntimeLease | null = null;
  private lastTimestampMs = 0;
  private isGpuSupported = true;
  private activeDelegate: MediaPipeDelegate | null = null;
  private modelSource: MediaPipeModelSource | null = null;
  private unavailable = false;
  private sessionId = 0;

  private runtime: MediaPipeVisionRuntime = defaultVisionRuntime;
  private createLandmarker: CreateHandLandmarkerFn = (fileset, options) =>
    HandLandmarker.createFromOptions(fileset, options);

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
   * Configures isolated runtime/model factory dependencies for automated testing.
   * Passing null restores default production MediaPipe dependencies.
   */
  public setTestingHooks(hooks: HandLandmarkerTestingHooks | null): void {
    this.dispose();
    if (!hooks) {
      this.runtime = defaultVisionRuntime;
      this.createLandmarker = (fileset, options) =>
        HandLandmarker.createFromOptions(fileset, options);
      return;
    }
    this.runtime = hooks.runtime ?? defaultVisionRuntime;
    this.createLandmarker =
      hooks.createLandmarker ??
      ((fileset, options) => HandLandmarker.createFromOptions(fileset, options));
  }

  /**
   * Initializes the HandLandmarker asynchronously.
   * Reuses ongoing promise if called multiple times concurrently and shares WASM via visionRuntime.
   * Tracks session ID and lease ownership to prevent disposal races across managers or StrictMode.
   */
  public async initialize(
    preferredDelegate: MediaPipeDelegatePreference = "auto",
    options?: InitializeWithRecoveryOptions,
  ): Promise<HandLandmarker> {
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
    const abortController = new AbortController();
    this.initAbortController = abortController;
    this.unavailable = false;

    const lease = this.runtime.acquireLease("hand");
    this.releaseRuntimeLease();
    this.runtimeLease = lease;

    const initTask = (async () => {
      try {
        const delegatePlan = await this.runtime.resolveDelegatePlan(
          preferredDelegate,
          options?.delegateConfig,
        );

        if (this.sessionId !== currentSession || abortController.signal.aborted) {
          throw createMediaPipeAbortError("Initialization aborted: session disposed.");
        }

        const retryMax = options?.maxRetries ?? DEFAULT_INIT_RETRY_OPTIONS.maxRetries;
        const retryBaseDelayMs =
          options?.retryBaseDelayMs ?? DEFAULT_INIT_RETRY_OPTIONS.baseDelayMs;

        const landmarker = await this.runtime.retryWithBackoff(
          () =>
            this.runtime.enqueueModelInit("hand", abortController.signal, async () => {
              const vision = await lease.getFileset(abortController.signal);
              if (this.sessionId !== currentSession || abortController.signal.aborted) {
                throw createMediaPipeAbortError("Initialization aborted: session disposed.");
              }
              return this.createLandmarkerWithFallback(
                vision,
                currentSession,
                abortController.signal,
                delegatePlan.primaryDelegate,
                delegatePlan.allowGpu,
              );
            }),
          {
            maxRetries: retryMax,
            baseDelayMs: retryBaseDelayMs,
            signal: abortController.signal,
            onRetry: (err, attemptIndex, delayMs) => {
              console.warn(
                `HandLandmarker init attempt ${attemptIndex + 1} failed; retrying in ${delayMs}ms:`,
                err,
              );
            },
          },
        );

        // Check if disposal occurred while creating landmarker
        if (this.sessionId !== currentSession || abortController.signal.aborted) {
          try {
            landmarker.close();
          } catch (e) {
            console.warn("Error closing aborted landmarker:", e);
          }
          throw createMediaPipeAbortError("Initialization aborted: session disposed.");
        }

        this.landmarker = landmarker;
        if (this.initAbortController === abortController) {
          this.initAbortController = null;
        }
        return landmarker;
      } catch (err) {
        if (this.sessionId === currentSession) {
          this.initPromise = null;
          if (this.initAbortController === abortController) {
            this.initAbortController = null;
          }
          if (!isMediaPipeAbortError(err)) {
            this.unavailable = true;
          }
          if (this.runtimeLease === lease) {
            lease.release();
            this.runtimeLease = null;
          }
        } else {
          lease.release();
        }
        throw err;
      }
    })();

    this.initPromise = initTask;
    return initTask;
  }

  private releaseRuntimeLease(): void {
    if (this.runtimeLease) {
      this.runtimeLease.release();
      this.runtimeLease = null;
    }
  }

  private async createLandmarkerWithFallback(
    vision: VisionWasmFileset,
    session: number,
    signal: AbortSignal,
    preferredDelegate: MediaPipeDelegate = "GPU",
    allowGpu = true,
  ): Promise<HandLandmarker> {
    const baseConfig = {
      runningMode: "VIDEO" as const,
      numHands: 2,
      minHandDetectionConfidence: 0.30,
      minHandPresenceConfidence: 0.30,
      minTrackingConfidence: 0.25,
    };

    const attempts = buildHandLandmarkerAttempts(preferredDelegate, allowGpu);
    let lastError: unknown = null;

    for (const attempt of attempts) {
      if (this.sessionId !== session || signal.aborted) {
        throw createMediaPipeAbortError("Initialization aborted");
      }
      try {
        const landmarker = await this.createLandmarker(vision, {
          ...baseConfig,
          baseOptions: {
            modelAssetPath: attempt.modelAssetPath,
            delegate: attempt.delegate,
          },
        });
        this.isGpuSupported = attempt.delegate === "GPU";
        this.activeDelegate = attempt.delegate;
        this.modelSource = attempt.source;
        return landmarker;
      } catch (err) {
        lastError = err;
        console.warn(
          `HandLandmarker init failed (${attempt.delegate}, ${attempt.modelAssetPath}):`,
          err,
        );
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to initialize HandLandmarker with all delegates and model sources.");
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

  public getActiveDelegate(): MediaPipeDelegate | null {
    return this.activeDelegate;
  }

  public getModelSource(): MediaPipeModelSource | null {
    return this.modelSource;
  }

  public isUnavailable(): boolean {
    return this.unavailable;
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

  public isInitialized(): boolean {
    return this.landmarker !== null;
  }

  public dispose(): void {
    // Invalidate in-flight initialization and release only this manager's runtime lease
    this.sessionId++;
    if (this.initAbortController) {
      this.initAbortController.abort(createMediaPipeAbortError());
      this.initAbortController = null;
    }
    this.initPromise = null;
    this.releaseRuntimeLease();
    this.activeDelegate = null;
    this.modelSource = null;
    this.unavailable = false;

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
export { HandLandmarkerManager };

if (typeof window !== "undefined") {
  (
    window as unknown as { __handLandmarkerManager?: HandLandmarkerManager }
  ).__handLandmarkerManager = handLandmarkerManager;
}
