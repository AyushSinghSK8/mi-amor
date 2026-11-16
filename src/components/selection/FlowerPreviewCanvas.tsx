"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { FlowerType, FlowerModel } from "../garden/flowers/types";
import { createFlowerModel } from "../garden/flowers/FlowerFactory";

interface FlowerPreviewCanvasProps {
  flowerType: FlowerType;
  className?: string;
  onFlickNext?: () => void;
  onFlickPrev?: () => void;
}

interface FlowerPreviewConfig {
  scale: number;
  pivotX: number;
  pivotY: number;
}

// Per-model normalization scales and visual centering offsets
// Ensures visually consistent apparent sizes across all 4 flowers without cropping
const PREVIEW_CONFIGS: Record<FlowerType, FlowerPreviewConfig> = {
  lily: { scale: 0.58, pivotX: 38.0, pivotY: -7.0 },
  rose: { scale: 1.15, pivotX: 24.3, pivotY: -58.0 },
  daisy: { scale: 0.95, pivotX: 24.3, pivotY: -68.0 },
  tulip: { scale: 0.98, pivotX: 28.0, pivotY: -30.0 },
};

export default function FlowerPreviewCanvas({
  flowerType,
  className = "",
  onFlickNext,
  onFlickPrev,
}: FlowerPreviewCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const currentModelRef = useRef<FlowerModel | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rotatorRef = useRef<THREE.Group | null>(null);
  const pivotRef = useRef<THREE.Group | null>(null);

  // Keep latest callbacks in ref to avoid re-binding listeners
  const onFlickNextRef = useRef(onFlickNext);
  const onFlickPrevRef = useRef(onFlickPrev);
  useEffect(() => {
    onFlickNextRef.current = onFlickNext;
    onFlickPrevRef.current = onFlickPrev;
  }, [onFlickNext, onFlickPrev]);

  // Drag interaction state
  const isDraggingRef = useRef(false);
  const hasFlickedRef = useRef(false); // Locks multiple flower switches during a single physical gesture
  const pointerTypeRef = useRef<string>("mouse");
  const previousPointerXRef = useRef(0);
  const currentRotationYRef = useRef(0);
  const targetRotationYRef = useRef(0);
  const lastInteractionTimeRef = useRef<number>(0);

  // Gesture tracking for flick vs slow drag
  const gestureStartRef = useRef<{ x: number; y: number; time: number }>({
    x: 0,
    y: 0,
    time: 0,
  });
  const recentPointsRef = useRef<Array<{ x: number; y: number; time: number }>>([]);

  // Setup Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 360;
    const height = container.clientHeight || 360;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // Rotator group holds the centered pivot and rotates around Y and X
    const rotator = new THREE.Group();
    rotator.rotation.x = 0.28; // Gentle pitch tilt to look inside petals & stem
    scene.add(rotator);
    rotatorRef.current = rotator;

    // Canonical centering offset for complete flower:
    // Stem head is at X = +24.25, vertical complete flower midpoint is at Y = -21.0
    // Shifting pivot to (-24.25, 21.0, 0) centers the complete flower dead-center in the canvas
    const pivot = new THREE.Group();
    pivot.position.set(-24.25, 21.0, 0);
    rotator.add(pivot);
    pivotRef.current = pivot;

    // Camera setup - orthographic projection
    const camera = new THREE.OrthographicCamera(-165, 165, 165, -165, 0.1, 2000);
    camera.position.set(0, 0, 800);
    camera.lookAt(0, 0, 0);

    const updateFrustum = () => {
      const cw = container.clientWidth || 360;
      const ch = container.clientHeight || 360;
      const aspect = cw / ch;

      // Span 330 units frames the complete ~280 unit flower comfortably
      const span = 330;
      if (aspect >= 1.0) {
        camera.top = span / 2;
        camera.bottom = -span / 2;
        camera.left = (-span * aspect) / 2;
        camera.right = (span * aspect) / 2;
      } else {
        camera.left = -span / 2;
        camera.right = span / 2;
        camera.top = span / (2 * aspect);
        camera.bottom = -span / (2 * aspect);
      }
      camera.updateProjectionMatrix();
      renderer.setSize(cw, ch, false);

      if (currentModelRef.current) {
        const pixelScale = Math.max(0.7, Math.min(1.8, ch / 400));
        const modelScale = currentModelRef.current.group.scale.x || 1.0;
        currentModelRef.current.setMaterialSizes(
          3.4 * pixelScale * Math.sqrt(modelScale),
          11.0 * pixelScale * Math.sqrt(modelScale),
        );
      }
    };

    updateFrustum();
    window.addEventListener("resize", updateFrustum);

    // Pointer events for dragging / rotating and flick detection
    const onPointerDown = (e: PointerEvent) => {
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Fallback if browser doesn't support capture in context
      }

      isDraggingRef.current = true;
      hasFlickedRef.current = false; // Fresh gesture starts unlocked
      pointerTypeRef.current = e.pointerType;
      previousPointerXRef.current = e.clientX;

      const now = performance.now();
      lastInteractionTimeRef.current = now;
      gestureStartRef.current = { x: e.clientX, y: e.clientY, time: now };
      recentPointsRef.current = [{ x: e.clientX, y: e.clientY, time: now }];
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDraggingRef.current) return;
      const deltaX = e.clientX - previousPointerXRef.current;
      previousPointerXRef.current = e.clientX;

      // Direct immediate 1:1 rotation update - zero lag or frame delay
      currentRotationYRef.current += deltaX * 0.009;
      targetRotationYRef.current = currentRotationYRef.current;
      lastInteractionTimeRef.current = performance.now();

      // Record recent trajectory (last 100ms) for velocity calculation
      const now = performance.now();
      recentPointsRef.current.push({ x: e.clientX, y: e.clientY, time: now });
      while (
        recentPointsRef.current.length > 2 &&
        now - recentPointsRef.current[0].time > 100
      ) {
        recentPointsRef.current.shift();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      lastInteractionTimeRef.current = performance.now();

      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Safe release
      }

      // If already flicked during this pointer interaction, lock out further switches
      if (hasFlickedRef.current) {
        return;
      }

      const now = performance.now();
      const startTime = gestureStartRef.current.time;
      const elapsedTime = now - startTime;
      const totalDistX = e.clientX - gestureStartRef.current.x;
      const totalDistY = e.clientY - gestureStartRef.current.y;

      // Calculate release velocity from the last ~80ms
      let vx = 0;
      if (recentPointsRef.current.length >= 2) {
        const oldest = recentPointsRef.current[0];
        const dt = now - oldest.time;
        if (dt > 10) {
          vx = (e.clientX - oldest.x) / dt; // px / ms
        }
      }

      // Check for FAST FLICK on mobile touch:
      // Must be touch interaction, horizontally dominant, minimum 45px distance, and high velocity or quick duration
      const isTouch = pointerTypeRef.current === "touch" || pointerTypeRef.current === "pen";
      const isHorizontalDominant = Math.abs(totalDistX) > Math.abs(totalDistY) * 1.35;
      const hasMinDist = Math.abs(totalDistX) >= 45;
      const isFastFlick =
        isTouch &&
        isHorizontalDominant &&
        hasMinDist &&
        (
          (elapsedTime <= 320 && Math.abs(vx) >= 0.55) ||
          (elapsedTime <= 200 && Math.abs(totalDistX) >= 50)
        );

      if (isFastFlick) {
        hasFlickedRef.current = true; // Lock immediately for this pointer interaction
        if (totalDistX < 0) {
          onFlickNextRef.current?.();
        } else {
          onFlickPrevRef.current?.();
        }
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      isDraggingRef.current = false;
      hasFlickedRef.current = false;
      lastInteractionTimeRef.current = performance.now();
      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Safe release
      }
    };

    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);

    // Animation Loop
    let frameId: number;
    let lastTime = performance.now();

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = (now - lastTime) / 1000.0;
      lastTime = now;
      const t = now / 1000.0;

      // Smoothly resume auto-rotation 1.5s after pointer release
      // Resumes seamlessly from the exact angle the user left it at with zero snap or jump
      const INACTIVITY_RESUME_MS = 1500;
      const isInactive =
        !isDraggingRef.current &&
        now - lastInteractionTimeRef.current >= INACTIVITY_RESUME_MS;

      if (isInactive) {
        currentRotationYRef.current += dt * 0.28;
        targetRotationYRef.current = currentRotationYRef.current;
      }

      if (rotatorRef.current) {
        rotatorRef.current.rotation.y = currentRotationYRef.current;
        // Gentle floating breathing effect
        rotatorRef.current.position.y = Math.sin(t * 1.6) * 4.0;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", updateFrustum);
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);

      if (currentModelRef.current) {
        currentModelRef.current.dispose();
        currentModelRef.current = null;
      }
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Update active flower model when flowerType changes
  useEffect(() => {
    const pivot = pivotRef.current;
    if (!pivot) return;

    const cfg = PREVIEW_CONFIGS[flowerType] || PREVIEW_CONFIGS.lily;

    // Reset rotation angle and interaction timer so new flower starts spinning smoothly
    currentRotationYRef.current = 0;
    targetRotationYRef.current = 0;
    lastInteractionTimeRef.current = 0;

    // Dispose old model
    if (currentModelRef.current) {
      pivot.remove(currentModelRef.current.group);
      currentModelRef.current.dispose();
      currentModelRef.current = null;
    }

    // Create new 3D flower model in preview mode (clean, without soil mound)
    const newModel = createFlowerModel(flowerType, { isGardenScene: false });

    // Set to full bloom state for preview
    if (newModel.setBloomProgress) {
      newModel.setBloomProgress(1.0);
    }

    // Apply normalized scaling and visual centering
    // Centers the complete visible flower geometry at the camera target
    newModel.group.scale.setScalar(cfg.scale);
    pivot.position.set(-cfg.pivotX * cfg.scale, -cfg.pivotY * cfg.scale, 0);

    // Set initial point sizes scaled with model scale for consistent particle density
    const container = containerRef.current;
    const ch = container?.clientHeight || 360;
    const pixelScale = Math.max(0.7, Math.min(1.8, ch / 400));
    newModel.setMaterialSizes(
      3.4 * pixelScale * Math.sqrt(cfg.scale),
      11.0 * pixelScale * Math.sqrt(cfg.scale),
    );

    // Populate geometry once for GPU rotation
    newModel.update(15.0);

    currentModelRef.current = newModel;
    pivot.add(newModel.group);
  }, [flowerType]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full cursor-grab active:cursor-grabbing select-none touch-none ${className}`}
      title="Drag to rotate flower in 3D"
    />
  );
}
