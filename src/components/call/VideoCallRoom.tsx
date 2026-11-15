"use client";

import { useState } from "react";
import { useLocalMedia } from "@/hooks/useLocalMedia";
import { useCallLayout } from "@/hooks/useCallLayout";
import VideoParticipantPanel from "./VideoParticipantPanel";
import CallControls from "./CallControls";
import ArchitectureModal from "./ArchitectureModal";
import { ParticipantInfo } from "./types";

interface VideoCallRoomProps {
  onReturnToGarden: () => void;
  initialModalOpen?: boolean;
}

export default function VideoCallRoom({
  onReturnToGarden,
  initialModalOpen = false,
}: VideoCallRoomProps) {
  const {
    stream,
    isLoading: isMediaLoading,
    error: mediaError,
    isAudioMuted,
    isVideoOff,
    toggleAudio,
    toggleVideo,
    retry,
  } = useLocalMedia({ enabled: true });

  const { layout, toggleLayout, isAutoDetected } = useCallLayout();
  const [isInfoModalOpen, setIsInfoModalOpen] = useState<boolean>(initialModalOpen);

  // Local participant
  const localParticipant: ParticipantInfo = {
    id: "local-user",
    name: "You",
    isLocal: true,
    stream: stream,
    hasAudio: !isAudioMuted,
    hasVideo: !isVideoOff,
    connectionStatus: stream ? "connected" : "connecting",
  };

  // Remote participant (waiting for peer connection in Phase 2)
  const remoteParticipant: ParticipantInfo = {
    id: "remote-partner",
    name: "Partner",
    isLocal: false,
    stream: null,
    hasAudio: true,
    hasVideo: true,
    connectionStatus: "waiting",
  };

  const isWebcamLive = Boolean(stream) && !isVideoOff;

  return (
    <div
      className="fixed inset-0 z-30 flex flex-col items-center justify-between p-2.5 sm:p-6 bg-[radial-gradient(ellipse_at_center,_rgba(232,67,147,0.06)_0%,_rgba(4,2,10,1)_75%)] text-[var(--foreground)] animate-fade-in select-none overflow-hidden w-full max-w-full box-border"
      style={{
        paddingLeft: "max(0.625rem, env(safe-area-inset-left))",
        paddingRight: "max(0.625rem, env(safe-area-inset-right))",
        paddingTop: "max(0.625rem, env(safe-area-inset-top))",
        paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))",
      }}
    >
      {/* ── Top Bar ─────────────────────────────────────────────────── */}
      <header className="z-30 flex w-full max-w-6xl items-center justify-between px-1 pt-1 pb-2 min-w-0 shrink-0">
        <div className="flex items-center gap-1.5 shrink-0 min-w-0">
          <p className="text-xs uppercase tracking-[0.25em] text-[var(--accent-gold)] font-medium truncate">
            mi amor
          </p>
          <span className="hidden sm:inline text-[10px] text-[var(--text-muted)] tracking-wider">
            · Video Garden
          </span>
        </div>

        {/* Layout and Connection Status Badges */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center gap-1 sm:gap-1.5 rounded-full border border-[rgba(253,203,110,0.2)] bg-[rgba(10,6,18,0.5)] px-2 sm:px-3 py-1 text-[10px] sm:text-xs text-[var(--text-secondary)]">
            <span
              className={`h-2 w-2 rounded-full ${isWebcamLive
                ? "bg-emerald-400"
                : isMediaLoading
                  ? "bg-amber-400 animate-pulse"
                  : "bg-neutral-500"
                }`}
            />
            <span className="hidden sm:inline">
              {isMediaLoading
                ? "Camera Starting..."
                : isWebcamLive
                  ? "Webcam Active"
                  : "Camera Off"}
            </span>
            <span className="sm:hidden text-[9px]">
              {isMediaLoading ? "Starting..." : isWebcamLive ? "Active" : "Off"}
            </span>
          </div>

          <div
            onClick={toggleLayout}
            title="Click to toggle layout"
            className="flex items-center gap-1 rounded-full border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.04)] px-2 sm:px-3 py-1 text-[9px] sm:text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            <span>{layout === "desktop" ? "Side-by-Side" : "PiP"}</span>
            {isAutoDetected && <span className="opacity-50 text-[9px] hidden sm:inline">(Auto)</span>}
          </div>
        </div>
      </header>

      {/* ── Camera Permission / Device Notice (if any error) ────────── */}
      {mediaError && (
        <div className="z-40 mb-2 flex w-full max-w-xl items-center justify-between gap-3 rounded-2xl border border-[rgba(232,67,147,0.4)] bg-[rgba(232,67,147,0.15)] px-4 py-2 text-xs text-[var(--text-primary)] backdrop-blur-md shadow-lg min-w-0 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0">📷</span>
            <span className="text-[11px] sm:text-xs truncate">{mediaError}</span>
          </div>
          <button
            onClick={retry}
            className="shrink-0 rounded-full border border-[rgba(253,203,110,0.4)] bg-[rgba(253,203,110,0.2)] px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium text-[var(--text-primary)] hover:bg-[rgba(253,203,110,0.3)] transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* ── Main Video Call Arena ─────────────────────────────────────── */}
      <main className="relative flex-1 w-full max-w-6xl flex items-center justify-center min-h-0 min-w-0 py-1 sm:py-2 overflow-hidden box-border">
        {layout === "desktop" ? (
          /* ── Laptop/Desktop — Layout A: Side-by-Side Equal Importance ─── */
          <div className="grid h-full w-full max-w-full grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 lg:gap-6 items-center justify-center min-w-0 overflow-hidden">
            {/* Local participant */}
            <VideoParticipantPanel
              participant={localParticipant}
              className="h-full w-full max-w-full min-h-[140px] max-h-[72vh] md:aspect-auto"
            />
            {/* Remote participant */}
            <VideoParticipantPanel
              participant={remoteParticipant}
              className="h-full w-full max-w-full min-h-[140px] max-h-[72vh] md:aspect-auto"
            />
          </div>
        ) : (
          /* ── Mobile — Layout B: Primary Partner + Floating PiP ───────── */
          <div className="relative h-full w-full max-w-full flex items-center justify-center overflow-hidden rounded-2xl sm:rounded-3xl border border-[rgba(253,203,110,0.1)] min-w-0">
            {/* Primary View: Partner */}
            <VideoParticipantPanel
              participant={remoteParticipant}
              className="h-full w-full max-w-full"
            />

            {/* Floating Picture-in-Picture: Local User */}
            <div className="absolute top-3 right-3 sm:top-5 sm:right-5 z-20 w-24 h-36 sm:w-36 sm:h-52 shadow-2xl">
              <VideoParticipantPanel
                participant={localParticipant}
                className="h-full w-full"
                isFloating={true}
              />
            </div>
          </div>
        )}
      </main>

      {/* ── Bottom Controls Bar ───────────────────────────────────────── */}
      <footer className="z-30 flex w-full items-center justify-center pt-2 pb-1 min-w-0">
        <CallControls
          isAudioMuted={isAudioMuted}
          isVideoOff={isVideoOff}
          layout={layout}
          onToggleAudio={toggleAudio}
          onToggleVideo={toggleVideo}
          onToggleLayout={toggleLayout}
          onLeaveCall={onReturnToGarden}
          onOpenInfo={() => setIsInfoModalOpen(true)}
        />
      </footer>

      {/* ── Feature Architecture Modal ────────────────────────────────── */}
      <ArchitectureModal
        isOpen={isInfoModalOpen}
        onClose={() => setIsInfoModalOpen(false)}
      />
    </div>
  );
}
