"use client";

import { useEffect, useRef, useState, memo } from "react";
import { ParticipantInfo } from "./types";
import { HandTrackingResult } from "@/lib/handTracking/types";
import { HandFlowerState } from "@/lib/call/flowerSyncTypes";
import { SharedBouquetState } from "@/lib/call/bouquetSyncTypes";
import HandDebugOverlay from "./HandDebugOverlay";
import PalmFlowerOverlay from "./PalmFlowerOverlay";
import SharedBouquetOverlay from "./SharedBouquetOverlay";

interface VideoParticipantPanelProps {
  participant: ParticipantInfo;
  className?: string;
  isFloating?: boolean;
  onCopyInvite?: () => void;
  isInviteCopied?: boolean;
  isInviteCopying?: boolean;
  isInviteCopyError?: boolean;
  onVideoRef?: (el: HTMLVideoElement | null) => void;
  latestTrackingResultRef?: React.RefObject<HandTrackingResult | null>;
  isDebugActive?: boolean;
  enablePrediction?: boolean;
  handFlowerState?: {
    Left: HandFlowerState;
    Right: HandFlowerState;
  };
  handFlowerStateRef?: React.RefObject<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  } | null>;
  sharedBouquetState?: SharedBouquetState | null;
  sharedBouquetStateRef?: React.RefObject<SharedBouquetState | null>;
  isBouquetHolder?: boolean;
}

