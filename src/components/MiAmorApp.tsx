"use client";

import { useState, useRef, useCallback } from "react";
import LandingPage from "@/components/landing/LandingPage";
import FlowerSelection from "@/components/selection/FlowerSelection";
import FlowerGarden from "@/components/garden/FlowerGarden";
import GardenOverlay from "@/components/garden/GardenOverlay";
import VideoCallRoom from "@/components/call/VideoCallRoom";
import { FlowerType } from "@/components/garden/flowers/types";

export type Scene = "landing" | "selection" | "garden" | "call";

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

  // 1. Landing -> Selection transition
  const handleBegin = useCallback(async () => {
    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("selection");
      return;
    }

    const tl = gsap.timeline();
    tl.to(overlay, {
      opacity: 1,
      duration: 0.6,
      ease: "power2.inOut",
      onComplete: () => setScene("selection"),
    }).to(overlay, {
      opacity: 0,
      duration: 0.8,
      ease: "power2.inOut",
      delay: 0.05,
    });
  }, []);

  // 2. Selection -> Garden transition
  const handleSelectFlower = useCallback(async (flower: FlowerType) => {
    setSelectedFlower(flower);
    setIsBloomComplete(false); // Reset bloom state for fresh garden bloom

    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("garden");
      return;
    }

    const tl = gsap.timeline();
    tl.to(overlay, {
      opacity: 1,
      duration: 0.6,
      ease: "power2.inOut",
      onComplete: () => setScene("garden"),
    }).to(overlay, {
      opacity: 0,
      duration: 1.0,
      ease: "power2.inOut",
      delay: 0.1,
    });
  }, []);

  // 3. Garden -> Video Call transition
  const handleEnterCall = useCallback(async () => {
    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("call");
      return;
    }

    const tl = gsap.timeline({
      onComplete: () => setScene("call"),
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
  }, []);

  // 4. Video Call -> Return to Garden transition
  const handleReturnToGarden = useCallback(async () => {
    const { gsap } = await import("gsap");
    const overlay = overlayRef.current;
    if (!overlay) {
      setScene("garden");
      return;
    }

    const tl = gsap.timeline({
      onComplete: () => setScene("garden"),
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
  }, []);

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
