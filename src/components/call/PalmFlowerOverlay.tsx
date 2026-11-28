"use client";

import { useEffect, useRef, memo } from "react";
import * as THREE from "three";
import { FlowerType, FlowerModel } from "@/components/garden/flowers/types";
import { createFlowerModel } from "@/components/garden/flowers/FlowerFactory";
import { HandFlowerState, HandSide } from "@/lib/call/flowerSyncTypes";
import {
  createOverlayIdleState,
  markOverlayNeedsClear,
  stepOverlayIdleTransition,
} from "@/lib/call/overlayRenderPolicy";
import {
  recordDevOverlayDispose,
  recordDevOverlayFrame,
  recordDevOverlayMount,
} from "@/lib/mediapipe/devDiagnostics";

interface PalmFlowerOverlayProps {
  hands?: {
    Left: HandFlowerState;
    Right: HandFlowerState;
  };
  handsRef?: React.RefObject<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  } | null>;
  isMirrored: boolean;
  videoElement?: HTMLVideoElement | null;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  className?: string;
}

interface FlowerSlotConfig {
  scale: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
}

// Calibrated so local (0, 0, 0) is the bottom base of the flower stem.
// When placed at the palm, the stem rises upward along +Y, and the blossom crowns the top.
const FLOWER_CONFIGS: Record<FlowerType, FlowerSlotConfig> = {
  lily: { scale: 0.58, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
  rose: { scale: 1.15, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
  daisy: { scale: 0.95, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
  tulip: { scale: 0.98, pivotX: 25.5, pivotY: -162.6, pivotZ: 0.0 },
};

interface HandSlotState {
  model: FlowerModel | null;
  flowerType: FlowerType | null;
  anchorGroup: THREE.Group;
  rotatorGroup: THREE.Group;
  pivotGroup: THREE.Group;
  currentPos: { x: number; y: number; z: number };
  lastFilteredTarget: { x: number; y: number };
  smoothedSpan: number;
  currentScale: number;
  phaseOffset: number;
}

function PalmFlowerOverlayComponent({
  hands,
  handsRef: handsRefProp,
  isMirrored,
  videoElement,
  videoRef: videoRefProp,
  className = "",
}: PalmFlowerOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });

  const internalHandsRef = useRef<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  }>(
    hands || {
      Left: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
      Right: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
    },
  );

  useEffect(() => {
    if (hands) {
      internalHandsRef.current = hands;
    }
  }, [hands]);

  const externalHandsRef = useRef(handsRefProp);
  useEffect(() => {
    externalHandsRef.current = handsRefProp;
  }, [handsRefProp]);

  const isMirroredRef = useRef(isMirrored);
  useEffect(() => {
    isMirroredRef.current = isMirrored;
  }, [isMirrored]);

  const videoElementRef = useRef(videoElement);
  useEffect(() => {
    videoElementRef.current = videoElement;
  }, [videoElement]);

  const externalVideoRef = useRef(videoRefProp);
  useEffect(() => {
    externalVideoRef.current = videoRefProp;
  }, [videoRefProp]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 240;
    sizeRef.current = { width, height };

    // 1. Lightweight Three.js WebGL renderer
    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: false,
      powerPreference: "default",
      precision: "mediump",
    });

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    recordDevOverlayMount("palmFlower", pixelRatio);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.position = "absolute";
    renderer.domElement.style.top = "0";
    renderer.domElement.style.left = "0";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.pointerEvents = "none";
    container.appendChild(renderer.domElement);

    // 2. Orthographic Camera matching container dimensions
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(
      -width / 2,
      width / 2,
      height / 2,
      -height / 2,
      0.1,
      2000,
    );
    camera.position.set(0, 0, 800);
    camera.lookAt(0, 0, 0);

    // 3. Hand slots for Left and Right hands
    const createSlot = (phaseOffset: number): HandSlotState => {
      const anchorGroup = new THREE.Group();
      const rotatorGroup = new THREE.Group();
      const pivotGroup = new THREE.Group();

      anchorGroup.add(rotatorGroup);
      rotatorGroup.add(pivotGroup);
      scene.add(anchorGroup);
      anchorGroup.visible = false;

      return {
        model: null,
        flowerType: null,
        anchorGroup,
        rotatorGroup,
        pivotGroup,
        currentPos: { x: 0, y: 0, z: 0 },
        lastFilteredTarget: { x: 0, y: 0 },
        smoothedSpan: 0.22,
        currentScale: 0,
        phaseOffset,
      };
    };

    const slots: Record<HandSide, HandSlotState> = {
      Left: createSlot(0),
      Right: createSlot(Math.PI * 0.7),
    };

    // Instantiate or replace 3D flower model on a hand slot
    const updateSlotModel = (slot: HandSlotState, desiredType: FlowerType) => {
      if (slot.model && slot.flowerType === desiredType) {
        return;
      }

      // Dispose previous model resources cleanly
      if (slot.model) {
        slot.pivotGroup.remove(slot.model.group);
        slot.model.dispose();
        slot.model = null;
      }

      const cfg = FLOWER_CONFIGS[desiredType] || FLOWER_CONFIGS.lily;
      const model = createFlowerModel(desiredType, { isGardenScene: false });

      if (model.setBloomProgress) {
        model.setBloomProgress(1.0);
      }

      model.group.scale.setScalar(cfg.scale);

      // Anchor stem base exactly at (0, 0, 0)
      slot.pivotGroup.position.set(
        -cfg.pivotX * cfg.scale,
        -cfg.pivotY * cfg.scale,
        -cfg.pivotZ * cfg.scale,
      );

      // Tune particle sizes and glow opacity for natural video overlay contrast:
      // Prevents additive particle stacking from washing out to pure white
      model.setMaterialSizes(1.8, 3.2);
      model.group.traverse((obj) => {
        if (obj instanceof THREE.Points) {
          const mat = obj.material as THREE.PointsMaterial;
          if (mat.blending === THREE.AdditiveBlending) {
            mat.opacity = 0.08; // Soft luminescence without blowing out webcam video
          } else {
            mat.opacity = 0.98; // Solid, rich petal saturation
          }
        }
      });

      model.update(15.0);

      slot.pivotGroup.add(model.group);
      slot.model = model;
      slot.flowerType = desiredType;
    };

    // 4. Zero-reflow ResizeObserver
    const idleState = createOverlayIdleState();
    const updateSize = (w: number, h: number) => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      if (rw === 0 || rh === 0) return;
      sizeRef.current = { width: rw, height: rh };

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
        if (entry.contentRect) {
          updateSize(entry.contentRect.width, entry.contentRect.height);
        }
      }
    });
    observer.observe(container);

    // 5. Animation & Tracking Loop
    let frameId: number;
    let lastTime = performance.now();

    const animate = () => {
      frameId = requestAnimationFrame(animate);

      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000.0, 0.1);
      lastTime = now;
      const t = now / 1000.0;

      const { width: currentW, height: currentH } = sizeRef.current;
      if (currentW === 0 || currentH === 0) return;

      const currentHands = externalHandsRef.current?.current || internalHandsRef.current;
      const hasSummonedHand =
        Boolean(currentHands.Left.isSummoned && currentHands.Left.anchor) ||
        Boolean(currentHands.Right.isSummoned && currentHands.Right.anchor);
      const hasVisibleScale =
        slots.Left.currentScale > 0.005 || slots.Right.currentScale > 0.005;

      // Stay completely idle without repeated renderer.clear() or coordinate math when hidden
      if (
        !hasSummonedHand &&
        !hasVisibleScale &&
        !idleState.isRenderedVisible &&
        !idleState.needsIdleClear
      ) {
        recordDevOverlayFrame("palmFlower", "idle-skip", pixelRatio);
        return;
      }

      const mirrored = isMirroredRef.current;
      const videoEl = externalVideoRef.current?.current || videoElementRef.current;

      // Video aspect-ratio and object-cover cropping math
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

      let anyFlowerVisible = false;
      const sides: HandSide[] = ["Left", "Right"];

      for (const side of sides) {
        const handData = currentHands[side];
        const slot = slots[side];

        const shouldBeVisible = Boolean(handData.isSummoned && handData.anchor);

        if (shouldBeVisible) {
          updateSlotModel(slot, handData.flower);
        }

        // Smooth scale transition: entrance bloom and clean fade-out
        const targetScale = shouldBeVisible ? 1.0 : 0.0;
        const scaleSpeed = shouldBeVisible ? 12.0 : 16.0;
        slot.currentScale += (targetScale - slot.currentScale) * (1.0 - Math.exp(-dt * scaleSpeed));

        if (slot.currentScale > 0.005) {
          anyFlowerVisible = true;
          slot.anchorGroup.visible = true;

          if (handData.anchor) {
            // Coordinate projection
            const unmirroredPxX = handData.anchor.x * scaleX - offsetX;
            const pxX = mirrored ? currentW - unmirroredPxX : unmirroredPxX;
            const pxY = handData.anchor.y * scaleY - offsetY;

            // Stable hand span smoothing with deadzone: completely eliminates breathing/pulsing
            const targetSpan = handData.anchor.span || 0.22;
            const spanDelta = Math.abs(targetSpan - slot.smoothedSpan);
            if (spanDelta > 0.005) {
              slot.smoothedSpan += (targetSpan - slot.smoothedSpan) * (1.0 - Math.exp(-dt * 3.5));
            }

            // Participant video panel is the reference for flower sizing (NOT unconstrained height)
            const aspect = currentW / Math.max(1, currentH);
            let panelRefDim = Math.min(currentW, currentH);
            if (aspect >= 1.4) {
              panelRefDim = Math.min(currentW * 0.70, Math.max(currentH, currentH * 0.60 + currentW * 0.25));
            }
            const DESKTOP_REF_PANEL_DIM = 600;
            const panelScaleFactor = Math.min(1.15, Math.max(0.18, panelRefDim / DESKTOP_REF_PANEL_DIM));

            // Hand span ratio around standard hand span (0.22)
            const NOMINAL_HAND_SPAN = 0.22;
            const currentNormalizedSpan = slot.smoothedSpan > 0 ? slot.smoothedSpan : NOMINAL_HAND_SPAN;
            const handSpanRatio = currentNormalizedSpan / NOMINAL_HAND_SPAN;
            const spanFactor = Math.max(0.75, Math.min(1.30, handSpanRatio));

            // Stem base hovers gracefully above the anatomical palm dish along palmar normal vector
            const normal = handData.anchor.normal || { x: 0, y: -1, z: 0 };
            const hoverDistancePx = Math.max(10, Math.min(32, 22 * panelScaleFactor * spanFactor));

            // Three.js coordinates: +X is right (mirrored if mirrored video), +Y is UP (-normal.y is positive)
            const normalXInScreen = mirrored ? -normal.x : normal.x;
            const hoverOffsetX = normalXInScreen * hoverDistancePx * 0.35;
            const hoverOffsetY = -normal.y * hoverDistancePx;

            const rawTargetThreeX = pxX - currentW / 2 + hoverOffsetX;
            const rawTargetThreeY = currentH / 2 - pxY + hoverOffsetY;

            // Immediate snap on initial summon/appearance to eliminate any dragging from screen origin
            if (slot.currentScale < 0.05) {
              slot.currentPos.x = rawTargetThreeX;
              slot.currentPos.y = rawTargetThreeY;
              slot.lastFilteredTarget.x = rawTargetThreeX;
              slot.lastFilteredTarget.y = rawTargetThreeY;
            }

            // Jitter Deadzone & Velocity-Adaptive Filtering:
            // When hand is held still, small landmark jitter is completely ignored!
            const dx = rawTargetThreeX - slot.lastFilteredTarget.x;
            const dy = rawTargetThreeY - slot.lastFilteredTarget.y;
            const dist = Math.hypot(dx, dy);
            const jitterDeadzone = Math.max(0.6, 1.8 * panelScaleFactor);

            if (dist > jitterDeadzone) {
              slot.lastFilteredTarget.x = rawTargetThreeX;
              slot.lastFilteredTarget.y = rawTargetThreeY;
            }

            // Critically damped EMA tracking
            const adaptiveLambda = 10.0 + 8.0 * Math.min(1.0, dist / 20.0);
            const posAlpha = 1.0 - Math.exp(-dt * adaptiveLambda);
            slot.currentPos.x += (slot.lastFilteredTarget.x - slot.currentPos.x) * posAlpha;
            slot.currentPos.y += (slot.lastFilteredTarget.y - slot.currentPos.y) * posAlpha;

            // Model scaling normalized relative to participant video panel
            const baseVisualScale = 0.44 * panelScaleFactor * spanFactor * slot.currentScale;
            slot.anchorGroup.scale.setScalar(baseVisualScale);

            // Subtle vertical floating bob: gentle weightless hover (+-3px)
            const bobOffset = Math.sin(t * 2.0 + slot.phaseOffset) * 3.0;
            slot.anchorGroup.position.set(
              slot.currentPos.x,
              slot.currentPos.y + bobOffset,
              slot.currentPos.z,
            );

            // Natural Palm Orientation Alignment:
            // Align flower tilt with the palm's actual physical normal vector
            if (handData.anchor.normal) {
              const normal = handData.anchor.normal;
              const normalXInScreen = mirrored ? -normal.x : normal.x;
              const targetTiltZ = -normalXInScreen * 0.35;
              const targetTiltX = (normal.z || 0) * 0.35;
              slot.rotatorGroup.rotation.z += (targetTiltZ - slot.rotatorGroup.rotation.z) * (1.0 - Math.exp(-dt * 8.0));
              slot.rotatorGroup.rotation.x += (targetTiltX - slot.rotatorGroup.rotation.x) * (1.0 - Math.exp(-dt * 8.0));
            } else {
              slot.rotatorGroup.rotation.z *= Math.exp(-dt * 6.0);
              slot.rotatorGroup.rotation.x *= Math.exp(-dt * 6.0);
            }

            // Graceful rotation strictly around the flower's own vertical stem axis
            slot.rotatorGroup.rotation.y = t * 0.25 + slot.phaseOffset;
          }
        } else {
          slot.currentScale = 0;
          slot.anchorGroup.visible = false;
        }
      }

      const frameAction = stepOverlayIdleTransition(idleState, anyFlowerVisible);
      if (
        frameAction.nextDomVisibility &&
        container.style.visibility !== frameAction.nextDomVisibility
      ) {
        container.style.visibility = frameAction.nextDomVisibility;
      }
      if (frameAction.shouldRender) {
        renderer.render(scene, camera);
        recordDevOverlayFrame("palmFlower", "render", pixelRatio);
      } else if (frameAction.shouldClear) {
        renderer.clear();
        recordDevOverlayFrame("palmFlower", "clear", pixelRatio);
      }
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();

      for (const side of ["Left", "Right"] as HandSide[]) {
        const slot = slots[side];
        if (slot.model) {
          slot.pivotGroup.remove(slot.model.group);
          slot.model.dispose();
          slot.model = null;
        }
      }

      renderer.dispose();
      recordDevOverlayDispose("palmFlower");
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`pointer-events-none absolute inset-0 z-25 overflow-hidden ${className}`}
      style={{ visibility: "hidden" }}
      aria-hidden="true"
    />
  );
}

const PalmFlowerOverlay = memo(PalmFlowerOverlayComponent);
export default PalmFlowerOverlay;
