"use client";

import { useState, useRef, useCallback } from "react";
import Fireflies from "@/components/ui/Fireflies";

interface LandingPageProps {
  onBegin: () => void;
}

/**
 * Full-screen landing page with title, tagline, and a "Begin" button.
 * The whole screen is the visual — no nav, no footer.
 */
export default function LandingPage({ onBegin }: LandingPageProps) {
  const [isTransitioning, setIsTransitioning] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const handleBegin = useCallback(async () => {
    if (isTransitioning) return;
    setIsTransitioning(true);

    if (contentRef.current) {
      try {
        const { gsap } = await import("gsap");
        gsap.to(contentRef.current, {
          opacity: 0,
          y: -10,
          duration: 0.38,
          ease: "power2.out",
        });
      } catch {
        // Fallback if GSAP is unavailable
        if (contentRef.current) contentRef.current.style.opacity = "0";
      }
    }

    onBegin();
  }, [isTransitioning, onBegin]);

  return (
    <section className="landing-bg relative flex min-h-screen flex-col items-center justify-center overflow-hidden">
      {/* Ambient particles */}
      <Fireflies count={35} />

      {/* ─── Content ──────────────────────────────────────────────── */}
      <div
        ref={contentRef}
        className="relative z-10 flex flex-col items-center gap-8 px-6 text-center transition-all"
      >
        {/* Title */}
        <h1 className="glow-text text-5xl font-light tracking-widest text-[var(--text-primary)] sm:text-7xl md:text-8xl select-none">
          mi amor
        </h1>

        {/* Tagline */}
        <p className="max-w-md text-base font-light tracking-wide text-[var(--text-secondary)] opacity-70 sm:text-lg">
          a little world made for us
        </p>

        {/* Divider dot */}
        <span className="block h-1 w-1 rounded-full bg-[var(--accent-gold)] opacity-50" />

        {/* Begin button */}
        <button
          onClick={handleBegin}
          disabled={isTransitioning}
          className="btn-begin mt-4 cursor-pointer rounded-full px-10 py-3 text-sm uppercase tracking-[0.25em] transition-all sm:px-14 sm:py-4 sm:text-base disabled:pointer-events-none"
        >
          Begin
        </button>
      </div>

      {/* ─── Bottom fade ──────────────────────────────────────────── */}
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-32 bg-gradient-to-t from-[var(--bg-deep)] to-transparent" />
    </section>
  );
}
