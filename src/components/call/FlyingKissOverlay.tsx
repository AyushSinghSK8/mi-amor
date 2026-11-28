"use client";

import React, { useEffect, useState, useRef, memo } from "react";
import { CallLayout } from "./types";

export interface ActiveKiss {
  id: string;
  sender: "local" | "remote";
  senderName?: string;
  startTime: number;
  direction: "local-to-remote" | "remote-to-local";
  /** Projected normalized [0, 1] mouth origin within the call arena */
  originArena?: { x: number; y: number };
  /** Projected normalized [0, 1] arrival target within the call arena */
  targetArena?: { x: number; y: number };
}

interface FlyingKissOverlayProps {
  kisses: ActiveKiss[];
  onKissComplete: (id: string) => void;
  layout?: CallLayout;
}

interface ParticleSpec {
  id: number;
  glyph: string;
  color: string;
  size: number;
  delayMs: number;
  offsetAngle: number;
  driftX: number;
  driftY: number;
}

// Pre-defined deterministic particle trail configuration (Zero Per-Frame Allocations)
const PARTICLES_CONFIG: ParticleSpec[] = [
  { id: 1, glyph: "♥", color: "#e84393", size: 14, delayMs: 80, offsetAngle: -25, driftX: -16, driftY: 22 },
  { id: 2, glyph: "✨", color: "#fdcb6e", size: 12, delayMs: 160, offsetAngle: 30, driftX: 18, driftY: -14 },
  { id: 3, glyph: "♥", color: "#fd79a8", size: 10, delayMs: 240, offsetAngle: -45, driftX: -24, driftY: -10 },
  { id: 4, glyph: "🌸", color: "#fab1a0", size: 13, delayMs: 320, offsetAngle: 15, driftX: 20, driftY: 18 },
  { id: 5, glyph: "✨", color: "#ffeaa7", size: 11, delayMs: 400, offsetAngle: -10, driftX: -12, driftY: -22 },
  { id: 6, glyph: "♥", color: "#e84393", size: 16, delayMs: 480, offsetAngle: 35, driftX: 26, driftY: -8 },
  { id: 7, glyph: "✨", color: "#e0c3fc", size: 12, delayMs: 560, offsetAngle: -30, driftX: -18, driftY: 14 },
];

