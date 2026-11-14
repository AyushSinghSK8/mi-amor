"use client";

import { useMemo } from "react";

interface Particle {
  id: number;
  left: string;
  top: string;
  size: string;
  color: string;
  dx: string;
  dy: string;
  duration: string;
  delay: string;
}

// Deterministic pseudo-random helper for pure rendering without hydration drift
function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

/**
 * Ambient floating light particles that drift across the screen.
 * Purely decorative – no interactivity.
 */
export default function Fireflies({ count = 30 }: { count?: number }) {
  const particles: Particle[] = useMemo(() => {
    const colors = ["#ffeaa7", "#fd79a8", "#a29bfe", "#fdcb6e"];
    return Array.from({ length: count }, (_, i) => {
      const r1 = pseudoRandom(i * 7 + 1);
      const r2 = pseudoRandom(i * 7 + 2);
      const r3 = pseudoRandom(i * 7 + 3);
      const r4 = pseudoRandom(i * 7 + 4);
      const r5 = pseudoRandom(i * 7 + 5);
      const r6 = pseudoRandom(i * 7 + 6);

      const size = (2 + r1 * 3).toFixed(1);
      const color = colors[Math.floor(r2 * colors.length)];
      return {
        id: i,
        left: `${(r3 * 100).toFixed(1)}%`,
        top: `${(r4 * 100).toFixed(1)}%`,
        size: `${size}px`,
        color,
        dx: `${((r5 - 0.5) * 80).toFixed(1)}px`,
        dy: `${((r6 - 0.5) * 80).toFixed(1)}px`,
        duration: `${(5 + r1 * 8).toFixed(1)}s`,
        delay: `${(r2 * 6).toFixed(1)}s`,
      };
    });
  }, [count]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {particles.map((p) => (
        <div
          key={p.id}
          className="firefly"
          style={
            {
              left: p.left,
              top: p.top,
              "--size": p.size,
              "--glow-color": p.color,
              "--dx": p.dx,
              "--dy": p.dy,
              "--duration": p.duration,
              "--delay": p.delay,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
