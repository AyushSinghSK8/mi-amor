"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useCallLayout } from "@/hooks/useCallLayout";
import { useLiveKitRoom } from "@/hooks/useLiveKitRoom";
import { useHandTracking } from "@/hooks/useHandTracking";
import { FlowerType } from "@/components/garden/flowers/types";
import { TwoHandGestureDetector } from "@/lib/handTracking/twoHandGestureDetector";
import { HandTrackingResult } from "@/lib/handTracking/types";
import VideoParticipantPanel from "./VideoParticipantPanel";
import CallControls from "./CallControls";
import ArchitectureModal from "./ArchitectureModal";
import HandTrackingIndicator from "./HandTrackingIndicator";

const FLOWER_ORDER: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

const FLOWER_EMOJIS: Record<FlowerType, string> = {
  lily: "🌸",
  rose: "🌹",
  daisy: "🌼",
  tulip: "🌷",
};

interface VideoCallRoomProps {
  onReturnToGarden: () => void;
  initialModalOpen?: boolean;
  initialRoomId?: string;
  initialSelectedFlower?: FlowerType;
}

export default function VideoCallRoom({
  onReturnToGarden,
  initialModalOpen = false,
  initialRoomId,
  initialSelectedFlower = "lily",
}: VideoCallRoomProps) {
  // Determine or generate unique room ID with safe SSR hydration
  const [roomId, setRoomId] = useState<string>(() => initialRoomId || "");

  useEffect(() => {
    if (!roomId) {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get("room");
      const chosen = roomParam || `amor-${Math.random().toString(36).substring(2, 8)}`;
      queueMicrotask(() => {
        setRoomId(chosen);
      });
    }
  }, [roomId]);

  // Keep URL updated with room ID for instant sharing
  useEffect(() => {
    if (typeof window !== "undefined" && roomId) {
      const url = new URL(window.location.href);
      if (url.searchParams.get("room") !== roomId) {
        url.searchParams.set("room", roomId);
        url.searchParams.set("scene", "call");
        window.history.replaceState({}, "", url.toString());
      }
    }
  }, [roomId]);

  const {
    roomName,
    inviteLink,
    isLiveKitConfigured,
    connectionStatus,
    localParticipant,
    remoteParticipant,
    isAudioMuted,
    isVideoOff,
    error: mediaError,
    toggleAudio,
    toggleVideo,
    disconnect,
    retry,
  } = useLiveKitRoom({
    enabled: true,
    roomId,
    participantName: "You",
  });

  const { layout, toggleLayout, isAutoDetected } = useCallLayout();
  const [isInfoModalOpen, setIsInfoModalOpen] = useState<boolean>(initialModalOpen);
  const [isInviteCopied, setIsInviteCopied] = useState<boolean>(false);
  const [localVideoEl, setLocalVideoEl] = useState<HTMLVideoElement | null>(null);
  const [isDebugActive, setIsDebugActive] = useState<boolean>(false);

  const isWebcamLive = Boolean(localParticipant.stream) && !isVideoOff;
  const isMediaLoading = connectionStatus === "connecting" && !localParticipant.stream;

  // ── Gesture & Independent Per-Hand Flower State (Phase 4 Milestone 1) ──
  const [handSelections, setHandSelections] = useState<{
    Left: { flower: FlowerType; isSummoned: boolean; isDetected: boolean };
    Right: { flower: FlowerType; isSummoned: boolean; isDetected: boolean };
  }>({
    Left: {
      flower: initialSelectedFlower || "lily",
      isSummoned: false,
      isDetected: false,
    },
    Right: {
      flower: initialSelectedFlower || "lily",
      isSummoned: false,
      isDetected: false,
    },
  });

  const [isOfferingDetected, setIsOfferingDetected] = useState<boolean>(false);
  const [lastAction, setLastAction] = useState<{
    type: "summon" | "cycle" | "offer";
    message: string;
    flower: FlowerType;
    hand?: "Left" | "Right";
    timestamp: number;
  } | null>(null);

  const handSelectionsRef = useRef(handSelections);
  useEffect(() => {
    handSelectionsRef.current = handSelections;
  }, [handSelections]);

  const twoHandDetectorRef = useRef<TwoHandGestureDetector>(new TwoHandGestureDetector());
  const prevOfferingRef = useRef<boolean>(false);
  const actionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleTriggerAction = useCallback(
    (
      type: "summon" | "cycle" | "offer",
      message: string,
      flower: FlowerType,
      hand?: "Left" | "Right"
    ) => {
      setLastAction({ type, message, flower, hand, timestamp: Date.now() });
      if (actionTimeoutRef.current) clearTimeout(actionTimeoutRef.current);
      actionTimeoutRef.current = setTimeout(() => {
        setLastAction(null);
      }, 3000);
    },
    []
  );

  const cycleHandFlower = useCallback(
    (side: "Left" | "Right") => {
      const prevFlower = handSelectionsRef.current[side].flower;
      const nextIdx = (FLOWER_ORDER.indexOf(prevFlower) + 1) % FLOWER_ORDER.length;
      const nextFlower = FLOWER_ORDER[nextIdx];

      const updated = {
        ...handSelectionsRef.current,
        [side]: {
          ...handSelectionsRef.current[side],
          flower: nextFlower,
        },
      };
      handSelectionsRef.current = updated;
      setHandSelections(updated);
      handleTriggerAction(
        "cycle",
        `${side} Hand: Switched to ${nextFlower.toUpperCase()}`,
        nextFlower,
        side
      );
    },
    [handleTriggerAction]
  );

  useEffect(() => {
    return () => {
      if (actionTimeoutRef.current) clearTimeout(actionTimeoutRef.current);
    };
  }, []);

  const handleTrackingResults = useCallback(
    (result: HandTrackingResult) => {
      let isLeftDetected = false;
      let isRightDetected = false;
      let isLeftSummoned = false;
      let isRightSummoned = false;

      // Map hands deterministically by stabilized handedness
      for (let i = 0; i < result.hands.length; i++) {
        const hand = result.hands[i];
        let side: "Left" | "Right" =
          hand.stabilizedHandedness || hand.handedness || (i === 0 ? "Right" : "Left");

        // Spatial disambiguation fallback if both hands report identical handedness
        if (
          result.hands.length === 2 &&
          result.hands[0].stabilizedHandedness === result.hands[1].stabilizedHandedness
        ) {
          const otherHand = result.hands[1 - i];
          side = hand.landmarks[0].x < otherHand.landmarks[0].x ? "Right" : "Left";
        }

        if (side === "Left") {
          isLeftDetected = true;
          if (hand.gesture?.name === "OPEN_PALM" && hand.gesture?.isConfirmed) {
            isLeftSummoned = true;
          }
          if (hand.gesture?.name === "CLOSED_FIST" && hand.gesture?.justTriggered) {
            cycleHandFlower("Left");
          }
        } else {
          isRightDetected = true;
          if (hand.gesture?.name === "OPEN_PALM" && hand.gesture?.isConfirmed) {
            isRightSummoned = true;
          }
          if (hand.gesture?.name === "CLOSED_FIST" && hand.gesture?.justTriggered) {
            cycleHandFlower("Right");
          }
        }
      }

      // Check summon transitions for toast notifications
      const prevLeft = handSelectionsRef.current.Left;
      const prevRight = handSelectionsRef.current.Right;

      if (isLeftSummoned && !prevLeft.isSummoned) {
        handleTriggerAction(
          "summon",
          `Left Hand: Summoned ${prevLeft.flower.toUpperCase()} ✨`,
          prevLeft.flower,
          "Left"
        );
      }
      if (isRightSummoned && !prevRight.isSummoned) {
        handleTriggerAction(
          "summon",
          `Right Hand: Summoned ${prevRight.flower.toUpperCase()} ✨`,
          prevRight.flower,
          "Right"
        );
      }

      // Synchronize detection and summon states with React only when changed
      if (
        isLeftDetected !== prevLeft.isDetected ||
        isRightDetected !== prevRight.isDetected ||
        isLeftSummoned !== prevLeft.isSummoned ||
        isRightSummoned !== prevRight.isSummoned
      ) {
        const nextState = {
          Left: {
            ...handSelectionsRef.current.Left,
            isDetected: isLeftDetected,
            isSummoned: isLeftSummoned,
          },
          Right: {
            ...handSelectionsRef.current.Right,
            isDetected: isRightDetected,
            isSummoned: isRightSummoned,
          },
        };
        handSelectionsRef.current = nextState;
        setHandSelections(nextState);
      }

      // Two-Hand Offering Gesture Detection
      const thStatus = twoHandDetectorRef.current.process(result);
      if (thStatus.isProximityDetected !== prevOfferingRef.current) {
        prevOfferingRef.current = thStatus.isProximityDetected;
        setIsOfferingDetected(thStatus.isProximityDetected);
      }

      if (thStatus.justTriggered) {
        const rightFlower = handSelectionsRef.current.Right.flower;
        const leftFlower = handSelectionsRef.current.Left.flower;
        const offerMsg =
          leftFlower === rightFlower
            ? `Offered ${rightFlower.toUpperCase()} to Bouquet 💐`
            : `Offered ${rightFlower.toUpperCase()} & ${leftFlower.toUpperCase()} to Bouquet 💐`;
        handleTriggerAction("offer", offerMsg, rightFlower);
      }
    },
    [cycleHandFlower, handleTriggerAction]
  );

  // MediaPipe Hand Tracking (Active ONLY within Video Call Room)
  const {
    status: trackingStatus,
    errorMessage: trackingError,
    handsCount,
    fps: trackingFps,
    latestResultRef,
    isGpuAccelerated,
    activeGesture,
  } = useHandTracking({
    videoElement: localVideoEl,
    enabled: isWebcamLive,
    onResults: handleTrackingResults,
  });
  const handleShareInvite = useCallback(async () => {
    if (!inviteLink) return;

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: "mi amor · Video Garden",
          text: "Join me in our interactive video garden 💕",
          url: inviteLink,
        });
        setIsInviteCopied(true);
        setTimeout(() => setIsInviteCopied(false), 2500);
        return;
      } catch {
        // Fallback to clipboard if user cancels or share fails
      }
    }

    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(inviteLink);
        setIsInviteCopied(true);
        setTimeout(() => setIsInviteCopied(false), 2500);
      } catch (err) {
        console.warn("Failed to copy link:", err);
      }
    }
  }, [inviteLink]);

  const handleLeaveCall = useCallback(() => {
    disconnect();
    onReturnToGarden();
  }, [disconnect, onReturnToGarden]);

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
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          <p className="text-xs uppercase tracking-[0.25em] text-[var(--accent-gold)] font-medium truncate">
            mi amor
          </p>
          <span className="hidden sm:inline text-[10px] text-[var(--text-muted)] tracking-wider">
            · Room: {roomName}
          </span>
        </div>

        {/* Layout, Share and Connection Status Badges */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Quick Copy Link pill */}
          <button
            onClick={handleShareInvite}
            title="Click to copy invitation link"
            className={`flex items-center gap-1.5 rounded-full px-2 sm:px-3 py-1 text-[9px] sm:text-xs font-light transition-all cursor-pointer ${
              isInviteCopied
                ? "bg-[rgba(0,184,148,0.2)] text-[#00b894] border border-[#00b894]"
                : "border border-[rgba(253,203,110,0.25)] bg-[rgba(253,203,110,0.08)] text-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.18)]"
            }`}
          >
            {isInviteCopied ? (
              <span>✓ Link Copied!</span>
            ) : (
              <>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
                <span className="hidden sm:inline">Invite Partner</span>
                <span className="sm:hidden">Share</span>
              </>
            )}
          </button>

          {/* Camera Status */}
          <div className="flex items-center gap-1 sm:gap-1.5 rounded-full border border-[rgba(253,203,110,0.2)] bg-[rgba(10,6,18,0.5)] px-2 sm:px-3 py-1 text-[10px] sm:text-xs text-[var(--text-secondary)]">
            <span
              className={`h-2 w-2 rounded-full ${
                isWebcamLive
                  ? "bg-emerald-400"
                  : isMediaLoading
                    ? "bg-amber-400 animate-pulse"
                    : "bg-neutral-500"
              }`}
            />
            <span className="hidden sm:inline">
              {isMediaLoading
                ? "Connecting..."
                : isWebcamLive
                  ? "Webcam Active"
                  : "Camera Off"}
            </span>
            <span className="sm:hidden text-[9px]">
              {isMediaLoading ? "Connecting..." : isWebcamLive ? "Active" : "Off"}
            </span>
          </div>

          {/* Hand Tracking Status & Debug Toggle */}
          <HandTrackingIndicator
            status={trackingStatus}
            handsCount={handsCount}
            fps={trackingFps}
            isGpuAccelerated={isGpuAccelerated}
            isDebugActive={isDebugActive}
            onToggleDebug={() => setIsDebugActive((prev) => !prev)}
            errorMessage={trackingError}
            activeGesture={activeGesture}
          />

          {/* Layout switcher */}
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

      {/* ── LiveKit Environment Credentials Notice (if not yet configured) ── */}
      {!isLiveKitConfigured && (
        <div className="z-40 mb-2 flex w-full max-w-xl items-center justify-between gap-2.5 rounded-2xl border border-[rgba(253,203,110,0.3)] bg-[rgba(253,203,110,0.06)] px-3.5 py-1.5 text-[11px] text-[var(--text-secondary)] backdrop-blur-md shadow-md min-w-0 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0 text-xs">✨</span>
            <p className="text-[10px] sm:text-[11px] text-[var(--text-muted)] truncate">
              <strong className="text-[var(--accent-gold)] font-medium">Local Preview:</strong> Add LiveKit credentials in <code className="text-[var(--text-primary)]">.env.local</code> for 2-device calling.
            </p>
          </div>
          <button
            onClick={() => setIsInfoModalOpen(true)}
            className="shrink-0 rounded-full border border-[rgba(253,203,110,0.35)] bg-[rgba(253,203,110,0.15)] px-2.5 py-0.5 text-[9px] font-medium text-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.25)] transition-colors cursor-pointer"
          >
            Info
          </button>
        </div>
      )}

      {/* ── Camera Permission / Device Notice (if any error) ────────── */}
      {mediaError && (
        <div className="z-40 mb-2 flex w-full max-w-xl items-center justify-between gap-3 rounded-2xl border border-[rgba(232,67,147,0.4)] bg-[rgba(232,67,147,0.15)] px-4 py-2 text-xs text-[var(--text-primary)] backdrop-blur-md shadow-lg min-w-0 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0">📷</span>
            <span className="text-[11px] sm:text-xs truncate">{mediaError}</span>
          </div>
          <button
            onClick={retry}
            className="shrink-0 rounded-full border border-[rgba(253,203,110,0.4)] bg-[rgba(253,203,110,0.2)] px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium text-[var(--text-primary)] hover:bg-[rgba(253,203,110,0.3)] transition-colors cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* ── Phase 4 Milestone 1: Gesture & Interaction Diagnostic HUD ── */}
      <div className="z-30 mb-1 flex items-center justify-center shrink-0">
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 rounded-full border border-[rgba(253,203,110,0.25)] bg-[rgba(10,6,18,0.7)] px-3 sm:px-4 py-1 text-[11px] sm:text-xs text-[var(--text-secondary)] shadow-lg backdrop-blur-md select-none transition-all">
          {/* ── Left Hand Badge ── */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] tracking-wider">
              Left:
            </span>
            {handSelections.Left.isDetected ? (
              <button
                type="button"
                className="flex items-center gap-1 cursor-pointer bg-transparent border-0 p-0 text-inherit hover:opacity-80 transition-opacity"
                title="Left Hand · Click or Closed Fist ✊ to cycle"
                onClick={() => cycleHandFlower("Left")}
              >
                <span>{FLOWER_EMOJIS[handSelections.Left.flower]}</span>
                <span className="font-medium uppercase tracking-wider text-[var(--accent-gold)]">
                  {handSelections.Left.flower}
                </span>
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ml-0.5 ${
                    handSelections.Left.isSummoned
                      ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                      : "bg-neutral-600"
                  }`}
                  title={handSelections.Left.isSummoned ? "Summoned" : "Dormant"}
                />
                <span className="text-[9px] text-[var(--text-muted)] hidden md:inline">
                  {handSelections.Left.isSummoned ? "✨" : "(✊)"}
                </span>
              </button>
            ) : (
              <span className="text-[10px] text-[var(--text-muted)] italic opacity-60">
                (Not Detected)
              </span>
            )}
          </div>

          <span className="text-[rgba(255,255,255,0.2)]">|</span>

          {/* ── Right Hand Badge ── */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] tracking-wider">
              Right:
            </span>
            {handSelections.Right.isDetected ? (
              <button
                type="button"
                className="flex items-center gap-1 cursor-pointer bg-transparent border-0 p-0 text-inherit hover:opacity-80 transition-opacity"
                title="Right Hand · Click or Closed Fist ✊ to cycle"
                onClick={() => cycleHandFlower("Right")}
              >
                <span>{FLOWER_EMOJIS[handSelections.Right.flower]}</span>
                <span className="font-medium uppercase tracking-wider text-[var(--accent-gold)]">
                  {handSelections.Right.flower}
                </span>
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ml-0.5 ${
                    handSelections.Right.isSummoned
                      ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                      : "bg-neutral-600"
                  }`}
                  title={handSelections.Right.isSummoned ? "Summoned" : "Dormant"}
                />
                <span className="text-[9px] text-[var(--text-muted)] hidden md:inline">
                  {handSelections.Right.isSummoned ? "✨" : "(✊)"}
                </span>
              </button>
            ) : (
              <span className="text-[10px] text-[var(--text-muted)] italic opacity-60">
                (Not Detected)
              </span>
            )}
          </div>

          <span className="text-[rgba(255,255,255,0.2)]">|</span>

          {/* ── Two-Hand Offering Status ── */}
          <div
            className="flex items-center gap-1.5"
            title={
              isOfferingDetected
                ? "Both hands together in offering pose"
                : "Bring both hands together to offer to bouquet"
            }
          >
            <span
              className={`h-2 w-2 rounded-full transition-colors ${
                isOfferingDetected
                  ? "bg-[var(--accent-rose)] animate-pulse shadow-[0_0_8px_rgba(232,67,147,0.8)]"
                  : "bg-neutral-600"
              }`}
            />
            <span
              className={
                isOfferingDetected
                  ? "text-[var(--accent-rose)] font-medium"
                  : "text-[var(--text-muted)]"
              }
            >
              {isOfferingDetected ? "👐 Offering" : "Hands Apart"}
            </span>
          </div>

          {/* ── Triggered Action Toast Banner ── */}
          {lastAction && (
            <>
              <span className="text-[rgba(255,255,255,0.2)]">|</span>
              <div className="flex items-center gap-1.5 rounded-full bg-[rgba(253,203,110,0.15)] border border-[rgba(253,203,110,0.35)] px-2.5 py-0.5 text-[10px] sm:text-[11px] text-[var(--accent-gold)] font-medium animate-fade-in shadow-sm">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-gold)] animate-ping" />
                <span>{lastAction.message}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Main Video Call Arena ─────────────────────────────────────── */}
      <main className="relative flex-1 w-full max-w-6xl flex items-center justify-center min-h-0 min-w-0 py-1 sm:py-2 overflow-hidden box-border">
        {layout === "desktop" ? (
          /* ── Laptop/Desktop — Layout A: Side-by-Side Equal Importance ─── */
          <div className="grid h-full w-full max-w-full grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 lg:gap-6 items-center justify-center min-w-0 overflow-hidden">
            {/* Local participant */}
            <VideoParticipantPanel
              participant={localParticipant}
              className="h-full w-full max-w-full min-h-[140px] max-h-[72vh] md:aspect-auto"
              onVideoRef={setLocalVideoEl}
              latestTrackingResultRef={latestResultRef}
              isDebugActive={isDebugActive}
            />
            {/* Remote participant */}
            <VideoParticipantPanel
              participant={remoteParticipant}
              className="h-full w-full max-w-full min-h-[140px] max-h-[72vh] md:aspect-auto"
              onCopyInvite={handleShareInvite}
              isInviteCopied={isInviteCopied}
            />
          </div>
        ) : (
          /* ── Mobile — Layout B: Primary Partner + Floating PiP ───────── */
          <div className="relative h-full w-full max-w-full flex items-center justify-center overflow-hidden rounded-2xl sm:rounded-3xl border border-[rgba(253,203,110,0.1)] min-w-0">
            {/* Primary View: Partner */}
            <VideoParticipantPanel
              participant={remoteParticipant}
              className="h-full w-full max-w-full"
              onCopyInvite={handleShareInvite}
              isInviteCopied={isInviteCopied}
            />

            {/* Floating Picture-in-Picture: Local User */}
            <div className="absolute top-3 right-3 sm:top-5 sm:right-5 z-20 w-24 h-36 sm:w-36 sm:h-52 shadow-2xl">
              <VideoParticipantPanel
                participant={localParticipant}
                className="h-full w-full"
                isFloating={true}
                onVideoRef={setLocalVideoEl}
                latestTrackingResultRef={latestResultRef}
                isDebugActive={isDebugActive}
              />
            </div>
          </div>
        )}
      </main>

      {/* ── Bottom Controls Bar ───────────────────────────────────────── */}
      <footer className="z-30 flex w-full items-center justify-center pt-2 pb-1 min-w-0 shrink-0">
        <CallControls
          isAudioMuted={isAudioMuted}
          isVideoOff={isVideoOff}
          layout={layout}
          onToggleAudio={toggleAudio}
          onToggleVideo={toggleVideo}
          onToggleLayout={toggleLayout}
          onLeaveCall={handleLeaveCall}
          onOpenInfo={() => setIsInfoModalOpen(true)}
          onCopyInvite={handleShareInvite}
          isInviteCopied={isInviteCopied}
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
