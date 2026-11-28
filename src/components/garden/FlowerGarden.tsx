"use client";

import { useEffect, useRef, useCallback } from "react";
import * as THREE from "three";
import { FlowerType, FlowerModel } from "./flowers/types";
import { createFlowerModel } from "./flowers/FlowerFactory";
import { CurlPollenSystem } from "./visuals/CurlPollenSystem";
import { TouchRippleController } from "./visuals/TouchRippleController";
import { AtmosphericBackdrop } from "./visuals/AtmosphericBackdrop";
import {
  isVisualEnhancementsEnabled,
  estimateInitialHardwareTier,
  QUALITY_PROFILES,
} from "./visuals/qualityConfig";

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
  const onBloomCompleteRef = useRef(onBloomComplete);
  const initialTimeRef = useRef(initialTime);

  useEffect(() => {
    onBloomCompleteRef.current = onBloomComplete;
  }, [onBloomComplete]);

  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);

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
    const initialTier = estimateInitialHardwareTier();

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    // Clamping DPR to 1.5 on low/mobile tier reduces fragment fill-rate overhead by >40%
    const maxDpr = initialTier === "low" ? 1.5 : 2.0;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);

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

    // ── TouchDesigner-Inspired Atmospheric Backdrop & Curl Pollen System ──
    let backdrop: AtmosphericBackdrop | null = null;
    let pollenSystem: CurlPollenSystem | null = null;
    let rippleController: TouchRippleController | null = null;

    if (isVisualEnhancementsEnabled()) {
      try {
        if (initialTier !== "off") {
          // Layer 0: Deep Atmospheric Depth Backdrop (Z = -1200)
          backdrop = new AtmosphericBackdrop({ tier: initialTier });
          // Species-harmonized subtle ambient illumination palette (low saturation, soft warmth)
          const SPECIES_GLOW_COLORS: Record<FlowerType, { r: number; g: number; b: number }> = {
            lily: { r: 0.19, g: 0.18, b: 0.24 },   // Ethereal silver-violet aura
            rose: { r: 0.22, g: 0.14, b: 0.17 },   // Romantic blush-rose back-radiance
            daisy: { r: 0.22, g: 0.19, b: 0.14 },  // Morning sunlit golden warmth
            tulip: { r: 0.21, g: 0.14, b: 0.22 },  // Royal twilight orchid / coral
          };
          const glowCol = SPECIES_GLOW_COLORS[flowerType] ?? { r: 0.19, g: 0.17, b: 0.20 };
          backdrop.setFlowerIllumination(0, COMP_CENTER_Y, 300, 340, glowCol);
          scene.add(backdrop.mesh);

          // Layers 1 & 3: TouchDesigner Curl Pollen System
          const profileDprClamp = QUALITY_PROFILES[initialTier].dprClamp;
          pollenSystem = new CurlPollenSystem({
            sceneMode: "garden",
            initialTier,
            enableAdaptiveQuality: true,
            dpr: Math.min(window.devicePixelRatio || 1, profileDprClamp),
            onTierChange: (newTier) => {
              backdrop?.setTier(newTier);
            },
          });
          scene.add(pollenSystem.group);

          rippleController = new TouchRippleController();
          rippleController.attach(renderer.domElement, camera, {
            addRipple: (wx, wy, intensity) => {
              pollenSystem?.addRipple(wx, wy, intensity);
              backdrop?.addRipple(wx, wy, intensity);
            },
            setPointerDisturbance: (wx, wy, intensity, vx = 0, vy = 0) => {
              pollenSystem?.setPointerDisturbance(wx, wy, intensity, vx, vy);
              backdrop?.setPointerDisturbance(wx, wy, intensity);
            },
          });
        }
      } catch (err) {
        console.warn("FlowerGarden: Visual enhancements initialization fallback:", err);
      }
    }

    const updateCameraAspect = () => {
      const cw = container.clientWidth || window.innerWidth || 1920;
      const ch = container.clientHeight || window.innerHeight || 1080;
      const aspect = cw / ch;

      // ── Responsive framing calculation ────────────────────────────
      // - Landscape / wide viewports (aspect >= 1.0):
      //   Flower fills ~85% of screen height, centered at Y = 35. Desktop framing is 100% preserved.
      // - Portrait / mobile viewports (aspect < 1.0):
      //   Sized intentionally for botanical presence (flower width ~280 units fits with generous margins in viewW >= 480).
      //   Center Y is shifted downward so flower head sits at ~36% from top, above the CTA card.
      const targetLandH = 1120; // 950 / 1120 = 85% screen height
      const targetPortW = 1150; // 980 / 1150 = 85% screen width
      const thresholdAspect = targetPortW / targetLandH; // ~1.026

      let viewW: number;
      let viewH: number;
      let centerY: number;

      if (aspect >= 1.0) {
        // Desktop landscape & wide screens: raised composition revealing ground mound above CTA card
        if (aspect >= thresholdAspect) {
          viewH = targetLandH;
          viewW = viewH * aspect;
        } else {
          viewW = targetPortW;
          viewH = viewW / aspect;
        }
        // Responsive proportional desktop elevation: reveals upper soil mound above CTA card (~65px on 1080p)
        // while preserving generous atmospheric headroom above the flower head (~390px on 1080p)
        const desktopShift = 0.08 + Math.max(0, (1080 - ch) / 1080) * 0.08;
        centerY = COMP_CENTER_Y - desktopShift * viewH;
      } else {
        // Mobile portrait & tablet portrait
        const targetMobileW = 480.0;
        const targetMobileH = 860.0;
        const mobileThreshold = targetMobileW / targetMobileH; // ~0.558

        if (aspect < mobileThreshold) {
          // Narrow mobile screens (e.g. 390x844, 430x932, 360x640):
          // Lock viewW to 480 so flower has perfect horizontal margins, and viewH expands vertically
          viewW = targetMobileW;
          viewH = viewW / aspect;
        } else {
          // Wider mobile/tablet portrait (e.g. 380x595 aspect 0.639, up to iPad 768x1024):
          // Smoothly interpolate viewH from 860 up to targetLandH (1120) at aspect = 1.0
          const t = (aspect - mobileThreshold) / (1.0 - mobileThreshold);
          viewH = targetMobileH + t * (targetLandH - targetMobileH);
          viewW = viewH * aspect;
        }

        // On mobile, offset center so flower head (world Y ~ 35) is framed in the upper-mid space (~36% from top)
        // Leaving the lower space for stem and the entrance CTA card
        const tCenter = Math.min(1.0, Math.max(0.0, (aspect - 0.55) / (1.0 - 0.55)));
        const mobileCenter = 35.0 - 0.14 * viewH;
        const desktopCenter = COMP_CENTER_Y - 0.08 * viewH;
        centerY = mobileCenter * (1.0 - tCenter) + desktopCenter * tCenter;
      }

      camera.left = -viewW / 2;
      camera.right = viewW / 2;
      camera.top = centerY + viewH / 2;
      camera.bottom = centerY - viewH / 2;
      camera.updateProjectionMatrix();

      // Ensure canvas element dimensions and WebGL buffer stay 1:1 identical to eliminate streak distortion
      renderer.setSize(cw, ch, true);

      // Dynamically scale pointillism particle size with display resolution
      const pixelScale = Math.max(0.65, Math.min(2.0, ch / 1080));
      // Calibrated glow size: 7.8 * pixelScale (was 11.0). Tightens bloom around highlights, preserving petal edges
      flowerModel.setMaterialSizes(3.4 * pixelScale, 7.8 * pixelScale);

      // Pass viewport to engine so ambient dust fills 100% of screen
      if (flowerModel.setViewport) {
        flowerModel.setViewport(viewW, viewH, centerY);
      }

      // Pass viewport to curl pollen system for adaptive bounds & aspect ratios
      if (pollenSystem) {
        pollenSystem.updateViewport(viewW, viewH, centerY);
      }

      // Pass viewport to atmospheric backdrop for responsive framing
      if (backdrop) {
        backdrop.updateViewport(viewW, viewH, centerY);
      }
    };

    updateCameraAspect();

    // ── Animation Loop ────────────────────────────────────────────
    const initTime = initialTimeRef.current ?? 0;
    const startTime = performance.now() - initTime * 1000;
    const headPosScratch = { x: 0, y: -29.6, z: 0 };
    let frameId: number;
    let lastTime = performance.now();

    const syncBackdropHeadCenter = () => {
      if (!backdrop) return;
      if (flowerModel.getHeadPositionInto) {
        flowerModel.getHeadPositionInto(headPosScratch);
        backdrop.setFlowerCenter(headPosScratch.x, headPosScratch.y + 45);
      } else {
        const hp = flowerModel.getHeadPosition?.();
        if (hp) backdrop.setFlowerCenter(hp.x, hp.y + 45);
      }
    };

    const animate = () => {
      frameId = requestAnimationFrame(animate);

      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000.0, 0.1);
      lastTime = now;

      // Compute elapsed time in seconds
      let t: number;
      if (fixedTimestamp !== null) {
        t = fixedTimestamp;
      } else {
        t = (now - startTime) / 1000.0;
      }

      // Compute smooth Hermite bloom progression (T_B1 = 15.0s)
      const bloomRatio = Math.min(1.0, Math.max(0.0, t / 15.0));
      const smoothBloom = bloomRatio * bloomRatio * (3.0 - 2.0 * bloomRatio);

      // Update atmospheric depth backdrop & particle systems
      flowerModel.update(t);
      if (backdrop) {
        // Offset +45px above apex to illuminate the optical centroid of the blooming flower head canopy
        syncBackdropHeadCenter();
        backdrop.setBloomProgress(smoothBloom);
        backdrop.update(now);
      }
      if (pollenSystem) {
        pollenSystem.setBloomProgress(smoothBloom);
        pollenSystem.update(now);
      }
      if (rippleController) {
        rippleController.update(dt);
      }

      // Notify parent when bloom lifecycle completes (T_B1 = 15.0s)
      if (!bloomFiredRef.current && t >= 15.0) {
        bloomFiredRef.current = true;
        onBloomCompleteRef.current?.();
      }

      renderer.render(scene, camera);
    };

    // Pre-warm flower-head & calyx paths before Frame 1 so V8 optimizes transition branches upfront
    if (flowerType !== "lily") {
      flowerModel.update(3.9);
      flowerModel.update(5.4);
      flowerModel.update(15.0);
    }

    // Immediate first render
    const initialT = fixedTimestamp !== null ? fixedTimestamp : initTime;
    const initialBloomRatio = Math.min(1.0, Math.max(0.0, initialT / 15.0));
    const initialSmoothBloom = initialBloomRatio * initialBloomRatio * (3.0 - 2.0 * initialBloomRatio);
    flowerModel.update(initialT);
    if (backdrop) {
      syncBackdropHeadCenter();
      backdrop.setBloomProgress(initialSmoothBloom);
      backdrop.update(performance.now());
    }
    if (pollenSystem) {
      pollenSystem.setBloomProgress(initialSmoothBloom);
      pollenSystem.update(performance.now());
    }
    if (initialT >= 15.0 && !bloomFiredRef.current) {
      bloomFiredRef.current = true;
      onBloomCompleteRef.current?.();
    }
    renderer.render(scene, camera);

    animate();

    // ── Resize Listener ───────────────────────────────────────────
    window.addEventListener("resize", updateCameraAspect);

    // ── Cleanup ───────────────────────────────────────────────────
    cleanupRef.current = () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", updateCameraAspect);
      if (rippleController) {
        rippleController.detach();
        rippleController.dispose();
      }
      if (pollenSystem) {
        scene.remove(pollenSystem.group);
        pollenSystem.dispose();
      }
      if (backdrop) {
        scene.remove(backdrop.mesh);
        backdrop.dispose();
      }
      flowerModel.dispose();
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [flowerType]);

  useEffect(() => {
    init();
    return () => {
      cleanupRef.current?.();
    };
  }, [init]);

  return <div ref={containerRef} className="garden-canvas" />;
}
