/**
 * visionRuntime.ts
 *
 * Shared MediaPipe Tasks Vision runtime coordinator for HandLandmarker and FaceLandmarker:
 * - Initializes FilesetResolver.forVisionTasks() once per active runtime lifecycle (local /mediapipe/wasm first, CDN fallback).
 * - Owns consumer lease tracking so disposing one manager never invalidates another active consumer.
 * - Evaluates real hardware capability signals (WebGL2, software-renderer detection, max texture size,
 *   WASM SIMD support, hardwareConcurrency, deviceMemory) for configurable GPU/CPU delegate selection
 *   with zero viewport-dimension assumptions.
 * - Serializes heavy model initialization tasks to avoid concurrent shader/WASM stalls.
 * - Provides cancelable bounded exponential retry helpers for transient initialization failures.
 */

import { FilesetResolver } from "@mediapipe/tasks-vision";

export type VisionWasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

export const LOCAL_WASM_PATH = "/mediapipe/wasm";
export const CDN_WASM_PATH =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";

export type MediaPipeDelegate = "GPU" | "CPU";
export type MediaPipeDelegatePreference = MediaPipeDelegate | "auto";
export type MediaPipeWasmSource = "local" | "cdn";
export type MediaPipeModelSource = "local" | "cdn";
export type MediaPipeConsumerId = "hand" | "face" | (string & {});

export interface MediaPipeDelegateConfig {
  /** Override delegate selection ("auto" evaluates real hardware capabilities). */
  preferredDelegate?: MediaPipeDelegatePreference;
  /** Disable GPU delegate completely (e.g. diagnostics or low-power override). Defaults to true. */
  allowGpu?: boolean;
  /** Minimum logical CPU cores paired with WASM SIMD before preferring CPU over GPU. Defaults to 2. */
  minHardwareConcurrencyForGpu?: number;
  /** Minimum deviceMemory (GiB, when reported) required to prefer GPU. Defaults to 2. */
  minDeviceMemoryGbForGpu?: number;
  /** Prefer WASM CPU over software-emulated WebGL rasterizers (e.g. SwiftShader/llvmpipe). Defaults to true. */
  fallbackToCpuOnSoftwareWebGL?: boolean;
}

export interface MediaPipeHardwareCapabilities {
  hasWebGL2: boolean;
  hasWebGL1: boolean;
  isSoftwareRenderer: boolean;
  webglRenderer: string | null;
  simdSupported: boolean | null;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  maxTextureSize: number | null;
}

export interface DelegateSelectionResult {
  primaryDelegate: MediaPipeDelegate;
  fallbackDelegate: MediaPipeDelegate;
  allowGpu: boolean;
  reason: string;
  capabilities: MediaPipeHardwareCapabilities;
  source: "explicit" | "capability-probe";
}

export interface MeasuredDelegateSelection extends DelegateSelectionResult {
  probeDurationMs: number;
  evaluatedAtMs: number;
}

export interface MediaPipeModelAttempt {
  modelAssetPath: string;
  delegate: MediaPipeDelegate;
  source: MediaPipeModelSource;
}

export interface RetryWithBackoffOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  shouldRetry?: (error: unknown, attemptIndex: number) => boolean;
  onRetry?: (error: unknown, attemptIndex: number, delayMs: number) => void;
}

