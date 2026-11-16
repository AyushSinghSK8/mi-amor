"use client";

import { useEffect, useRef, memo } from "react";
import { ParticipantInfo } from "./types";
import { HandTrackingResult } from "@/lib/handTracking/types";
import HandDebugOverlay from "./HandDebugOverlay";

interface VideoParticipantPanelProps {
  participant: ParticipantInfo;
  className?: string;
  isFloating?: boolean;
  onCopyInvite?: () => void;
  isInviteCopied?: boolean;
  onVideoRef?: (el: HTMLVideoElement | null) => void;
  latestTrackingResultRef?: React.RefObject<HandTrackingResult | null>;
  isDebugActive?: boolean;
  enablePrediction?: boolean;
}

function VideoParticipantPanelComponent({
  participant,
  className = "",
  isFloating = false,
  onCopyInvite,
  isInviteCopied = false,
  onVideoRef,
  latestTrackingResultRef,
  isDebugActive = false,
  enablePrediction = true,
}: VideoParticipantPanelProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  const hasActiveVideoStream =
    Boolean(participant.stream) &&
    participant.hasVideo &&
    Boolean(
      participant.stream
        ?.getVideoTracks()
        .some((t) => t.enabled && t.readyState === "live"),
    );

  // Notify parent of the local video element for hand tracking
  useEffect(() => {
    if (participant.isLocal && onVideoRef) {
      onVideoRef(videoRef.current);
    }
    return () => {
      if (participant.isLocal && onVideoRef) {
        onVideoRef(null);
      }
    };
  }, [participant.isLocal, onVideoRef]);

  // Synchronize MediaStream with video element and manage playback
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (participant.stream) {
      if (video.srcObject !== participant.stream) {
        video.srcObject = participant.stream;
      }
      if (video.paused) {
        video.play().catch((err) => {
          if (err instanceof Error && err.name === "AbortError") {
            // Expected browser interruption during rapid stream updates or unmount
            return;
          }
          console.warn("Participant video playback:", err);
        });
      }
    } else {
      video.srcObject = null;
    }
  }, [participant.stream]);

  // Clean up media tracks from video element on unmount
  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (video) {
        video.srcObject = null;
      }
    };
  }, []);

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden rounded-2xl md:rounded-3xl border border-[rgba(253,203,110,0.18)] bg-[rgba(10,6,18,0.7)] backdrop-blur-md transition-all duration-300 shadow-xl max-w-full ${
        isFloating ? "ring-2 ring-[var(--accent-gold)] ring-opacity-30" : ""
      } ${className}`}
    >
      {/* ── Video Element (Kept mounted to preserve MediaStream attachment) ── */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.isLocal}
        className={`h-full w-full object-cover transition-opacity duration-300 ${
          participant.isLocal ? "scale-x-[-1]" : ""
        } ${hasActiveVideoStream ? "opacity-100 z-0" : "opacity-0 pointer-events-none absolute inset-0"}`}
      />

      {/* ── Atmospheric Placeholder Avatar (Visible when video is off/waiting) ── */}
      {!hasActiveVideoStream && (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 sm:p-6 text-center select-none z-10">
          <div className="relative flex h-14 w-14 sm:h-20 sm:w-20 items-center justify-center rounded-full border border-[rgba(253,203,110,0.3)] bg-gradient-to-tr from-[rgba(232,67,147,0.25)] to-[rgba(253,203,110,0.25)] shadow-[0_0_25px_rgba(232,67,147,0.2)]">
            <span className="text-lg sm:text-2xl font-light tracking-widest text-[var(--accent-gold)]">
              {participant.name.charAt(0).toUpperCase()}
            </span>
            <div className="absolute inset-0 rounded-full animate-ping opacity-20 border border-[var(--accent-rose)]" />
          </div>

          <div className="space-y-1">
            <p className="text-xs sm:text-base font-medium tracking-wider text-[var(--text-primary)]">
              {participant.name}
            </p>
            <p className="text-[10px] sm:text-xs text-[var(--text-muted)] tracking-wide">
              {participant.isLocal
                ? "Camera off"
                : participant.connectionStatus === "waiting"
                  ? "Waiting for partner to join..."
                  : "Connecting video stream..."}
            </p>
          </div>

          {/* Share Invitation button inside waiting card */}
          {!participant.isLocal &&
            participant.connectionStatus === "waiting" &&
            onCopyInvite &&
            !isFloating && (
              <button
                onClick={onCopyInvite}
                className={`mt-2 flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium tracking-wider uppercase transition-all duration-300 cursor-pointer ${
                  isInviteCopied
                    ? "bg-[rgba(0,184,148,0.25)] text-[#00b894] border border-[#00b894] shadow-[0_0_15px_rgba(0,184,148,0.3)]"
                    : "bg-[rgba(253,203,110,0.15)] text-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.25)] border border-[rgba(253,203,110,0.3)] shadow-[0_0_15px_rgba(253,203,110,0.15)] active:scale-95"
                }`}
              >
                {isInviteCopied ? (
                  <>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span>Link Copied!</span>
                  </>
                ) : (
                  <>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                    </svg>
                    <span>Invite Partner</span>
                  </>
                )}
              </button>
            )}
        </div>
      )}

      {/* ── Hand Tracking Debug & Interaction Layer ────────────────────── */}
      <div
        id={`hand-layer-${participant.id}`}
        className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden"
        aria-hidden="true"
      >
        {participant.isLocal &&
          isDebugActive &&
          latestTrackingResultRef &&
          hasActiveVideoStream && (
            <HandDebugOverlay
              latestResultRef={latestTrackingResultRef}
              enablePrediction={enablePrediction}
            />
          )}
      </div>

      {/* ── Header Badges ──────────────────────────────────────────────── */}
      <div className="pointer-events-none absolute left-3 top-3 right-3 z-30 flex items-center justify-between text-xs">
        <div className="flex items-center gap-1.5 sm:gap-2 rounded-full bg-[rgba(5,2,10,0.65)] px-2.5 sm:px-3 py-1 border border-[rgba(253,203,110,0.15)] backdrop-blur-md">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              participant.connectionStatus === "connected"
                ? "bg-emerald-400"
                : participant.connectionStatus === "connecting"
                  ? "bg-amber-400 animate-pulse"
                  : "bg-[var(--accent-rose)] animate-pulse"
            }`}
          />
          <span className="font-light tracking-wider text-[var(--text-secondary)] text-[10px] sm:text-xs">
            {participant.name} {participant.isLocal ? "(You)" : ""}
          </span>
        </div>

        {/* Audio Muted Indicator */}
        {!participant.hasAudio && (
          <div
            title="Audio muted"
            className="flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-full bg-[rgba(232,67,147,0.3)] text-[var(--accent-rose)] border border-[rgba(232,67,147,0.4)]"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="w-3 h-3 sm:w-3.5 sm:h-3.5"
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
          </div>
        )}
      </div>
    </div>
  );
}

const VideoParticipantPanel = memo(VideoParticipantPanelComponent);
export default VideoParticipantPanel;
