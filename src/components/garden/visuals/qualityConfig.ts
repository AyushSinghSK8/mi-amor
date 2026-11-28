/**
 * qualityConfig.ts
 *
 * Hardware tier estimation, adaptive performance scaling, and visual configuration
 * for the mi-amor GPU visual enhancement systems (curl noise pollen, ripples, lighting).
 *
 * Requirements:
 * 1. Hardware detection is treated as an initial estimate, supplemented by real-time FPS/frametime measurements.
 * 2. Never assumes a guaranteed 60 FPS; establishes explicit measurable performance targets.
 * 3. Graceful fallback on low-end devices or WebGL performance caveats.
 * 4. Completely isolated with safe defaults.
 */

export type VisualQualityTier = "off" | "low" | "medium" | "high";

export interface QualityProfile {
  tier: VisualQualityTier;
  particleCount: number;
  dprClamp: number;
  maxActiveRipples: number;
  curlNoiseFrequency: number;
  curlNoiseAmplitude: number;
  enableTouchRipples: boolean;
  enableHaloGlow: boolean;
  targetFrameTimeMs: number;
  label: string;
}

export const QUALITY_PROFILES: Record<VisualQualityTier, QualityProfile> = {
  off: {
    tier: "off",
    particleCount: 0,
    dprClamp: 1.0,
    maxActiveRipples: 0,
    curlNoiseFrequency: 0,
    curlNoiseAmplitude: 0,
    enableTouchRipples: false,
    enableHaloGlow: false,
    targetFrameTimeMs: 33.3,
    label: "Disabled (Zero Overhead)",
  },
  low: {
    tier: "low",
    particleCount: 1800,
    dprClamp: 1.25,
    maxActiveRipples: 1,
    curlNoiseFrequency: 0.0035,
    curlNoiseAmplitude: 18.0,
    enableTouchRipples: true,
    enableHaloGlow: true,
    targetFrameTimeMs: 25.0, // Minimum target ~40 FPS
    label: "Low (Mobile Optimized)",
  },
  medium: {
    tier: "medium",
    particleCount: 5200,
    dprClamp: 1.5,
    maxActiveRipples: 2,
    curlNoiseFrequency: 0.0042,
    curlNoiseAmplitude: 24.0,
    enableTouchRipples: true,
    enableHaloGlow: true,
    targetFrameTimeMs: 20.0, // Minimum target ~50 FPS
    label: "Medium (Tablet / Standard)",
  },
  high: {
    tier: "high",
    particleCount: 14000,
    dprClamp: 2.0,
    maxActiveRipples: 4,
    curlNoiseFrequency: 0.005,
    curlNoiseAmplitude: 30.0,
    enableTouchRipples: true,
    enableHaloGlow: true,
    targetFrameTimeMs: 16.6, // Target ~60 FPS
    label: "High (Desktop Fidelity)",
  },
};

/**
 * Feature flag for visual enhancements.
 * Can be overridden by runtime URL query `?pollen=0` or `?fx=0`.
 */
export function isVisualEnhancementsEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("pollen") === "0" || params.get("fx") === "0" || params.get("visuals") === "0") {
      return false;
    }
  } catch {
    // Ignore query parse errors
  }
  return true;
}

/**
 * Initial hardware capability estimation (heuristic baseline).
 * Note: Must be treated as an initial estimate, supplemented by real rendering performance measurements.
 */
export function estimateInitialHardwareTier(): VisualQualityTier {
  if (typeof window === "undefined") return "low";

  // Check feature flag first
  if (!isVisualEnhancementsEnabled()) return "off";

  const isMobile =
    window.innerWidth < 768 ||
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "") ||
    "ontouchstart" in window;

  const isTablet =
    !isMobile &&
    (window.innerWidth < 1024 ||
      /iPad|Tablet/i.test(navigator.userAgent || "") ||
      (navigator.maxTouchPoints && navigator.maxTouchPoints > 1 && window.innerWidth <= 1024));

  // Device memory and CPU core heuristics if available
  const nav = navigator as unknown as { deviceMemory?: number; hardwareConcurrency?: number };
  const memoryGB = nav.deviceMemory ?? 4;
  const cpuCores = nav.hardwareConcurrency ?? 4;

  if (isMobile) {
    // Budget or constrained mobile hardware
    if (memoryGB < 4 || cpuCores <= 4) {
      return "low";
    }
    return "low"; // Default phones to low for battery preservation
  }

  if (isTablet) {
    if (memoryGB >= 6 && cpuCores >= 6) {
      return "medium";
    }
    return "low";
  }

  // Desktop
  if (memoryGB >= 8 && cpuCores >= 8) {
    return "high";
  }
  if (memoryGB >= 4 && cpuCores >= 4) {
    return "medium";
  }
  return "low";
}