function VideoParticipantPanelComponent({
  participant,
  className = "",
  isFloating = false,
  onCopyInvite,
  isInviteCopied = false,
  isInviteCopying = false,
  isInviteCopyError = false,
  onVideoRef,
  latestTrackingResultRef,
  isDebugActive = false,
  enablePrediction = true,
  handFlowerState,
  handFlowerStateRef,
  sharedBouquetState,
  sharedBouquetStateRef,
  isBouquetHolder = false,
}: VideoParticipantPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const diagCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rvfcCounterRef = useRef<number>(0);
  const rvfcHandleRef = useRef<number | null>(null);
  const lastFpsCheckRef = useRef<{ time: number; count: number }>({ time: 0, count: 0 });

  const [forceVideoFront, setForceVideoFront] = useState<boolean>(false);
  const [hideOverlays, setHideOverlays] = useState<boolean>(false);

  const [frameDiag, setFrameDiag] = useState<{
    readyState: number;
    paused: boolean;
    videoWidth: number;
    videoHeight: number;
    srcObjectMatch: boolean;
    trackId: string;
    trackState: string;
    trackEnabled: boolean;
    trackMuted: boolean;
    rvfcCount: number;
    rvfcFps: number;
    avgLuminance: number;
    minLuminance: number;
    maxLuminance: number;
    topElement: string;
  }>({
    readyState: 0,
    paused: true,
    videoWidth: 0,
    videoHeight: 0,
    srcObjectMatch: false,
    trackId: "none",
    trackState: "none",
    trackEnabled: false,
    trackMuted: false,
    rvfcCount: 0,
    rvfcFps: 0,
    avgLuminance: 0,
    minLuminance: 0,
    maxLuminance: 0,
    topElement: "none",
  });

  const hasActiveVideoStream =
    Boolean(participant.stream) &&
    participant.hasVideo &&
    Boolean(
      participant.stream
        ?.getVideoTracks()
        .some((t) => t.enabled && t.readyState === "live"),
    );

  // Notify parent of the panel video element (local for gesture tracking; remote read-only for overlay projection)
  useEffect(() => {
    if (onVideoRef) {
      onVideoRef(videoRef.current);
    }
    return () => {
      if (onVideoRef) {
        onVideoRef(null);
      }
    };
  }, [onVideoRef]);

  // Synchronize MediaStream with video element and manage playback
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (participant.stream) {
      const videoTrack = participant.stream.getVideoTracks()[0];
      console.log(
        `[VideoParticipantPanel:${participant.id}] Attaching stream ${participant.stream.id}, videoTrack:`,
        videoTrack ? `${videoTrack.id} (${videoTrack.readyState}, enabled=${videoTrack.enabled}, muted=${videoTrack.muted})` : "none",
      );

      if (video.srcObject !== participant.stream) {
        video.srcObject = participant.stream;
      }
      if (video.paused) {
        video.play().catch((err) => {
          if (err instanceof Error && err.name === "AbortError") {
            // Expected browser interruption during rapid stream updates or unmount
            return;
          }
          console.warn(`[VideoParticipantPanel:${participant.id}] Video playback:`, err);
        });
      }
    } else {
      console.log(`[VideoParticipantPanel:${participant.id}] Detaching stream (null)`);
      video.srcObject = null;
    }
  }, [participant.stream, participant.id]);

  // Hardware-accelerated rVFC frame callback counter
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let isSubscribed = true;
    const hasRvfc = typeof (video as unknown as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === "function";

    if (hasRvfc) {
      const onFrame = () => {
        if (!isSubscribed) return;
        rvfcCounterRef.current++;
        rvfcHandleRef.current = (
          video as unknown as { requestVideoFrameCallback: (cb: () => void) => number }
        ).requestVideoFrameCallback(onFrame);
      };
      rvfcHandleRef.current = (
        video as unknown as { requestVideoFrameCallback: (cb: () => void) => number }
      ).requestVideoFrameCallback(onFrame);
    }

    return () => {
      isSubscribed = false;
      if (
        hasRvfc &&
        rvfcHandleRef.current !== null &&
        typeof (video as unknown as { cancelVideoFrameCallback?: (id: number) => void }).cancelVideoFrameCallback === "function"
      ) {
        (video as unknown as { cancelVideoFrameCallback: (id: number) => void }).cancelVideoFrameCallback(
          rvfcHandleRef.current,
        );
      }
    };
  }, [participant.stream]);

  // Comprehensive Real-Time Video Frame Diagnostics Loop
  useEffect(() => {
    if (!isDebugActive) return;

    const interval = setInterval(() => {
      const v = videoRef.current;
      if (!v) return;

      const track = participant.stream?.getVideoTracks()[0];
      const now = performance.now();
      const dt = now - lastFpsCheckRef.current.time;
      const countDiff = rvfcCounterRef.current - lastFpsCheckRef.current.count;
      const rvfcFps = dt > 0 ? Math.round((countDiff * 1000) / dt) : 0;
      lastFpsCheckRef.current = { time: now, count: rvfcCounterRef.current };

      // Sample actual decoded pixels from video element using off-screen canvas
      let avgLum = 0;
      let minLum = 255;
      let maxLum = 0;

      if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
        if (!diagCanvasRef.current) {
          diagCanvasRef.current = document.createElement("canvas");
          diagCanvasRef.current.width = 16;
          diagCanvasRef.current.height = 9;
        }
        const ctx = diagCanvasRef.current.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          try {
            ctx.drawImage(v, 0, 0, 16, 9);
            const imgData = ctx.getImageData(0, 0, 16, 9).data;
            let sumLum = 0;
            for (let i = 0; i < imgData.length; i += 4) {
              const r = imgData[i];
              const g = imgData[i + 1];
              const b = imgData[i + 2];
              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              sumLum += lum;
              if (lum < minLum) minLum = lum;
              if (lum > maxLum) maxLum = lum;
            }
            avgLum = sumLum / (16 * 9);
          } catch {
            // Cross-origin protection fallback
          }
        }
      }

      // Check which DOM element is physically topmost at the upper center of video
      let topDesc = "none";
      if (v.isConnected) {
        const rect = v.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height * 0.35;
        if (cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight) {
          const topEl = document.elementFromPoint(cx, cy);
          if (topEl) {
            const tag = topEl.tagName.toLowerCase();
            const id = topEl.id ? `#${topEl.id}` : "";
            const cls =
              typeof topEl.className === "string" && topEl.className.trim()
                ? `.${topEl.className.split(" ")[0]}`
                : "";
            topDesc = `<${tag}>${id}${cls}`;
          }
        }
      }

      setFrameDiag({
        readyState: v.readyState,
        paused: v.paused,
        videoWidth: v.videoWidth,
        videoHeight: v.videoHeight,
        srcObjectMatch: v.srcObject === participant.stream,
        trackId: track?.id || "none",
        trackState: track?.readyState || "none",
        trackEnabled: Boolean(track?.enabled),
        trackMuted: Boolean(track?.muted),
        rvfcCount: rvfcCounterRef.current,
        rvfcFps,
        avgLuminance: avgLum,
        minLuminance: minLum === 255 ? 0 : minLum,
        maxLuminance: maxLum,
        topElement: topDesc,
      });
    }, 400);

    return () => clearInterval(interval);
  }, [isDebugActive, participant.stream]);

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
      className={`relative flex items-center justify-center overflow-hidden rounded-2xl md:rounded-3xl border border-[rgba(253,203,110,0.18)] bg-[rgba(10,6,18,0.7)] backdrop-blur-md transition-all duration-300 shadow-xl max-w-full ${isFloating ? "ring-2 ring-[var(--accent-gold)] ring-opacity-30" : ""
        } ${className}`}
    >
      {/* ── Video Element (Kept mounted to preserve MediaStream attachment) ── */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={
          forceVideoFront
            ? { position: "relative", zIndex: 9999, pointerEvents: "none" }
            : undefined
        }
        className={`h-full w-full object-cover transition-opacity duration-300 ${participant.isLocal ? "scale-x-[-1]" : ""
          } ${hasActiveVideoStream ? "opacity-100 relative z-0" : "opacity-0 pointer-events-none absolute inset-0"}`}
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
                type="button"
                disabled={isInviteCopying}
                onClick={onCopyInvite}
                className={`mt-2 flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium tracking-wider uppercase transition-all duration-300 cursor-pointer disabled:opacity-60 disabled:cursor-wait ${isInviteCopied
                  ? "bg-[rgba(0,184,148,0.25)] text-[#00b894] border border-[#00b894] shadow-[0_0_15px_rgba(0,184,148,0.3)]"
                  : isInviteCopyError
                    ? "bg-[rgba(232,67,147,0.28)] text-rose-200 border border-[rgba(232,67,147,0.5)]"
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
                      <path d="M20 6L9 17l-5-5" />
                    </svg>
                    <span>Copied!</span>
                  </>
                ) : isInviteCopying ? (
                  <span>Copying...</span>
                ) : isInviteCopyError ? (
                  <span>Copy Failed</span>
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
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                    <span>Invite Partner</span>
                  </>
                )}
              </button>
            )}
        </div>
      )}

      {/* ── Video Pipeline Diagnostics HUD (Active when isDebugActive is ON) ── */}
      {isDebugActive && (
        <div className="absolute bottom-12 left-3 right-3 z-40 flex flex-col gap-1 rounded-lg bg-[rgba(5,2,10,0.92)] p-2.5 border border-amber-400/40 text-[9px] font-mono text-amber-200 backdrop-blur-md shadow-2xl">
          <div className="flex items-center justify-between text-amber-400 font-semibold text-[10px]">
            <span>{participant.isLocal ? "LOCAL CAMERA" : "REMOTE VIDEO"} PIPELINE</span>
            <span className={hasActiveVideoStream ? "text-emerald-400" : "text-rose-400"}>
              {hasActiveVideoStream ? "● STREAM ACTIVE" : "○ STREAM INACTIVE"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[8.5px]">
            <div>
              <span className="text-stone-400">Stream ID:</span>{" "}
              {participant.stream ? participant.stream.id.slice(0, 14) + "..." : "none"}
            </div>
            <div>
              <span className="text-stone-400">srcObject Match:</span>{" "}
              <span className={frameDiag.srcObjectMatch ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                {frameDiag.srcObjectMatch ? "MATCH (Bound)" : "MISMATCH"}
              </span>
            </div>
            <div>
              <span className="text-stone-400">Track ID:</span> {frameDiag.trackId.slice(0, 14)}
            </div>
            <div>
              <span className="text-stone-400">State / Enabled:</span>{" "}
              {frameDiag.trackState} | en={String(frameDiag.trackEnabled)}
            </div>
            <div>
              <span className="text-stone-400">Track Muted:</span>{" "}
              <span
                className={
                  frameDiag.trackMuted
                    ? "text-rose-300 font-bold bg-rose-950 px-1 rounded border border-rose-500"
                    : "text-emerald-400"
                }
              >
                {frameDiag.trackMuted ? "MUTED (BLACK FRAMES)" : "NO (Live Stream)"}
              </span>
            </div>
            <div>
              <span className="text-stone-400">rVFC Callback:</span>{" "}
              <span className="text-amber-300 font-bold">{frameDiag.rvfcCount}</span> frames ({frameDiag.rvfcFps} fps)
            </div>
            <div>
              <span className="text-stone-400">HTML5 Video:</span> ready={frameDiag.readyState} | {frameDiag.paused ? "PAUSED" : "PLAYING"}
            </div>
            <div>
              <span className="text-stone-400">Hardware Dim:</span> {frameDiag.videoWidth}x{frameDiag.videoHeight}
            </div>
            <div className="col-span-2 pt-0.5">
              <span className="text-stone-400">Decoded Frame Pixels:</span>{" "}
              {frameDiag.videoWidth === 0 ? (
                <span className="text-stone-400">Waiting for hardware frame...</span>
              ) : frameDiag.avgLuminance === 0 && frameDiag.maxLuminance === 0 ? (
                <span className="text-rose-400 font-bold bg-rose-950/90 px-1.5 py-0.5 rounded border border-rose-500/60">
                  ⚠ 100% PURE BLACK (avg lum: 0.0, max: 0.0)
                </span>
              ) : (
                <span className="text-emerald-300 font-bold bg-emerald-950/90 px-1.5 py-0.5 rounded border border-emerald-500/60">
                  ✓ LIVE IMAGE DATA (avg lum: {frameDiag.avgLuminance.toFixed(1)}, max: {frameDiag.maxLuminance.toFixed(0)})
                </span>
              )}
            </div>
            <div className="col-span-2 truncate">
              <span className="text-stone-400">Topmost Element:</span>{" "}
              <span className="text-cyan-300 font-semibold">{frameDiag.topElement}</span>
            </div>
          </div>

          {/* Interactive Diagnostic Controls */}
          <div className="mt-1 flex items-center gap-1.5 pt-1 border-t border-amber-400/20 pointer-events-auto">
            <button
              onClick={() => setForceVideoFront((prev) => !prev)}
              className={`px-2 py-0.5 rounded text-[8.5px] font-semibold tracking-wider transition-all cursor-pointer ${forceVideoFront
                ? "bg-rose-500 text-white shadow-[0_0_8px_rgba(244,63,94,0.6)]"
                : "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-400/30"
                }`}
            >
              {forceVideoFront ? "Force Front: ON (z=9999)" : "Force Front: OFF"}
            </button>
            <button
              onClick={() => setHideOverlays((prev) => !prev)}
              className={`px-2 py-0.5 rounded text-[8.5px] font-semibold tracking-wider transition-all cursor-pointer ${hideOverlays
                ? "bg-rose-500 text-white shadow-[0_0_8px_rgba(244,63,94,0.6)]"
                : "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-400/30"
                }`}
            >
              {hideOverlays ? "Overlays: HIDDEN" : "Hide Overlays"}
            </button>
            <button
              onClick={() => {
                const v = videoRef.current;
                if (v && participant.stream) {
                  v.srcObject = participant.stream;
                  void v.play();
                }
              }}
              className="px-2 py-0.5 rounded text-[8.5px] font-semibold bg-stone-700/60 hover:bg-stone-700 text-stone-200 border border-stone-600/40 cursor-pointer"
            >
              Re-bind Stream
            </button>
          </div>
        </div>
      )}

      {/* ── Hand Tracking Debug & Interaction Layer ────────────────────── */}
      <div
        id={`hand-layer-${participant.id}`}
        className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden ${hideOverlays ? "hidden" : ""
          }`}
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

        {/* ── 3D Floating Palm Flowers Layer (Phase 4 Milestone 2) ─────── */}
        {(handFlowerState || handFlowerStateRef) &&
          hasActiveVideoStream && (
            <PalmFlowerOverlay
              hands={handFlowerState}
              handsRef={handFlowerStateRef}
              isMirrored={participant.isLocal}
              videoRef={videoRef}
            />
          )}

        {/* ── 3D Shared Bouquet Layer (Phase 4 Milestone 3C) ───────────── */}
        {(sharedBouquetState || sharedBouquetStateRef) && (
          <SharedBouquetOverlay
            bouquetState={sharedBouquetState}
            bouquetStateRef={sharedBouquetStateRef}
            isHolder={Boolean(isBouquetHolder)}
            isMirrored={participant.isLocal}
            videoRef={videoRef}
          />
        )}
      </div>

      {/* ── Header Badges ──────────────────────────────────────────────── */}
      <div className="pointer-events-none absolute left-3 top-3 right-3 z-30 flex items-center justify-between text-xs">
        <div className="flex items-center gap-1.5 sm:gap-2 rounded-full bg-[rgba(5,2,10,0.65)] px-2.5 sm:px-3 py-1 border border-[rgba(253,203,110,0.15)] backdrop-blur-md">
          <span
            className={`h-1.5 w-1.5 rounded-full ${participant.connectionStatus === "connected"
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
