/**
 * faceLandmarkerManager.ts
 *
 * Manages the lifecycle and local inference execution of MediaPipe Tasks Vision FaceLandmarker.
 * - Shares self-hosted WASM runtime (/mediapipe/wasm) via shared MediaPipeVisionRuntime with isolated disposal ownership.
 * - Uses configurable hardware-adaptive GPU/CPU delegate selection with safe fallback & bounded retries.
 * - Safe against overlapping initialization/disposal calls and React StrictMode.
 * - Runs single-face VIDEO mode with blendshapes enabled for accurate lip-pursing detection.
 * - Never sends camera frames, images, or raw landmarks over the network.
 */

import {
  FaceLandmarker,
  FaceLandmarkerOptions,
  FaceLandmarkerResult,
} from "@mediapipe/tasks-vision";
import { PoutGestureDetector } from "./poutGestureDetector";
import {
  FaceBlendshapeScores,
  FaceHeadPose,
  FaceLandmarkPoint,
  FaceTrackingResult,
} from "./types";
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
import {
  recordDevFaceException,
  recordDevFacePipelineEvent,
  recordDevFaceTimestamp,
  recordDevFirstFaceDetectCompleted,
} from "@/lib/mediapipe/devDiagnostics";

export { LOCAL_WASM_PATH, CDN_WASM_PATH };
export type { MediaPipeModelSource };

export const LOCAL_FACE_MODEL_PATH = "/mediapipe/models/face_landmarker.task";
export const CDN_FACE_MODEL_PATH =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export type FaceLandmarkerAttempt = MediaPipeModelAttempt;

/**
 * Builds the ordered initialization fallback sequence: always prefers locally hosted
 * `/mediapipe/models/face_landmarker.task` before falling back to GCS CDN.
 */
export function buildFaceLandmarkerAttempts(
  preferredDelegate: MediaPipeDelegate = "GPU",
  allowGpu = true,
): FaceLandmarkerAttempt[] {
  return buildModelAttempts(LOCAL_FACE_MODEL_PATH, CDN_FACE_MODEL_PATH, preferredDelegate, allowGpu);
}

type CreateFaceLandmarkerFn = (
  fileset: VisionWasmFileset,
  options: FaceLandmarkerOptions,
) => Promise<FaceLandmarker>;

export interface FaceLandmarkerTestingHooks {
  runtime?: MediaPipeVisionRuntime;
  createLandmarker?: CreateFaceLandmarkerFn;
}

// Balanced resolution for accurate lip/eye landmark geometry on distant & close webcams
const MAX_FACE_INFERENCE_DIM = 384;

const BLENDSHAPE_KEYS = new Set<keyof FaceBlendshapeScores>([
  "mouthPucker",
  "mouthFunnel",
  "mouthSmileLeft",
  "mouthSmileRight",
  "jawOpen",
  "mouthClose",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthStretchLeft",
  "mouthStretchRight",
]);

/**
 * Extracts rigid 3D head pose Euler angles (deg) from MediaPipe FaceLandmarker's
 * 4x4 facial transformation matrix when available, handling column- or row-major layouts.
 */
export function extractHeadPoseFromMatrix(
  matrix: { rows?: number; columns?: number; data?: ArrayLike<number> } | null | undefined,
): FaceHeadPose | null {
  const d = matrix?.data;
  if (!d || d.length < 16) {
    return null;
  }

  const colTransMag = Math.abs(d[12]) + Math.abs(d[13]) + Math.abs(d[14]);
  const rowTransMag = Math.abs(d[3]) + Math.abs(d[7]) + Math.abs(d[11]);
  const isColumnMajor = colTransMag >= rowTransMag;
  const at = (r: number, c: number) => (isColumnMajor ? d[c * 4 + r] : d[r * 4 + c]);

  const zx = at(0, 2);
  const zy = at(1, 2);
  const zz = at(2, 2);
  const zLen = Math.hypot(zx, zy, zz);
  if (!Number.isFinite(zLen) || zLen < 0.1) {
    return null;
  }

  const xx = at(0, 0);
  const xy = at(1, 0);
  const zzSign = zz >= 0 ? 1 : -1;
  const yawDeg = (Math.atan2(zx * zzSign, Math.max(1e-4, Math.abs(zz))) * 180) / Math.PI;
  const pitchDeg = (Math.atan2(zy * zzSign, Math.hypot(zx, zz)) * 180) / Math.PI;
  const rollDeg = (Math.atan2(xy, xx) * 180) / Math.PI;

  if (!Number.isFinite(yawDeg) || !Number.isFinite(pitchDeg) || !Number.isFinite(rollDeg)) {
    return null;
  }

  return {
    yawDeg,
    pitchDeg,
    rollDeg,
    source: "matrix",
  };
}

class FaceLandmarkerManager {
  private static instance: FaceLandmarkerManager | null = null;
  private landmarker: FaceLandmarker | null = null;
  private initPromise: Promise<FaceLandmarker> | null = null;
  private initAbortController: AbortController | null = null;
  private runtimeLease: VisionRuntimeLease | null = null;
  private lastTimestampMs = 0;
  private isGpuSupported = true;
  private activeDelegate: MediaPipeDelegate | null = null;
  private modelSource: MediaPipeModelSource | null = null;
  private unavailable = false;
  private sessionId = 0;

