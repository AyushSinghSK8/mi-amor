"use client";

import React from "react";
import { HandTrackingStatus, HandGesture } from "@/lib/handTracking/types";

interface HandTrackingIndicatorProps {
  status: HandTrackingStatus;
  handsCount: number;
  fps: number;
  isGpuAccelerated: boolean;
  isDebugActive: boolean;
  onToggleDebug: () => void;
  errorMessage?: string | null;
  activeGesture?: HandGesture;
}

function HandTrackingIndicatorComponent({
  status,
  handsCount,
  fps,
  isGpuAccelerated,
  isDebugActive,
  onToggleDebug,
  errorMessage,
  activeGesture = "NONE",
}: HandTrackingIndicatorProps) {
  const getStatusConfig = () => {
    switch (status) {
      case "loading":
        return {
          dotClass: "bg-amber-400 animate-pulse",
          text: "Loading Model...",
          shortText: "Loading...",
          title: "Downloading and initializing MediaPipe HandLandmarker",
        };
      case "waiting-camera":
        return {
          dotClass: "bg-neutral-500",
          text: "Waiting for Camera",
          shortText: "Camera Off",
          title: "Waiting for camera video frames to start tracking",
        };
      case "ready":
        return {
          dotClass: "bg-emerald-400/70",
          text: "Ready (No hands)",
          shortText: "Ready",
          title: `MediaPipe ready (${isGpuAccelerated ? "GPU" : "CPU"}). Show hands to track.`,
        };
      case "reacquiring":
        return {
          dotClass: "bg-amber-400/90 animate-pulse shadow-[0_0_8px_rgba(251,191,36,0.8)]",
          text: "Reacquiring Hand...",
          shortText: "Lost",
          title: "Tracking temporarily lost during fast motion; reacquiring hand...",
        };
      case "one-hand":
      case "two-hands": {
        const isTwo = status === "two-hands";
        const dotColor = isTwo
          ? "bg-[var(--accent-rose)] shadow-[0_0_8px_rgba(232,67,147,0.8)]"
          : "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]";

        let gestureText = `${handsCount} Hand${isTwo ? "s" : ""}`;
        let gestureShort = `${handsCount}H`;

        if (activeGesture === "OPEN_PALM") {
          gestureText += " · ✋ Open Palm";
          gestureShort += " · ✋";
        } else if (activeGesture === "CLOSED_FIST") {
          gestureText += " · ✊ Closed Fist";
          gestureShort += " · ✊";
        }

        return {
          dotClass: dotColor,
          text: gestureText,
          shortText: gestureShort,
          title: `${handsCount} Hand${isTwo ? "s" : ""} · Gesture: ${activeGesture} (${isGpuAccelerated ? "GPU" : "CPU"})`,
        };
      }
      case "error":
        return {
          dotClass: "bg-rose-500",
          text: "Tracking Unavailable",
          shortText: "Error",
          title: errorMessage || "MediaPipe hand tracking encountered an error",
        };
      default:
        return {
          dotClass: "bg-neutral-600",
          text: "Idle",
          shortText: "Idle",
          title: "Hand tracking idle",
        };
    }
  };

  const config = getStatusConfig();

  return (
    <div className="flex items-center gap-1.5 sm:gap-2">
      {/* ── Status Pill ─────────────────────────────────────────── */}
      <div
        title={config.title}
        className="flex items-center gap-1.5 rounded-full border border-[rgba(253,203,110,0.2)] bg-[rgba(10,6,18,0.5)] px-2 sm:px-3 py-1 text-[10px] sm:text-xs text-[var(--text-secondary)] select-none backdrop-blur-md"
      >
        <span className="text-[11px] sm:text-xs">✋</span>
        <span className={`h-2 w-2 rounded-full transition-colors duration-300 ${config.dotClass}`} />
        <span className="hidden sm:inline font-light tracking-wide">{config.text}</span>
        <span className="sm:hidden font-light text-[9px]">{config.shortText}</span>
        {isDebugActive && fps > 0 && (
          <span className="hidden md:inline text-[9px] text-[var(--accent-gold)] opacity-80">
            · {fps} FPS
          </span>
        )}
      </div>

      {/* ── Development Landmark Debug Toggle ───────────────────── */}
      <button
        onClick={onToggleDebug}
        type="button"
        title={isDebugActive ? "Hide Landmark Debug View" : "Show Landmark Debug View"}
        className={`flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 text-[9px] sm:text-xs font-light transition-all cursor-pointer border select-none ${
          isDebugActive
            ? "border-[var(--accent-gold)] bg-[rgba(253,203,110,0.2)] text-[var(--accent-gold)] shadow-[0_0_10px_rgba(253,203,110,0.25)]"
            : "border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.04)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[rgba(255,255,255,0.2)]"
        }`}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <span>{isDebugActive ? "Debug ON" : "Debug"}</span>
      </button>
    </div>
  );
}

const HandTrackingIndicator = React.memo(HandTrackingIndicatorComponent);
export default HandTrackingIndicator;