export interface InitializeWithRecoveryOptions {
  delegateConfig?: MediaPipeDelegateConfig;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

export interface VisionRuntimeDependencies {
  loadFileset?: (basePath: string) => Promise<VisionWasmFileset>;
  checkSimdSupported?: () => Promise<boolean>;
  probeHardwareCapabilities?: () => Promise<MediaPipeHardwareCapabilities>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

export interface VisionRuntimeLease {
  readonly id: number;
  readonly consumer: MediaPipeConsumerId;
  isActive(): boolean;
  getFileset(signal?: AbortSignal): Promise<VisionWasmFileset>;
  release(): void;
}

export interface VisionRuntimeStats {
  activeConsumers: MediaPipeConsumerId[];
  filesetLoadCount: number;
  wasmSource: MediaPipeWasmSource | null;
  hasCachedFileset: boolean;
  queuedInitDepth: number;
  completedModelInits: number;
  lastDelegateSelection: MeasuredDelegateSelection | null;
}

export const DEFAULT_INIT_RETRY_OPTIONS = {
  maxRetries: 2,
  baseDelayMs: 350,
  maxDelayMs: 1200,
} as const;

const SOFTWARE_RENDERER_PATTERNS = [
  "swiftshader",
  "llvmpipe",
  "software rasterizer",
  "microsoft basic render",
  "mesa offscreen",
  "apple software",
];

const DEFAULT_DELEGATE_CONFIG: Required<MediaPipeDelegateConfig> = {
  preferredDelegate: "auto",
  allowGpu: true,
  minHardwareConcurrencyForGpu: 2,
  minDeviceMemoryGbForGpu: 2,
  fallbackToCpuOnSoftwareWebGL: true,
};

export function createMediaPipeAbortError(
  message = "MediaPipe initialization aborted: session disposed.",
): Error {
  const err = new Error(message);
  err.name = "MediaPipeAbortError";
  return err;
}

export function isMediaPipeAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === "MediaPipeAbortError" || error.name === "AbortError") {
    return true;
  }
  return error.message.toLowerCase().includes("aborted");
}

export function isSoftwareWebGLRenderer(renderer: string | null): boolean {
  if (!renderer) {
    return false;
  }
  const normalized = renderer.toLowerCase();
  return SOFTWARE_RENDERER_PATTERNS.some((pattern) => normalized.includes(pattern));
}

export function buildModelAttempts(
  localModelPath: string,
  cdnModelPath: string,
  preferredDelegate: MediaPipeDelegate = "GPU",
  allowGpu = true,
): MediaPipeModelAttempt[] {
  if (!allowGpu) {
    return [
      { modelAssetPath: localModelPath, delegate: "CPU", source: "local" },
      { modelAssetPath: cdnModelPath, delegate: "CPU", source: "cdn" },
    ];
  }

  if (preferredDelegate === "CPU") {
    return [
      { modelAssetPath: localModelPath, delegate: "CPU", source: "local" },
      { modelAssetPath: localModelPath, delegate: "GPU", source: "local" },
      { modelAssetPath: cdnModelPath, delegate: "CPU", source: "cdn" },
      { modelAssetPath: cdnModelPath, delegate: "GPU", source: "cdn" },
    ];
  }

  return [
    { modelAssetPath: localModelPath, delegate: "GPU", source: "local" },
    { modelAssetPath: localModelPath, delegate: "CPU", source: "local" },
    { modelAssetPath: cdnModelPath, delegate: "GPU", source: "cdn" },
    { modelAssetPath: cdnModelPath, delegate: "CPU", source: "cdn" },
  ];
}

/**
 * Pure capability-based delegate selector.
 * Never inspects viewport width/height; relies only on explicit config and hardware signals.
 */
