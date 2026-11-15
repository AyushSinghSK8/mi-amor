"use client";

import { useEffect, useRef } from "react";
import { ParticipantInfo } from "./types";

interface VideoParticipantPanelProps {
  participant: ParticipantInfo;
  className?: string;
  isFloating?: boolean;
}

export default function VideoParticipantPanel({
  participant,
  className = "",
  isFloating = false,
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
      className={`relative flex items-center justify-center overflow-hidden rounded-2xl md:rounded-3xl border border-[rgba(253,203,110,0.18)] bg-[rgba(10,6,18,0.7)] backdrop-blur-md transition-all duration-300 shadow-xl ${isFloating ? "ring-2 ring-[var(--accent-gold)] ring-opacity-30" : ""
        } ${className}`}
    >
      {/* ── Video Element (Kept mounted to preserve MediaStream attachment) ── */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.isLocal}
        className={`h-full w-full object-cover transition-opacity duration-300 ${participant.isLocal ? "scale-x-[-1]" : ""
          } ${hasActiveVideoStream ? "opacity-100 z-0" : "opacity-0 pointer-events-none absolute inset-0"}`}
      />

      {/* ── Atmospheric Placeholder Avatar (Visible when video is off/waiting) ── */}
      {!hasActiveVideoStream && (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center select-none z-10">
          <div className="relative flex h-16 w-16 md:h-20 md:w-20 items-center justify-center rounded-full border border-[rgba(253,203,110,0.3)] bg-gradient-to-tr from-[rgba(232,67,147,0.25)] to-[rgba(253,203,110,0.25)] shadow-[0_0_25px_rgba(232,67,147,0.2)]">
            <span className="text-xl md:text-2xl font-light tracking-widest text-[var(--accent-gold)]">
              {participant.name.charAt(0).toUpperCase()}
            </span>
            <div className="absolute inset-0 rounded-full animate-ping opacity-20 border border-[var(--accent-rose)]" />
          </div>

          <div className="space-y-1">
            <p className="text-sm md:text-base font-medium tracking-wider text-[var(--text-primary)]">
              {participant.name}
            </p>
            <p className="text-[11px] md:text-xs text-[var(--text-muted)] tracking-wide">
              {participant.isLocal
                ? "Camera off"
                : participant.connectionStatus === "waiting"
                  ? "Waiting for partner to join..."
                  : "Connecting video stream..."}
            </p>
          </div>
        </div>
      )}

      {/* ── Future MediaPipe 3D Hand Tracking Layer ────────────────────── */}
      <div
        id={`hand-layer-${participant.id}`}
        className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
        aria-hidden="true"
      >
        {/* Architectural hook for MediaPipe 3D hand flowers */}
      </div>

      {/* ── Header Badges ──────────────────────────────────────────────── */}
      <div className="pointer-events-none absolute left-3 top-3 right-3 z-30 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2 rounded-full bg-[rgba(5,2,10,0.65)] px-3 py-1 border border-[rgba(253,203,110,0.15)] backdrop-blur-md">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-rose)] animate-pulse" />
          <span className="font-light tracking-wider text-[var(--text-secondary)] text-[11px] sm:text-xs">
            {participant.name} {participant.isLocal ? "(You)" : ""}
          </span>
        </div>

        {/* Audio Muted Indicator */}
        {!participant.hasAudio && (
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[rgba(232,67,147,0.3)] text-[var(--accent-rose)] border border-[rgba(232,67,147,0.4)]">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="12"
              height="12"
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
