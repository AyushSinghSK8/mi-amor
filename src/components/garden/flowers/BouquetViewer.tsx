"use client";

/**
 * Standalone Opaque 3D Bouquet Viewer
 *
 * Requirements:
 * 1. Dedicated route: /bouquet-viewer
 * 2. Direct JSON import supporting both full catalog exports and single composition exports
 * 3. Exact composition preservation: all flower slots, transforms, greenery, stems, and ribbon
 * 4. Fully opaque canvas with solid, curated fine-art backgrounds (no transparency/checkerboard)
 * 5. Full botanical fidelity: canonical flower models, realistic point cloud opacity
 * 6. Realistic 3-point + bounce lighting, soft contact shadow, and ambient depth
 * 7. Silky-smooth mouse & touch orbit rotation, pan, zoom, and auto-rotate turntable mode
 * 8. Centered bouquet framing with room for top apex blooms and bottom ribbon tails
 * 9. Quick-angle presets (Front, Canopy, 3/4, Profile, Ribbon) and Fit to View / Reset Camera
 * 10. Clean presentation: zero editor gizmos, selection indicators, wireframes, or sidebars
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import * as THREE from "three";
import Link from "next/link";
import {
  BouquetCompositionId,
  BouquetCompositionConfig,
  BOUQUET_COMPOSITIONS,
  ALL_COMPOSITION_IDS,
  deserializeCatalog,
  deserializeComposition,
  SerializedBouquetCatalog,
  SerializedCompositionConfig,
  getStoredBouquetCatalog,
  setStoredBouquetCatalog,
  setStoredLiveKitActivation,
} from "./bouquetCompositions";
import { SharedBouquetComposer } from "./Bouquet";
import { FlowerType } from "./types";
import { CurlPollenSystem } from "../visuals/CurlPollenSystem";
import { TouchRippleController } from "../visuals/TouchRippleController";
import {
  VisualQualityTier,
  estimateInitialHardwareTier,
  isVisualEnhancementsEnabled,
} from "../visuals/qualityConfig";



const FLOWER_EMOJIS: Record<FlowerType, string> = {
  rose: "🌹",
  tulip: "🌷",
  daisy: "🌼",
  lily: "🪷",
};

export interface ViewerTheme {
  id: string;
  name: string;
  clearColor: number;
  cssBg: string;
  textColor: string;
  cardBg: string;
  borderCol: string;
  accentCol: string;
  isDark: boolean;
}

const VIEWER_THEMES: ViewerTheme[] = [
  {
    id: "studio_dark",
    name: "Obsidian Studio",
    clearColor: 0x101216,
    cssBg: "#101216",
    textColor: "text-slate-100",
    cardBg: "bg-slate-900/80 backdrop-blur-md",
    borderCol: "border-slate-800/80",
    accentCol: "text-rose-400",
    isDark: true,
  },
  {
    id: "warm_charcoal",
    name: "Warm Charcoal",
    clearColor: 0x18181f,
    cssBg: "#18181f",
    textColor: "text-neutral-100",
    cardBg: "bg-neutral-900/80 backdrop-blur-md",
    borderCol: "border-neutral-800/80",
    accentCol: "text-amber-400",
    isDark: true,
  },
  {
    id: "botanical_twilight",
    name: "Botanical Twilight",
    clearColor: 0x091414,
    cssBg: "#091414",
    textColor: "text-emerald-100",
    cardBg: "bg-emerald-950/75 backdrop-blur-md",
    borderCol: "border-emerald-900/70",
    accentCol: "text-emerald-300",
    isDark: true,
  },
  {
    id: "midnight_slate",
    name: "Midnight Slate",
    clearColor: 0x121722,
    cssBg: "#121722",
    textColor: "text-sky-100",
    cardBg: "bg-slate-900/80 backdrop-blur-md",
    borderCol: "border-slate-800/80",
    accentCol: "text-cyan-400",
    isDark: true,
  },
  {
    id: "gallery_cream",
    name: "Gallery Cream",
    clearColor: 0xe8e4dc,
    cssBg: "#e8e4dc",
    textColor: "text-stone-900",
    cardBg: "bg-stone-100/90 backdrop-blur-md",
    borderCol: "border-stone-300/80",
    accentCol: "text-rose-700",
    isDark: false,
  },
];

export interface CameraPreset {
  id: string;
  name: string;
  icon: string;
  rotX: number;
  rotY: number;
  zoom: number;
  panX: number;
  panY: number;
}

const CAMERA_PRESETS: CameraPreset[] = [
  { id: "front", name: "Front Showcase", icon: "👁️", rotX: 0.08, rotY: 0.0, zoom: 1.0, panX: 0, panY: 0 },
  { id: "canopy", name: "Canopy Top-Down", icon: "👑", rotX: 1.15, rotY: 0.0, zoom: 1.05, panX: 0, panY: 0 },
  { id: "three_quarter", name: "3/4 Perspective", icon: "📐", rotX: 0.22, rotY: 0.65, zoom: 1.0, panX: 0, panY: 0 },
  { id: "profile", name: "Side Profile", icon: "↔️", rotX: 0.05, rotY: Math.PI / 2, zoom: 1.0, panX: 0, panY: 0 },
  { id: "ribbon", name: "Ribbon & Stem Tie", icon: "🎀", rotX: -0.15, rotY: 0.0, zoom: 1.45, panX: 0, panY: -45 },
];

export function BouquetViewer() {
  // ── State ──
  const [catalog, setCatalog] = useState<Record<BouquetCompositionId, BouquetCompositionConfig>>(BOUQUET_COMPOSITIONS);
  const [selectedId, setSelectedId] = useState<BouquetCompositionId>("lily_rose");
  const [theme, setTheme] = useState<ViewerTheme>(VIEWER_THEMES[0]);
  const [isAutoRotate, setIsAutoRotate] = useState(true);
  const [showUI, setShowUI] = useState(true);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: "success" | "info" | "warning" } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [customComposition, setCustomComposition] = useState<BouquetCompositionConfig | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [webglRetryKey, setWebglRetryKey] = useState(0);
  // Deterministic initial state for SSR & first client hydration render
  const [qualityTier, setQualityTier] = useState<VisualQualityTier>("high");

  // ── Refs ──
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const composerRef = useRef<SharedBouquetComposer | null>(null);
  const pollenRef = useRef<CurlPollenSystem | null>(null);
  const rippleControllerRef = useRef<TouchRippleController | null>(null);
  const qualityTierRef = useRef(qualityTier);
  const contactShadowRef = useRef<THREE.Mesh | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isAutoRotateRef = useRef(isAutoRotate);

  useEffect(() => {
    qualityTierRef.current = qualityTier;
    pollenRef.current?.setQualityTier(qualityTier, true);
  }, [qualityTier]);

  // Hardware-tier capability detection moved to post-mount to guarantee deterministic SSR hydration
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!isVisualEnhancementsEnabled()) {
        setQualityTier("off");
        return;
      }
      const detected = estimateInitialHardwareTier();
      if (detected !== "high") {
        setQualityTier(detected);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    isAutoRotateRef.current = isAutoRotate;
  }, [isAutoRotate]);

  // Camera Orbit State
  const orbitRef = useRef({
    rotX: 0.08,
    rotY: 0.0,
    targetRotX: 0.08,
    targetRotY: 0.0,
    zoom: 1.0,
    targetZoom: 1.0,
    panX: 0,
    panY: 0,
    targetPanX: 0,
    targetPanY: 0,
    isDragging: false,
    dragButton: 0,
    lastMouseX: 0,
    lastMouseY: 0,
    lastUserInteractionTime: 0,
  });

  const activeComp = useMemo(() => {
    if (customComposition && customComposition.id === selectedId) {
      return customComposition;
    }
    return catalog[selectedId] || BOUQUET_COMPOSITIONS[selectedId] || BOUQUET_COMPOSITIONS.lily_rose;
  }, [catalog, customComposition, selectedId]);

  // Toast notification
  const showNotification = useCallback((text: string, type: "success" | "info" | "warning" = "info") => {
    setStatusMessage({ text, type });
    const timer = setTimeout(() => {
      setStatusMessage(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, []);

  // ── Initial Storage / API Recovery Load ──
  useEffect(() => {
    let isMounted = true;

    async function loadInitialData() {
      let loadedCatalog: SerializedBouquetCatalog | null = null;
      const localData = getStoredBouquetCatalog();
      const localTimestamp = localData?.lastModified ? new Date(localData.lastModified).getTime() : 0;

      // 1. Try local API
      try {
        const res = await fetch("/api/bouquet-compositions", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data?.catalog?.compositions) {
            const apiTimestamp = data.catalog.lastModified ? new Date(data.catalog.lastModified).getTime() : 0;
            if (data.source === "disk" && apiTimestamp >= localTimestamp) {
              loadedCatalog = data.catalog;
            } else if (localData && localTimestamp > 0) {
              loadedCatalog = localData;
            } else {
              loadedCatalog = data.catalog;
            }

            // Backfill localStorage with authoritative server data if loaded from API
            if (loadedCatalog === data.catalog) {
              setStoredBouquetCatalog(data.catalog);
              if (data.activeLiveKit?.mode) {
                setStoredLiveKitActivation(data.activeLiveKit);
              }
            }
          }
        }
      } catch {
        if (localData) {
          loadedCatalog = localData;
        }
      }

      if (!loadedCatalog && localData) {
        loadedCatalog = localData;
      }

      // Check URL query parameters for active composition
      let initialId = selectedId;
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const compParam = params.get("comp") as BouquetCompositionId | null;
        if (compParam && ALL_COMPOSITION_IDS.includes(compParam)) {
          initialId = compParam;
          setSelectedId(compParam);
        }
      }

      if (loadedCatalog?.compositions && isMounted) {
        const deserialized = deserializeCatalog(loadedCatalog);
        setCatalog(deserialized);
        if (initialId && initialId !== selectedId) {
          setSelectedId(initialId);
        }
      }
    }

    loadInitialData();
    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── JSON Import Handlers ──
  const processImportedJSONText = useCallback(
    (text: string) => {
      try {
        const parsed = JSON.parse(text);

        // Case A: Full Catalog Export ({ version: "1.0.0", compositions: { ... } })
        if (parsed?.compositions && typeof parsed.compositions === "object") {
          const deserialized = deserializeCatalog(parsed as SerializedBouquetCatalog);
          setCatalog(deserialized);
          setCustomComposition(null);

          const ids = Object.keys(deserialized) as BouquetCompositionId[];
          const nextId = ids.includes(selectedId) ? selectedId : ids[0] || "lily_rose";
          setSelectedId(nextId);

          if (composerRef.current) {
            composerRef.current.setComposition(deserialized[nextId]);
          }

          showNotification(`Successfully imported bouquet catalog (${ids.length} arrangements)!`, "success");
          return;
        }

        // Case B: Single Composition Export ({ id: "...", slots: [...], ... })
        if (parsed?.slots && Array.isArray(parsed.slots)) {
          const singleConfig = deserializeComposition(parsed as SerializedCompositionConfig);
          setCustomComposition(singleConfig);
          setSelectedId(singleConfig.id);

          setCatalog((prev) => ({
            ...prev,
            [singleConfig.id]: singleConfig,
          }));

          if (composerRef.current) {
            composerRef.current.setComposition(singleConfig);
          }

          showNotification(`Successfully imported arrangement "${singleConfig.title}"!`, "success");
          return;
        }

        throw new Error("Unrecognized JSON schema: file must contain either .compositions or .slots.");
      } catch (err) {
        showNotification(`Import failed: ${err instanceof Error ? err.message : "Invalid JSON"}`, "warning");
      }
    },
    [selectedId, showNotification]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      processImportedJSONText(text);
      if (fileInputRef.current) fileInputRef.current.value = "";
    };
    reader.readAsText(file);
  };

  // Drag & drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);

    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      processImportedJSONText(text);
    };
    reader.readAsText(file);
  };

  // ── Camera Preset Handlers ──
  const applyPreset = useCallback((preset: CameraPreset) => {
    orbitRef.current.targetRotX = preset.rotX;
    orbitRef.current.targetRotY = preset.rotY;
    orbitRef.current.targetZoom = preset.zoom;
    orbitRef.current.targetPanX = preset.panX;
    orbitRef.current.targetPanY = preset.panY;
    orbitRef.current.lastUserInteractionTime = Date.now();
  }, []);

  const handleFitToView = useCallback(() => {
    orbitRef.current.targetRotX = 0.08;
    orbitRef.current.targetRotY = 0.0;
    orbitRef.current.targetPanX = 0;
    orbitRef.current.targetPanY = 0;

    // Adapt zoom based on viewport aspect ratio
    const container = containerRef.current;
    if (container) {
      const aspect = container.clientWidth / Math.max(container.clientHeight, 1);
      // In narrow portrait, back up zoom slightly so lateral petals are fully contained
      if (aspect < 0.85) {
        orbitRef.current.targetZoom = Math.max(0.72, aspect * 1.05);
      } else {
        orbitRef.current.targetZoom = 1.0;
      }
    } else {
      orbitRef.current.targetZoom = 1.0;
    }

    orbitRef.current.lastUserInteractionTime = Date.now();
    showNotification("Bouquet fitted to viewport.", "info");
  }, [showNotification]);

  const handleResetCamera = useCallback(() => {
    applyPreset(CAMERA_PRESETS[0]);
    showNotification("Camera reset to front showcase view.", "info");
  }, [applyPreset, showNotification]);

  // Toggle Fullscreen
  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  };

  // Switch composition
  const handleSelectComposition = (id: BouquetCompositionId) => {
    setSelectedId(id);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("comp", id);
      window.history.replaceState({}, "", url.toString());
    }
    if (composerRef.current) {
      const comp = customComposition && customComposition.id === id ? customComposition : catalog[id] || BOUQUET_COMPOSITIONS[id];
      composerRef.current.setComposition(comp);

      const isMobile =
        typeof window !== "undefined" &&
        (window.innerWidth < 768 ||
          /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "") ||
          "ontouchstart" in window);
      if (!isMobile) {
        composerRef.current.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
      }
    }
  };

  // ── Three.js Lifecycle ──
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 1. Scene & Perspective Camera
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(36, 1, 10, 3000);
    camera.position.set(0, 0, 480);
    cameraRef.current = camera;

    // 2. Realistic Three-Point Studio Lighting + Upward Floor Bounce
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.86);
    scene.add(ambientLight);

    // Warm Sun/Studio Key Light
    const isMobileDevice =
      typeof window !== "undefined" &&
      (window.innerWidth < 768 ||
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "") ||
        "ontouchstart" in window);

    const keyLight = new THREE.DirectionalLight(0xfff5ea, 1.25);
    keyLight.position.set(130, 240, 260);
    keyLight.castShadow = !isMobileDevice;
    if (!isMobileDevice) {
      keyLight.shadow.mapSize.width = 1024;
      keyLight.shadow.mapSize.height = 1024;
      keyLight.shadow.camera.near = 50;
      keyLight.shadow.camera.far = 700;
      keyLight.shadow.camera.left = -160;
      keyLight.shadow.camera.right = 160;
      keyLight.shadow.camera.top = 180;
      keyLight.shadow.camera.bottom = -140;
      keyLight.shadow.bias = -0.001;
    }
    scene.add(keyLight);

    // Soft Fill Light (cooler, fills left shadow side)
    const fillLight = new THREE.DirectionalLight(0xdbe8f5, 0.55);
    fillLight.position.set(-150, 110, 180);
    scene.add(fillLight);

    // High Rim Light (highlights petals and greenery edges against dark ground)
    const rimLight = new THREE.DirectionalLight(0xffffff, 0.45);
    rimLight.position.set(0, 320, -180);
    scene.add(rimLight);

    // Subtle Upward Floor Bounce (keeps lower leaves and ribbon details luminous)
    const bounceLight = new THREE.DirectionalLight(0x4a5a46, 0.35);
    bounceLight.position.set(0, -140, 80);
    scene.add(bounceLight);

    // 3. Soft Radial Contact Shadow Disc Beneath Stems
    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = 256;
    shadowCanvas.height = 256;
    const ctx = shadowCanvas.getContext("2d");
    if (ctx) {
      const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
      grad.addColorStop(0, "rgba(0, 0, 0, 0.48)");
      grad.addColorStop(0.35, "rgba(0, 0, 0, 0.25)");
      grad.addColorStop(0.7, "rgba(0, 0, 0, 0.08)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0.0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const shadowGeom = new THREE.PlaneGeometry(160, 160);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(shadowGeom, shadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = -32;
    contactShadow.receiveShadow = !isMobileDevice;
    scene.add(contactShadow);
    contactShadowRef.current = contactShadow;

    // Clean up any stale canvas elements from container
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    // 4. Fully Opaque WebGL Renderer
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: false, // Fully opaque canvas
        antialias: !isMobileDevice,
        powerPreference: isMobileDevice ? "default" : "high-performance",
        failIfMajorPerformanceCaveat: false,
      });
    } catch (err) {
      console.error("BouquetViewer: WebGL context creation failed", err);
      queueMicrotask(() => {
        setWebglError(
          "A WebGL graphics context could not be created or was lost. The browser or GPU has temporarily blocked WebGL or exhausted available contexts."
        );
      });
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.25 : 2.0));
    renderer.setClearColor(theme.clearColor, 1.0);
    renderer.shadowMap.enabled = !isMobileDevice;
    if (!isMobileDevice) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);
    rendererRef.current = renderer;

    // WebGL Context Loss / Restoration Handlers
    const onContextLost = (e: Event) => {
      e.preventDefault();
      console.warn("BouquetViewer: WebGL context lost.");
      cancelAnimationFrame(animId);
      setWebglError("WebGL context was lost by the browser. Click Retry to restore the 3D scene.");
    };

    const onContextRestored = () => {
      console.info("BouquetViewer: WebGL context restored.");
      setWebglError(null);
      setWebglRetryKey((k) => k + 1);
    };

    canvas.addEventListener("webglcontextlost", onContextLost, false);
    canvas.addEventListener("webglcontextrestored", onContextRestored, false);

    // 5. Mount SharedBouquetComposer
    const composer = new SharedBouquetComposer({
      baseScale: 0.95,
      enableSway: false,
    });
    composer.setComposition(activeComp);

    // Offset bouquet by -85 so the visual center (midway between apex at 220 and cuts at -35) is centered at origin
    composer.group.position.y = -85;

    // Enable shadows on meshes only on desktop
    if (!isMobileDevice) {
      composer.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
    }

    scene.add(composer.group);
    composerRef.current = composer;

    // 5b. Ambient Curl Pollen Particle System & Passive Touch Ripples
    let pollenSystem: CurlPollenSystem | null = null;
    let rippleController: TouchRippleController | null = null;

    if (isVisualEnhancementsEnabled() && qualityTierRef.current !== "off") {
      try {
        pollenSystem = new CurlPollenSystem({
          initialTier: qualityTierRef.current,
          enableAdaptiveQuality: true,
          dpr: Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.25 : 2.0),
        });
        scene.add(pollenSystem.group);
        pollenRef.current = pollenSystem;

        rippleController = new TouchRippleController();
        rippleController.attach(canvas, camera, pollenSystem);
        rippleControllerRef.current = rippleController;
      } catch (err) {
        console.warn("BouquetViewer: CurlPollenSystem initialization fallback:", err);
      }
    }

    // 6. Responsive ResizeObserver
    const updateSize = (w: number, h: number) => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      if (rw === 0 || rh === 0) return;

      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh, false);
      pollenSystem?.updateViewport(rw, rh);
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

    // 7. Silky Damped Animation Loop & Turntable Auto-Rotate
    let animId: number;
    let lastTime = 0;
    let isDisposed = false;

    const animate = (now: number) => {
      if (isDisposed) return;
      animId = requestAnimationFrame(animate);
      if (lastTime === 0) lastTime = now;
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const orbit = orbitRef.current;
      const timeSinceInteraction = Date.now() - orbit.lastUserInteractionTime;

      // Turntable Auto-Rotate: smooth continuous revolution around central axis
      if (isAutoRotateRef.current && !orbit.isDragging && timeSinceInteraction > 1200) {
        orbit.targetRotY += dt * 0.22;
      }

      // Smooth lerp damping for buttery camera movement
      const lerpSpeed = Math.min(1.0, dt * 10);
      orbit.rotY += (orbit.targetRotY - orbit.rotY) * lerpSpeed;
      orbit.rotX += (orbit.targetRotX - orbit.rotX) * lerpSpeed;
      orbit.zoom += (orbit.targetZoom - orbit.zoom) * lerpSpeed;
      orbit.panX += (orbit.targetPanX - orbit.panX) * lerpSpeed;
      orbit.panY += (orbit.targetPanY - orbit.panY) * lerpSpeed;

      // Apply transformations to bouquet root
      composer.group.rotation.x = orbit.rotX;
      composer.group.rotation.y = orbit.rotY;
      composer.group.position.x = orbit.panX;
      composer.group.position.y = -85 - orbit.panY;
      composer.group.scale.setScalar(orbit.zoom);

      // Contact shadow tracks rotation and scale
      contactShadow.position.x = orbit.panX;
      contactShadow.position.y = -85 - orbit.panY;
      contactShadow.scale.setScalar(orbit.zoom);

      // Update ambient curl noise particles
      pollenSystem?.update(now);

      // Stage 3: Drive individual flower sway & secondary motion based on active qualityTier
      const activeTier = qualityTierRef.current;
      if (activeTier !== "off") {
        const swayIntensity = activeTier === "high" ? 0.85 : activeTier === "medium" ? 0.55 : 0.35;
        const enableSecondary = activeTier === "high" || activeTier === "medium";
        composer.update(now * 0.001, {
          enableIndividualSway: true,
          swayIntensity,
          enableSecondaryMotion: enableSecondary,
          pausedSlotIndex: null,
        });
      } else {
        composer.update(now * 0.001, {
          enableIndividualSway: false,
          swayIntensity: 0.0,
          enableSecondaryMotion: false,
          pausedSlotIndex: null,
        });
      }

      if (composer.built && !isDisposed) {
        try {
          renderer.render(scene, camera);
        } catch (renderErr) {
          console.warn("BouquetViewer render loop error:", renderErr);
        }
      }
    };

    animId = requestAnimationFrame(animate);

    // 8. Multi-Touch & Pointer Orbit / Pinch-Zoom / Pan Handlers
    interface ViewerPointer {
      id: number;
      x: number;
      y: number;
      startX: number;
      startY: number;
      startTime: number;
    }
    const activePointers = new Map<number, ViewerPointer>();
    let initialPinchDist = 0;
    let initialZoom = 1.0;
    let initialMidpoint = { x: 0, y: 0 };
    let initialPan = { x: 0, y: 0 };
    let lastTapTime = 0;

    const onPointerDown = (e: PointerEvent) => {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignored
      }

      activePointers.set(e.pointerId, {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
      });

      orbitRef.current.lastUserInteractionTime = Date.now();

      if (activePointers.size === 1) {
        orbitRef.current.isDragging = true;
        orbitRef.current.dragButton = e.button;
        orbitRef.current.lastMouseX = e.clientX;
        orbitRef.current.lastMouseY = e.clientY;
      } else if (activePointers.size === 2) {
        orbitRef.current.isDragging = false;
        const [p1, p2] = Array.from(activePointers.values());
        initialPinchDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        initialZoom = orbitRef.current.targetZoom;
        initialMidpoint = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        initialPan = { x: orbitRef.current.targetPanX, y: orbitRef.current.targetPanY };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activePointers.has(e.pointerId)) return;
      const ptr = activePointers.get(e.pointerId)!;
      ptr.x = e.clientX;
      ptr.y = e.clientY;
      orbitRef.current.lastUserInteractionTime = Date.now();

      if (activePointers.size === 1 && orbitRef.current.isDragging) {
        const dx = e.clientX - orbitRef.current.lastMouseX;
        const dy = e.clientY - orbitRef.current.lastMouseY;
        orbitRef.current.lastMouseX = e.clientX;
        orbitRef.current.lastMouseY = e.clientY;

        if (orbitRef.current.dragButton === 0) {
          // Left button: Rotate Yaw & Pitch
          orbitRef.current.targetRotY += dx * 0.008;
          orbitRef.current.targetRotX = Math.max(-1.3, Math.min(1.3, orbitRef.current.targetRotX + dy * 0.008));
        } else if (orbitRef.current.dragButton === 2 || e.shiftKey) {
          // Right button / Shift-drag: Pan X/Y
          orbitRef.current.targetPanX += dx * 0.55;
          orbitRef.current.targetPanY -= dy * 0.55;
        }
      } else if (activePointers.size === 2) {
        const [p1, p2] = Array.from(activePointers.values());
        const currentDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        const currentMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

        if (initialPinchDist > 5) {
          const pinchScale = currentDist / initialPinchDist;
          orbitRef.current.targetZoom = Math.max(0.45, Math.min(2.8, initialZoom * pinchScale));
        }

        const dmx = currentMid.x - initialMidpoint.x;
        const dmy = currentMid.y - initialMidpoint.y;
        orbitRef.current.targetPanX = initialPan.x + dmx * 0.65;
        orbitRef.current.targetPanY = initialPan.y - dmy * 0.65;
      }
    };

    const handlePointerEnd = (e: PointerEvent) => {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignored
      }

      const ptr = activePointers.get(e.pointerId);
      const isTap =
        ptr &&
        Math.hypot(e.clientX - ptr.startX, e.clientY - ptr.startY) < 8 &&
        Date.now() - ptr.startTime < 300;

      activePointers.delete(e.pointerId);
      orbitRef.current.lastUserInteractionTime = Date.now();

      if (activePointers.size === 1) {
        const remaining = Array.from(activePointers.values())[0];
        orbitRef.current.lastMouseX = remaining.x;
        orbitRef.current.lastMouseY = remaining.y;
        orbitRef.current.isDragging = true;
      } else if (activePointers.size === 0) {
        orbitRef.current.isDragging = false;
      }

      // Double-tap to Fit to View
      if (isTap && e.button === 0) {
        const now = Date.now();
        if (now - lastTapTime < 320) {
          handleFitToView();
          lastTapTime = 0;
        } else {
          lastTapTime = now;
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => handlePointerEnd(e);
    const onPointerCancel = (e: PointerEvent) => handlePointerEnd(e);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const zoomDelta = e.deltaY * -0.0012;
      orbitRef.current.targetZoom = Math.max(0.45, Math.min(2.8, orbitRef.current.targetZoom + zoomDelta));
      orbitRef.current.lastUserInteractionTime = Date.now();
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);

    // Keyboard Shortcuts: 'F' to toggle clean UI, 'Space' to toggle auto-rotate, 'R' to reset
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.key === "f" || e.key === "F") {
        setShowUI((prev) => !prev);
      } else if (e.key === " ") {
        e.preventDefault();
        setIsAutoRotate((prev) => !prev);
      } else if (e.key === "r" || e.key === "R") {
        handleResetCamera();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    // Cleanup
    return () => {
      isDisposed = true;
      cancelAnimationFrame(animId);
      observer.disconnect();

      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);

      composer.dispose();
      shadowGeom.dispose();
      shadowMat.dispose();
      shadowTex.dispose();

      rippleController?.dispose();
      rippleControllerRef.current = null;
      if (pollenSystem) {
        scene.remove(pollenSystem.group);
        pollenSystem.dispose();
        pollenRef.current = null;
      }

      try {
        renderer.dispose();
      } catch (e) {
        console.warn("BouquetViewer renderer disposal error:", e);
      }
      rendererRef.current = null;
      composerRef.current = null;

      if (canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglRetryKey]);

  // Sync individual bouquet sway reset when quality tier switched to OFF or reduced
  useEffect(() => {
    if (composerRef.current) {
      if (qualityTier === "off") {
        composerRef.current.resetIndividualSway();
      } else if (qualityTier === "low") {
        composerRef.current.resetSecondaryMotion();
      }
    }
  }, [qualityTier]);

  // Dynamically update composition without destroying Three.js WebGL context
  useEffect(() => {
    if (composerRef.current) {
      composerRef.current.setComposition(activeComp);
      const isMobile =
        typeof window !== "undefined" &&
        (window.innerWidth < 768 ||
          /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "") ||
          "ontouchstart" in window);
      if (!isMobile) {
        composerRef.current.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
      }
    }
  }, [activeComp]);

  // Update clear color when theme changes
  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.setClearColor(theme.clearColor, 1.0);
    }
  }, [theme]);

  return (
    <div
      className="relative w-screen h-screen h-[100dvh] overflow-hidden select-none pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]"
      style={{ backgroundColor: theme.cssBg }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* ── Hidden File Input for JSON Import ── */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* ── 3D Canvas Mount ── */}
      <div ref={containerRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing">
        {webglError && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/95 backdrop-blur-md p-6 text-center text-slate-200 pointer-events-auto">
            <div className="w-16 h-16 rounded-full bg-rose-950/60 border border-rose-500/40 flex items-center justify-center text-2xl mb-4 shadow-lg shadow-rose-950/50">
              ⚠️
            </div>
            <h3 className="text-lg font-bold text-rose-300 mb-2">3D Showcase Context Unavailable</h3>
            <p className="text-xs sm:text-sm text-slate-300 max-w-md mb-4 leading-relaxed">
              A WebGL graphics context could not be created or was lost. This commonly occurs when multiple 3D tabs are open or the device GPU context limit was exceeded.
            </p>
            <div className="text-[11px] sm:text-xs text-slate-400 max-w-sm mb-6 bg-slate-900/80 p-3 rounded-lg border border-slate-800 text-left">
              <p className="font-semibold text-slate-200 mb-1">💡 What you can do:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>Close any other browser tabs with 3D or WebGL graphics.</li>
                <li>Click <strong>Retry Showcase</strong> below to reinitialize.</li>
              </ul>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  setWebglError(null);
                  setWebglRetryKey((k) => k + 1);
                }}
                className="px-4 py-2.5 rounded-lg bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 active:scale-95 text-white font-medium text-xs sm:text-sm shadow-lg transition cursor-pointer flex items-center gap-2"
              >
                <span>🔄</span> Retry Showcase
              </button>
              <button
                onClick={() => window.location.reload()}
                className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 text-xs sm:text-sm border border-slate-700 transition cursor-pointer"
              >
                Reload Page
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Drag & Drop Glow Overlay ── */}
      {isDraggingFile && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm border-4 border-dashed border-rose-500 pointer-events-none transition">
          <div className="p-8 rounded-2xl bg-slate-900/90 text-center shadow-2xl border border-slate-700 animate-pulse">
            <span className="text-5xl mb-4 block">💐</span>
            <h2 className="text-xl font-bold text-white mb-2">Drop Bouquet JSON Here</h2>
            <p className="text-sm text-slate-300">
              Release to view your exported composition in full high-fidelity 3D
            </p>
          </div>
        </div>
      )}

      {/* ── Floating Notification Toast ── */}
      {statusMessage && (
        <div
          className={`absolute top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg text-xs font-medium shadow-xl transition-all duration-300 border ${statusMessage.type === "success"
            ? "bg-emerald-950/90 text-emerald-200 border-emerald-700"
            : statusMessage.type === "warning"
              ? "bg-amber-950/90 text-amber-200 border-amber-700"
              : "bg-slate-900/90 text-slate-200 border-slate-700"
            }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* ── Floating Glass Top Bar ── */}
      {showUI && (
        <header
          className={`absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-4 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-2.5 rounded-xl border ${theme.cardBg} ${theme.borderCol} shadow-2xl transition duration-200`}
        >
          {/* Left: Branding & Composition Info */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link
              href="/"
              className="text-xs font-semibold uppercase tracking-wider text-slate-400 hover:text-white transition flex-shrink-0"
              title="Return to Mi Amor"
            >
              mi-amor
            </Link>
            <span className="text-slate-600 hidden sm:inline">/</span>
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="text-xs sm:text-sm font-bold text-white tracking-tight flex-shrink-0">
                Bouquet Viewer
              </span>
              <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                3D
              </span>
            </div>

            <div className="hidden lg:flex items-center gap-2 pl-3 border-l border-slate-700/60 truncate">
              <span className="text-xs font-medium text-slate-200 truncate">
                {activeComp.title}
              </span>
              <span className="text-xs text-slate-400">
                ({FLOWER_EMOJIS[activeComp.primarySpecies]} + {FLOWER_EMOJIS[activeComp.secondarySpecies]})
              </span>
            </div>
          </div>

          {/* Center: Arrangement Selector */}
          <div className="flex items-center gap-1.5 min-w-0">
            <select
              value={selectedId}
              onChange={(e) => handleSelectComposition(e.target.value as BouquetCompositionId)}
              className="px-2 sm:px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-800 text-slate-200 border border-slate-700 hover:border-slate-600 focus:outline-none focus:ring-1 focus:ring-rose-500 transition cursor-pointer max-w-[140px] sm:max-w-[200px] md:max-w-none truncate"
            >
              {ALL_COMPOSITION_IDS.map((id) => {
                const comp = catalog[id] || BOUQUET_COMPOSITIONS[id];
                return (
                  <option key={id} value={id}>
                    {comp.title} ({comp.primarySpecies} + {comp.secondarySpecies})
                  </option>
                );
              })}
            </select>
          </div>

          {/* Right: Actions & Theme Selector */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {/* Link to Editor with active composition query param */}
            <Link
              href={`/bouquet-preview?comp=${selectedId}`}
              className="px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700/80 rounded-lg border border-slate-700 transition"
              title="Open Bouquet 3D Editor"
            >
              ✏️ <span className="hidden sm:inline">Editor</span>
            </Link>

            {/* Import JSON Button */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="hidden md:flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-lg bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white shadow-sm transition active:scale-95 cursor-pointer"
              title="Import exported bouquet JSON file"
            >
              <span>📂</span>
              <span>Import JSON</span>
            </button>

            {/* Background Theme Selector */}
            <div className="relative group">
              <button
                className="px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700/80 rounded-lg border border-slate-700 transition flex items-center gap-1 cursor-pointer"
                title="Change studio backdrop color"
              >
                <span>🎨</span>
                <span className="hidden md:inline">{theme.name}</span>
                <span className="text-[10px] text-slate-400">▾</span>
              </button>
              <div className="absolute right-0 top-full mt-1.5 hidden group-hover:flex flex-col w-44 py-1.5 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl text-xs z-40">
                {VIEWER_THEMES.map((th) => (
                  <button
                    key={th.id}
                    onClick={() => setTheme(th)}
                    className={`flex items-center justify-between px-3 py-1.5 text-left transition hover:bg-slate-800 cursor-pointer ${theme.id === th.id ? "text-rose-400 font-semibold" : "text-slate-300"
                      }`}
                  >
                    <span>{th.name}</span>
                    <span
                      className="w-3 h-3 rounded-full border border-slate-600"
                      style={{ backgroundColor: th.cssBg }}
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Visual & Botanical Sway Quality Selector */}
            <div className="relative group">
              <button
                className="px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700/80 rounded-lg border border-slate-700 transition flex items-center gap-1 cursor-pointer"
                title="Visual & Botanical Sway Quality"
              >
                <span>✨</span>
                <span className="hidden md:inline">
                  {qualityTier === "off" ? "Effects Off" : qualityTier.toUpperCase()}
                </span>
                <span className="text-[10px] text-slate-400">▾</span>
              </button>
              <div className="absolute right-0 top-full mt-1.5 hidden group-hover:flex flex-col w-52 py-1.5 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl text-xs z-40">
                {(["high", "medium", "low", "off"] as VisualQualityTier[]).map((tier) => (
                  <button
                    key={tier}
                    onClick={() => {
                      setQualityTier(tier);
                      showNotification(`Quality set to ${tier.toUpperCase()}`, "info");
                    }}
                    className={`flex items-center justify-between px-3 py-1.5 text-left transition hover:bg-slate-800 cursor-pointer ${qualityTier === tier ? "text-amber-400 font-semibold" : "text-slate-300"
                      }`}
                  >
                    <span className="capitalize font-medium">{tier}</span>
                    <span className="text-[10px] text-slate-500">
                      {tier === "off"
                        ? "Sway & Pollen Off"
                        : tier === "low"
                          ? "Light Sway (1.8k pts)"
                          : tier === "medium"
                            ? "Gentle Sway (5.2k pts)"
                            : "Full Sway (14k pts)"}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Toggle Fullscreen */}
            <button
              onClick={handleToggleFullscreen}
              className="hidden sm:inline-block p-1.5 text-xs text-slate-400 hover:text-white bg-slate-800/60 hover:bg-slate-700/80 rounded-lg border border-slate-700/70 transition cursor-pointer"
              title="Toggle Fullscreen"
            >
              ⛶
            </button>

            {/* Hide UI (F) */}
            <button
              onClick={() => setShowUI(false)}
              className="px-2 py-1 text-[11px] text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
              title="Hide UI for clean art view (Press 'F' anytime to toggle)"
            >
              <span className="hidden sm:inline">Hide UI [F]</span>
              <span className="sm:hidden">[F]</span>
            </button>
          </div>
        </header>
      )}

      {/* ── Unhide Button when UI is hidden ── */}
      {!showUI && (
        <button
          onClick={() => setShowUI(true)}
          className="absolute top-4 right-4 z-30 px-3 py-1 text-xs font-medium rounded-lg bg-black/60 hover:bg-black/80 text-white backdrop-blur-md border border-white/20 transition cursor-pointer"
          title="Show controls (Press 'F')"
        >
          Show Controls [F]
        </button>
      )}

      {/* ── Floating Glass Bottom Controls ── */}
      {showUI && (
        <footer
          className={`absolute bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-4 sm:py-2 rounded-2xl border max-w-[96vw] ${theme.cardBg} ${theme.borderCol} shadow-2xl transition duration-200 pb-[max(0.5rem,env(safe-area-inset-bottom))]`}
        >
          {/* Preset Camera Angles */}
          <div className="flex items-center gap-1 pr-1.5 border-r border-slate-700/60 overflow-x-auto max-w-[48vw] sm:max-w-none">
            {CAMERA_PRESETS.map((preset) => (
              <button
                key={preset.id}
                onClick={() => applyPreset(preset)}
                className="flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/80 rounded-lg transition active:scale-95 cursor-pointer whitespace-nowrap"
                title={`Jump to ${preset.name}`}
              >
                <span>{preset.icon}</span>
                <span className="hidden md:inline">{preset.name}</span>
              </button>
            ))}
          </div>

          {/* Auto-Rotate Turntable Button */}
          <button
            onClick={() => setIsAutoRotate((prev) => !prev)}
            className={`flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium rounded-lg border transition active:scale-95 cursor-pointer ${isAutoRotate
              ? "bg-rose-500/20 text-rose-300 border-rose-500/40 hover:bg-rose-500/30"
              : "bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-700"
              }`}
            title="Toggle 360° turntable spin (Space)"
          >
            <span className={isAutoRotate ? "animate-spin text-[10px]" : "text-[10px]"}>🔄</span>
            <span className="hidden sm:inline">{isAutoRotate ? "Auto-Rotate: ON" : "Auto-Rotate: OFF"}</span>
            <span className="sm:hidden">{isAutoRotate ? "Auto: ON" : "Auto: OFF"}</span>
          </button>

          {/* Fit to View */}
          <button
            onClick={handleFitToView}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-700/80 rounded-lg border border-slate-700 transition active:scale-95 cursor-pointer"
            title="Frame entire bouquet within viewport (or double-tap canvas)"
          >
            <span>🎯</span>
            <span className="hidden sm:inline">Fit to View</span>
            <span className="sm:hidden">Fit</span>
          </button>

          {/* Reset Camera */}
          <button
            onClick={handleResetCamera}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-700/80 rounded-lg border border-slate-700 transition active:scale-95 cursor-pointer"
            title="Reset to default front view (R)"
          >
            <span>↺</span>
            <span className="hidden sm:inline">Reset</span>
          </button>
        </footer>
      )}

      {/* ── Subdued Interaction Hint on First Load ── */}
      <div className="absolute bottom-20 left-4 z-20 pointer-events-none opacity-40 hover:opacity-100 transition text-[11px] text-slate-400 hidden lg:block">
        <p>• Left-click drag to orbit 360°</p>
        <p>• Scroll wheel or pinch to zoom</p>
        <p>• Right-click or Shift-drag to pan</p>
        <p>• Drag & drop any exported bouquet .json file</p>
      </div>
    </div>
  );
}