/**
 * Dynamic performance monitor that tracks live frame render times
 * and downgrades or upgrades quality profile dynamically to maintain responsiveness.
 */
export class AdaptivePerformanceTracker {
  private readonly windowSize = 60; // 60-frame moving window (~1 second)
  private readonly frameTimes = new Float64Array(60);
  private frameCount = 0;
  private frameSum = 0;
  private lastTimestamp = 0;
  private currentTier: VisualQualityTier;
  private consecutiveSlowWindows = 0;
  private consecutiveFastWindows = 0;
  private isAuto = true;
  private onTierChange?: (newTier: VisualQualityTier) => void;

  constructor(
    initialTier?: VisualQualityTier,
    options?: {
      isAuto?: boolean;
      onTierChange?: (newTier: VisualQualityTier) => void;
    }
  ) {
    this.currentTier = initialTier || estimateInitialHardwareTier();
    this.isAuto = options?.isAuto ?? true;
    this.onTierChange = options?.onTierChange;
  }

  public getCurrentProfile(): QualityProfile {
    return QUALITY_PROFILES[this.currentTier];
  }

  public getCurrentTier(): VisualQualityTier {
    return this.currentTier;
  }

  public setTier(tier: VisualQualityTier, manual = false): void {
    if (manual) {
      this.isAuto = false;
    }
    if (this.currentTier !== tier) {
      this.currentTier = tier;
      this.frameCount = 0;
      this.frameSum = 0;
      this.consecutiveSlowWindows = 0;
      this.consecutiveFastWindows = 0;
      this.onTierChange?.(tier);
    }
  }

  public setAuto(auto: boolean): void {
    this.isAuto = auto;
  }

  /**
   * Called once per frame inside requestAnimationFrame with the current high-res timestamp (ms).
   */
  public recordFrame(now: number): void {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = now;
      return;
    }

    const dt = now - this.lastTimestamp;
    this.lastTimestamp = now;

    // Discard anomalies (e.g. background tab pauses or debugger halts > 200ms)
    if (dt <= 0 || dt > 200) return;

    this.frameTimes[this.frameCount] = dt;
    this.frameSum += dt;
    this.frameCount++;
    if (this.frameCount < this.windowSize) return;

    // Evaluate window with zero heap allocations
    const avgFrameTimeMs = this.frameSum / this.windowSize;
    this.frameCount = 0;
    this.frameSum = 0;

    if (!this.isAuto || this.currentTier === "off") return;

    // Adaptive Scaling Rule:
    // If average frame time exceeds 30ms (<33 FPS) over 2 consecutive windows: downgrade
    if (avgFrameTimeMs > 30.0) {
      this.consecutiveSlowWindows++;
      this.consecutiveFastWindows = 0;
      if (this.consecutiveSlowWindows >= 2) {
        this.consecutiveSlowWindows = 0;
        this.downgrade();
      }
    } else if (avgFrameTimeMs < 15.0) {
      // Extremely smooth (<15ms, >66 FPS) over 4 consecutive windows: candidate for upgrade
      this.consecutiveFastWindows++;
      this.consecutiveSlowWindows = 0;
      if (this.consecutiveFastWindows >= 4) {
        this.consecutiveFastWindows = 0;
        this.upgrade();
      }
    } else {
      this.consecutiveSlowWindows = 0;
      this.consecutiveFastWindows = 0;
    }
  }

  private downgrade(): void {
    if (this.currentTier === "high") {
      this.setTier("medium");
    } else if (this.currentTier === "medium") {
      this.setTier("low");
    } else if (this.currentTier === "low") {
      // If low is still struggling (<33 FPS), disable ambient particles to protect the 3D flower showcase
      this.setTier("off");
    }
  }

  private upgrade(): void {
    if (this.currentTier === "low") {
      this.setTier("medium");
    } else if (this.currentTier === "medium") {
      // Only upgrade to high if hardware indicates desktop capacity
      const isMobile = typeof window !== "undefined" && (window.innerWidth < 768 || "ontouchstart" in window);
      if (!isMobile) {
        this.setTier("high");
      }
    }
  }
}
