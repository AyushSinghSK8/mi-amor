"use client";

import { CallLayout } from "./types";

interface CallControlsProps {
  isAudioMuted: boolean;
  isVideoOff: boolean;
  layout: CallLayout;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onToggleLayout: () => void;
  onLeaveCall: () => void;
  onOpenInfo?: () => void;
}

export default function CallControls({
  isAudioMuted,
  isVideoOff,
  layout,
  onToggleAudio,
  onToggleVideo,
  onToggleLayout,
  onLeaveCall,
  onOpenInfo,
}: CallControlsProps) {
  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-4 rounded-full border border-[rgba(253,203,110,0.22)] bg-[rgba(10,6,18,0.85)] px-2.5 sm:px-5 py-1.5 sm:py-3 shadow-[0_8px_32px_rgba(0,0,0,0.5)] backdrop-blur-xl max-w-[95vw] box-border shrink-0">
      {/* ── Microphone Toggle ─────────────────────────────────────────── */}
      <button
        onClick={onToggleAudio}
        aria-label={isAudioMuted ? "Unmute microphone" : "Mute microphone"}
        title={isAudioMuted ? "Unmute microphone" : "Mute microphone"}
        className={`flex h-8 w-8 sm:h-12 sm:w-12 items-center justify-center rounded-full transition-all duration-300 shrink-0 ${
          isAudioMuted
            ? "bg-[rgba(232,67,147,0.3)] text-[var(--accent-rose)] border border-[rgba(232,67,147,0.5)] shadow-[0_0_15px_rgba(232,67,147,0.3)]"
            : "bg-[rgba(255,255,255,0.08)] text-[var(--text-primary)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(255,255,255,0.1)]"
        }`}
      >
        {isAudioMuted ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <line x1="1" y1="1" x2="23" y2="23" />
            <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
            <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
            <line x1="12" y1="19" x2="12" y2="23" />
            <line x1="8" y1="23" x2="16" y2="23" />
          </svg>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="22" />
          </svg>
        )}
      </button>

      {/* ── Camera Toggle ─────────────────────────────────────────────── */}
      <button
        onClick={onToggleVideo}
        aria-label={isVideoOff ? "Turn on camera" : "Turn off camera"}
        title={isVideoOff ? "Turn on camera" : "Turn off camera"}
        className={`flex h-8 w-8 sm:h-12 sm:w-12 items-center justify-center rounded-full transition-all duration-300 shrink-0 ${
          isVideoOff
            ? "bg-[rgba(232,67,147,0.3)] text-[var(--accent-rose)] border border-[rgba(232,67,147,0.5)] shadow-[0_0_15px_rgba(232,67,147,0.3)]"
            : "bg-[rgba(255,255,255,0.08)] text-[var(--text-primary)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(255,255,255,0.1)]"
        }`}
      >
        {isVideoOff ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <line x1="1" y1="1" x2="23" y2="23" />
            <path d="M21 15.5v.5a2 2 0 0 1-2 2H6.5" />
            <path d="M2 4.5v13a2 2 0 0 0 2 2h13" />
            <path d="m16 16 5 3.5V8.5" />
            <rect x="2" y="6" width="14" height="12" rx="2" />
          </svg>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="m22 7-6 4v2l6 4V7Z" />
            <rect x="2" y="6" width="14" height="12" rx="2" />
          </svg>
        )}
      </button>

      {/* ── Layout Switcher ───────────────────────────────────────────── */}
      <button
        onClick={onToggleLayout}
        aria-label={`Switch to ${layout === "desktop" ? "Floating (Mobile)" : "Side-by-Side (Desktop)"} layout`}
        title={`Current: ${layout === "desktop" ? "Side-by-Side" : "Floating PiP"}. Click to toggle.`}
        className="flex h-8 w-8 sm:h-12 sm:w-12 items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] text-[var(--accent-gold)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(253,203,110,0.25)] transition-all duration-300 shrink-0"
      >
        {layout === "desktop" ? (
          /* Side by side icon */
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <rect x="3" y="4" width="8" height="16" rx="2" />
            <rect x="13" y="4" width="8" height="16" rx="2" />
          </svg>
        ) : (
          /* Picture in picture floating icon */
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <rect x="12" y="11" width="8" height="7" rx="1" fill="currentColor" fillOpacity="0.3" />
          </svg>
        )}
      </button>

      {/* ── Feature Architecture Info ─────────────────────────────────── */}
      {onOpenInfo && (
        <button
          onClick={onOpenInfo}
          aria-label="Gesture and Call Architecture Details"
          title="Gesture and Call Architecture Details"
          className="flex h-8 w-8 sm:h-12 sm:w-12 items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] text-[var(--text-secondary)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(255,255,255,0.1)] transition-all duration-300 shrink-0"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-5 sm:h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
        </button>
      )}

      {/* ── Return to Garden / Leave Call ─────────────────────────────── */}
      <button
        onClick={onLeaveCall}
        aria-label="Return to Flower Garden"
        title="Return to Flower Garden"
        className="flex items-center gap-1 sm:gap-2 rounded-full bg-gradient-to-r from-[rgba(232,67,147,0.25)] to-[rgba(253,203,110,0.25)] hover:from-[rgba(232,67,147,0.4)] hover:to-[rgba(253,203,110,0.4)] px-2.5 sm:px-4 py-1.5 sm:py-2.5 text-[11px] sm:text-sm font-medium tracking-wider text-[var(--text-primary)] border border-[rgba(253,203,110,0.4)] shadow-[0_0_20px_rgba(232,67,147,0.2)] transition-all duration-300 shrink-0"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          className="w-3 h-3 sm:w-4 sm:h-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
        <span>Garden</span>
      </button>
    </div>
  );
}
