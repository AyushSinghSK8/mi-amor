"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import LandingPage from "@/components/landing/LandingPage";
import FlowerSelection from "@/components/selection/FlowerSelection";
import FlowerGarden from "@/components/garden/FlowerGarden";
import GardenOverlay from "@/components/garden/GardenOverlay";
import VideoCallRoom from "@/components/call/VideoCallRoom";
import { FlowerType } from "@/components/garden/flowers/types";
import { migrateLegacyStorageIfNeeded } from "@/lib/bouquet/bouquetCatalogManager";

export type Scene = "landing" | "selection" | "garden" | "call";

function getSceneFromUrl(): Scene {
  if (typeof window === "undefined") return "landing";
  try {
    const params = new URLSearchParams(window.location.search);
    const s = params.get("scene");
    if (s === "call" || s === "garden" || s === "selection" || s === "landing") {
      return s;
    }
  } catch {
    // Fallback if URL parsing fails
  }
  return "landing";
}

function getFlowerFromUrl(fallback: FlowerType = "lily"): FlowerType {
  if (typeof window === "undefined") return fallback;
  try {
    const params = new URLSearchParams(window.location.search);
    const f = params.get("flower");
    if (f === "rose" || f === "daisy" || f === "tulip" || f === "lily") {
      return f;
    }
  } catch {
    // Fallback if URL parsing fails
  }
  return fallback;
}

