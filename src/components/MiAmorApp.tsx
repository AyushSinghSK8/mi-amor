"use client";

import { useState, useRef, useCallback } from "react";
import LandingPage from "@/components/landing/LandingPage";
import FlowerGarden from "@/components/garden/FlowerGarden";
import GardenOverlay from "@/components/garden/GardenOverlay";
import VideoCallRoom from "@/components/call/VideoCallRoom";

export type Scene = "landing" | "transitioning" | "garden" | "call";

export default function MiAmorApp({
  initialScene = "landing",
  initialModalOpen = false,
  initialRoomId,
}: {
  initialScene?: Scene;
  initialModalOpen?: boolean;
  initialRoomId?: string;
}) {
  const [scene, setScene] = useState<Scene>(initialScene);
  const [isBloomComplete, setIsBloomComplete] = useState<boolean>(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Landing -> Garden transition
  const handleBegin = useCallback(async () => {
    setScene("transitioning");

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
      duration: 1.2,
      ease: "power2.inOut",
    }).to(overlay, {
      opacity: 0,
      duration: 1.5,
      ease: "power2.inOut",
      delay: 0.3,
    });
  }, []);

  // Garden -> Video Call transition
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

  // Video Call -> Return to Garden transition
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
      {/* ── 1. Landing ────────────────────────────────────────────── */}
      {(scene === "landing" || scene === "transitioning") && (
        <LandingPage onBegin={handleBegin} />
      )}

      {/* ── 2. Flower Garden & Post-Bloom Transition ───────────────── */}
      {(scene === "garden" || scene === "transitioning") && (
        <>
          <FlowerGarden
            onBloomComplete={handleBloomComplete}
            initialTime={isBloomComplete ? 15.0 : 0}
          />
          {scene === "garden" && (
            <GardenOverlay
              isBloomComplete={isBloomComplete}
              onEnterCall={handleEnterCall}
              onSkip={handleBloomComplete}
            />
          )}
        </>
      )}

      {/* ── 3. Video Call Experience ──────────────────────────────── */}
      {scene === "call" && (
        <VideoCallRoom
          onReturnToGarden={handleReturnToGarden}
          initialModalOpen={initialModalOpen}
          initialRoomId={initialRoomId}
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
