"use client";

/**
 * Shared Bouquet 3D Video Overlay Layer (Phase 4 Milestone 3C)
 *
 * Renders the synchronized shared 3D bouquet anchored naturally above the
 * cupped hands of the active bouquet holder.
 *
 * Guarantees:
 * 1. ONE SHARED BOUQUET: Rendered strictly over the active holder's video panel.
 * 2. NATURAL POSITIONING: Floats gracefully above the palms/wrists along the
 *    two-hand anchor midpoint, never covering the fingers.
 * 3. ZERO-LATENCY 60FPS TRACKING: Real-time velocity-adaptive damping and jitter
 *    deadzones eliminate micro-jitter while tracking hand movements smoothly.
 * 4. CLEAN TRANSITIONS: Smooth entrance bloom and scale exit when ownership transfers.
 * 5. MIRRORING AWARENESS: Automatically inverts horizontal coordinates for local camera.
 * 6. HIGH PERFORMANCE: 100% transparent when idle; zero vertex recalculation per frame;
 *    incremental synchronization updates only new flowers without recreating existing models.
 */

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { SharedBouquetComposer, BouquetSwayUpdateOptions } from "@/components/garden/flowers/Bouquet";
import { SharedBouquetState, TwoHandAnchor, logBouquetSync } from "@/lib/call/bouquetSyncTypes";
import {
  deserializeComposition,
  deserializeCatalog,
  SerializedBouquetCatalog,
} from "@/components/garden/flowers/bouquetCompositions";
import {
  createOverlayIdleState,
  markOverlayNeedsClear,
  readOverlayDeviceSignals,
  resolveSharedBouquetRendererConfig,
  shouldSyncSharedBouquet,
  stepOverlayIdleTransition,
} from "@/lib/call/overlayRenderPolicy";
import {
  recordDevOverlayDispose,
  recordDevOverlayFrame,
  recordDevOverlayMount,
} from "@/lib/mediapipe/devDiagnostics";

export interface SharedBouquetOverlayProps {
  /** Synchronized state of the shared bouquet */
  bouquetState?: SharedBouquetState | null;
  /** Direct ref for zero-re-render 60fps tracking */
  bouquetStateRef?: React.RefObject<SharedBouquetState | null>;
  /** Whether the participant represented by this video panel is the active bouquet holder */
  isHolder: boolean;
  /** Whether the participant is the bouquet owner (alias for isHolder in participant-owned model) */
  isOwner?: boolean;
  /** Whether this panel's video is horizontally mirrored (local camera) */
  isMirrored?: boolean;
  /** Reference to the video element for aspect-ratio and object-cover alignment */
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  /** Optional custom CSS classes */
  className?: string;
  /** Whether individual flower cantilever sway is enabled (Stage 4, defaults to true) */
  enableBotanicalSway?: boolean;
  /** Whether secondary foliage, filler and ribbon motion is enabled (defaults to true) */
  enableSecondaryMotion?: boolean;
  /** Sway intensity multiplier (defaults to 0.70 for elegant video call presence) */
  swayIntensity?: number;
}