  private runtime: MediaPipeVisionRuntime = defaultVisionRuntime;
  private createLandmarker: CreateFaceLandmarkerFn = (fileset, options) =>
    FaceLandmarker.createFromOptions(fileset, options);

  private readonly poutDetector = new PoutGestureDetector();

  // Single reusable offscreen canvas for downsampled inference (zero per-frame allocations)
  private downsampleCanvas: HTMLCanvasElement | null = null;
  private downsampleCtx: CanvasRenderingContext2D | null = null;
  private lastDownsampleWidth = 0;
  private lastDownsampleHeight = 0;

  private constructor() {}

  public static getInstance(): FaceLandmarkerManager {
    if (!FaceLandmarkerManager.instance) {
      FaceLandmarkerManager.instance = new FaceLandmarkerManager();
    }
    return FaceLandmarkerManager.instance;
  }

  /**
   * Configures isolated runtime/model factory dependencies for automated testing.
   * Passing null restores default production MediaPipe dependencies.
   */
  public setTestingHooks(hooks: FaceLandmarkerTestingHooks | null): void {
    this.dispose();
    if (!hooks) {
      this.runtime = defaultVisionRuntime;
      this.createLandmarker = (fileset, options) =>
        FaceLandmarker.createFromOptions(fileset, options);
      return;
    }
    this.runtime = hooks.runtime ?? defaultVisionRuntime;
    this.createLandmarker =
      hooks.createLandmarker ??
      ((fileset, options) => FaceLandmarker.createFromOptions(fileset, options));
  }

  public isInitialized(): boolean {
    return this.landmarker !== null;
  }

  public isReady(): boolean {
    return this.landmarker !== null;
  }