export function selectMediaPipeDelegate(
  capabilities: MediaPipeHardwareCapabilities,
  partialConfig?: MediaPipeDelegateConfig,
): DelegateSelectionResult {
  const config: Required<MediaPipeDelegateConfig> = {
    ...DEFAULT_DELEGATE_CONFIG,
    ...partialConfig,
  };

  if (!config.allowGpu) {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "CPU",
      allowGpu: false,
      reason: "gpu-disabled-by-config",
      capabilities,
      source: "explicit",
    };
  }

  if (config.preferredDelegate === "GPU") {
    return {
      primaryDelegate: "GPU",
      fallbackDelegate: "CPU",
      allowGpu: true,
      reason: "explicit-gpu",
      capabilities,
      source: "explicit",
    };
  }

  if (config.preferredDelegate === "CPU") {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "GPU",
      allowGpu: true,
      reason: "explicit-cpu",
      capabilities,
      source: "explicit",
    };
  }

  if (!capabilities.hasWebGL2) {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "GPU",
      allowGpu: true,
      reason:
        capabilities.simdSupported === true
          ? "no-webgl2-wasm-simd"
          : "no-webgl2",
      capabilities,
      source: "capability-probe",
    };
  }

  const isSoftwareRenderer =
    capabilities.isSoftwareRenderer || isSoftwareWebGLRenderer(capabilities.webglRenderer);

  if (isSoftwareRenderer && config.fallbackToCpuOnSoftwareWebGL) {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "GPU",
      allowGpu: true,
      reason:
        capabilities.simdSupported === true
          ? "software-webgl-prefer-wasm-simd"
          : "software-webgl",
      capabilities,
      source: "capability-probe",
    };
  }

  if (capabilities.maxTextureSize !== null && capabilities.maxTextureSize < 2048) {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "GPU",
      allowGpu: true,
      reason: "constrained-webgl-texture-size",
      capabilities,
      source: "capability-probe",
    };
  }

  if (
    capabilities.deviceMemoryGb !== null &&
    capabilities.deviceMemoryGb < config.minDeviceMemoryGbForGpu
  ) {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "GPU",
      allowGpu: true,
      reason:
        capabilities.simdSupported === true
          ? "low-device-memory-wasm-simd"
          : "low-device-memory",
      capabilities,
      source: "capability-probe",
    };
  }

  if (
    capabilities.hardwareConcurrency !== null &&
    capabilities.hardwareConcurrency < config.minHardwareConcurrencyForGpu &&
    capabilities.simdSupported === true
  ) {
    return {
      primaryDelegate: "CPU",
      fallbackDelegate: "GPU",
      allowGpu: true,
      reason: "low-cpu-cores-wasm-simd",
      capabilities,
      source: "capability-probe",
    };
  }

  return {
    primaryDelegate: "GPU",
    fallbackDelegate: "CPU",
    allowGpu: true,
    reason:
      capabilities.simdSupported === true
        ? "hardware-webgl2-simd-ready"
        : capabilities.simdSupported === false
          ? "hardware-webgl2-no-simd"
          : "hardware-webgl2",
    capabilities,
    source: "capability-probe",
  };
}

export async function cancellableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw createMediaPipeAbortError();
  }
  if (ms <= 0) {
    return;
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createMediaPipeAbortError());
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    throw createMediaPipeAbortError();
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createMediaPipeAbortError());
    };

    signal.addEventListener("abort", onAbort, { once: true });

    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function defaultCheckSimdSupported(): Promise<boolean> {
  return FilesetResolver.isSimdSupported();
}

function readNavigatorHardwareSignals(): {
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
} {
  if (typeof navigator === "undefined") {
    return { hardwareConcurrency: null, deviceMemoryGb: null };
  }

  const concurrency =
    typeof navigator.hardwareConcurrency === "number" &&
    Number.isFinite(navigator.hardwareConcurrency) &&
    navigator.hardwareConcurrency > 0
      ? navigator.hardwareConcurrency
      : null;

  const navWithMem = navigator as Navigator & { deviceMemory?: number };
  const deviceMemory =
    typeof navWithMem.deviceMemory === "number" &&
    Number.isFinite(navWithMem.deviceMemory) &&
    navWithMem.deviceMemory > 0
      ? navWithMem.deviceMemory
      : null;

  return { hardwareConcurrency: concurrency, deviceMemoryGb: deviceMemory };
}