export const SharedBouquetOverlay: React.FC<SharedBouquetOverlayProps> = ({
  bouquetState,
  bouquetStateRef,
  isHolder,
  isOwner,
  isMirrored = false,
  videoRef,
  className = "",
  enableBotanicalSway = true,
  enableSecondaryMotion = true,
  swayIntensity = 0.70,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Keep latest props in refs for animation loop access without restarting
  const effectiveIsHolder = isOwner !== undefined ? isOwner : isHolder;
  const isHolderRef = useRef<boolean>(effectiveIsHolder);
  const isMirroredRef = useRef<boolean>(isMirrored);
  const bouquetStatePropRef = useRef<SharedBouquetState | null | undefined>(bouquetState);
  const enableBotanicalSwayRef = useRef<boolean>(enableBotanicalSway);
  const enableSecondaryMotionRef = useRef<boolean>(enableSecondaryMotion);
  const swayIntensityRef = useRef<number>(swayIntensity);
  const composerRef = useRef<SharedBouquetComposer | null>(null);

  useEffect(() => {
    isHolderRef.current = isOwner !== undefined ? isOwner : isHolder;
    isMirroredRef.current = isMirrored;
    bouquetStatePropRef.current = bouquetState;
    enableBotanicalSwayRef.current = enableBotanicalSway;
    enableSecondaryMotionRef.current = enableSecondaryMotion;
    swayIntensityRef.current = swayIntensity;
  }, [isHolder, isOwner, isMirrored, bouquetState, enableBotanicalSway, enableSecondaryMotion, swayIntensity]);

  // Cleanly reset transforms if botanical sway or secondary motion is disabled at runtime
  useEffect(() => {
    if (!enableBotanicalSway && composerRef.current) {
      composerRef.current.resetIndividualSway();
    } else if (!enableSecondaryMotion && composerRef.current) {
      composerRef.current.resetSecondaryMotion();
    }
  }, [enableBotanicalSway, enableSecondaryMotion]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 1. Scene & Transparent WebGL Renderer Setup
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
    camera.position.z = 500;

    // Ambient light: soft, even illumination bringing out romantic blush & ivory tones
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.90);
    scene.add(ambientLight);

    // Key directional light: warm champagne light from upper-right
    const keyLight = new THREE.DirectionalLight(0xfff6ea, 0.85);
    keyLight.position.set(120, 200, 300);
    scene.add(keyLight);

    // Fill directional light: soft romantic blush tone from lower-left
    const fillLight = new THREE.DirectionalLight(0xfce4ec, 0.45);
    fillLight.position.set(-150, 100, 200);
    scene.add(fillLight);

    // Rim light: delicate top backlight creating edge definition against video
    const rimLight = new THREE.DirectionalLight(0xffffff, 0.35);
    rimLight.position.set(0, 300, -100);
    scene.add(rimLight);

    const initialRendererConfig = resolveSharedBouquetRendererConfig(
      readOverlayDeviceSignals(),
      container.clientWidth || undefined,
    );
    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: initialRendererConfig.antialias,
      powerPreference: initialRendererConfig.powerPreference,
      precision: initialRendererConfig.precision,
    });
    let currentPixelRatio = initialRendererConfig.effectivePixelRatio;
    renderer.setPixelRatio(currentPixelRatio);
    renderer.setClearColor(0x000000, 0);
    recordDevOverlayMount("sharedBouquet", currentPixelRatio);

    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.pointerEvents = "none";
    container.appendChild(canvas);

    // 2. 3D Shared Bouquet Composer Setup
    const composer = new SharedBouquetComposer({
      baseScale: 0.85,
      enableSway: true,
      enableIndividualSway: enableBotanicalSwayRef.current,
    });
    scene.add(composer.group);
    composer.group.visible = false;
    composerRef.current = composer;

    // Pre-allocated sway options struct to avoid per-frame allocations in 60fps loop
    const swayOptions: BouquetSwayUpdateOptions = {
      enableIndividualSway: enableBotanicalSwayRef.current,
      swayIntensity: swayIntensityRef.current,
      enableSecondaryMotion: enableSecondaryMotionRef.current,
      pausedSlotIndex: null,
    };

    // 3. Motion Filtering & Coordinate Smoothing State
    const motionState = {
      currentScale: 0.0,
      currentPos: { x: 0, y: 0 },
      lastFilteredTarget: { x: 0, y: 0 },
      smoothedSpan: 0.22,
      lastSyncedVersion: -999,
      lastKnownAnchor: { x: 0.5, y: 0.6 } as TwoHandAnchor,
    };

    // 4. Zero-reflow ResizeObserver & dynamic PiP/mobile DPR adaptation
    const idleState = createOverlayIdleState();
    const sizeRef = { width: 0, height: 0 };
    const updateSize = (w: number, h: number) => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      if (rw === 0 || rh === 0) return;
      sizeRef.width = rw;
      sizeRef.height = rh;

      const updatedConfig = resolveSharedBouquetRendererConfig(readOverlayDeviceSignals(), rw);
      if (updatedConfig.effectivePixelRatio !== currentPixelRatio) {
        currentPixelRatio = updatedConfig.effectivePixelRatio;
        renderer.setPixelRatio(currentPixelRatio);
      }

      camera.left = -rw / 2;
      camera.right = rw / 2;
      camera.top = rh / 2;
      camera.bottom = -rh / 2;
      camera.updateProjectionMatrix();

      renderer.setSize(rw, rh, false);
      markOverlayNeedsClear(idleState);
    };

    if (container.clientWidth > 0 && container.clientHeight > 0) {
      updateSize(container.clientWidth, container.clientHeight);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentBoxSize) {
          const first = Array.isArray(entry.contentBoxSize)
            ? entry.contentBoxSize[0]
            : entry.contentBoxSize;
          if (first) updateSize(first.inlineSize, first.blockSize);
        } else if (entry.contentRect) {
          updateSize(entry.contentRect.width, entry.contentRect.height);
        }
      }
    });
    observer.observe(container);

    // 5. 60FPS Animation & Positioning Loop
    let animId: number;
    let lastTime = performance.now();

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);

      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      const t = now / 1000;

      const currentW = sizeRef.width;
      const currentH = sizeRef.height;
      if (currentW === 0 || currentH === 0) return;

      // Read latest state from ref (prioritizing direct stateRef for zero latency)
      const state = bouquetStateRef?.current ?? bouquetStatePropRef.current;
      const contributions = state?.contributions ?? [];
      const hasContributions = contributions.length > 0;
      const isCurrentHolder = isHolderRef.current;

      // Visibility & smooth transition scaling:
      // The bouquet is visible when:
      // 1. Participant is the acknowledged holder (isCurrentHolder === true)
      // 2. Contributions exist in the bouquet (hasContributions === true)
      // 3. The bouquet state is active (isActive !== false)
      const shouldBeVisible = Boolean(isCurrentHolder && hasContributions && state?.isActive !== false);

      // Incremental synchronization check:
      // Reconstruct bouquet if:
      // 1. Bouquet should be visible but composer hasn't built slots yet (!composer.built)
      // 2. Version changed (currentVersion !== motionState.lastSyncedVersion)
      const currentVersion = state?.version ?? (hasContributions ? contributions.length : 0);
      const needsSync = shouldSyncSharedBouquet({
        shouldBeVisible,
        currentScale: motionState.currentScale,
        composerBuilt: composer.built,
        hasContributions,
        currentVersion,
        lastSyncedVersion: motionState.lastSyncedVersion,
      });

      if (needsSync) {
        motionState.lastSyncedVersion = currentVersion;

        // Ingest isolated transient composition or catalog sent over LiveKit (never mutates ACTIVE_BOUQUET_COMPOSITIONS)
        if (state?.customComposition) {
          const comp = deserializeComposition(state.customComposition);
          composer.setTransientComposition(comp);
        } else if (!state?.customCatalog) {
          composer.setTransientComposition(null);
        }
        if (state?.customCatalog) {
          const cat = deserializeCatalog({
            version: "1.0.0",
            lastModified: "",
            compositions: state.customCatalog as SerializedBouquetCatalog["compositions"],
          });
          composer.setTransientCatalog(cat);
        } else if (!state?.customComposition) {
          composer.setTransientCatalog(null);
        }

        if (state?.activeCompositionMode === "single" && state.activeCompositionId) {
          const compToApply = state.customComposition
            ? deserializeComposition(state.customComposition)
            : state.activeCompositionId;
          composer.setLiveKitCompositionConfig("single", compToApply);
        } else {
          composer.setLiveKitCompositionConfig("all");
        }

        composer.syncContributions(
          contributions,
          state?.primaryFlower,
          state?.secondaryFlower,
          state?.slots,
        );

        if (hasContributions || composer.built) {
          logBouquetSync("RECONSTRUCT", {
            ownerId: state?.ownerId || undefined,
            version: currentVersion,
            flowerCount: contributions.length,
            slotsBuilt: composer.getBloomCount(),
            species: composer.getSlots().map((s) => s.flowerType),
            status: composer.built ? "SUCCESS" : "FAILED",
          });
        }
      }
      // Stay completely idle with zero redundant render/clear passes when no bouquet is visible
      if (
        !shouldBeVisible &&
        motionState.currentScale <= 0.005 &&
        !idleState.isRenderedVisible &&
        !idleState.needsIdleClear
      ) {
        motionState.currentScale = 0;
        if (composer.group.visible) {
          composer.group.visible = false;
          composer.resetIndividualSway();
        }
        recordDevOverlayFrame("sharedBouquet", "idle-skip", currentPixelRatio);
        return;
      }

      const targetScale = shouldBeVisible ? 1.0 : 0.0;
      const scaleSpeed = shouldBeVisible ? 10.0 : 14.0;
      motionState.currentScale +=
        (targetScale - motionState.currentScale) * (1.0 - Math.exp(-dt * scaleSpeed));

      if (motionState.currentScale > 0.005) {
        composer.group.visible = true;

        // Video aspect-ratio and object-cover geometry calculation
        const videoEl = videoRef?.current;
        let scaleX = currentW;
        let scaleY = currentH;
        let offsetX = 0;
        let offsetY = 0;

        if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
          const videoRatio = videoEl.videoWidth / videoEl.videoHeight;
          const containerRatio = currentW / currentH;

          if (videoRatio > containerRatio) {
            scaleY = currentH;
            scaleX = currentH * videoRatio;
            offsetX = (scaleX - currentW) / 2;
          } else {
            scaleX = currentW;
            scaleY = currentW / videoRatio;
            offsetY = (scaleY - currentH) / 2;
          }
        }

        // Active holder anchor:
        // When hands are actively holding, anchor to tracked cupped hands.
        // During release fade-out, retain lastKnownAnchor so the bouquet fades out in place
        // without snapping to a resting pedestal.
        const restingPedestalAnchor: TwoHandAnchor = { x: 0.5, y: 0.65, span: 0.22 };
        const activeAnchor =
          state?.holderAnchor || motionState.lastKnownAnchor || restingPedestalAnchor;
        if (state?.holderAnchor) {
          motionState.lastKnownAnchor = state.holderAnchor;
        }

        // Coordinate projection from normalized [0, 1] to panel pixels
        const mirrored = isMirroredRef.current;
        const unmirroredPxX = activeAnchor.x * scaleX - offsetX;
        const pxX = mirrored ? currentW - unmirroredPxX : unmirroredPxX;
        const pxY = activeAnchor.y * scaleY - offsetY;

        // Two-hand span smoothing with deadzone
        const targetSpan = activeAnchor.span || 0.22;
        const spanDelta = Math.abs(targetSpan - motionState.smoothedSpan);
        if (spanDelta > 0.005) {
          motionState.smoothedSpan +=
            (targetSpan - motionState.smoothedSpan) * (1.0 - Math.exp(-dt * 3.5));
        }

        // Trace positioning chain:
        // 1. pxX, pxY: Projected screen coordinates of the palm midpoint anchor
        // 2. anchorThreeX, anchorThreeY: Three.js coordinates of the palm midpoint
        // 3. STEM_REST_CLEARANCE: The gathered stem ends (model Y = 0) sit naturally at
        //    the midpoint between the holder's cupped palms, with subtle clearance
        //    above the skin so stems nestle in the hands without intersecting or floating.
        const anchorThreeX = pxX - currentW / 2;
        const anchorThreeY = currentH / 2 - pxY;

        // Participant video panel is the reference for bouquet sizing (NOT the entire window)
        // In wide landscape (e.g. mobile landscape aspect >= 1.4), account for width so bouquet does not over-shrink
        const aspect = currentW / Math.max(1, currentH);
        let panelRefDim = Math.min(currentW, currentH);
        if (aspect >= 1.4) {
          panelRefDim = Math.min(currentW * 0.70, Math.max(currentH, currentH * 0.60 + currentW * 0.25));
        }
        const DESKTOP_REF_PANEL_DIM = 600;
        const panelScaleFactor = Math.min(1.15, Math.max(0.15, panelRefDim / DESKTOP_REF_PANEL_DIM));

        const STEM_REST_CLEARANCE = 6 * panelScaleFactor;
        const rawTargetThreeX = anchorThreeX;
        const rawTargetThreeY = anchorThreeY + STEM_REST_CLEARANCE;

        // Immediate snap on initial appearance to eliminate drag from screen origin
        if (motionState.currentScale < 0.06) {
          motionState.currentPos.x = rawTargetThreeX;
          motionState.currentPos.y = rawTargetThreeY;
          motionState.lastFilteredTarget.x = rawTargetThreeX;
          motionState.lastFilteredTarget.y = rawTargetThreeY;
        }

        // Jitter Deadzone & Velocity-Adaptive Filtering
        const dx = rawTargetThreeX - motionState.lastFilteredTarget.x;
        const dy = rawTargetThreeY - motionState.lastFilteredTarget.y;
        const dist = Math.hypot(dx, dy);
        const jitterDeadzone = Math.max(0.6, 1.8 * panelScaleFactor);

        if (dist > jitterDeadzone) {
          motionState.lastFilteredTarget.x = rawTargetThreeX;
          motionState.lastFilteredTarget.y = rawTargetThreeY;
        }

        // Critically damped EMA tracking
        const adaptiveLambda = 10.0 + 8.0 * Math.min(1.0, dist / 20.0);
        const posAlpha = 1.0 - Math.exp(-dt * adaptiveLambda);
        motionState.currentPos.x +=
          (motionState.lastFilteredTarget.x - motionState.currentPos.x) * posAlpha;
        motionState.currentPos.y +=
          (motionState.lastFilteredTarget.y - motionState.currentPos.y) * posAlpha;

        // Position group at filtered hand anchor (updating base coordinates)
        composer.setBasePosition(motionState.currentPos.x, motionState.currentPos.y);

        // Responsive Bouquet Scaling Relative to Participant Video Panel
        // 1. Normalized hand span: ratio relative to nominal offering pose (0.22), decoupled from screen resolution
        const NOMINAL_HAND_SPAN = 0.22;
        const currentNormalizedSpan = motionState.smoothedSpan > 0 ? motionState.smoothedSpan : NOMINAL_HAND_SPAN;
        const handSpanRatio = currentNormalizedSpan / NOMINAL_HAND_SPAN;
        const spanFactor = Math.max(0.85, Math.min(1.25, handSpanRatio));

        // 2. Base multiplier tuned so desktop preserves exact intended florist appearance
        const bouquetScaleMultiplier = 1.05;
        const finalVisualScale =
          panelScaleFactor * spanFactor * motionState.currentScale * bouquetScaleMultiplier;
        composer.group.scale.setScalar(finalVisualScale);

        // Stage 4: Organic whole-bouquet breathing and individual flower-head cantilever sway
        swayOptions.enableIndividualSway = enableBotanicalSwayRef.current;
        swayOptions.swayIntensity = swayIntensityRef.current;
        swayOptions.enableSecondaryMotion = enableSecondaryMotionRef.current;
        composer.update(t, swayOptions);

        const frameAction = stepOverlayIdleTransition(idleState, true);
        if (
          frameAction.nextDomVisibility &&
          container.style.visibility !== frameAction.nextDomVisibility
        ) {
          container.style.visibility = frameAction.nextDomVisibility;
        }
        if (frameAction.shouldRender) {
          renderer.render(scene, camera);
          recordDevOverlayFrame("sharedBouquet", "render", currentPixelRatio);
        }
      } else {
        motionState.currentScale = 0;
        if (composer.group.visible) {
          composer.group.visible = false;
          composer.resetIndividualSway();
        }
        const frameAction = stepOverlayIdleTransition(idleState, false);
        if (
          frameAction.nextDomVisibility &&
          container.style.visibility !== frameAction.nextDomVisibility
        ) {
          container.style.visibility = frameAction.nextDomVisibility;
        }
        if (frameAction.shouldClear) {
          renderer.clear();
          recordDevOverlayFrame("sharedBouquet", "clear", currentPixelRatio);
        }
      }
    };

    animId = requestAnimationFrame(animate);

    // 6. Resource Disposal
    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();

      composer.resetIndividualSway();
      composer.dispose();
      composerRef.current = null;
      renderer.dispose();
      recordDevOverlayDispose("sharedBouquet");
      if (canvas.parentElement) {
        canvas.parentElement.removeChild(canvas);
      }
    };
  }, [bouquetStateRef, videoRef]);

  return (
    <div
      ref={containerRef}
      className={`pointer-events-none absolute inset-0 z-25 overflow-hidden ${className}`}
      style={{ visibility: "hidden" }}
      aria-hidden="true"
    />
  );
};

export default SharedBouquetOverlay;
