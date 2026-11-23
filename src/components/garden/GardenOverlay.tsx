"use client";

interface GardenOverlayProps {
  isBloomComplete?: boolean;
  onEnterCall?: () => void;
  onSkip?: () => void;
}

export default function GardenOverlay({
  isBloomComplete = false,
  onEnterCall,
  onSkip,
}: GardenOverlayProps) {
  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col items-center justify-between px-4 pt-5 pb-[max(1.75rem,calc(env(safe-area-inset-bottom)+1rem))] sm:p-10 select-none">
      {/* Top: title */}
      <div className="pointer-events-auto select-none text-center">
        <p className="text-xs uppercase tracking-[0.3em] text-[var(--text-secondary)] opacity-50 sm:text-sm font-light">
          mi amor
        </p>
      </div>

      {/* Centre spacer */}
      <div className="flex-1" />

      {/* Bottom Area: switches smoothly once bloom completes */}
      {isBloomComplete ? (
        /* ── Bloom Complete: Video Call Transition Card ── */
        <div className="pointer-events-auto flex flex-col items-center justify-center gap-3 sm:gap-3.5 w-[min(92vw,390px)] sm:w-auto px-5 py-4 sm:px-12 sm:py-6 rounded-2xl sm:rounded-3xl border border-[rgba(253,203,110,0.3)] bg-[rgba(16,10,26,0.75)] backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.6)] animate-fade-in transition-all duration-700">
          <div className="space-y-1 text-center">
            <p className="text-[11px] sm:text-xs font-light uppercase tracking-[0.25em] text-[var(--accent-gold)]">
              Our flower has bloomed
            </p>
            <p className="text-xs sm:text-sm font-light text-[var(--text-secondary)] tracking-wide">
              Ready to step into the garden together?
            </p>
          </div>

          <button
            onClick={onEnterCall}
            className="group relative flex items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-[rgba(232,67,147,0.35)] via-[rgba(253,203,110,0.4)] to-[rgba(232,67,147,0.35)] hover:from-[rgba(232,67,147,0.55)] hover:to-[rgba(253,203,110,0.55)] px-6 py-2.5 sm:px-7 sm:py-3 text-xs sm:text-sm font-medium tracking-widest uppercase text-[var(--text-primary)] border border-[rgba(253,203,110,0.5)] shadow-[0_0_25px_rgba(232,67,147,0.25)] hover:shadow-[0_0_35px_rgba(253,203,110,0.4)] transition-all duration-300 active:scale-95"
          >
            {/* Video camera icon */}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-[var(--accent-gold)] group-hover:scale-110 transition-transform"
            >
              <path d="m22 7-6 4v2l6 4V7Z" />
              <rect x="2" y="6" width="14" height="12" rx="2" />
            </svg>
            <span>Enter Video Call</span>
          </button>
        </div>
      ) : (
        /* ── Early Bloom Status & Skip Button ── */
        <div className="pointer-events-auto flex flex-col items-center justify-center gap-1.5 sm:gap-2 w-[min(90vw,340px)] sm:w-auto px-5 py-3 sm:px-8 sm:py-4 rounded-xl sm:rounded-2xl border border-[rgba(253,203,110,0.18)] bg-[rgba(16,10,26,0.65)] backdrop-blur-md shadow-lg transition-opacity duration-500">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-rose)] animate-pulse" />
            <span className="text-[10px] tracking-wider text-[var(--text-secondary)] sm:text-xs">
              Watching our flower bloom...
            </span>
          </div>

          {onSkip && (
            <button
              onClick={onSkip}
              className="group flex items-center gap-1.5 px-3 py-1 text-[10px] sm:text-[11px] font-light tracking-widest uppercase text-[var(--text-muted)] hover:text-[var(--accent-gold)] transition-colors mt-0.5"
              title="Skip waiting and reveal video call button"
            >
              <span>Skip to Call</span>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"
              >
                <polygon points="5 4 15 12 5 20 5 4" />
                <line x1="19" y1="5" x2="19" y2="19" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
