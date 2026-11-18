"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useCallLayout } from "@/hooks/useCallLayout";
import { useLiveKitRoom } from "@/hooks/useLiveKitRoom";
import { useHandTracking } from "@/hooks/useHandTracking";
import { FlowerType } from "@/components/garden/flowers/types";
import { TwoHandGestureDetector, TwoHandGestureStatus } from "@/lib/handTracking/twoHandGestureDetector";
import { HandTrackingResult } from "@/lib/handTracking/types";
import { PalmPoseValidator, PalmPoseTelemetry } from "@/lib/handTracking/palmPoseValidator";
import {
  HandFlowerState,
  PalmAnchor,
  FlowerSyncMessage,
  encodeFlowerSyncMessage,
  decodeFlowerSyncMessage,
} from "@/lib/call/flowerSyncTypes";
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

  // ── Flower Synchronization Refs & States (Phase 4 Milestone 2) ──
  const localSeqRef = useRef<number>(0);
  const remoteLastSeqRef = useRef<{ Left: number; Right: number; state: number }>({
    Left: 0,
    Right: 0,
    state: 0,
  });
  const lastMoveSendTimeRef = useRef<{ Left: number; Right: number }>({ Left: 0, Right: 0 });
  const lastMovePosRef = useRef<{
    Left?: { x: number; y: number };
    Right?: { x: number; y: number };
  }>({});

  const localHandFlowerRef = useRef<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  }>({
    Left: {
      flower: initialSelectedFlower || "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
    Right: {
      flower: initialSelectedFlower || "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
  });

  const remoteHandFlowerRef = useRef<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  }>({
    Left: {
      flower: "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
    Right: {
      flower: "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
  });

  const [remoteHandSelections, setRemoteHandSelections] = useState<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  }>({
    Left: {
      flower: "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
    Right: {
      flower: "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
  });

  const publishDataRef = useRef<
    (data: Uint8Array, options?: { reliable?: boolean; topic?: string }) => Promise<void>
  >(async () => {});

  const sendFlowerSync = useCallback(
    (msg: FlowerSyncMessage, options?: { reliable?: boolean }) => {
      void publishDataRef.current(encodeFlowerSyncMessage(msg), options);
    },
    [],
  );

  const handleRemoteDataReceived = useCallback(
    (payload: Uint8Array) => {
      const msg = decodeFlowerSyncMessage(payload);
      if (!msg) return;

      // Ignore self-echoed messages
      if (msg.senderId === "local-user") return;

      const hand = msg.hand;
      const lastSeq = remoteLastSeqRef.current[hand || "state"] || 0;
      if (msg.seq <= lastSeq) {
        return;
      }
      remoteLastSeqRef.current[hand || "state"] = msg.seq;

      if (msg.type === "STATE_REQ") {
        // Partner joined/reconnected: send our current summoned flowers state
        sendFlowerSync(
          {
            type: "STATE_SYNC",
            senderId: "local-user",
            timestamp: Date.now(),
            seq: ++localSeqRef.current,
            snapshot: {
              Left: {
                flower: localHandFlowerRef.current.Left.flower,
                isSummoned: localHandFlowerRef.current.Left.isSummoned,
                anchor: localHandFlowerRef.current.Left.anchor,
              },
              Right: {
                flower: localHandFlowerRef.current.Right.flower,
                isSummoned: localHandFlowerRef.current.Right.isSummoned,
                anchor: localHandFlowerRef.current.Right.anchor,
              },
            },
          },
          { reliable: true },
        );
        return;
      }

      if (msg.type === "STATE_SYNC" && msg.snapshot) {
        const snap = msg.snapshot;
        remoteHandFlowerRef.current = {
          Left: {
            flower: snap.Left.flower,
            isSummoned: snap.Left.isSummoned,
            isDetected: snap.Left.isSummoned,
            anchor: snap.Left.anchor || null,
          },
          Right: {
            flower: snap.Right.flower,
            isSummoned: snap.Right.isSummoned,
            isDetected: snap.Right.isSummoned,
            anchor: snap.Right.anchor || null,
          },
        };
        setRemoteHandSelections({ ...remoteHandFlowerRef.current });
        return;
      }

      if (!hand) return;

      if (msg.type === "SUMMON") {
        remoteHandFlowerRef.current[hand] = {
          ...remoteHandFlowerRef.current[hand],
          flower: msg.flower || remoteHandFlowerRef.current[hand].flower,
          isSummoned: true,
          isDetected: true,
          anchor: msg.anchor || remoteHandFlowerRef.current[hand].anchor,
        };
        setRemoteHandSelections({ ...remoteHandFlowerRef.current });
      } else if (msg.type === "CYCLE") {
        remoteHandFlowerRef.current[hand] = {
          ...remoteHandFlowerRef.current[hand],
          flower: msg.flower || remoteHandFlowerRef.current[hand].flower,
          anchor: msg.anchor || remoteHandFlowerRef.current[hand].anchor,
        };
        setRemoteHandSelections({ ...remoteHandFlowerRef.current });
      } else if (msg.type === "DISMISS") {
        remoteHandFlowerRef.current[hand] = {
          ...remoteHandFlowerRef.current[hand],
          isSummoned: false,
          anchor: null,
        };
        setRemoteHandSelections({ ...remoteHandFlowerRef.current });
      } else if (msg.type === "MOVE" && msg.anchor) {
        remoteHandFlowerRef.current[hand].anchor = msg.anchor;
        remoteHandFlowerRef.current[hand].isDetected = true;
      }
    },
    [sendFlowerSync],
  );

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
    publishData,
  } = useLiveKitRoom({
    enabled: true,
    roomId,
    participantName: "You",
    onDataReceived: handleRemoteDataReceived,
  });

  useEffect(() => {
    publishDataRef.current = publishData;
  }, [publishData]);

  // Recover or reset remote flowers on connection state change
  useEffect(() => {
    if (remoteParticipant.connectionStatus === "connected") {
      sendFlowerSync(
        {
          type: "STATE_REQ",
          senderId: localParticipant.id,
          timestamp: Date.now(),
          seq: ++localSeqRef.current,
        },
        { reliable: true },
      );
    } else {
      remoteHandFlowerRef.current = {
        Left: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
        Right: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
      };
      setRemoteHandSelections({ ...remoteHandFlowerRef.current });
      remoteLastSeqRef.current = { Left: 0, Right: 0, state: 0 };
    }
  }, [remoteParticipant.connectionStatus, localParticipant.id, sendFlowerSync]);

  const { layout, toggleLayout, isAutoDetected } = useCallLayout();
  const [isInfoModalOpen, setIsInfoModalOpen] = useState<boolean>(initialModalOpen);
  const [isInviteCopied, setIsInviteCopied] = useState<boolean>(false);
  const [localVideoEl, setLocalVideoEl] = useState<HTMLVideoElement | null>(null);
  const [isDebugActive, setIsDebugActive] = useState<boolean>(false);

  const isWebcamLive = Boolean(localParticipant.stream) && !isVideoOff;
  const isMediaLoading = connectionStatus === "connecting" && !localParticipant.stream;

  // ── Gesture & Independent Per-Hand Flower State (Phase 4 Milestone 1 & 2) ──
  const [handSelections, setHandSelections] = useState<{
    Left: HandFlowerState;
    Right: HandFlowerState;
  }>({
    Left: {
      flower: initialSelectedFlower || "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
    },
    Right: {
      flower: initialSelectedFlower || "lily",
      isSummoned: false,
      isDetected: false,
      anchor: null,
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
  const leftPalmValidatorRef = useRef<PalmPoseValidator>(new PalmPoseValidator(3, 5));
  const rightPalmValidatorRef = useRef<PalmPoseValidator>(new PalmPoseValidator(3, 5));
  const lastCycleTimeRef = useRef<{ Left: number; Right: number }>({ Left: 0, Right: 0 });
  const prevOfferingRef = useRef<boolean>(false);
  const actionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [palmTelemetry, setPalmTelemetry] = useState<{
    Left: PalmPoseTelemetry | null;
    Right: PalmPoseTelemetry | null;
  }>({ Left: null, Right: null });
  const [twoHandTelemetry, setTwoHandTelemetry] = useState<TwoHandGestureStatus | null>(null);
  const lastTelemetryUpdateRef = useRef<number>(0);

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
      lastCycleTimeRef.current[side] = Date.now();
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
      localHandFlowerRef.current[side].flower = nextFlower;
      setHandSelections(updated);
      handleTriggerAction(
        "cycle",
        `${side} Hand: Switched to ${nextFlower.toUpperCase()}`,
        nextFlower,
        side,
      );

      sendFlowerSync(
        {
          type: "CYCLE",
          senderId: localParticipant.id,
          hand: side,
          flower: nextFlower,
          isSummoned: localHandFlowerRef.current[side].isSummoned,
          anchor: localHandFlowerRef.current[side].anchor || undefined,
          timestamp: Date.now(),
          seq: ++localSeqRef.current,
        },
        { reliable: true },
      );
    },
    [handleTriggerAction, localParticipant.id, sendFlowerSync],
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
      let leftAnchor: PalmAnchor | null = null;
      let rightAnchor: PalmAnchor | null = null;
      let leftPoseData: PalmPoseTelemetry | null = null;
      let rightPoseData: PalmPoseTelemetry | null = null;

      const prevLeft = handSelectionsRef.current.Left;
      const prevRight = handSelectionsRef.current.Right;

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

        const validator =
          side === "Left" ? leftPalmValidatorRef.current : rightPalmValidatorRef.current;
        const pose = validator.evaluate(hand.landmarks, side, hand.worldLandmarks);

        const anchor: PalmAnchor = {
          x: pose.palmCenter.x,
          y: pose.palmCenter.y,
          z: pose.palmCenter.z,
          span: pose.handSpan,
          normal: pose.palmarNormal,
          vFingerY: pose.diagnostics?.vFingerY,
        };

        if (side === "Left") {
          isLeftDetected = true;
          leftAnchor = anchor;
          isLeftSummoned = pose.isValid;
          leftPoseData = pose;
          if (hand.gesture?.name === "CLOSED_FIST" && hand.gesture?.justTriggered) {
            cycleHandFlower("Left");
          }
        } else {
          isRightDetected = true;
          rightAnchor = anchor;
          isRightSummoned = pose.isValid;
          rightPoseData = pose;
          if (hand.gesture?.name === "CLOSED_FIST" && hand.gesture?.justTriggered) {
            cycleHandFlower("Right");
          }
        }
      }

      // Reset validator state if hand is lost from camera view
      if (!isLeftDetected) {
        leftPalmValidatorRef.current.reset();
      }
      if (!isRightDetected) {
        rightPalmValidatorRef.current.reset();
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

      // Throttled real-time telemetry update for measurable development HUD (~10fps)
      const nowTs = Date.now();
      if (nowTs - lastTelemetryUpdateRef.current >= 100) {
        lastTelemetryUpdateRef.current = nowTs;
        setPalmTelemetry({
          Left: isLeftDetected ? leftPoseData : null,
          Right: isRightDetected ? rightPoseData : null,
        });
        setTwoHandTelemetry(result.hands && result.hands.length >= 2 ? thStatus : null);
      }

      // Update local hand flower ref for zero-latency 60fps overlay rendering
      localHandFlowerRef.current.Left.isDetected = isLeftDetected;
      localHandFlowerRef.current.Left.isSummoned = isLeftSummoned;
      localHandFlowerRef.current.Left.anchor = isLeftDetected ? leftAnchor : null;
      localHandFlowerRef.current.Right.isDetected = isRightDetected;
      localHandFlowerRef.current.Right.isSummoned = isRightSummoned;
      localHandFlowerRef.current.Right.anchor = isRightDetected ? rightAnchor : null;

      // Check summon transitions for toast notifications & DataChannel broadcasts
      if (isLeftSummoned && !prevLeft.isSummoned) {
        const justCycled = Date.now() - lastCycleTimeRef.current.Left < 2000;
        if (!justCycled) {
          handleTriggerAction(
            "summon",
            `Left Hand: Summoned ${prevLeft.flower.toUpperCase()} ✨`,
            prevLeft.flower,
            "Left",
          );
        }
        sendFlowerSync(
          {
            type: "SUMMON",
            senderId: localParticipant.id,
            hand: "Left",
            flower: prevLeft.flower,
            isSummoned: true,
            anchor: leftAnchor || undefined,
            timestamp: Date.now(),
            seq: ++localSeqRef.current,
          },
          { reliable: true },
        );
      } else if (!isLeftSummoned && prevLeft.isSummoned) {
        sendFlowerSync(
          {
            type: "DISMISS",
            senderId: localParticipant.id,
            hand: "Left",
            timestamp: Date.now(),
            seq: ++localSeqRef.current,
          },
          { reliable: true },
        );
      }

      if (isRightSummoned && !prevRight.isSummoned) {
        const justCycled = Date.now() - lastCycleTimeRef.current.Right < 2000;
        if (!justCycled) {
          handleTriggerAction(
            "summon",
            `Right Hand: Summoned ${prevRight.flower.toUpperCase()} ✨`,
            prevRight.flower,
            "Right",
          );
        }
        sendFlowerSync(
          {
            type: "SUMMON",
            senderId: localParticipant.id,
            hand: "Right",
            flower: prevRight.flower,
            isSummoned: true,
            anchor: rightAnchor || undefined,
            timestamp: Date.now(),
            seq: ++localSeqRef.current,
          },
          { reliable: true },
        );
      } else if (!isRightSummoned && prevRight.isSummoned) {
        sendFlowerSync(
          {
            type: "DISMISS",
            senderId: localParticipant.id,
            hand: "Right",
            timestamp: Date.now(),
            seq: ++localSeqRef.current,
          },
          { reliable: true },
        );
      }

      // Throttled movement broadcasts (~20fps) when flowers are summoned
      const now = Date.now();
      if (isLeftSummoned && leftAnchor) {
        const lastTime = lastMoveSendTimeRef.current.Left;
        const lastPos = lastMovePosRef.current.Left;
        const dx = lastPos ? leftAnchor.x - lastPos.x : 1;
        const dy = lastPos ? leftAnchor.y - lastPos.y : 1;
        if (now - lastTime >= 50 && dx * dx + dy * dy >= 0.000004) {
          lastMoveSendTimeRef.current.Left = now;
          lastMovePosRef.current.Left = { x: leftAnchor.x, y: leftAnchor.y };
          sendFlowerSync(
            {
              type: "MOVE",
              senderId: localParticipant.id,
              hand: "Left",
              anchor: leftAnchor,
              timestamp: now,
              seq: ++localSeqRef.current,
            },
            { reliable: false },
          );
        }
      }

      if (isRightSummoned && rightAnchor) {
        const lastTime = lastMoveSendTimeRef.current.Right;
        const lastPos = lastMovePosRef.current.Right;
        const dx = lastPos ? rightAnchor.x - lastPos.x : 1;
        const dy = lastPos ? rightAnchor.y - lastPos.y : 1;
        if (now - lastTime >= 50 && dx * dx + dy * dy >= 0.000004) {
          lastMoveSendTimeRef.current.Right = now;
          lastMovePosRef.current.Right = { x: rightAnchor.x, y: rightAnchor.y };
          sendFlowerSync(
            {
              type: "MOVE",
              senderId: localParticipant.id,
              hand: "Right",
              anchor: rightAnchor,
              timestamp: now,
              seq: ++localSeqRef.current,
            },
            { reliable: false },
          );
        }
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
            anchor: isLeftDetected ? leftAnchor : null,
          },
          Right: {
            ...handSelectionsRef.current.Right,
            isDetected: isRightDetected,
            isSummoned: isRightSummoned,
            anchor: isRightDetected ? rightAnchor : null,
          },
        };
        handSelectionsRef.current = nextState;
        setHandSelections(nextState);
      }
    },
    [cycleHandFlower, handleTriggerAction, localParticipant.id, sendFlowerSync],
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

      {/* ── Real-Time Palm Pose Validation Telemetry HUD (Measurable Diagnostics) ── */}
      {(palmTelemetry.Left || palmTelemetry.Right || twoHandTelemetry) && (
        <div className="z-30 mb-1 flex items-center justify-center shrink-0 w-full max-w-4xl px-2">
          <div className="flex w-full flex-col sm:flex-row items-center justify-around gap-2 sm:gap-4 rounded-xl border border-[rgba(253,203,110,0.25)] bg-[rgba(10,6,18,0.85)] px-3 py-1.5 text-[10px] font-mono text-[var(--text-secondary)] shadow-lg backdrop-blur-md select-none transition-all">
            {(["Left", "Right"] as const).map((side) => {
              const telem = palmTelemetry[side];
              if (!telem) {
                return (
                  <div key={side} className="flex items-center gap-1.5 opacity-40">
                    <span className="font-semibold uppercase tracking-wider text-[var(--text-muted)]">{side}:</span>
                    <span>No hand</span>
                  </div>
                );
              }
              const d = telem.diagnostics;
              const isAccepted = telem.isValid;
              return (
                <div key={side} className="flex flex-col gap-0.5 min-w-0 max-w-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold uppercase tracking-wider text-[var(--accent-gold)]">{side}:</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider ${
                        isAccepted
                          ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 shadow-[0_0_8px_rgba(52,211,153,0.4)]"
                          : "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                      }`}
                    >
                      {isAccepted ? "ACCEPTED ✨" : "REJECTED"}
                    </span>
                    <span className="text-[9px] text-[var(--text-muted)]">
                      ({telem.holdFrames}/{d?.confirmFrames || 3}f)
                    </span>
                  </div>
                  <div className="text-[9px] text-[var(--text-muted)] truncate">
                    normal: (<span className={d && d.ny <= d.upwardGate ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>ny:{d ? d.ny.toFixed(2) : "0"}</span>, nz:{d ? d.nz.toFixed(2) : "0"}) | gate &le; {d ? d.upwardGate.toFixed(2) : "-0.78"}
                  </div>
                  <div className="text-[9px] text-[var(--text-muted)] truncate">
                    curl: <span className={d && d.maxCurl <= 0.45 ? "text-emerald-400" : "text-rose-400"}>{d ? d.maxCurl.toFixed(2) : "0"}</span> | fy: {d ? d.vFingerY.toFixed(2) : "0"} | ang: {d ? d.avgAngle.toFixed(0) : "0"}&deg;
                  </div>
                  {d && typeof d.palmX === "number" && typeof d.palmY === "number" && typeof d.wristX === "number" && typeof d.wristY === "number" && (
                    <div className="text-[8.5px] text-[var(--text-muted)] truncate">
                      dish: ({(d.palmX * 100).toFixed(0)}%, {(d.palmY * 100).toFixed(0)}%) | wrist: ({(d.wristX * 100).toFixed(0)}%, {(d.wristY * 100).toFixed(0)}%)
                    </div>
                  )}
                  {telem.rejectionReason && !isAccepted && (
                    <div className="text-[8.5px] text-rose-400/90 truncate italic">
                      &rarr; {telem.rejectionReason}
                    </div>
                  )}
                </div>
              );
            })}

            {/* ── Two-Hand Offering Gesture Diagnostics ── */}
            {twoHandTelemetry && (
              <div className="flex flex-col gap-0.5 border-t sm:border-t-0 sm:border-l border-[rgba(253,203,110,0.2)] pt-1.5 sm:pt-0 sm:pl-3 min-w-0 max-w-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold uppercase tracking-wider text-[var(--accent-gold)]">Offering:</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider ${
                      twoHandTelemetry.state === "TRIGGERED"
                        ? "bg-amber-400 text-stone-950 shadow-[0_0_8px_rgba(251,191,36,0.8)]"
                        : twoHandTelemetry.state === "HOLDING"
                          ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/50"
                          : twoHandTelemetry.state === "APPROACHING"
                            ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                            : twoHandTelemetry.state === "COOLDOWN"
                              ? "bg-purple-500/20 text-purple-300 border border-purple-500/40"
                              : "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                    }`}
                  >
                    {twoHandTelemetry.state}
                  </span>
                  <span className="text-[9px] text-[var(--text-muted)]">
                    ({twoHandTelemetry.holdFrames}/{twoHandTelemetry.minHoldFrames}f)
                  </span>
                </div>
                <div className="text-[9px] text-[var(--text-muted)] truncate">
                  wrist: {twoHandTelemetry.distance ? twoHandTelemetry.distance.wristDist.toFixed(3) : "0"} | palm:{" "}
                  {twoHandTelemetry.distance ? twoHandTelemetry.distance.palmDist.toFixed(3) : "0"}
                </div>
                <div className="text-[9px] text-[var(--text-muted)] truncate">
                  comb:{" "}
                  <span
                    className={
                      twoHandTelemetry.isProximityDetected
                        ? "text-emerald-400 font-semibold"
                        : "text-amber-300 font-semibold"
                    }
                  >
                    {twoHandTelemetry.distance ? twoHandTelemetry.distance.combinedDist.toFixed(3) : "0"}
                  </span>{" "}
                  &le; gate {twoHandTelemetry.effectiveEntryThreshold.toFixed(3)}
                </div>
                <div className="text-[8.5px] truncate text-stone-400">
                  {twoHandTelemetry.isCooldownActive ? (
                    <span className="text-purple-300">
                      cooldown: {(twoHandTelemetry.cooldownRemainingMs / 1000).toFixed(1)}s
                    </span>
                  ) : twoHandTelemetry.rejectionReason ? (
                    <span className={twoHandTelemetry.isProximityDetected ? "text-emerald-300" : "text-rose-300/90"}>
                      &rarr; {twoHandTelemetry.rejectionReason}
                    </span>
                  ) : (
                    <span>ready</span>
                  )}
                </div>
              </div>
            )}
          </div>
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
              onVideoRef={setLocalVideoEl}
              latestTrackingResultRef={latestResultRef}
              isDebugActive={isDebugActive}
              handFlowerState={handSelections}
              handFlowerStateRef={localHandFlowerRef}
            />
            {/* Remote participant */}
            <VideoParticipantPanel
              participant={remoteParticipant}
              className="h-full w-full max-w-full min-h-[140px] max-h-[72vh] md:aspect-auto"
              onCopyInvite={handleShareInvite}
              isInviteCopied={isInviteCopied}
              handFlowerState={remoteHandSelections}
              handFlowerStateRef={remoteHandFlowerRef}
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
              handFlowerState={remoteHandSelections}
              handFlowerStateRef={remoteHandFlowerRef}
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
                handFlowerState={handSelections}
                handFlowerStateRef={localHandFlowerRef}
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
