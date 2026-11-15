"use client";

import { useEffect, useRef } from "react";

interface ArchitectureModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ArchitectureModal({
  isOpen,
  onClose,
}: ArchitectureModalProps) {
  const modalContentRef = useRef<HTMLDivElement>(null);

  // Close on Escape key press
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 md:p-8 bg-[rgba(4,2,10,0.85)] backdrop-blur-md animate-fade-in select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="architecture-modal-title"
    >
      <div
        ref={modalContentRef}
        style={{ width: "min(94vw, 840px)", maxHeight: "min(88dvh, 760px)" }}
        className="relative flex flex-col rounded-3xl border border-[rgba(253,203,110,0.28)] bg-[rgba(14,8,24,0.98)] shadow-[0_24px_80px_rgba(0,0,0,0.95),0_0_50px_rgba(232,67,147,0.15)] overflow-hidden text-[var(--text-secondary)] box-border"
      >
        {/* ── Fixed Header ────────────────────────────────────────────── */}
        <header className="flex items-start justify-between px-6 py-4.5 sm:px-8 sm:py-5 border-b border-[rgba(253,203,110,0.2)] bg-[rgba(20,12,34,0.98)] shrink-0 gap-4 min-w-0">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[var(--accent-gold)] shadow-[0_0_8px_var(--accent-gold)] animate-pulse" />
              <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.25em] text-[var(--accent-gold)] font-medium truncate">
                mi amor · Architecture & Gestures
              </p>
            </div>
            <h2
              id="architecture-modal-title"
              className="text-base sm:text-xl font-normal tracking-wide text-[var(--text-primary)] leading-snug break-words"
            >
              Upcoming Video & Hand Tracking Features
            </h2>
          </div>

          <button
            onClick={onClose}
            aria-label="Close architecture modal"
            className="shrink-0 flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] hover:bg-[rgba(255,255,255,0.18)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[rgba(255,255,255,0.12)] transition-all cursor-pointer text-sm"
          >
            ✕
          </button>
        </header>

        {/* ── Scrollable Body ─────────────────────────────────────────── */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-8 sm:py-6 space-y-3.5 sm:space-y-4 min-w-0 text-left custom-modal-scroll">
          {/* Feature 1: MediaPipe Hand Tracking */}
          <section className="flex items-start gap-3.5 sm:gap-4 p-4 sm:p-4.5 rounded-2xl border border-[rgba(232,67,147,0.3)] bg-gradient-to-br from-[rgba(232,67,147,0.1)] to-[rgba(232,67,147,0.02)] min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[rgba(232,67,147,0.25)] text-[var(--accent-rose)] font-semibold text-xs border border-[rgba(232,67,147,0.45)] shadow-[0_0_12px_rgba(232,67,147,0.25)]">
              1
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-medium text-[var(--text-primary)]">
                  MediaPipe 3D Hand Tracking
                </h3>
                <span className="text-[9px] sm:text-[10px] uppercase tracking-wider text-[var(--accent-rose)] bg-[rgba(232,67,147,0.15)] border border-[rgba(232,67,147,0.3)] px-2.5 py-0.5 rounded-full shrink-0">
                  30 FPS
                </span>
              </div>
              <p className="text-xs sm:text-[13px] text-[rgba(223,230,233,0.88)] leading-relaxed font-light">
                Each participant’s open hands will anchor a glowing 3D particle flower, moving organically with wrist and palm kinematics directly over the camera feed.
              </p>
            </div>
          </section>

          {/* Feature 2: Fist Gesture Flower Morphing */}
          <section className="flex items-start gap-3.5 sm:gap-4 p-4 sm:p-4.5 rounded-2xl border border-[rgba(253,203,110,0.3)] bg-gradient-to-br from-[rgba(253,203,110,0.1)] to-[rgba(253,203,110,0.02)] min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[rgba(253,203,110,0.25)] text-[var(--accent-gold)] font-semibold text-xs border border-[rgba(253,203,110,0.45)] shadow-[0_0_12px_rgba(253,203,110,0.25)]">
              2
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-medium text-[var(--text-primary)]">
                  Fist Gesture Flower Morphing
                </h3>
                <span className="text-[9px] sm:text-[10px] uppercase tracking-wider text-[var(--accent-gold)] bg-[rgba(253,203,110,0.15)] border border-[rgba(253,203,110,0.3)] px-2.5 py-0.5 rounded-full shrink-0">
                  Debounced
                </span>
              </div>
              <p className="text-xs sm:text-[13px] text-[rgba(223,230,233,0.88)] leading-relaxed font-light">
                Closing a hand into a fist triggers debounced gesture detection (400ms hold) to cycle varieties—morphing smoothly into lilies, roses, orchids, or lotuses upon re-opening.
              </p>
            </div>
          </section>

          {/* Feature 3: Real-Time Peering & Shared Bouquet */}
          <section className="flex items-start gap-3.5 sm:gap-4 p-4 sm:p-4.5 rounded-2xl border border-[rgba(162,155,254,0.3)] bg-gradient-to-br from-[rgba(162,155,254,0.1)] to-[rgba(162,155,254,0.02)] min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[rgba(162,155,254,0.25)] text-[#a29bfe] font-semibold text-xs border border-[rgba(162,155,254,0.45)] shadow-[0_0_12px_rgba(162,155,254,0.25)]">
              3
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-medium text-[var(--text-primary)]">
                  Real-Time 2-Person Peering & Shared Bouquet
                </h3>
                <span className="text-[9px] sm:text-[10px] uppercase tracking-wider text-[#a29bfe] bg-[rgba(162,155,254,0.15)] border border-[rgba(162,155,254,0.3)] px-2.5 py-0.5 rounded-full shrink-0">
                  Shared
                </span>
              </div>
              <p className="text-xs sm:text-[13px] text-[rgba(223,230,233,0.88)] leading-relaxed font-light">
                Two participants can pluck hand-anchored flowers with a pinch gesture and assemble a shared anniversary bouquet together in the central canvas.
              </p>
            </div>
          </section>

          {/* Feature 4: LiveKit Real-Time Cloud Infrastructure */}
          <section className="flex items-start gap-3.5 sm:gap-4 p-4 sm:p-4.5 rounded-2xl border border-[rgba(0,184,148,0.3)] bg-gradient-to-br from-[rgba(0,184,148,0.1)] to-[rgba(0,184,148,0.02)] min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[rgba(0,184,148,0.25)] text-[#00b894] font-semibold text-xs border border-[rgba(0,184,148,0.45)] shadow-[0_0_12px_rgba(0,184,148,0.25)]">
              4
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-medium text-[var(--text-primary)]">
                  LiveKit Real-Time Cloud Infrastructure
                </h3>
                <span className="text-[9px] sm:text-[10px] uppercase tracking-wider text-[#00b894] bg-[rgba(0,184,148,0.15)] border border-[rgba(0,184,148,0.3)] px-2.5 py-0.5 rounded-full shrink-0">
                  WebRTC
                </span>
              </div>
              <p className="text-xs sm:text-[13px] text-[rgba(223,230,233,0.88)] leading-relaxed font-light">
                High-performance WebRTC selective forwarding unit (SFU) delivers sub-200ms audio/video sync across laptop and mobile devices with adaptive stream bitrate switching.
              </p>
            </div>
          </section>

          {/* Privacy & Permissions Card */}
          <aside className="flex items-start gap-3.5 sm:gap-4 p-4 sm:p-4.5 rounded-2xl border border-[rgba(253,203,110,0.3)] bg-[rgba(253,203,110,0.07)] text-xs sm:text-[13px] text-[rgba(223,230,233,0.88)] leading-relaxed min-w-0">
            <span className="text-base shrink-0">🔒</span>
            <div className="min-w-0 flex-1">
              <strong className="text-[var(--text-primary)] font-medium">Privacy & Boundary Guarantee:</strong>{" "}
              Webcam and microphone access are strictly confined to this private call room and are never requested during the opening landing page or flower garden experience.
            </div>
          </aside>
        </div>

        {/* ── Fixed Footer ────────────────────────────────────────────── */}
        <footer className="flex items-center justify-between px-6 py-4 sm:px-8 sm:py-4.5 border-t border-[rgba(253,203,110,0.2)] bg-[rgba(12,6,20,0.98)] shrink-0 min-h-[62px] min-w-0 gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs text-[var(--accent-rose)] opacity-80 shrink-0">❦</span>
            <span className="text-[10px] sm:text-[11px] tracking-widest text-[var(--text-muted)] uppercase font-light truncate">
              A little world made for us
            </span>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 rounded-full bg-gradient-to-r from-[rgba(232,67,147,0.35)] via-[rgba(253,203,110,0.4)] to-[rgba(232,67,147,0.35)] hover:from-[rgba(232,67,147,0.55)] hover:to-[rgba(253,203,110,0.55)] px-7 py-2.5 text-xs sm:text-sm font-medium tracking-wider uppercase text-[var(--text-primary)] border border-[rgba(253,203,110,0.45)] shadow-[0_0_20px_rgba(232,67,147,0.2)] hover:shadow-[0_0_30px_rgba(253,203,110,0.35)] transition-all cursor-pointer active:scale-95"
          >
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}
