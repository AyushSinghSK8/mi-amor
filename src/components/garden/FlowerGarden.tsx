"use client";

import { useEffect, useRef, useCallback } from "react";
import * as THREE from "three";
import { FlowerType, FlowerModel } from "./flowers/types";
import { createFlowerModel } from "./flowers/FlowerFactory";

interface FlowerGardenProps {
  flowerType?: FlowerType;
  onBloomComplete?: () => void;
  initialTime?: number;
}

export default function FlowerGarden({
  flowerType = "lily",
  onBloomComplete,
  initialTime = 0,
}: FlowerGardenProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const bloomFiredRef = useRef<boolean>(false);

  const init = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    // Read optional frozen timestamp from URL for testing (e.g. ?t=15)
    let fixedTimestamp: number | null = null;
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const tParam = urlParams.get("t");
      if (tParam !== null && !isNaN(parseFloat(tParam))) {
        fixedTimestamp = parseFloat(tParam);
      }
    }

    // ── Renderer ──────────────────────────────────────────────────
    const width = container.clientWidth || window.innerWidth || 720;
    const height = container.clientHeight || window.innerHeight || 1280;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    // ── Scene ─────────────────────────────────────────────────────
    const scene = new THREE.Scene();
    const bgCol = new THREE.Color();
    bgCol.setRGB(4 / 255, 2 / 255, 10 / 255, THREE.SRGBColorSpace);
    scene.background = bgCol;

    // ── Composition Dimensions (Intrinsic Flower + Seed of Life Bounds) ─
    // In LilyumEngine coordinates (X = x - 360, Y = 640 - y):
    // Seed of Life outer satellite circles reach X ~ [-450, +485] (with sway)
    // Vertical span: top of rings (Y = +520) to bottom of mound (Y = -430) (height = 950)
    // Geometric center of the subject: Y = +35 (balances top rings and bottom mound)
    const COMP_CENTER_Y = 35;

    // ── Instantiate Flower Model (Faithful Lily or Selected Garden Flower) ──
    const flowerModel: FlowerModel = createFlowerModel(flowerType, { isGardenScene: true });
    scene.add(flowerModel.group);

    // ── Orthographic Camera (Aspect-Correct Responsive Framing) ────
    const camera = new THREE.OrthographicCamera(-500, 500, 500, -500, 0.1, 4000);
    camera.position.set(0, 0, 1500);
    camera.lookAt(0, 0, 0);

    const updateCameraAspect = () => {
      const cw = container.clientWidth || window.innerWidth || 1920;
      const ch = container.clientHeight || window.innerHeight || 1080;
      const aspect = cw / ch;

      // Responsive framing calculation:
      // - Landscape / wide viewports (aspect >= 1.02): Flower fills ~85% of screen height
      // - Portrait / mobile viewports (aspect < 1.02): Flower + rings fill ~85% of screen width (no side cropping)
      const targetLandH = 1120; // 950 / 1120 = 85% screen height
      const targetPortW = 1150; // 980 / 1150 = 85% screen width
      const thresholdAspect = targetPortW / targetLandH; // ~1.026

      let viewW: number;
      let viewH: number;

      if (aspect >= thresholdAspect) {
        viewH = targetLandH;
        viewW = viewH * aspect;
      } else {
        viewW = targetPortW;
        viewH = viewW / aspect;
      }

      camera.left = -viewW / 2;
      camera.right = viewW / 2;
      camera.top = COMP_CENTER_Y + viewH / 2;
      camera.bottom = COMP_CENTER_Y - viewH / 2;
      camera.updateProjectionMatrix();

      renderer.setSize(cw, ch, false);

      // Dynamically scale pointillism particle size with display resolution
      const pixelScale = Math.max(0.65, Math.min(2.0, ch / 1080));
      flowerModel.setMaterialSizes(3.4 * pixelScale, 11.0 * pixelScale);

      // Pass viewport to engine so ambient dust fills 100% of screen
      if (flowerModel.setViewport) {
        flowerModel.setViewport(viewW, viewH, COMP_CENTER_Y);
      }
    };

    updateCameraAspect();

    // ── Animation Loop ────────────────────────────────────────────
    const initTime = initialTime ?? 0;
    const startTime = performance.now() - initTime * 1000;
    let frameId: number;

    const animate = () => {
      frameId = requestAnimationFrame(animate);

      // Compute elapsed time in seconds
      let t: number;
      if (fixedTimestamp !== null) {
        t = fixedTimestamp;
      } else {
        t = (performance.now() - startTime) / 1000.0;
      }

      // Update particle lifecycle
      flowerModel.update(t);

      // Notify parent when bloom lifecycle completes (T_B1 = 15.0s)
      if (!bloomFiredRef.current && t >= 15.0) {
        bloomFiredRef.current = true;
        onBloomComplete?.();
      }

      renderer.render(scene, camera);
    };

    // Immediate first render
    if (fixedTimestamp !== null) {
      flowerModel.update(fixedTimestamp);
      if (fixedTimestamp >= 15.0 && !bloomFiredRef.current) {
        bloomFiredRef.current = true;
        onBloomComplete?.();
      }
    } else {
      flowerModel.update(initTime);
      if (initTime >= 15.0 && !bloomFiredRef.current) {
        bloomFiredRef.current = true;
        onBloomComplete?.();
      }
    }
    renderer.render(scene, camera);

    animate();

    // ── Resize Listener ───────────────────────────────────────────
    window.addEventListener("resize", updateCameraAspect);

    // ── Cleanup ───────────────────────────────────────────────────
    cleanupRef.current = () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", updateCameraAspect);
      flowerModel.dispose();
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [flowerType, onBloomComplete, initialTime]);

  useEffect(() => {
    init();
    return () => {
      cleanupRef.current?.();
    };
  }, [init]);

  return <div ref={containerRef} className="garden-canvas" />;
}
