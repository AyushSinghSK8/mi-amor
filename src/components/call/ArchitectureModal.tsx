"use client";

interface ArchitectureModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ArchitectureModal({
  isOpen,
  onClose,
}: ArchitectureModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,2,10,0.85)] backdrop-blur-md animate-fade-in select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="architecture-modal-title"
    >
      <div
        style={{ width: "92%", maxWidth: "560px", maxHeight: "85vh" }}
        className="relative flex flex-col rounded-3xl border border-[rgba(253,203,110,0.3)] bg-[rgba(16,10,26,0.98)] shadow-[0_20px_60px_rgba(0,0,0,0.95)] overflow-hidden text-[var(--text-secondary)] box-border"
      >
        {/* ── Fixed Header ────────────────────────────────────────────── */}
        <div className="flex items-start justify-between px-5 py-4 sm:px-6 sm:py-5 border-b border-[rgba(253,203,110,0.15)] bg-[rgba(22,14,36,0.8)] shrink-0 gap-3 min-w-0">
          <div className="space-y-1 min-w-0 flex-1">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.25em] text-[var(--accent-gold)] font-medium">
              mi amor · Phase 2 Architecture
            </p>
            <h2
              id="architecture-modal-title"
              className="text-base sm:text-xl font-light tracking-wide text-[var(--text-primary)] leading-snug break-words"
            >
              Upcoming Video & Hand Tracking Features
            </h2>
          </div>

          <button
            onClick={onClose}
            aria-label="Close architecture modal"
            className="shrink-0 flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] hover:bg-[rgba(255,255,255,0.18)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[rgba(255,255,255,0.12)] transition-colors text-base cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* ── Scrollable Body ─────────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 sm:px-6 sm:py-5 space-y-3 min-w-0">
          {/* Feature 1 */}
          <div className="flex items-start gap-3 p-3 sm:p-3.5 rounded-2xl border border-[rgba(232,67,147,0.2)] bg-[rgba(232,67,147,0.04)] min-w-0">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[rgba(232,67,147,0.25)] text-[var(--accent-rose)] font-semibold text-xs border border-[rgba(232,67,147,0.4)] shadow-[0_0_12px_rgba(232,67,147,0.25)]">
              1
            </span>
            <div className="space-y-0.5 min-w-0 flex-1">
              <p className="text-xs sm:text-sm font-medium text-[var(--text-primary)] leading-tight break-words">
                MediaPipe 3D Hand Tracking
              </p>
              <p className="text-[11px] sm:text-xs text-[var(--text-muted)] leading-relaxed break-words">
                Each participant’s open hands will anchor a glowing 3D particle flower, moving organically with wrist and palm kinematics directly over the camera feed.
              </p>
            </div>
          </div>

          {/* Feature 2 */}
          <div className="flex items-start gap-3 p-3 sm:p-3.5 rounded-2xl border border-[rgba(253,203,110,0.2)] bg-[rgba(253,203,110,0.04)] min-w-0">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[rgba(253,203,110,0.25)] text-[var(--accent-gold)] font-semibold text-xs border border-[rgba(253,203,110,0.4)] shadow-[0_0_12px_rgba(253,203,110,0.25)]">
              2
            </span>
            <div className="space-y-0.5 min-w-0 flex-1">
              <p className="text-xs sm:text-sm font-medium text-[var(--text-primary)] leading-tight break-words">
                Fist Gesture Flower Morphing
              </p>
              <p className="text-[11px] sm:text-xs text-[var(--text-muted)] leading-relaxed break-words">
                Closing a hand into a fist triggers debounced gesture detection (500ms cooldown) to cycle varieties—morphing into lilies, roses, orchids, or lotuses upon re-opening.
              </p>
            </div>
          </div>

          {/* Feature 3 */}
          <div className="flex items-start gap-3 p-3 sm:p-3.5 rounded-2xl border border-[rgba(162,155,254,0.2)] bg-[rgba(162,155,254,0.04)] min-w-0">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[rgba(162,155,254,0.25)] text-[var(--text-primary)] font-semibold text-xs border border-[rgba(162,155,254,0.4)] shadow-[0_0_12px_rgba(162,155,254,0.25)]">
              3
            </span>
            <div className="space-y-0.5 min-w-0 flex-1">
              <p className="text-xs sm:text-sm font-medium text-[var(--text-primary)] leading-tight break-words">
                Real-Time 2-Person Peering & Shared Bouquet
              </p>
              <p className="text-[11px] sm:text-xs text-[var(--text-muted)] leading-relaxed break-words">
                Two participants can pluck hand-anchored flowers with a pinch gesture and assemble a shared anniversary bouquet together in the central canvas.
              </p>
            </div>
          </div>

          {/* Privacy & Permissions Card */}
          <div className="flex items-start gap-2.5 p-3 sm:p-3.5 rounded-2xl border border-[rgba(253,203,110,0.25)] bg-[rgba(253,203,110,0.06)] text-[11px] sm:text-xs text-[var(--text-muted)] leading-relaxed min-w-0">
            <span className="text-sm shrink-0">🔒</span>
            <div className="min-w-0 flex-1 break-words">
              <strong className="text-[var(--text-primary)] font-medium">Camera Permissions Boundary:</strong>{" "}
              Webcam and microphone access are strictly isolated to this call room and are never requested during the opening landing page or flower garden experience.
            </div>
          </div>
        </div>

        {/* ── Fixed Footer ────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-5 py-3 sm:px-6 sm:py-3.5 border-t border-[rgba(253,203,110,0.15)] bg-[rgba(14,8,24,0.98)] shrink-0 min-w-0">
          <span className="text-[10px] sm:text-[11px] tracking-wider text-[var(--text-muted)] uppercase">
            mi amor · video garden
          </span>
          <button
            onClick={onClose}
            className="rounded-full bg-gradient-to-r from-[rgba(232,67,147,0.35)] via-[rgba(253,203,110,0.4)] to-[rgba(232,67,147,0.35)] hover:from-[rgba(232,67,147,0.55)] hover:to-[rgba(253,203,110,0.55)] px-6 py-2 text-xs sm:text-sm font-medium tracking-wider uppercase text-[var(--text-primary)] border border-[rgba(253,203,110,0.45)] shadow-[0_0_20px_rgba(232,67,147,0.2)] hover:shadow-[0_0_30px_rgba(253,203,110,0.35)] transition-all cursor-pointer active:scale-95"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
