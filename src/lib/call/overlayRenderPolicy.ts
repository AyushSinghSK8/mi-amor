/**
 * overlayRenderPolicy.ts
 *
 * Shared render-lifecycle, idle-transition, and mobile GPU pixel-ratio policies
 * for call-room WebGL overlays (PalmFlowerOverlay & SharedBouquetOverlay).
 *
 * Ensures:
 * - Idle overlays do not issue redundant renderer.clear() or renderer.render() calls every rAF.
 * - WebGL clears happen once when transitioning from rendered/dirty state into hidden idle.
 * - Mobile GPUs receive a bounded pixel-ratio cap and lower framebuffer pressure without
 *   degrading desktop visuals or active bouquet synchronization.
 */

export const MOBILE_BOUQUET_PIXEL_RATIO_CAP = 1.25;
export const DESKTOP_BOUQUET_PIXEL_RATIO_CAP = 2;

export interface OverlayIdleState {
  isRenderedVisible: boolean;
  needsIdleClear: boolean;
}

export interface OverlayFrameAction {
  shouldRender: boolean;
  shouldClear: boolean;
  nextDomVisibility: "visible" | "hidden" | null;
}

export interface OverlayDeviceSignals {
  devicePixelRatio: number;
  isCoarsePointer: boolean;
  hasFinePointer: boolean;
  maxTouchPoints: number;
  screenShortSidePx: number | null;
  hardwareConcurrency?: number | null;
  deviceMemoryGb?: number | null;
}

export interface SharedBouquetRendererConfig {
  isMobileGpuConstrained: boolean;
  pixelRatioCap: number;
  effectivePixelRatio: number;
  antialias: boolean;
  powerPreference: "default" | "high-performance";
  precision: "mediump" | "highp";
}

export function createOverlayIdleState(): OverlayIdleState {
  return {
    isRenderedVisible: false,
    needsIdleClear: false,
  };
}

export function markOverlayNeedsClear(state: OverlayIdleState): void {
  if (state.isRenderedVisible) {
    state.needsIdleClear = true;
  }
}

/**
 * Transitions the overlay between rendered/visible and idle/hidden states.
 * Guarantees renderer.clear() only triggers on transition into hidden (or post-resize dirty clear),
 * eliminating 60Hz idle GPU clears while invisible.
 */
export function stepOverlayIdleTransition(
  state: OverlayIdleState,
  shouldRenderFrame: boolean,
): OverlayFrameAction {
  if (shouldRenderFrame) {
    const nextDomVisibility = state.isRenderedVisible ? null : "visible";
    state.isRenderedVisible = true;
    state.needsIdleClear = false;
    return {
      shouldRender: true,
      shouldClear: false,
      nextDomVisibility,
    };
  }

  if (state.isRenderedVisible || state.needsIdleClear) {
    state.isRenderedVisible = false;
    state.needsIdleClear = false;
    return {
      shouldRender: false,
      shouldClear: true,
      nextDomVisibility: "hidden",
    };
  }

  return {
    shouldRender: false,
    shouldClear: false,
    nextDomVisibility: null,
  };
}

export function readOverlayDeviceSignals(): OverlayDeviceSignals {
  if (typeof window === "undefined") {
    return {
      devicePixelRatio: 1,
      isCoarsePointer: false,
      hasFinePointer: true,
      maxTouchPoints: 0,
      screenShortSidePx: null,
      hardwareConcurrency: null,
      deviceMemoryGb: null,
    };
  }

  const dpr =
    typeof window.devicePixelRatio === "number" &&
    Number.isFinite(window.devicePixelRatio) &&
    window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;

  const isCoarsePointer =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false;

  const hasFinePointer =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(any-pointer: fine)").matches
      : !isCoarsePointer;

  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & { deviceMemory?: number })
    : undefined;

  const maxTouchPoints =
    nav && typeof nav.maxTouchPoints === "number" && Number.isFinite(nav.maxTouchPoints)
      ? nav.maxTouchPoints
      : 0;

  const screenW =
    typeof window.screen?.width === "number" && Number.isFinite(window.screen.width)
      ? window.screen.width
      : null;
  const screenH =
    typeof window.screen?.height === "number" && Number.isFinite(window.screen.height)
      ? window.screen.height
      : null;
  const screenShortSidePx =
    screenW !== null && screenH !== null ? Math.min(screenW, screenH) : null;

  const hardwareConcurrency =
    nav && typeof nav.hardwareConcurrency === "number" && Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;

  const deviceMemoryGb =
    nav && typeof nav.deviceMemory === "number" && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;

  return {
    devicePixelRatio: dpr,
    isCoarsePointer,
    hasFinePointer,
    maxTouchPoints,
    screenShortSidePx,
    hardwareConcurrency,
    deviceMemoryGb,
  };
}

/**
 * Resolves pixel ratio cap and WebGL renderer flags for SharedBouquetOverlay.
 * Reduces mobile fragment shading & memory bandwidth while preserving desktop fidelity.
 */
export function resolveSharedBouquetRendererConfig(
  signals: OverlayDeviceSignals,
  containerWidthPx?: number,
): SharedBouquetRendererConfig {
  const isTouchMobile =
    signals.isCoarsePointer ||
    (signals.maxTouchPoints > 0 &&
      !signals.hasFinePointer &&
      signals.screenShortSidePx !== null &&
      signals.screenShortSidePx <= 900);

  const isLowHardware =
    (signals.deviceMemoryGb !== null &&
      signals.deviceMemoryGb !== undefined &&
      signals.deviceMemoryGb <= 2) ||
    (signals.hardwareConcurrency !== null &&
      signals.hardwareConcurrency !== undefined &&
      signals.hardwareConcurrency <= 2);

  const isMobileGpuConstrained = isTouchMobile || isLowHardware;
  const isSmallContainer =
    typeof containerWidthPx === "number" && containerWidthPx > 0 && containerWidthPx <= 220;

  const pixelRatioCap =
    isMobileGpuConstrained || isSmallContainer
      ? MOBILE_BOUQUET_PIXEL_RATIO_CAP
      : DESKTOP_BOUQUET_PIXEL_RATIO_CAP;

  const safeDpr =
    Number.isFinite(signals.devicePixelRatio) && signals.devicePixelRatio > 0
      ? signals.devicePixelRatio
      : 1;

  return {
    isMobileGpuConstrained,
    pixelRatioCap,
    effectivePixelRatio: Math.min(safeDpr, pixelRatioCap),
    antialias: !isLowHardware,
    powerPreference: isMobileGpuConstrained ? "default" : "high-performance",
    precision: isMobileGpuConstrained ? "mediump" : "highp",
  };
}

export interface BouquetSyncNeedInput {
  shouldBeVisible: boolean;
  currentScale: number;
  composerBuilt: boolean;
  hasContributions: boolean;
  currentVersion: number;
  lastSyncedVersion: number;
}

/**
 * Determines whether SharedBouquetComposer needs structural reconstruction on this frame,
 * avoiding pointless work while no bouquet is visible or present.
 */
export function shouldSyncSharedBouquet(input: BouquetSyncNeedInput): boolean {
  if (input.shouldBeVisible && !input.composerBuilt) {
    return true;
  }

  const versionChanged = input.currentVersion !== input.lastSyncedVersion;
  if (!versionChanged) {
    return false;
  }

  if (input.shouldBeVisible || input.currentScale > 0.005) {
    return true;
  }

  // If a built composer was holding contributions that just emptied to zero, clear its slots once
  return input.composerBuilt && !input.hasContributions;
}