  public isUnavailable(): boolean {
    return this.unavailable;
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

  public resetDetector(preserveBaseline = false): void {
    this.poutDetector.reset(preserveBaseline);
  }

  public cancelPendingHold(): void {
    this.poutDetector.cancelPendingHold();
  }

  /**
   * Initializes FaceLandmarker asynchronously with shared WASM runtime, local model preference,
   * hardware-adaptive delegate selection, serialized initialization, and bounded retry recovery.
   */
  public async initialize(
    preferredDelegate: MediaPipeDelegatePreference = "auto",
    options?: InitializeWithRecoveryOptions,
  ): Promise<FaceLandmarker> {
    if (this.landmarker) {
      return this.landmarker;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    if (typeof window === "undefined") {
      throw new Error("MediaPipe FaceLandmarker can only be initialized in browser environments.");
    }

    const currentSession = ++this.sessionId;
    const abortController = new AbortController();
    this.initAbortController = abortController;
    this.unavailable = false;

    const lease = this.runtime.acquireLease("face");
    this.releaseRuntimeLease();
    this.runtimeLease = lease;

    const initTask = (async () => {
      try {
        const delegatePlan = await this.runtime.resolveDelegatePlan(
          preferredDelegate,
          options?.delegateConfig,
        );

        if (this.sessionId !== currentSession || abortController.signal.aborted) {
          throw createMediaPipeAbortError("FaceLandmarker initialization aborted: session disposed.");
        }

        const retryMax = options?.maxRetries ?? DEFAULT_INIT_RETRY_OPTIONS.maxRetries;
        const retryBaseDelayMs =
          options?.retryBaseDelayMs ?? DEFAULT_INIT_RETRY_OPTIONS.baseDelayMs;

        const landmarker = await this.runtime.retryWithBackoff(
          () =>
            this.runtime.enqueueModelInit("face", abortController.signal, async () => {
              const vision = await lease.getFileset(abortController.signal);
              if (this.sessionId !== currentSession || abortController.signal.aborted) {
                throw createMediaPipeAbortError("FaceLandmarker initialization aborted: session disposed.");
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
                `FaceLandmarker init attempt ${attemptIndex + 1} failed; retrying in ${delayMs}ms:`,
                err,
              );
            },
          },
        );

        if (this.sessionId !== currentSession || abortController.signal.aborted) {
          try {
            landmarker.close();
          } catch (e) {
            console.warn("Error closing aborted FaceLandmarker:", e);
          }
          throw createMediaPipeAbortError("FaceLandmarker initialization aborted: session disposed.");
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
    preferredDelegate: MediaPipeDelegate,
    allowGpu = true,
  ): Promise<FaceLandmarker> {
    const baseConfig = {
      runningMode: "VIDEO" as const,
      numFaces: 1,
      minFaceDetectionConfidence: 0.45,
      minFacePresenceConfidence: 0.45,
      minTrackingConfidence: 0.45,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    };

    const attempts = buildFaceLandmarkerAttempts(preferredDelegate, allowGpu);
    let lastError: unknown = null;

    for (const attempt of attempts) {
      if (this.sessionId !== session || signal.aborted) {
        throw createMediaPipeAbortError("FaceLandmarker initialization aborted");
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
          `FaceLandmarker init failed (${attempt.delegate}, ${attempt.modelAssetPath}):`,
          err,
        );
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to initialize MediaPipe FaceLandmarker.");
  }

  /**
   * Executes single-frame local FaceLandmarker inference + pout detection
   * using the existing video element. Intended to run on a throttled cadence
   * inside the shared tracking loop.
   */
  public detectVideo(
    video: HTMLVideoElement,
    timestampMs: number,
  ): FaceTrackingResult | null {
    if (!this.landmarker) {
      return null;
    }

    if (
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0 ||
      video.paused ||
      video.ended
    ) {
      return null;
    }

    const rawValid = typeof timestampMs === "number" && Number.isFinite(timestampMs) && timestampMs > 0;
    let effectiveTimestamp = rawValid ? timestampMs : this.lastTimestampMs + 1;
    const wasCorrected = !rawValid || effectiveTimestamp <= this.lastTimestampMs;
    if (effectiveTimestamp <= this.lastTimestampMs) {
      effectiveTimestamp = this.lastTimestampMs + 1;
    }
    this.lastTimestampMs = effectiveTimestamp;
    recordDevFaceTimestamp(effectiveTimestamp, wasCorrected);

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    let inputSource: CanvasImageSource = video;

    if (vw > MAX_FACE_INFERENCE_DIM || vh > MAX_FACE_INFERENCE_DIM) {
      const scale = Math.min(MAX_FACE_INFERENCE_DIM / vw, MAX_FACE_INFERENCE_DIM / vh);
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
        this.downsampleCtx = this.downsampleCanvas.getContext("2d", {
          willReadFrequently: false,
        });
        if (this.downsampleCtx) {
          this.downsampleCtx.imageSmoothingEnabled = true;
          this.downsampleCtx.imageSmoothingQuality = "medium";
        }
      }

      if (this.downsampleCtx) {
        this.downsampleCtx.drawImage(video, 0, 0, targetWidth, targetHeight);
        inputSource = this.downsampleCanvas;
      }
    }

    const tStart = performance.now();
    let rawResult: FaceLandmarkerResult;
    try {
      // Note: On the very first inference frame when outputFaceBlendshapes=true, MediaPipe's native
      // Emscripten FaceBlendshapesGraph logs a benign C++ stderr message ("INFO: Created TensorFlow Lite
      // XNNPACK delegate for CPU.") via console.error; genuine JS failures enter the catch block below.
      rawResult = this.landmarker.detectForVideo(inputSource, effectiveTimestamp);
    } catch (detectionErr) {
      recordDevFaceException(detectionErr);
      console.warn("FaceLandmarker detectForVideo transient error:", detectionErr);
      return null;
    }
    recordDevFirstFaceDetectCompleted();
    const inferenceDurationMs = performance.now() - tStart;

    const landmarks: FaceLandmarkPoint[] | null =
      rawResult.faceLandmarks && rawResult.faceLandmarks.length > 0
        ? rawResult.faceLandmarks[0]
        : null;

    let blendshapes: FaceBlendshapeScores | null = null;
    const rawCats = rawResult.faceBlendshapes?.[0]?.categories;
    if (rawCats && rawCats.length > 0) {
      const extracted: FaceBlendshapeScores = {};
      for (let i = 0; i < rawCats.length; i++) {
        const cat = rawCats[i];
        if (BLENDSHAPE_KEYS.has(cat.categoryName as keyof FaceBlendshapeScores)) {
          extracted[cat.categoryName as keyof FaceBlendshapeScores] = cat.score;
        }
      }
      blendshapes = extracted;
      recordDevFacePipelineEvent("blendshapes-present");
    }

    const headPose = extractHeadPoseFromMatrix(rawResult.facialTransformationMatrixes?.[0]);
    const poutState = this.poutDetector.update(landmarks, blendshapes, effectiveTimestamp, headPose);

    return {
      landmarks,
      blendshapes,
      timestamp: effectiveTimestamp,
      poutState,
      inferenceDurationMs,
    };
  }

  public dispose(): void {
    this.sessionId++;
    if (this.initAbortController) {
      this.initAbortController.abort(createMediaPipeAbortError("FaceLandmarker initialization aborted: session disposed."));
      this.initAbortController = null;
    }
    this.initPromise = null;
    this.releaseRuntimeLease();
    this.activeDelegate = null;
    this.modelSource = null;
    this.unavailable = false;
    this.poutDetector.reset(false);
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch (e) {
        console.warn("Error disposing FaceLandmarker:", e);
      }
      this.landmarker = null;
    }
    if (this.downsampleCanvas) {
      this.downsampleCanvas.width = 0;
      this.downsampleCanvas.height = 0;
      this.downsampleCanvas = null;
      this.downsampleCtx = null;
      this.lastDownsampleWidth = 0;
      this.lastDownsampleHeight = 0;
    }
    this.lastTimestampMs = 0;
  }
}

export const faceLandmarkerManager = FaceLandmarkerManager.getInstance();
export { FaceLandmarkerManager };
