"use client";

import { CallLayout } from "./types";

interface CallControlsProps {
  isAudioMuted: boolean;
  isVideoOff: boolean;
  layout: CallLayout;
  showGestureMonitor?: boolean;
  onToggleGestureMonitor?: () => void;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onToggleLayout: () => void;
  onLeaveCall: () => void;
  onOpenInfo?: () => void;
  onCopyInvite?: () => void;
  isInviteCopied?: boolean;
  isInviteCopying?: boolean;
  isInviteCopyError?: boolean;
}

export default function CallControls({
  isAudioMuted,
  isVideoOff,
  layout,
  showGestureMonitor = false,
  onToggleGestureMonitor,
  onToggleAudio,
  onToggleVideo,
  onToggleLayout,
  onLeaveCall,
  onOpenInfo,
  onCopyInvite,
  isInviteCopied = false,
  isInviteCopying = false,
  isInviteCopyError = false,
}: CallControlsProps) {
  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-3 rounded-full border border-[rgba(253,203,110,0.22)] bg-[rgba(10,6,18,0.85)] px-2.5 sm:px-4 py-1.5 sm:py-2.5 shadow-[0_8px_32px_rgba(0,0,0,0.5)] backdrop-blur-xl max-w-[95vw] box-border shrink-0">
      {/* ── Microphone Toggle ─────────────────────────────────────────── */}
      <button
        onClick={onToggleAudio}
        aria-label={isAudioMuted ? "Unmute microphone" : "Mute microphone"}
        title={isAudioMuted ? "Unmute microphone" : "Mute microphone"}
        className={`flex h-8 w-8 sm:h-11 sm:w-11 items-center justify-center rounded-full transition-all duration-300 shrink-0 cursor-pointer ${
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
        className={`flex h-8 w-8 sm:h-11 sm:w-11 items-center justify-center rounded-full transition-all duration-300 shrink-0 cursor-pointer ${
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

      {/* ── Share / Copy Invitation Link ──────────────────────────────── */}
      {onCopyInvite && (
        <button
          type="button"
          disabled={isInviteCopying}
          onClick={onCopyInvite}
          aria-label={
            isInviteCopied
              ? "Invitation link copied!"
              : isInviteCopyError
                ? "Failed to copy invitation link"
                : isInviteCopying
                  ? "Copying invitation link..."
                  : "Copy invitation link"
          }
          title={
            isInviteCopied
              ? "Copied!"
              : isInviteCopyError
                ? "Copy failed — use manual copy bar or click to retry"
                : isInviteCopying
                  ? "Copying..."
                  : "Copy invitation link to share with partner"
          }
          className={`flex h-8 w-8 sm:h-11 sm:w-11 items-center justify-center rounded-full transition-all duration-300 shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
            isInviteCopied
              ? "bg-[rgba(0,184,148,0.25)] text-[#00b894] border border-[#00b894] shadow-[0_0_15px_rgba(0,184,148,0.3)]"
              : isInviteCopyError
                ? "bg-[rgba(232,67,147,0.28)] text-rose-300 border border-[rgba(232,67,147,0.55)]"
                : "bg-[rgba(255,255,255,0.08)] text-[var(--accent-gold)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(253,203,110,0.25)]"
          }`}
        >
          {isInviteCopied ? (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="w-3.5 h-3.5 sm:w-5 sm:h-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <polyline points="20 6 9 17 4 12" />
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
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
          )}
        </button>
      )}

      {/* ── Layout Switcher ───────────────────────────────────────────── */}
      <button
        onClick={onToggleLayout}
        aria-label={`Switch to ${layout === "desktop" ? "Floating (Mobile)" : "Side-by-Side (Desktop)"} layout`}
        title={`Current: ${layout === "desktop" ? "Side-by-Side" : "Floating PiP"}. Click to toggle.`}
        className="flex h-8 w-8 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] text-[var(--accent-gold)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(253,203,110,0.25)] transition-all duration-300 shrink-0 cursor-pointer"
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

      {/* ── Gesture Monitor Toggle ────────────────────────────────────── */}
      {onToggleGestureMonitor && (
        <button
          onClick={onToggleGestureMonitor}
          aria-label={showGestureMonitor ? "Hide Gesture Monitor" : "Show Gesture Monitor"}
          title={
            showGestureMonitor
              ? "Gesture Monitor: Visible (Click to hide)"
              : "Gesture Monitor: Hidden (Click to show)"
          }
          className={`flex items-center gap-1 sm:gap-1.5 rounded-full px-2 sm:px-3 h-8 sm:h-11 transition-all duration-300 shrink-0 cursor-pointer ${
            showGestureMonitor
              ? "bg-[rgba(253,203,110,0.22)] text-[var(--accent-gold)] border border-[rgba(253,203,110,0.45)] shadow-[0_0_12px_rgba(253,203,110,0.25)]"
              : "bg-[rgba(255,255,255,0.08)] text-[var(--text-muted)] hover:bg-[rgba(255,255,255,0.15)] hover:text-[var(--text-primary)] border border-[rgba(255,255,255,0.1)]"
          }`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
            <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2" />
            <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8" />
            <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
          </svg>
          <span className="text-[10px] sm:text-xs font-medium tracking-wide hidden lg:inline">
            Gesture Monitor
          </span>
          <span className="text-[9px] sm:text-[11px] font-medium tracking-wide hidden sm:inline lg:hidden">
            Gestures
          </span>
          <span className="sm:hidden text-[9px] font-medium tracking-wider">
            Monitor
          </span>
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ml-0.5 ${
              showGestureMonitor
                ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                : "bg-neutral-500"
            }`}
          />
        </button>
      )}

      {/* ── Feature Architecture Info ─────────────────────────────────── */}
      {onOpenInfo && (
        <button
          onClick={onOpenInfo}
          aria-label="Gesture and Call Architecture Details"
          title="Gesture and Call Architecture Details"
          className="flex h-8 w-8 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] text-[var(--text-secondary)] hover:bg-[rgba(255,255,255,0.15)] border border-[rgba(255,255,255,0.1)] transition-all duration-300 shrink-0 cursor-pointer"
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
        className="flex items-center gap-1 sm:gap-2 rounded-full bg-gradient-to-r from-[rgba(232,67,147,0.25)] to-[rgba(253,203,110,0.25)] hover:from-[rgba(232,67,147,0.4)] hover:to-[rgba(253,203,110,0.4)] px-2.5 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-xs font-medium tracking-wider text-[var(--text-primary)] border border-[rgba(253,203,110,0.4)] shadow-[0_0_20px_rgba(232,67,147,0.2)] transition-all duration-300 shrink-0 cursor-pointer active:scale-95"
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