function buildKissTrajectoryVars(
  kiss: ActiveKiss,
  layout: CallLayout,
): React.CSSProperties {
  const isDesktop = layout === "desktop";

  // Default endpoints preserve original choreography when mouth origin isn't provided
  const defaultStart = isDesktop
    ? kiss.direction === "local-to-remote"
      ? { x: 0.25, y: 0.6 }
      : { x: 0.75, y: 0.6 }
    : kiss.direction === "local-to-remote"
      ? { x: 0.84, y: 0.16 }
      : { x: 0.5, y: 0.75 };

  const defaultEnd = isDesktop
    ? kiss.direction === "local-to-remote"
      ? { x: 0.75, y: 0.5 }
      : { x: 0.25, y: 0.5 }
    : kiss.direction === "local-to-remote"
      ? { x: 0.5, y: 0.48 }
      : { x: 0.5, y: 0.18 };

  const sx = (kiss.originArena?.x ?? defaultStart.x) * 100;
  const sy = (kiss.originArena?.y ?? defaultStart.y) * 100;
  const ex = (kiss.targetArena?.x ?? defaultEnd.x) * 100;
  const ey = (kiss.targetArena?.y ?? defaultEnd.y) * 100;

  // Parabolic arc loft above the higher of start/end
  const arcLift = isDesktop ? 22 : 16;
  const mx = (sx + ex) * 0.5;
  const my = Math.max(8, Math.min(sy, ey) - arcLift);

  // Quadratic Bezier intermediate waypoints (t=0.20, t=0.50, t=0.82)
  const evalQuad = (t: number, p0: number, p1: number, p2: number) =>
    (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * p1 + t * t * p2;

  const q1x = evalQuad(0.2, sx, mx, ex);
  const q1y = evalQuad(0.2, sy, my, ey);
  const q2x = evalQuad(0.5, sx, mx, ex);
  const q2y = evalQuad(0.5, sy, my, ey);
  const q3x = evalQuad(0.82, sx, mx, ex);
  const q3y = evalQuad(0.82, sy, my, ey);

  return {
    "--kiss-start-x": `${sx.toFixed(2)}cqw`,
    "--kiss-start-y": `${sy.toFixed(2)}cqh`,
    "--kiss-q1-x": `${q1x.toFixed(2)}cqw`,
    "--kiss-q1-y": `${q1y.toFixed(2)}cqh`,
    "--kiss-mid-x": `${q2x.toFixed(2)}cqw`,
    "--kiss-mid-y": `${q2y.toFixed(2)}cqh`,
    "--kiss-q3-x": `${q3x.toFixed(2)}cqw`,
    "--kiss-q3-y": `${q3y.toFixed(2)}cqh`,
    "--kiss-end-x": `${ex.toFixed(2)}cqw`,
    "--kiss-end-y": `${ey.toFixed(2)}cqh`,
  } as React.CSSProperties;
}

function FlyingKissOverlayComponent({
  kisses,
  onKissComplete,
  layout = "desktop",
}: FlyingKissOverlayProps) {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const onKissCompleteRef = useRef(onKissComplete);

  useEffect(() => {
    onKissCompleteRef.current = onKissComplete;
  }, [onKissComplete]);

  // Listen to reduced-motion preference changes
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");

    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Cleanup completed kisses after lifespan
  useEffect(() => {
    if (kisses.length === 0) return;

    const timers = kisses.map((kiss) => {
      const elapsed = Date.now() - kiss.startTime;
      const duration = prefersReducedMotion ? 1400 : 2200;
      const remaining = Math.max(50, duration - elapsed);

      return setTimeout(() => {
        onKissCompleteRef.current(kiss.id);
      }, remaining);
    });

    return () => {
      timers.forEach((t) => clearTimeout(t));
    };
  }, [kisses, prefersReducedMotion]);

  if (kisses.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-0 z-30 overflow-hidden select-none [container-type:size]"
    >
      <span className="sr-only">Flying kiss animation</span>
      <style>{`
        @keyframes flyingKissArcL2R {
          0% {
            transform: translate3d(var(--kiss-start-x, 25cqw), var(--kiss-start-y, 60cqh), 0) scale(0.6);
            opacity: 0;
          }
          18% {
            transform: translate3d(var(--kiss-q1-x, 34cqw), var(--kiss-q1-y, 40cqh), 0) scale(1.2);
            opacity: 1;
          }
          50% {
            transform: translate3d(var(--kiss-mid-x, 50cqw), var(--kiss-mid-y, 26cqh), 0) scale(1.05);
            opacity: 0.95;
          }
          82% {
            transform: translate3d(var(--kiss-q3-x, 68cqw), var(--kiss-q3-y, 40cqh), 0) scale(1.15);
            opacity: 0.95;
          }
          100% {
            transform: translate3d(var(--kiss-end-x, 75cqw), var(--kiss-end-y, 50cqh), 0) scale(1.4);
            opacity: 0;
          }
        }

        @keyframes flyingKissArcR2L {
          0% {
            transform: translate3d(var(--kiss-start-x, 75cqw), var(--kiss-start-y, 60cqh), 0) scale(0.6);
            opacity: 0;
          }
          18% {
            transform: translate3d(var(--kiss-q1-x, 66cqw), var(--kiss-q1-y, 40cqh), 0) scale(1.2);
            opacity: 1;
          }
          50% {
            transform: translate3d(var(--kiss-mid-x, 50cqw), var(--kiss-mid-y, 26cqh), 0) scale(1.05);
            opacity: 0.95;
          }
          82% {
            transform: translate3d(var(--kiss-q3-x, 32cqw), var(--kiss-q3-y, 40cqh), 0) scale(1.15);
            opacity: 0.95;
          }
          100% {
            transform: translate3d(var(--kiss-end-x, 25cqw), var(--kiss-end-y, 50cqh), 0) scale(1.4);
            opacity: 0;
          }
        }

        @keyframes flyingKissFloatMobile {
          0% {
            transform: translate3d(var(--kiss-start-x, 50cqw), var(--kiss-start-y, 75cqh), 0) scale(0.5);
            opacity: 0;
          }
          20% {
            transform: translate3d(var(--kiss-q1-x, 48cqw), var(--kiss-q1-y, 55cqh), 0) scale(1.25);
            opacity: 1;
          }
          60% {
            transform: translate3d(var(--kiss-mid-x, 52cqw), var(--kiss-mid-y, 32cqh), 0) scale(1.1);
            opacity: 0.9;
          }
          100% {
            transform: translate3d(var(--kiss-end-x, 50cqw), var(--kiss-end-y, 18cqh), 0) scale(1.4);
            opacity: 0;
          }
        }

        @keyframes flyingKissReducedMotion {
          0% {
            transform: translate3d(var(--kiss-start-x, 50cqw), var(--kiss-start-y, 48cqh), 0) scale(0.9);
            opacity: 0;
          }
          30% {
            transform: translate3d(var(--kiss-start-x, 50cqw), var(--kiss-start-y, 48cqh), 0) scale(1.1);
            opacity: 1;
          }
          70% {
            transform: translate3d(var(--kiss-start-x, 50cqw), var(--kiss-start-y, 48cqh), 0) scale(1.05);
            opacity: 0.9;
          }
          100% {
            transform: translate3d(var(--kiss-start-x, 50cqw), var(--kiss-start-y, 48cqh), 0) scale(1.0);
            opacity: 0;
          }
        }

        @keyframes particleTrailDrift {
          0% {
            transform: translate3d(0, 0, 0) scale(0.4);
            opacity: 0;
          }
          25% {
            opacity: 0.85;
          }
          75% {
            opacity: 0.7;
          }
          100% {
            transform: translate3d(var(--p-dx), var(--p-dy), 0) scale(1.1);
            opacity: 0;
          }
        }
      `}</style>

      {kisses.map((kiss) => {
        const isDesktop = layout === "desktop";
        const animName = prefersReducedMotion
          ? "flyingKissReducedMotion 1.2s ease-in-out forwards"
          : isDesktop
            ? kiss.direction === "local-to-remote"
              ? "flyingKissArcL2R 2.1s cubic-bezier(0.22, 1, 0.36, 1) forwards"
              : "flyingKissArcR2L 2.1s cubic-bezier(0.22, 1, 0.36, 1) forwards"
            : "flyingKissFloatMobile 2.1s cubic-bezier(0.22, 1, 0.36, 1) forwards";
        const trajectoryVars = buildKissTrajectoryVars(kiss, layout);

        return (
          <div
            key={kiss.id}
            className="absolute top-0 left-0 will-change-transform"
            style={{
              ...trajectoryVars,
              animation: animName,
            }}
          >
            {/* ── Main Romantic Kiss Emblem ── */}
            <div className="relative -translate-x-1/2 -translate-y-1/2 flex items-center justify-center">
              <span
                className="inline-block text-3xl sm:text-4xl filter drop-shadow-[0_0_16px_rgba(232,67,147,0.85)] drop-shadow-[0_0_8px_rgba(253,203,110,0.9)] select-none"
                style={{
                  textShadow: "0 0 12px rgba(253, 203, 110, 0.7), 0 0 24px rgba(232, 67, 147, 0.9)",
                }}
              >
                💋
              </span>

              {/* ── Floating Affection Micro-Particles (Trailing Hearts & Stardust) ── */}
              {!prefersReducedMotion &&
                PARTICLES_CONFIG.map((p) => (
                  <span
                    key={p.id}
                    className="absolute pointer-events-none select-none"
                    style={
                      {
                        "--p-dx": `${p.driftX}px`,
                        "--p-dy": `${p.driftY}px`,
                        color: p.color,
                        fontSize: `${p.size}px`,
                        animation: `particleTrailDrift 1.5s ease-out infinite`,
                        animationDelay: `${p.delayMs}ms`,
                        filter: `drop-shadow(0 0 6px ${p.color})`,
                        transform: `rotate(${p.offsetAngle}deg)`,
                      } as React.CSSProperties
                    }
                  >
                    {p.glyph}
                  </span>
                ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export const FlyingKissOverlay = memo(FlyingKissOverlayComponent);
export default FlyingKissOverlay;
