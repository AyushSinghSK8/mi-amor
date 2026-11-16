"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import FlowerPreviewCanvas from "./FlowerPreviewCanvas";
import {
  FlowerType,
  FLOWER_ORDER,
  FLOWER_DEFINITIONS,
} from "../garden/flowers/types";
import Fireflies from "../ui/Fireflies";

interface FlowerSelectionProps {
  onSelect: (flower: FlowerType) => void;
  initialFlower?: FlowerType;
}

export default function FlowerSelection({
  onSelect,
  initialFlower = "lily",
}: FlowerSelectionProps) {
  const [currentIndex, setCurrentIndex] = useState(() => {
    const idx = FLOWER_ORDER.indexOf(initialFlower);
    return idx >= 0 ? idx : 0;
  });
  const [isConfirming, setIsConfirming] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const lastSwitchTimeRef = useRef<number>(0);

  const activeFlowerType = FLOWER_ORDER[currentIndex];
  const flowerInfo = FLOWER_DEFINITIONS[activeFlowerType];

  const handlePrev = useCallback(() => {
    const now = performance.now();
    if (isConfirming || now - lastSwitchTimeRef.current < 380) return;
    lastSwitchTimeRef.current = now;
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : FLOWER_ORDER.length - 1));
  }, [isConfirming]);

  const handleNext = useCallback(() => {
    const now = performance.now();
    if (isConfirming || now - lastSwitchTimeRef.current < 380) return;
    lastSwitchTimeRef.current = now;
    setCurrentIndex((prev) => (prev < FLOWER_ORDER.length - 1 ? prev + 1 : 0));
  }, [isConfirming]);

  const handleConfirm = useCallback(() => {
    if (isConfirming) return;
    setIsConfirming(true);
    onSelect(activeFlowerType);
  }, [activeFlowerType, isConfirming, onSelect]);

  // Keyboard navigation (Arrow keys + Enter)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        handlePrev();
      } else if (e.key === "ArrowRight") {
        handleNext();
      } else if (e.key === "Enter" && !isConfirming) {
        handleConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handlePrev, handleNext, handleConfirm, isConfirming]);

  return (
    <main
      ref={containerRef}
      className="relative flex h-[100dvh] max-h-[100dvh] w-full flex-col items-center justify-between overflow-hidden select-none px-4 py-3 sm:py-5"
      style={{
        background: `radial-gradient(ellipse 70% 55% at 50% 45%, ${flowerInfo.primaryColor}14 0%, transparent 70%), linear-gradient(180deg, #0a0612 0%, #04020a 50%, #0d0617 100%)`,
      }}
    >
      {/* Background ambient fireflies */}
      <Fireflies count={28} />

      {/* ─── 1. Header Section ─────────────────────────────────────── */}
      <header className="relative z-10 flex flex-col items-center text-center mt-1 sm:mt-2 max-w-xl">
        <span className="text-[10px] sm:text-xs uppercase tracking-[0.28em] text-[var(--accent-gold)] opacity-85 mb-1 sm:mb-1.5">
          A Moment of Choice
        </span>
        <h1 className="glow-text text-xl sm:text-3xl md:text-4xl font-light tracking-wide text-[var(--text-primary)]">
          What&apos;s your favourite flower?
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-[var(--text-secondary)] opacity-70 tracking-wide max-w-md">
          Choose the bloom that will guide our journey together.
        </p>
      </header>

      {/* ─── 2. 3D Flower Showcase with Navigation Arrows ───────────── */}
      <div className="relative z-10 flex flex-1 w-full max-w-4xl items-center justify-center my-1 sm:my-2 min-h-0">
        {/* Previous Button (Desktop) */}
        <button
          onClick={handlePrev}
          disabled={isConfirming}
          aria-label="Previous flower"
          className="hidden sm:flex items-center justify-center w-11 h-11 rounded-full border border-[rgba(253,203,110,0.25)] bg-[rgba(10,6,18,0.55)] text-[var(--text-primary)] backdrop-blur-md transition-all hover:scale-110 hover:border-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.15)] hover:shadow-[0_0_20px_rgba(253,203,110,0.3)] active:scale-95 cursor-pointer z-20"
        >
          <svg className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24" strokeWidth="1.75">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
          </svg>
        </button>

        {/* Central 3D Interactive Preview Container */}
        <div className="relative flex items-center justify-center w-full max-w-[320px] h-[240px] sm:max-w-[380px] sm:h-[280px] md:max-w-[430px] md:h-[300px] max-h-[42vh] mx-auto">
          {/* Subtle celestial aura ring */}
          <div
            className="absolute inset-0 m-auto rounded-full pointer-events-none transition-all duration-700"
            style={{
              width: "72%",
              height: "72%",
              background: `radial-gradient(circle, ${flowerInfo.primaryColor}22 0%, transparent 70%)`,
              border: `1px solid ${flowerInfo.primaryColor}25`,
              boxShadow: `0 0 35px ${flowerInfo.primaryColor}18`,
            }}
          />

          {/* Actual 3D Flower Model Canvas */}
          <FlowerPreviewCanvas
            flowerType={activeFlowerType}
            onFlickNext={handleNext}
            onFlickPrev={handlePrev}
            className="relative z-10 w-full h-full"
          />

          {/* Mobile Swipe Cue Hint */}
          <span className="sm:hidden absolute bottom-[-16px] text-[10px] text-[var(--text-secondary)] opacity-40 tracking-wider pointer-events-none">
            flick to browse · drag to inspect
          </span>
        </div>

        {/* Next Button (Desktop) */}
        <button
          onClick={handleNext}
          disabled={isConfirming}
          aria-label="Next flower"
          className="hidden sm:flex items-center justify-center w-11 h-11 rounded-full border border-[rgba(253,203,110,0.25)] bg-[rgba(10,6,18,0.55)] text-[var(--text-primary)] backdrop-blur-md transition-all hover:scale-110 hover:border-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.15)] hover:shadow-[0_0_20px_rgba(253,203,110,0.3)] active:scale-95 cursor-pointer z-20"
        >
          <svg className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24" strokeWidth="1.75">
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
          </svg>
        </button>
      </div>

      {/* ─── 3. Flower Details & Confirmation Footer ─────────────────── */}
      <footer className="relative z-10 flex flex-col items-center text-center w-full max-w-lg mb-1 sm:mb-2">
        {/* Flower Title & Tagline */}
        <div className="flex flex-col items-center min-h-[64px] sm:min-h-[72px] justify-center transition-all duration-300">
          <div className="flex items-center gap-2">
            <h2 className="text-xl sm:text-2xl md:text-3xl font-light text-[var(--text-primary)] tracking-wide">
              {flowerInfo.name}
            </h2>
          </div>
          <span className="text-xs sm:text-sm italic text-[var(--accent-gold)] opacity-80 mt-0.5">
            {flowerInfo.botanicalName}
          </span>
          <p className="mt-1 text-xs sm:text-[13px] text-[var(--text-secondary)] opacity-75 max-w-sm sm:max-w-md line-clamp-2 px-2">
            {flowerInfo.description}
          </p>
        </div>

        {/* Pagination Dots */}
        <div className="flex items-center gap-2.5 my-2.5 sm:my-3" aria-label="Flower selection dots">
          {FLOWER_ORDER.map((type, idx) => {
            const isActive = idx === currentIndex;
            return (
              <button
                key={type}
                onClick={() => !isConfirming && setCurrentIndex(idx)}
                aria-label={`Select ${FLOWER_DEFINITIONS[type].name}`}
                className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                  isActive
                    ? "w-7 bg-[var(--accent-gold)] shadow-[0_0_12px_var(--accent-gold)]"
                    : "w-2 bg-white/20 hover:bg-white/40"
                }`}
              />
            );
          })}
        </div>

        {/* Confirmation Button */}
        <button
          onClick={handleConfirm}
          disabled={isConfirming}
          className="btn-begin cursor-pointer rounded-full px-8 py-2.5 sm:px-11 sm:py-3 text-xs sm:text-sm font-light uppercase tracking-[0.22em] transition-all disabled:pointer-events-none active:scale-95 shadow-[0_0_20px_rgba(232,67,147,0.2)] hover:shadow-[0_0_35px_rgba(253,203,110,0.45)]"
        >
          <span className="inline-block tracking-[0.22em] mr-[-0.22em]">
            {isConfirming ? "Entering Garden..." : "Step Into Our Garden"}
          </span>
        </button>
      </footer>
    </main>
  );
}
