"use client";

import { useState, useRef, useCallback } from "react";
import Fireflies from "@/components/ui/Fireflies";

interface LandingPageProps {
  onBegin: () => void;
}

/**
 * Full-screen landing page with title, tagline, and a "Begin" button.
 * Visually balanced across desktop and mobile screens with intentional optical centering.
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
    <section className="landing-bg relative flex min-h-[100dvh] w-full flex-col items-center justify-center overflow-hidden select-none pb-12 sm:pb-16">
      {/* Ambient particles */}
      <Fireflies count={35} />

      {/* ─── Centered Content Container ───────────────────────────── */}
      <div
        ref={contentRef}
        className="relative z-10 flex flex-col items-center text-center px-6 transition-all"
      >
        {/* Title & Tagline Group */}
        <div className="flex flex-col items-center gap-3 sm:gap-4">
          <h1 className="glow-text text-5xl font-light tracking-widest text-[var(--text-primary)] sm:text-7xl md:text-8xl select-none mr-[-0.1em] pl-[0.1em]">
            mi amor
          </h1>

          <p className="max-w-md text-base sm:text-lg font-light tracking-wide text-[var(--text-secondary)] opacity-75">
            a little world made for us
          </p>
        </div>

        {/* Delicate Golden Divider Accent with Symmetrical Spacing */}
        <div className="my-7 sm:my-8 flex items-center justify-center" aria-hidden="true">
          <span className="block h-1.5 w-1.5 rounded-full bg-[var(--accent-gold)] shadow-[0_0_8px_var(--accent-gold)] opacity-60" />
        </div>

        {/* Begin Button */}
        <button
          onClick={handleBegin}
          disabled={isTransitioning}
          className="btn-begin cursor-pointer rounded-full px-10 py-3 sm:px-14 sm:py-3.5 text-sm sm:text-base font-light uppercase tracking-[0.25em] transition-all disabled:pointer-events-none active:scale-95 shadow-[0_0_20px_rgba(232,67,147,0.18)] hover:shadow-[0_0_35px_rgba(253,203,110,0.4)]"
        >
          <span className="inline-block tracking-[0.25em] mr-[-0.25em]">
            Begin
          </span>
        </button>
      </div>

      {/* ─── Bottom atmospheric vignette fade ──────────────────────── */}
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-32 bg-gradient-to-t from-[var(--bg-deep)] to-transparent" />
    </section>
  );
}