export default function MiAmorApp({
  initialScene = "landing",
  initialModalOpen = false,
  initialRoomId,
  initialFlower = "lily",
}: {
  initialScene?: Scene;
  initialModalOpen?: boolean;
  initialRoomId?: string;
  initialFlower?: FlowerType;
}) {
  const [scene, setScene] = useState<Scene>(initialScene);
  const [selectedFlower, setSelectedFlower] = useState<FlowerType>(initialFlower);
  const [isBloomComplete, setIsBloomComplete] = useState<boolean>(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  const sceneRef = useRef<Scene>(scene);
  const selectedFlowerRef = useRef<FlowerType>(selectedFlower);
  const isNavigatingViaPopstateRef = useRef<boolean>(false);

  useEffect(() => {
    sceneRef.current = scene;
  }, [scene]);

  useEffect(() => {
    selectedFlowerRef.current = selectedFlower;
  }, [selectedFlower]);

  // Helper to push history state without duplicating entries
  const pushHistoryState = useCallback(
    (newScene: Scene, flowerType?: FlowerType) => {
      if (typeof window === "undefined" || isNavigatingViaPopstateRef.current) return;

      const flower = flowerType || selectedFlowerRef.current;
      const url = new URL(window.location.href);

      if (newScene === "landing") {
        url.searchParams.delete("scene");
      } else {
        url.searchParams.set("scene", newScene);
      }

      if (flower) {
        url.searchParams.set("flower", flower);
      }

      if (newScene !== "call") {
        url.searchParams.delete("room");
        url.searchParams.delete("modal");
      }

      const currentState = window.history.state as { scene?: string; flower?: string } | null;
      if (
        currentState &&
        currentState.scene === newScene &&
        currentState.flower === flower &&
        window.location.search === url.search
      ) {
        return;
      }

      window.history.pushState({ scene: newScene, flower }, "", url.toString());
    },
    []
  );

  // Tag initial history state on mount without creating a duplicate entry or clobbering Next.js router state
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const currentState = window.history.state as Record<string, unknown> | null;
      if (!currentState || currentState.scene !== initialScene) {
        const url = new URL(window.location.href);
        if (initialScene !== "landing" && !url.searchParams.has("scene")) {
          url.searchParams.set("scene", initialScene);
        }
        if (initialFlower && !url.searchParams.has("flower")) {
          url.searchParams.set("flower", initialFlower);
        }
        window.history.replaceState(
          {
            ...(currentState && typeof currentState === "object" ? currentState : {}),
            scene: initialScene,
            flower: initialFlower,
          },
          "",
          url.toString(),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialScene, initialFlower]);

  // Handle browser Back / Forward (popstate) navigation
  const handlePopState = useCallback(async (event: PopStateEvent) => {
    const state = event.state as { scene?: string; flower?: string } | null;
    const targetScene: Scene =
      state?.scene === "call" ||
        state?.scene === "garden" ||
        state?.scene === "selection" ||
        state?.scene === "landing"
        ? state.scene
        : getSceneFromUrl();

    const targetFlower =
      state?.flower === "rose" ||
        state?.flower === "daisy" ||
        state?.flower === "tulip" ||
        state?.flower === "lily"
        ? state.flower
        : getFlowerFromUrl(selectedFlowerRef.current);

    if (targetFlower !== selectedFlowerRef.current) {
      setSelectedFlower(targetFlower);
    }

    if (targetScene === sceneRef.current) return;

    isNavigatingViaPopstateRef.current = true;
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene(targetScene);
      isNavigatingViaPopstateRef.current = false;
      return;
    }

    try {
      const { gsap } = await import("gsap");
      gsap.killTweensOf(overlay);
      const tl = gsap.timeline({
        onComplete: () => {
          isNavigatingViaPopstateRef.current = false;
        },
      });
      tl.to(overlay, {
        opacity: 1,
        duration: 0.3,
        ease: "power2.inOut",
        onComplete: () => {
          setScene(targetScene);
        },
      }).to(overlay, {
        opacity: 0,
        duration: 0.4,
        ease: "power2.inOut",
        delay: 0.05,
      });
    } catch {
      setScene(targetScene);
      isNavigatingViaPopstateRef.current = false;
    }
  }, []);

  // One safe migration trigger at root application initialization
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        migrateLegacyStorageIfNeeded();
      } catch (err) {
        console.warn("MiAmorApp: Non-fatal storage migration notice:", err);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [handlePopState]);

  // 1. Landing -> Selection transition
  const handleBegin = useCallback(async () => {
    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("selection");
      pushHistoryState("selection", selectedFlowerRef.current);
      return;
    }

    const tl = gsap.timeline();
    tl.to(overlay, {
      opacity: 1,
      duration: 0.6,
      ease: "power2.inOut",
      onComplete: () => {
        setScene("selection");
        pushHistoryState("selection", selectedFlowerRef.current);
      },
    }).to(overlay, {
      opacity: 0,
      duration: 0.8,
      ease: "power2.inOut",
      delay: 0.05,
    });
  }, [pushHistoryState]);

  // 2. Selection -> Garden transition
  const handleSelectFlower = useCallback(async (flower: FlowerType) => {
    setSelectedFlower(flower);
    setIsBloomComplete(false); // Reset bloom state for fresh garden bloom

    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("garden");
      pushHistoryState("garden", flower);
      return;
    }

    const tl = gsap.timeline();
    tl.to(overlay, {
      opacity: 1,
      duration: 0.6,
      ease: "power2.inOut",
      onComplete: () => {
        setScene("garden");
        pushHistoryState("garden", flower);
      },
    }).to(overlay, {
      opacity: 0,
      duration: 1.0,
      ease: "power2.inOut",
      delay: 0.1,
    });
  }, [pushHistoryState]);

  // 3. Garden -> Video Call transition
  const handleEnterCall = useCallback(async () => {
    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("call");
      pushHistoryState("call", selectedFlowerRef.current);
      return;
    }

    const tl = gsap.timeline({
      onComplete: () => {
        setScene("call");
        pushHistoryState("call", selectedFlowerRef.current);
      },
    });

    tl.to(overlay, {
      opacity: 1,
      duration: 0.9,
      ease: "power2.inOut",
    }).to(overlay, {
      opacity: 0,
      duration: 1.0,
      ease: "power2.inOut",
      delay: 0.1,
    });
  }, [pushHistoryState]);

  // 4. Video Call -> Return to Garden transition
  const handleReturnToGarden = useCallback(async () => {
    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("garden");
      pushHistoryState("garden", selectedFlowerRef.current);
      return;
    }

    const tl = gsap.timeline({
      onComplete: () => {
        setScene("garden");
        pushHistoryState("garden", selectedFlowerRef.current);
      },
    });

    tl.to(overlay, {
      opacity: 1,
      duration: 0.8,
      ease: "power2.inOut",
    }).to(overlay, {
      opacity: 0,
      duration: 0.9,
      ease: "power2.inOut",
      delay: 0.1,
    });
  }, [pushHistoryState]);

  const handleBloomComplete = useCallback(() => {
    setIsBloomComplete(true);
  }, []);

  return (
    <>
      {/* ── 1. Landing Scene ──────────────────────────────────────── */}
      {scene === "landing" && <LandingPage onBegin={handleBegin} />}

      {/* ── 2. Favourite Flower Selection Scene ───────────────────── */}
      {scene === "selection" && (
        <FlowerSelection
          initialFlower={selectedFlower}
          onSelect={handleSelectFlower}
        />
      )}

      {/* ── 3. Flower Garden & Post-Bloom Transition ───────────────── */}
      {scene === "garden" && (
        <>
          <FlowerGarden
            flowerType={selectedFlower}
            onBloomComplete={handleBloomComplete}
            initialTime={isBloomComplete ? 15.0 : 0}
          />
          <GardenOverlay
            isBloomComplete={isBloomComplete}
            onEnterCall={handleEnterCall}
            onSkip={handleBloomComplete}
          />
        </>
      )}

      {/* ── 4. Video Call Experience ──────────────────────────────── */}
      {scene === "call" && (
        <VideoCallRoom
          onReturnToGarden={handleReturnToGarden}
          initialModalOpen={initialModalOpen}
          initialRoomId={initialRoomId}
          initialSelectedFlower={selectedFlower}
        />
      )}

      {/* ── Scene Transition Overlay ──────────────────────────────── */}
      <div
        ref={overlayRef}
        className="scene-transition"
        style={{
          opacity: 0,
          background:
            "radial-gradient(ellipse at center, rgba(232,67,147,0.18) 0%, rgba(4,2,10,1) 75%)",
        }}
      />
    </>
  );
}