export async function probeBrowserHardwareCapabilities(
  checkSimd: () => Promise<boolean> = defaultCheckSimdSupported,
): Promise<MediaPipeHardwareCapabilities> {
  const { hardwareConcurrency, deviceMemoryGb } = readNavigatorHardwareSignals();

  let simdSupported: boolean | null = null;
  try {
    simdSupported = await checkSimd();
  } catch {
    simdSupported = null;
  }

  let hasWebGL2 = false;
  let hasWebGL1 = false;
  let webglRenderer: string | null = null;
  let maxTextureSize: number | null = null;

  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;

    try {
      const gl2 = canvas.getContext("webgl2", {
        failIfMajorPerformanceCaveat: false,
      }) as WebGL2RenderingContext | null;

      let gl: WebGLRenderingContext | WebGL2RenderingContext | null = gl2;
      if (gl2) {
        hasWebGL2 = true;
        hasWebGL1 = true;
      } else {
        gl = canvas.getContext("webgl", {
          failIfMajorPerformanceCaveat: false,
        }) as WebGLRenderingContext | null;
        if (gl) {
          hasWebGL1 = true;
        }
      }

      if (gl) {
        const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
        if (debugInfo) {
          const unmasked = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
          if (typeof unmasked === "string" && unmasked.trim().length > 0) {
            webglRenderer = unmasked.trim();
          }
        }
        if (!webglRenderer) {
          const rawRenderer = gl.getParameter(gl.RENDERER);
          if (typeof rawRenderer === "string" && rawRenderer.trim().length > 0) {
            webglRenderer = rawRenderer.trim();
          }
        }

        const texSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        if (typeof texSize === "number" && Number.isFinite(texSize) && texSize > 0) {
          maxTextureSize = texSize;
        }

        try {
          gl.getExtension("WEBGL_lose_context")?.loseContext();
        } catch {
          // Safe to ignore on virtual/headless GL implementations
        }
      }
    } catch {
      // Canvas/WebGL probing unavailable
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return {
    hasWebGL2,
    hasWebGL1,
    isSoftwareRenderer: isSoftwareWebGLRenderer(webglRenderer),
    webglRenderer,
    simdSupported,
    hardwareConcurrency,
    deviceMemoryGb,
    maxTextureSize,
  };
}

export function isNonRetryableMediaPipeError(error: unknown): boolean {
  if (isMediaPipeAbortError(error)) {
    return true;
  }
  if (error instanceof Error && error.message.includes("only be initialized in browser environments")) {
    return true;
  }
  return false;
}

export class MediaPipeVisionRuntime {
  private deps: Required<Omit<VisionRuntimeDependencies, "probeHardwareCapabilities">> & {
    probeHardwareCapabilities?: () => Promise<MediaPipeHardwareCapabilities>;
  };

  private activeLeases = new Map<number, MediaPipeConsumerId>();
  private nextLeaseId = 1;
  private runtimeEpoch = 0;

  private filesetPromise: Promise<VisionWasmFileset> | null = null;
  private resolvedFileset: VisionWasmFileset | null = null;
  private wasmSource: MediaPipeWasmSource | null = null;
  private filesetLoadCount = 0;

  private initQueue: Promise<void> = Promise.resolve();
  private queuedInitDepth = 0;
  private completedModelInits = 0;

  private delegateConfig: MediaPipeDelegateConfig = {};
  private cachedCapabilities: MediaPipeHardwareCapabilities | null = null;
  private capabilitiesPromise: Promise<MediaPipeHardwareCapabilities> | null = null;
  private lastDelegateSelection: MeasuredDelegateSelection | null = null;

  constructor(deps: VisionRuntimeDependencies = {}) {
    this.deps = {
      loadFileset: deps.loadFileset ?? ((basePath: string) => FilesetResolver.forVisionTasks(basePath)),
      checkSimdSupported: deps.checkSimdSupported ?? defaultCheckSimdSupported,
      probeHardwareCapabilities: deps.probeHardwareCapabilities,
      sleep: deps.sleep ?? cancellableSleep,
      now: deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now())),
    };
  }

  /**
   * Updates global default delegate configuration (e.g. forcing CPU fallback or GPU allowance).
   */
  public configureDelegate(config: MediaPipeDelegateConfig): void {
    this.delegateConfig = { ...this.delegateConfig, ...config };
  }

  public getDelegateConfig(): MediaPipeDelegateConfig {
    return { ...this.delegateConfig };
  }

  /**
   * Acquires an isolated ownership lease for a consumer ("hand" | "face" | etc.).
   * Releasing one consumer's lease keeps the shared WASM runtime alive as long as
   * at least one other consumer lease remains active.
   */
  public acquireLease(consumer: MediaPipeConsumerId): VisionRuntimeLease {
    const leaseId = this.nextLeaseId++;
    this.activeLeases.set(leaseId, consumer);

    return {
      id: leaseId,
      consumer,
      isActive: () => this.activeLeases.has(leaseId),
      getFileset: (signal?: AbortSignal) => this.getSharedFilesetForLease(leaseId, signal),
      release: () => this.releaseLease(leaseId),
    };
  }

  private releaseLease(leaseId: number): void {
    const removed = this.activeLeases.delete(leaseId);
    if (!removed) {
      return;
    }

    if (this.activeLeases.size === 0) {
      // All consumers released: tear down the cached WASM fileset handle for the ended runtime lifecycle.
      this.runtimeEpoch++;
      this.filesetPromise = null;
      this.resolvedFileset = null;
      this.wasmSource = null;
    }
  }

  private async getSharedFilesetForLease(
    leaseId: number,
    signal?: AbortSignal,
  ): Promise<VisionWasmFileset> {
    if (!this.activeLeases.has(leaseId)) {
      throw createMediaPipeAbortError("Vision runtime lease was released before acquiring WASM fileset.");
    }
    if (signal?.aborted) {
      throw createMediaPipeAbortError();
    }
    if (this.resolvedFileset) {
      return this.resolvedFileset;
    }

    if (!this.filesetPromise) {
      const epoch = this.runtimeEpoch;
      this.filesetPromise = (async () => {
        try {
          let fileset: VisionWasmFileset;
          let source: MediaPipeWasmSource;
          try {
            fileset = await this.deps.loadFileset(LOCAL_WASM_PATH);
            source = "local";
          } catch (localErr) {
            console.warn("MediaPipe local WASM failed, falling back to CDN:", localErr);
            fileset = await this.deps.loadFileset(CDN_WASM_PATH);
            source = "cdn";
          }

          if (this.runtimeEpoch === epoch) {
            this.resolvedFileset = fileset;
            this.wasmSource = source;
            this.filesetLoadCount++;
          }
          return fileset;
        } catch (err) {
          if (this.runtimeEpoch === epoch) {
            this.filesetPromise = null;
            this.resolvedFileset = null;
            this.wasmSource = null;
          }
          throw err;
        }
      })();
    }

    const fileset = await raceWithAbort(this.filesetPromise, signal);
    if (!this.activeLeases.has(leaseId)) {
      throw createMediaPipeAbortError("Vision runtime lease was released during WASM initialization.");
    }
    return fileset;
  }

  /**
   * Probes hardware capabilities once and caches the result to avoid creating temporary GL contexts per init.
   */
  public async getCapabilities(forceRefresh = false): Promise<MediaPipeHardwareCapabilities> {
    if (!forceRefresh && this.cachedCapabilities) {
      return this.cachedCapabilities;
    }

    if (forceRefresh || !this.capabilitiesPromise) {
      this.capabilitiesPromise = (async () => {
        const capabilities = this.deps.probeHardwareCapabilities
          ? await this.deps.probeHardwareCapabilities()
          : await probeBrowserHardwareCapabilities(this.deps.checkSimdSupported);
        this.cachedCapabilities = capabilities;
        return capabilities;
      })();
    }

    try {
      return await this.capabilitiesPromise;
    } catch (err) {
      this.capabilitiesPromise = null;
      throw err;
    }
  }

  /**
   * Evaluates configurable hardware-adaptive delegate ordering and records measurable telemetry.
   */
  public async resolveDelegatePlan(
    preferredDelegate?: MediaPipeDelegatePreference,
    perCallConfig?: MediaPipeDelegateConfig,
  ): Promise<MeasuredDelegateSelection> {
    const startMs = this.deps.now();
    const capabilities = await this.getCapabilities();
    const mergedConfig: MediaPipeDelegateConfig = {
      ...this.delegateConfig,
      ...perCallConfig,
      ...(preferredDelegate !== undefined ? { preferredDelegate } : {}),
    };

    const decision = selectMediaPipeDelegate(capabilities, mergedConfig);
    const endMs = this.deps.now();
    const measured: MeasuredDelegateSelection = {
      ...decision,
      probeDurationMs: Math.max(0, endMs - startMs),
      evaluatedAtMs: endMs,
    };
    this.lastDelegateSelection = measured;
    return measured;
  }

  /**
   * Serializes heavy WASM/model initialization tasks in FIFO order so concurrent callers
   * do not compile WebGL shaders or allocate WASM memory simultaneously.
   */
  public async enqueueModelInit<T>(
    consumer: MediaPipeConsumerId,
    signal: AbortSignal | undefined,
    task: () => Promise<T>,
  ): Promise<T> {
    if (signal?.aborted) {
      throw createMediaPipeAbortError(`${consumer} initialization aborted before queueing.`);
    }

    this.queuedInitDepth++;
    const prev = this.initQueue;
    let releaseGate!: () => void;
    const currentGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    this.initQueue = prev.then(() => currentGate);

    try {
      await raceWithAbort(prev, signal);
    } catch (abortErr) {
      void prev.finally(() => {
        this.queuedInitDepth = Math.max(0, this.queuedInitDepth - 1);
        releaseGate();
      });
      throw abortErr;
    }

    try {
      if (signal?.aborted) {
        throw createMediaPipeAbortError(`${consumer} initialization aborted while waiting in queue.`);
      }
      const result = await task();
      this.completedModelInits++;
      return result;
    } finally {
      this.queuedInitDepth = Math.max(0, this.queuedInitDepth - 1);
      releaseGate();
    }
  }

  /**
   * Executes an asynchronous initialization operation with bounded exponential backoff retries.
   * Stops immediately on abort or non-retryable errors.
   */
  public async retryWithBackoff<T>(
    operation: (attemptIndex: number) => Promise<T>,
    options: RetryWithBackoffOptions,
  ): Promise<T> {
    const {
      maxRetries,
      baseDelayMs,
      maxDelayMs = DEFAULT_INIT_RETRY_OPTIONS.maxDelayMs,
      signal,
      shouldRetry = (err) => !isNonRetryableMediaPipeError(err),
      onRetry,
    } = options;

    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw createMediaPipeAbortError();
      }

      try {
        return await operation(attempt);
      } catch (err) {
        const canRetry =
          attempt < maxRetries &&
          !signal?.aborted &&
          !isNonRetryableMediaPipeError(err) &&
          shouldRetry(err, attempt);

        if (!canRetry) {
          throw err;
        }

        const delayMs = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
        onRetry?.(err, attempt, delayMs);
        attempt++;
        await this.deps.sleep(delayMs, signal);
      }
    }
  }

  public getStats(): VisionRuntimeStats {
    return {
      activeConsumers: Array.from(this.activeLeases.values()),
      filesetLoadCount: this.filesetLoadCount,
      wasmSource: this.wasmSource,
      hasCachedFileset: this.resolvedFileset !== null,
      queuedInitDepth: this.queuedInitDepth,
      completedModelInits: this.completedModelInits,
      lastDelegateSelection: this.lastDelegateSelection,
    };
  }

  /**
   * Test/diagnostic helper to swap runtime dependencies cleanly and reset state.
   */
  public configureForTesting(deps: VisionRuntimeDependencies): void {
    this.deps = {
      loadFileset: deps.loadFileset ?? ((basePath: string) => FilesetResolver.forVisionTasks(basePath)),
      checkSimdSupported: deps.checkSimdSupported ?? defaultCheckSimdSupported,
      probeHardwareCapabilities: deps.probeHardwareCapabilities,
      sleep: deps.sleep ?? cancellableSleep,
      now: deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now())),
    };
    this.resetForTesting();
  }

  public resetForTesting(): void {
    this.activeLeases.clear();
    this.nextLeaseId = 1;
    this.runtimeEpoch++;
    this.filesetPromise = null;
    this.resolvedFileset = null;
    this.wasmSource = null;
    this.filesetLoadCount = 0;
    this.initQueue = Promise.resolve();
    this.queuedInitDepth = 0;
    this.completedModelInits = 0;
    this.delegateConfig = {};
    this.cachedCapabilities = null;
    this.capabilitiesPromise = null;
    this.lastDelegateSelection = null;
  }
}

export const visionRuntime = new MediaPipeVisionRuntime();
