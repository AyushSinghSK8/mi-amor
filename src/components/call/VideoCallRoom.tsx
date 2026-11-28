"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useCallLayout } from "@/hooks/useCallLayout";
import {
  useLiveKitRoom,
  DEFAULT_REMOTE_PARTICIPANT_ID,
  PublishDataOutcome,
} from "@/hooks/useLiveKitRoom";
import { useHandTracking } from "@/hooks/useHandTracking";
import { FlowerType } from "@/components/garden/flowers/types";
import { TwoHandGestureDetector, TwoHandGestureStatus } from "@/lib/handTracking/twoHandGestureDetector";
import { HandTrackingResult } from "@/lib/handTracking/types";
import { PalmPoseValidator, PalmPoseTelemetry } from "@/lib/handTracking/palmPoseValidator";
import {
  HandFlowerState,
  PalmAnchor,
  FlowerSyncMessage,
  FLOWER_SYNC_TOPIC,
  encodeFlowerSyncMessage,
  decodeFlowerSyncMessage,
} from "@/lib/call/flowerSyncTypes";
import {
  SharedBouquetState,
  BouquetSyncMessage,
  BOUQUET_SYNC_TOPIC,
  SharedBouquetManager,
  areSharedBouquetStatesEqual,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
  TwoHandAnchor,
  logBouquetSync,
} from "@/lib/call/bouquetSyncTypes";
import { recordDevDataPublishOutcome } from "@/lib/mediapipe/devDiagnostics";
import {
  registerCustomCompositions,
  resetToDefaultCompositions,
  BOUQUET_COMPOSITIONS,
  serializeCatalog,
  LIVEKIT_ACTIVATION_STORAGE_KEY,
  BOUQUET_CATALOG_STORAGE_KEY,
} from "@/components/garden/flowers/bouquetCompositions";
import {
  resolveActiveCatalog,
  PERSONAL_OVERRIDES_STORAGE_KEY,
  OFFICIAL_CATALOG_STORAGE_KEY,
} from "@/lib/bouquet/bouquetCatalogManager";
import VideoParticipantPanel from "./VideoParticipantPanel";
import CallControls from "./CallControls";
import ArchitectureModal from "./ArchitectureModal";
import HandTrackingIndicator from "./HandTrackingIndicator";
import FlyingKissOverlay, { ActiveKiss } from "./FlyingKissOverlay";
import {
  copyTextToClipboard,
  createInviteCopyController,
  type InviteCopyUiState,
} from "@/lib/call/clipboardInvite";
import { CallLayout } from "./types";
import {
  FlyingKissManager,
  KISS_SYNC_TOPIC,
  encodeFlyingKissMessage,
  decodeFlyingKissMessage,
  projectMouthOriginToArena,
} from "@/lib/call/kissSyncTypes";
import { FaceTrackingResult, MouthOrigin, PoutDetectionState } from "@/lib/faceTracking/types";

const FLOWER_ORDER: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

const FLOWER_EMOJIS: Record<FlowerType, string> = {
  lily: "🌸",
  rose: "🌹",
  daisy: "🌼",
  tulip: "🌷",
};

const INITIAL_BOUQUET_STATE: SharedBouquetState = {
  contributions: [],
  holderId: null,
  holderAnchor: null,
  isHolding: false,
  version: 0,
  lastUpdated: 0,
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

  // Keep URL updated with room ID for instant sharing without clobbering Next.js router state
  useEffect(() => {
    if (typeof window === "undefined" || !roomId) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      if (url.searchParams.get("room") !== roomId) {
        url.searchParams.set("room", roomId);
        url.searchParams.set("scene", "call");
        const prevState =
          window.history.state && typeof window.history.state === "object"
            ? window.history.state
            : {};
        window.history.replaceState({ ...prevState }, "", url.toString());
      }
    });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  // ── Flower Synchronization Refs & States (Phase 4 Milestone 2) ──
  const localSeqRef = useRef<number>(0);
  const remoteLastSeqRef = useRef<Record<string, number>>({});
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

  const localParticipantIdRef = useRef<string>("local-user");
  const publishDataRef = useRef<
    (data: Uint8Array, options?: { reliable?: boolean; topic?: string }) => Promise<PublishDataOutcome>
  >(async () => "skipped-disconnected");

  const handleTriggerActionRef = useRef<
    (
      type: "summon" | "cycle" | "offer" | "kiss",
      message: string,
      flower: FlowerType,
      hand?: "Left" | "Right",
    ) => void
  >(() => { });

  // ── Flying-Kiss Interaction State & Manager ──
  const [activeKisses, setActiveKisses] = useState<ActiveKiss[]>([]);
  const [kissManagerInstance] = useState(() => new FlyingKissManager(1500));
  const kissManagerRef = useRef<FlyingKissManager>(kissManagerInstance);
  const activeRemotePeerIdRef = useRef<string | null>(null);
  const [isKissCooldown, setIsKissCooldown] = useState<boolean>(false);
  const kissCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [poutTelemetry, setPoutTelemetry] = useState<PoutDetectionState | null>(null);
  const lastPoutTelemetryUpdateRef = useRef<number>(0);
  const lastPoutTelemetryPhaseRef = useRef<string | null>(null);

  // Refs synced cleanly for zero-re-subscription trajectory projection & event callbacks
  const arenaRef = useRef<HTMLElement | null>(null);
  const localVideoElRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoElRef = useRef<HTMLVideoElement | null>(null);
  const layoutRef = useRef<CallLayout>("desktop");
  const isMobilePiPSwappedRef = useRef<boolean>(false);
  const isDebugActiveRef = useRef<boolean>(false);

  const handleKissComplete = useCallback((id: string) => {
    setActiveKisses((prev) => prev.filter((k) => k.id !== id));
  }, []);

  // ── Independent Participant-Owned Bouquet Synchronization ──
  const [bouquetManagerInstance] = useState(() => new SharedBouquetManager("local-user", "You"));
  const bouquetManagerRef = useRef<SharedBouquetManager>(bouquetManagerInstance);
  const [localBouquetState, setLocalBouquetState] =
    useState<SharedBouquetState>(INITIAL_BOUQUET_STATE);
  const localBouquetStateRef = useRef<SharedBouquetState>(localBouquetState);
  const [remoteBouquetState, setRemoteBouquetState] = useState<SharedBouquetState | null>(null);
  const remoteBouquetStateRef = useRef<SharedBouquetState | null>(null);
  const lastBouquetMoveTimeRef = useRef<number>(0);
  const consecutiveNoHandsFramesRef = useRef<number>(0);

  const commitLocalBouquetState = useCallback((nextState: SharedBouquetState) => {
    if (areSharedBouquetStatesEqual(localBouquetStateRef.current, nextState)) {
      return;
    }
    localBouquetStateRef.current = nextState;
    setLocalBouquetState((prev) =>
      areSharedBouquetStatesEqual(prev, nextState) ? prev : nextState,
    );
  }, []);

  const commitRemoteBouquetState = useCallback((nextState: SharedBouquetState | null) => {
    const cloned = nextState ? { ...nextState } : null;
    if (areSharedBouquetStatesEqual(remoteBouquetStateRef.current, cloned)) {
      return;
    }
    remoteBouquetStateRef.current = cloned;
    setRemoteBouquetState((prev) =>
      areSharedBouquetStatesEqual(prev, cloned) ? prev : cloned,
    );
  }, []);

  useEffect(() => {
    localBouquetStateRef.current = localBouquetState;
  }, [localBouquetState]);

  useEffect(() => {
    remoteBouquetStateRef.current = remoteBouquetState;
  }, [remoteBouquetState]);

  const sendFlowerSync = useCallback(
    (msg: FlowerSyncMessage, options?: { reliable?: boolean }) => {
      void publishDataRef.current(encodeFlowerSyncMessage(msg), {
        reliable: options?.reliable ?? true,
        topic: FLOWER_SYNC_TOPIC,
      });
    },
    [],
  );

  const sendBouquetSync = useCallback(
    (msg: BouquetSyncMessage, options?: { reliable?: boolean }) => {
      logBouquetSync("TX", {
        senderId: msg.senderId,
        ownerId: msg.stateSnapshot?.ownerId || msg.senderId,
        type: msg.type,
        seq: msg.seq,
        version: msg.version ?? msg.stateSnapshot?.version,
        flowerCount: msg.stateSnapshot?.contributions.length ?? (msg.contribution ? 1 : undefined),
        primaryFlower: msg.primaryFlower || msg.stateSnapshot?.primaryFlower,
        secondaryFlower: msg.secondaryFlower || msg.stateSnapshot?.secondaryFlower,
        slotsCount: msg.slots?.length || msg.stateSnapshot?.slots?.length || 6,
      });
      recordDevDataPublishOutcome("bouquet", "attempt");
      void publishDataRef
        .current(encodeBouquetSyncMessage(msg), {
          reliable: options?.reliable ?? true,
          topic: BOUQUET_SYNC_TOPIC,
        })
        .then((outcome) => {
          recordDevDataPublishOutcome("bouquet", outcome);
        });
    },
    [],
  );

  // Initialize Shared Bouquet State with Active LiveKit Activation Settings and hydrate from server
  useEffect(() => {
    let isMounted = true;

    // 1. Synchronously initialize active catalog (official designs + personal overrides)
    const activeComps = resolveActiveCatalog("personal");
    registerCustomCompositions(activeComps);

    const serializedCatalog = serializeCatalog(activeComps).compositions;

    // Video call bouquets dynamically resolve all species pairings from active hand selections
    bouquetManagerRef.current.setCompositionActivation(
      "all",
      undefined,
      undefined,
      serializedCatalog
    );
    const updatedState = bouquetManagerRef.current.getLocalState();
    commitLocalBouquetState(updatedState);

    // 2. Asynchronously fetch the authoritative server catalog (vital for Cloudflare tunnels & cross-origin clients)
    async function hydrateCatalogFromServer() {
      try {
        const res = await fetch("/api/bouquet-compositions", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!data?.catalog?.compositions || !isMounted) return;

        // Refresh with active resolved catalog
        const activeUpdated = resolveActiveCatalog("personal");
        registerCustomCompositions(activeUpdated);
      } catch (err) {
        console.warn("VideoCallRoom: Catalog hydration from server bypassed:", err);
      }
    }

    void hydrateCatalogFromServer();

    return () => {
      isMounted = false;
      resetToDefaultCompositions();
    };
  }, [sendBouquetSync, commitLocalBouquetState]);

  // Cross-tab live synchronization: listen for bouquet activation/override changes
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (
        e.key === LIVEKIT_ACTIVATION_STORAGE_KEY ||
        e.key === PERSONAL_OVERRIDES_STORAGE_KEY ||
        e.key === OFFICIAL_CATALOG_STORAGE_KEY ||
        e.key === BOUQUET_CATALOG_STORAGE_KEY
      ) {
        const activeComps = resolveActiveCatalog("personal");
        registerCustomCompositions(activeComps);

        const serializedCatalog = serializeCatalog(activeComps).compositions;

        const activationMsg = bouquetManagerRef.current.setCompositionActivation(
          "all",
          undefined,
          undefined,
          serializedCatalog
        );
        const updatedState = bouquetManagerRef.current.getLocalState();
        commitLocalBouquetState(updatedState);

        sendBouquetSync(activationMsg, { reliable: true });
      }
    };

    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, [sendBouquetSync, commitLocalBouquetState]);

  const handleRemoteDataReceived = useCallback(
    (payload: Uint8Array, senderIdentity?: string, topic?: string) => {
      // 0. Check for Flying-Kiss Interaction Message (fast topic check or fallback decode)
      if (topic === KISS_SYNC_TOPIC || !topic) {
        const kissMsg = decodeFlyingKissMessage(payload);
        if (kissMsg) {
          // Ignore self-echoed packets (local animation is already spawned immediately on trigger)
          const myId = localParticipantIdRef.current;
          const isSelfEcho =
            Boolean(myId && myId !== "local-user") &&
            (kissMsg.senderId === myId || (Boolean(senderIdentity) && senderIdentity === myId));
          if (isSelfEcho) return;

          const shouldDisplay = kissManagerRef.current.processIncomingKiss(
            kissMsg,
            senderIdentity || kissMsg.senderId,
          );
          if (shouldDisplay) {
            const arenaEl = arenaRef.current;
            const lVid = localVideoElRef.current;
            const rVid = remoteVideoElRef.current;
            const { originArena, targetArena } = projectMouthOriginToArena(kissMsg.origin, {
              sender: "remote",
              layout: layoutRef.current,
              isMirrored: false,
              isMobilePiPSwapped: isMobilePiPSwappedRef.current,
              videoSize:
                rVid && rVid.videoWidth > 0 && rVid.videoHeight > 0
                  ? { width: rVid.videoWidth, height: rVid.videoHeight }
                  : null,
              sourcePanelRect: rVid?.parentElement?.getBoundingClientRect() ?? null,
              targetPanelRect: lVid?.parentElement?.getBoundingClientRect() ?? null,
              arenaRect: arenaEl?.getBoundingClientRect() ?? null,
            });
            const kissId = `kiss_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            setActiveKisses((prev) => [
              ...prev,
              {
                id: kissId,
                sender: "remote",
                senderName: kissMsg.senderName || "Partner",
                startTime: Date.now(),
                direction: "remote-to-local",
                originArena,
                targetArena,
              },
            ]);
            handleTriggerActionRef.current(
              "kiss",
              `${kissMsg.senderName || "Partner"} sent a Flying Kiss 💋✨`,
              "rose",
            );
          }
          return;
        }
      }

      // 1. Check for Independent Participant Bouquet Synchronization Message
      const bouquetMsg = decodeBouquetSyncMessage(payload);
      if (bouquetMsg) {
        logBouquetSync("RX", {
          senderId: senderIdentity || bouquetMsg.senderId,
          type: bouquetMsg.type,
          seq: bouquetMsg.seq,
          version: bouquetMsg.version ?? bouquetMsg.stateSnapshot?.version,
          flowerCount: bouquetMsg.stateSnapshot?.contributions.length ?? (bouquetMsg.contribution ? 1 : undefined),
          primaryFlower: bouquetMsg.primaryFlower || bouquetMsg.stateSnapshot?.primaryFlower,
          secondaryFlower: bouquetMsg.secondaryFlower || bouquetMsg.stateSnapshot?.secondaryFlower,
        });
        const result = bouquetManagerRef.current.processIncomingMessage(bouquetMsg, senderIdentity);
        if (result.stateChanged) {
          const peerId = senderIdentity || bouquetMsg.senderId;
          const updatedPeerState = bouquetManagerRef.current.getRemoteState(peerId) || bouquetManagerRef.current.getRemoteState();
          commitRemoteBouquetState(updatedPeerState ?? null);

          // Whenever partner bouquet is actively held, dismiss remote participant's individual palm flowers
          // so only their bouquet appears
          if (updatedPeerState?.isHolding && updatedPeerState.contributions.length > 0) {
            remoteHandFlowerRef.current.Left.isSummoned = false;
            remoteHandFlowerRef.current.Right.isSummoned = false;
            remoteHandFlowerRef.current.Left.anchor = null;
            remoteHandFlowerRef.current.Right.anchor = null;
            setRemoteHandSelections({
              Left: { ...remoteHandFlowerRef.current.Left },
              Right: { ...remoteHandFlowerRef.current.Right },
            });
          }

          if (bouquetMsg.type === "BOUQUET_COMPOSITION_SET") {
            const compTitle =
              bouquetMsg.compositionId && BOUQUET_COMPOSITIONS[bouquetMsg.compositionId]
                ? BOUQUET_COMPOSITIONS[bouquetMsg.compositionId].title
                : bouquetMsg.compositionMode === "all"
                  ? "All 10 Collections"
                  : "Custom Composition";
            handleTriggerActionRef.current(
              "cycle",
              `Partner Bouquet: ${compTitle} activated 💐`,
              updatedPeerState?.primaryFlower || "rose"
            );
          }
        }
        if (result.requiresStateSyncReply) {
          const reply = bouquetManagerRef.current.createStateSyncMessage();
          sendBouquetSync(reply, { reliable: true });
        }
        if (result.newContribution) {
          // Immediately dismiss remote participant's individual palm flowers so only the bouquet appears
          remoteHandFlowerRef.current.Left.isSummoned = false;
          remoteHandFlowerRef.current.Right.isSummoned = false;
          remoteHandFlowerRef.current.Left.anchor = null;
          remoteHandFlowerRef.current.Right.anchor = null;
          setRemoteHandSelections({
            Left: { ...remoteHandFlowerRef.current.Left },
            Right: { ...remoteHandFlowerRef.current.Right },
          });

          handleTriggerActionRef.current(
            "offer",
            `${result.newContribution.contributorName} added ${result.newContribution.flower.toUpperCase()} to Bouquet 💐`,
            result.newContribution.flower,
          );
        }
        return;
      }

      // 2. Individual Flower Sync Message (Phase 4 Milestone 2)
      const msg = decodeFlowerSyncMessage(payload);
      if (!msg) return;

      // Ignore self-echoed messages (do not drop if myId is generic "local-user")
      const myId = localParticipantIdRef.current;
      const isSelfEcho =
        Boolean(myId && myId !== "local-user") &&
        (msg.senderId === myId || (Boolean(senderIdentity) && senderIdentity === myId));
      if (isSelfEcho) return;

      const hand = msg.hand;
      const peerId =
        senderIdentity && senderIdentity !== "unknown"
          ? senderIdentity
          : msg.senderId || "remote";
      const seqKey = `${peerId}:${hand || "state"}`;
      const lastSeq = remoteLastSeqRef.current[seqKey] || 0;

      // Filter sequence strictly on streaming MOVE packets.
      // Discrete state transitions (SUMMON, CYCLE, DISMISS, STATE_REQ, STATE_SYNC) must NEVER be dropped
      // due to UDP/SCTP ordering interleaving!
      if (msg.type === "MOVE") {
        if (msg.seq <= lastSeq && lastSeq - msg.seq < 50) {
          return;
        }
      }
      remoteLastSeqRef.current[seqKey] = Math.max(lastSeq, msg.seq);

      if (msg.type === "STATE_REQ") {
        // Partner joined/reconnected: send our current summoned flowers state
        sendFlowerSync(
          {
            type: "STATE_SYNC",
            senderId: myId || "local-user",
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
        setRemoteHandSelections({
          Left: { ...remoteHandFlowerRef.current.Left },
          Right: { ...remoteHandFlowerRef.current.Right },
        });
        return;
      }

      if (!hand) return;

      // If the sender is actively holding a bouquet, suppress individual palm flowers and lock flower-type changes
      const isSenderHoldingBouquet = Boolean(
        remoteBouquetStateRef.current?.isHolding &&
        remoteBouquetStateRef.current?.isActive !== false &&
        remoteBouquetStateRef.current?.contributions &&
        remoteBouquetStateRef.current.contributions.length > 0
      );

      if (isSenderHoldingBouquet && (msg.type === "SUMMON" || msg.type === "MOVE" || msg.type === "CYCLE")) {
        return;
      }

      if (msg.type === "SUMMON") {
        remoteHandFlowerRef.current[hand] = {
          ...remoteHandFlowerRef.current[hand],
          flower: msg.flower || remoteHandFlowerRef.current[hand].flower,
          isSummoned: true,
          isDetected: true,
          anchor: msg.anchor || remoteHandFlowerRef.current[hand].anchor,
        };
        setRemoteHandSelections({
          Left: { ...remoteHandFlowerRef.current.Left },
          Right: { ...remoteHandFlowerRef.current.Right },
        });
      } else if (msg.type === "CYCLE") {
        remoteHandFlowerRef.current[hand] = {
          ...remoteHandFlowerRef.current[hand],
          flower: msg.flower || remoteHandFlowerRef.current[hand].flower,
          isSummoned: msg.isSummoned !== undefined ? msg.isSummoned : remoteHandFlowerRef.current[hand].isSummoned,
          anchor: msg.anchor || remoteHandFlowerRef.current[hand].anchor,
        };
        setRemoteHandSelections({
          Left: { ...remoteHandFlowerRef.current.Left },
          Right: { ...remoteHandFlowerRef.current.Right },
        });
      } else if (msg.type === "DISMISS") {
        remoteHandFlowerRef.current[hand] = {
          ...remoteHandFlowerRef.current[hand],
          isSummoned: false,
          anchor: null,
        };
        setRemoteHandSelections({
          Left: { ...remoteHandFlowerRef.current.Left },
          Right: { ...remoteHandFlowerRef.current.Right },
        });
      } else if (msg.type === "MOVE" && msg.anchor) {
        const wasSummoned = remoteHandFlowerRef.current[hand].isSummoned;
        const curFlower = remoteHandFlowerRef.current[hand].flower;
        const nextFlower = isSenderHoldingBouquet ? curFlower : (msg.flower || curFlower);
        const nextSummoned = msg.isSummoned ?? true;

        remoteHandFlowerRef.current[hand].anchor = msg.anchor;
        remoteHandFlowerRef.current[hand].isDetected = true;
        remoteHandFlowerRef.current[hand].isSummoned = nextSummoned;
        remoteHandFlowerRef.current[hand].flower = nextFlower;

        // If newly promoted to summoned or flower species changed, update state for re-render
        if (!wasSummoned || curFlower !== nextFlower) {
          setRemoteHandSelections({
            Left: { ...remoteHandFlowerRef.current.Left },
            Right: { ...remoteHandFlowerRef.current.Right },
          });
        }
      }
    },
    [sendBouquetSync, sendFlowerSync, commitRemoteBouquetState],
  );

  const resetRemotePeerSyncState = useCallback(
    (peerId: string | null | undefined) => {
      if (!peerId || peerId === DEFAULT_REMOTE_PARTICIPANT_ID) return;
      kissManagerRef.current.resetPeer(peerId);
      const changed = bouquetManagerRef.current.handleRemoteDisconnect(peerId);
      if (changed || remoteBouquetStateRef.current) {
        commitRemoteBouquetState(null);
      }
      if (activeRemotePeerIdRef.current === peerId) {
        activeRemotePeerIdRef.current = null;
      }
    },
    [commitRemoteBouquetState],
  );

  const [remoteVideoEl, setRemoteVideoEl] = useState<HTMLVideoElement | null>(null);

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
    remoteVideoElement: remoteVideoEl,
    onDataReceived: handleRemoteDataReceived,
    onParticipantDisconnected: resetRemotePeerSyncState,
  });

  useEffect(() => {
    publishDataRef.current = publishData;
  }, [publishData]);

  // Synchronize client identity with LiveKit room identity
  useEffect(() => {
    if (localParticipant.id) {
      localParticipantIdRef.current = localParticipant.id;
      if (localParticipant.id !== bouquetManagerRef.current.getClientId()) {
        const stateChanged = bouquetManagerRef.current.setClientId(
          localParticipant.id,
          localParticipant.name || "You",
        );
        if (stateChanged) {
          const newState = bouquetManagerRef.current.getLocalState();
          commitLocalBouquetState(newState);
        }
      }
    }
  }, [localParticipant.id, localParticipant.name, commitLocalBouquetState]);

  // Recover or reset remote flowers & bouquet on connection state change
  useEffect(() => {
    if (remoteParticipant.connectionStatus === "connected") {
      if (
        remoteParticipant.id &&
        remoteParticipant.id !== DEFAULT_REMOTE_PARTICIPANT_ID
      ) {
        if (
          activeRemotePeerIdRef.current &&
          activeRemotePeerIdRef.current !== remoteParticipant.id
        ) {
          resetRemotePeerSyncState(activeRemotePeerIdRef.current);
        }
        activeRemotePeerIdRef.current = remoteParticipant.id;
      }

      const sendInitialState = () => {
        sendFlowerSync(
          {
            type: "STATE_REQ",
            senderId: localParticipant.id,
            timestamp: Date.now(),
            seq: ++localSeqRef.current,
          },
          { reliable: true },
        );
        sendBouquetSync(bouquetManagerRef.current.createStateRequest(), { reliable: true });

        // If local state has active hand flowers, proactively announce them to peer immediately
        if (
          localHandFlowerRef.current.Left.isSummoned ||
          localHandFlowerRef.current.Right.isSummoned
        ) {
          sendFlowerSync(
            {
              type: "STATE_SYNC",
              senderId: localParticipant.id,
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
        }

        // If local state has active contributions or custom composition settings, also announce them to peer
        const curState = bouquetManagerRef.current.getLocalState();
        if (
          curState.contributions.length > 0 ||
          curState.activeCompositionMode === "single" ||
          curState.customComposition ||
          curState.customCatalog
        ) {
          sendBouquetSync(bouquetManagerRef.current.createStateSyncMessage(), { reliable: true });
        }
      };

      sendInitialState();
      // Auto-recovery retry timers: ensure state is received even if early DataChannel packets were dropped
      const retryTimer1 = setTimeout(sendInitialState, 400);
      const retryTimer2 = setTimeout(sendInitialState, 1200);

      return () => {
        clearTimeout(retryTimer1);
        clearTimeout(retryTimer2);
      };
    } else {
      remoteHandFlowerRef.current = {
        Left: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
        Right: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
      };
      setRemoteHandSelections({
        Left: { ...remoteHandFlowerRef.current.Left },
        Right: { ...remoteHandFlowerRef.current.Right },
      });
      remoteLastSeqRef.current = {};
      if (remoteParticipant.id && remoteParticipant.id !== DEFAULT_REMOTE_PARTICIPANT_ID) {
        kissManagerRef.current.resetPeer(remoteParticipant.id);
        const changed = bouquetManagerRef.current.handleRemoteDisconnect(remoteParticipant.id);
        if (changed || remoteBouquetStateRef.current) {
          commitRemoteBouquetState(null);
        }
        if (activeRemotePeerIdRef.current === remoteParticipant.id) {
          activeRemotePeerIdRef.current = null;
        }
      } else if (activeRemotePeerIdRef.current) {
        resetRemotePeerSyncState(activeRemotePeerIdRef.current);
      }
    }
  }, [
    remoteParticipant.connectionStatus,
    remoteParticipant.id,
    localParticipant.id,
    sendBouquetSync,
    sendFlowerSync,
    commitRemoteBouquetState,
    resetRemotePeerSyncState,
  ]);

  const { layout, toggleLayout, isAutoDetected } = useCallLayout();
  const [isInfoModalOpen, setIsInfoModalOpen] = useState<boolean>(initialModalOpen);
  const [inviteCopyState, setInviteCopyState] = useState<InviteCopyUiState>({
    status: "idle",
    errorMessage: null,
    showManualCopy: false,
  });
  const isInviteCopied = inviteCopyState.status === "copied";
  const isInviteCopying = inviteCopyState.status === "copying";
  const isInviteCopyError = inviteCopyState.status === "error";
  const manualCopyInputRef = useRef<HTMLInputElement | null>(null);
  const [localVideoEl, setLocalVideoEl] = useState<HTMLVideoElement | null>(null);
  const [isDebugActive, setIsDebugActive] = useState<boolean>(false);
  const [isMobilePiPSwapped, setIsMobilePiPSwapped] = useState<boolean>(false);

  useEffect(() => {
    localVideoElRef.current = localVideoEl;
  }, [localVideoEl]);

  useEffect(() => {
    remoteVideoElRef.current = remoteVideoEl;
  }, [remoteVideoEl]);

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  useEffect(() => {
    isMobilePiPSwappedRef.current = isMobilePiPSwapped;
  }, [isMobilePiPSwapped]);

  useEffect(() => {
    isDebugActiveRef.current = isDebugActive;
  }, [isDebugActive]);

  // ── User-Controlled Gesture Monitor Panel Visibility ──
  // Always defaults to OFF whenever a new call starts; user toggles manually per call.
  const [showGestureMonitor, setShowGestureMonitor] = useState<boolean>(false);
  const showGestureMonitorRef = useRef<boolean>(false);
  useEffect(() => {
    showGestureMonitorRef.current = showGestureMonitor;
  }, [showGestureMonitor]);

  useEffect(() => {
    const resetTimer = setTimeout(() => {
      setShowGestureMonitor(false);
    }, 0);
    return () => clearTimeout(resetTimer);
  }, [roomId]);

  const toggleGestureMonitor = useCallback(() => {
    setShowGestureMonitor((prev) => !prev);
  }, []);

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
    type: "summon" | "cycle" | "offer" | "kiss";
    message: string;
    flower: FlowerType;
    hand?: "Left" | "Right";
    timestamp: number;
  } | null>(null);

  const handSelectionsRef = useRef(handSelections);
  useEffect(() => {
    handSelectionsRef.current = handSelections;
  }, [handSelections]);

  const twoHandDetectorRef = useRef<TwoHandGestureDetector>(new TwoHandGestureDetector({ minHoldFrames: 6 }));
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
      type: "summon" | "cycle" | "offer" | "kiss",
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
    [],
  );
  useEffect(() => {
    handleTriggerActionRef.current = handleTriggerAction;
  }, [handleTriggerAction]);

  const handleSendFlyingKiss = useCallback(
    (mouthOrigin?: MouthOrigin) => {
      const senderId = localParticipantIdRef.current || localParticipant.id || "local-user";
      const senderName = localParticipant.name || "You";
      const msg = kissManagerRef.current.createKissMessage(senderId, senderName, mouthOrigin);
      if (!msg) return;

      setIsKissCooldown(true);
      if (kissCooldownTimerRef.current) clearTimeout(kissCooldownTimerRef.current);
      kissCooldownTimerRef.current = setTimeout(() => {
        setIsKissCooldown(false);
      }, 1500);

      const arenaEl = arenaRef.current;
      const lVid = localVideoElRef.current;
      const rVid = remoteVideoElRef.current;
      const { originArena, targetArena } = projectMouthOriginToArena(mouthOrigin, {
        sender: "local",
        layout: layoutRef.current,
        isMirrored: true,
        isMobilePiPSwapped: isMobilePiPSwappedRef.current,
        videoSize:
          lVid && lVid.videoWidth > 0 && lVid.videoHeight > 0
            ? { width: lVid.videoWidth, height: lVid.videoHeight }
            : null,
        sourcePanelRect: lVid?.parentElement?.getBoundingClientRect() ?? null,
        targetPanelRect: rVid?.parentElement?.getBoundingClientRect() ?? null,
        arenaRect: arenaEl?.getBoundingClientRect() ?? null,
      });

      const kissId = `kiss_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      setActiveKisses((prev) => [
        ...prev,
        {
          id: kissId,
          sender: "local",
          senderName,
          startTime: Date.now(),
          direction: "local-to-remote",
          originArena,
          targetArena,
        },
      ]);

      recordDevDataPublishOutcome("kiss", "attempt");
      void publishDataRef
        .current(encodeFlyingKissMessage(msg), {
          reliable: true,
          topic: KISS_SYNC_TOPIC,
        })
        .then((outcome) => {
          recordDevDataPublishOutcome("kiss", outcome);
        });

      handleTriggerAction("kiss", "Sent a Flying Kiss 💋✨", "rose");
    },
    [handleTriggerAction, localParticipant.id, localParticipant.name],
  );

  // Local camera pout-to-kiss callback invoked by unified tracking loop
  const handleFaceTrackingResults = useCallback(
    (result: FaceTrackingResult) => {
      if (result.poutState.justTriggered) {
        handleSendFlyingKiss(result.poutState.mouthCenter ?? undefined);
      }

      if (showGestureMonitorRef.current) {
        const now = performance.now();
        const phaseChanged = result.poutState.phase !== lastPoutTelemetryPhaseRef.current;
        if (
          result.poutState.justTriggered ||
          phaseChanged ||
          now - lastPoutTelemetryUpdateRef.current >= 120
        ) {
          lastPoutTelemetryUpdateRef.current = now;
          lastPoutTelemetryPhaseRef.current = result.poutState.phase;
          setPoutTelemetry(result.poutState);
        }
      }
    },
    [handleSendFlyingKiss],
  );

  // Temporary development/debug keyboard fallback only (no visible primary kiss button)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isDevFallbackAllowed =
        process.env.NODE_ENV !== "production" || isDebugActiveRef.current;
      if (
        isDevFallbackAllowed &&
        (e.key === "k" || e.key === "K") &&
        !e.repeat &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        handleSendFlyingKiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleSendFlyingKiss]);

  useEffect(() => {
    const kissManager = kissManagerRef.current;
    return () => {
      if (kissCooldownTimerRef.current) {
        clearTimeout(kissCooldownTimerRef.current);
        kissCooldownTimerRef.current = null;
      }
      activeRemotePeerIdRef.current = null;
      kissManager.reset();
    };
  }, [roomId]);

  const cycleHandFlower = useCallback(
    (side: "Left" | "Right") => {
      // Lock check: While holding a bouquet, flower-type switching is locked
      if (
        bouquetManagerRef.current.isLocalHolding() ||
        Boolean(
          localBouquetStateRef.current?.isHolding &&
          localBouquetStateRef.current?.isActive !== false &&
          localBouquetStateRef.current?.contributions.length > 0
        )
      ) {
        return;
      }

      const now = Date.now();
      // Debounce: prevent rapid accidental switching (minimum 1000ms cooldown per hand)
      if (now - lastCycleTimeRef.current[side] < 1000) {
        return;
      }
      lastCycleTimeRef.current[side] = now;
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

  const performOffering = useCallback(
    (customAnchor?: TwoHandAnchor | null) => {
      // If already holding a bouquet, locking prevents re-initiating or mutating flower type
      if (
        bouquetManagerRef.current.isLocalHolding() ||
        Boolean(
          localBouquetStateRef.current?.isHolding &&
          localBouquetStateRef.current?.isActive !== false &&
          localBouquetStateRef.current?.contributions.length > 0
        )
      ) {
        return;
      }

      // Both Left and Right hand selections dynamically define the bouquet composition
      const rightFlower: FlowerType = handSelectionsRef.current.Right.flower;
      const leftFlower: FlowerType = handSelectionsRef.current.Left.flower;
      const anchor: TwoHandAnchor = customAnchor || { x: 0.5, y: 0.65, span: 0.22 };

      const { message } = bouquetManagerRef.current.contribute(
        rightFlower,
        anchor,
        Date.now(),
        leftFlower,
      );
      const newState = bouquetManagerRef.current.getLocalState();
      commitLocalBouquetState(newState);

      sendBouquetSync(message, { reliable: true });

      // Immediately dismiss both individual palm flowers so only the bouquet appears
      leftPalmValidatorRef.current.reset();
      rightPalmValidatorRef.current.reset();
      localHandFlowerRef.current.Left.isSummoned = false;
      localHandFlowerRef.current.Right.isSummoned = false;
      localHandFlowerRef.current.Left.anchor = null;
      localHandFlowerRef.current.Right.anchor = null;
      setHandSelections((prev) => ({
        Left: { ...prev.Left, isSummoned: false, anchor: null },
        Right: { ...prev.Right, isSummoned: false, anchor: null },
      }));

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

      const flowerLabel = rightFlower === leftFlower
        ? rightFlower.toUpperCase()
        : `${rightFlower.toUpperCase()} & ${leftFlower.toUpperCase()}`;
      handleTriggerAction(
        "offer",
        `Offered ${flowerLabel} to Bouquet 💐`,
        rightFlower,
      );
    },
    [handleTriggerAction, localParticipant.id, sendBouquetSync, sendFlowerSync, commitLocalBouquetState],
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

      const isHoldingBouquet =
        bouquetManagerRef.current.isLocalHolding() ||
        Boolean(
          localBouquetStateRef.current?.isHolding &&
          localBouquetStateRef.current?.isActive !== false &&
          localBouquetStateRef.current?.contributions.length > 0
        );

      // Map hands deterministically by stabilized handedness
      for (let i = 0; i < result.hands.length; i++) {
        const hand = result.hands[i];
        let side: "Left" | "Right" =
          hand.stabilizedHandedness || hand.handedness || (i === 0 ? "Right" : "Left");

        // Spatial disambiguation: In unmirrored camera coordinates,
        // the hand with smaller x is the subject's Right hand, larger x is Left hand.
        if (result.hands.length === 2) {
          const otherHand = result.hands[1 - i];
          const myX = hand.landmarks[0]?.x ?? 0.5;
          const otherX = otherHand.landmarks[0]?.x ?? 0.5;
          side = myX <= otherX ? "Right" : "Left";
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
          if (
            !isHoldingBouquet &&
            hand.gesture?.name === "CLOSED_FIST" &&
            hand.gesture?.justTriggered
          ) {
            cycleHandFlower("Left");
          }
        } else {
          isRightDetected = true;
          rightAnchor = anchor;
          isRightSummoned = pose.isValid;
          rightPoseData = pose;
          if (
            !isHoldingBouquet &&
            hand.gesture?.name === "CLOSED_FIST" &&
            hand.gesture?.justTriggered
          ) {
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

      // Two-Hand Offering Gesture Detection & Shared Bouquet Contribution
      const thStatus = twoHandDetectorRef.current.process(result);
      if (thStatus.isProximityDetected !== prevOfferingRef.current) {
        prevOfferingRef.current = thStatus.isProximityDetected;
        setIsOfferingDetected(thStatus.isProximityDetected);
      }

      if (thStatus.justTriggered && !isHoldingBouquet) {
        const anchor: TwoHandAnchor = thStatus.anchorPoint
          ? {
            x: thStatus.anchorPoint.x,
            y: thStatus.anchorPoint.y,
            z: thStatus.anchorPoint.z,
            span: thStatus.distance ? thStatus.distance.palmDist : 0.22,
          }
          : { x: 0.5, y: 0.65, span: 0.22 };
        performOffering(anchor);
      }

      // Holding lifecycle & continuous hand movement synchronization
      if (thStatus.isProximityDetected) {
        consecutiveNoHandsFramesRef.current = 0;

        if (thStatus.anchorPoint && bouquetManagerRef.current.isLocalHolder()) {
          const nowMoveTs = Date.now();
          if (nowMoveTs - lastBouquetMoveTimeRef.current >= 50) {
            lastBouquetMoveTimeRef.current = nowMoveTs;
            const moveAnchor: TwoHandAnchor = {
              x: thStatus.anchorPoint.x,
              y: thStatus.anchorPoint.y,
              z: thStatus.anchorPoint.z,
              span: thStatus.distance ? thStatus.distance.palmDist : 0.22,
            };
            const moveMsg = bouquetManagerRef.current.setHolderAnchor(moveAnchor, true, nowMoveTs);
            if (moveMsg) {
              const newState = bouquetManagerRef.current.getLocalState();
              commitLocalBouquetState(newState);
              sendBouquetSync(moveMsg, { reliable: false });
            }
          }
        }
      } else {
        // Hands separated or left view: apply release grace period (8 frames ~250ms to tolerate momentary tracking jitter)
        consecutiveNoHandsFramesRef.current++;
        if (
          consecutiveNoHandsFramesRef.current >= 8 &&
          bouquetManagerRef.current.isLocalHolder() &&
          localBouquetStateRef.current?.isActive &&
          localBouquetStateRef.current.contributions.length > 0
        ) {
          const clearMsg = bouquetManagerRef.current.clearBouquet();
          const newState = bouquetManagerRef.current.getLocalState();
          commitLocalBouquetState(newState);
          sendBouquetSync(clearMsg, { reliable: true });
          twoHandDetectorRef.current.reset();
        }
      }

      // Throttled real-time telemetry update for measurable development HUD (~10fps, skipped when hidden)
      if (showGestureMonitorRef.current) {
        const nowTs = Date.now();
        if (nowTs - lastTelemetryUpdateRef.current >= 100) {
          lastTelemetryUpdateRef.current = nowTs;
          setPalmTelemetry({
            Left: isLeftDetected ? leftPoseData : null,
            Right: isRightDetected ? rightPoseData : null,
          });
          setTwoHandTelemetry(result.hands && result.hands.length >= 2 ? thStatus : null);
        }
      }

      // If bouquet is active, suppress individual palm flowers completely
      const isBouquetActive = Boolean(
        localBouquetStateRef.current?.isActive &&
        localBouquetStateRef.current.contributions.length > 0
      );
      if (isBouquetActive) {
        isLeftSummoned = false;
        isRightSummoned = false;
        leftPalmValidatorRef.current.reset();
        rightPalmValidatorRef.current.reset();
      }

      // Update local hand flower ref for zero-latency 60fps overlay rendering
      localHandFlowerRef.current.Left.isDetected = isLeftDetected;
      localHandFlowerRef.current.Left.isSummoned = isLeftSummoned;
      localHandFlowerRef.current.Left.anchor = isLeftDetected && isLeftSummoned ? leftAnchor : null;
      localHandFlowerRef.current.Right.isDetected = isRightDetected;
      localHandFlowerRef.current.Right.isSummoned = isRightSummoned;
      localHandFlowerRef.current.Right.anchor = isRightDetected && isRightSummoned ? rightAnchor : null;

      // Check summon transitions for toast notifications & DataChannel broadcasts
      const curLeftFlower = localHandFlowerRef.current.Left.flower;
      if (isLeftSummoned && !prevLeft.isSummoned) {
        const justCycled = Date.now() - lastCycleTimeRef.current.Left < 2000;
        if (!justCycled) {
          handleTriggerAction(
            "summon",
            `Left Hand: Summoned ${curLeftFlower.toUpperCase()} ✨`,
            curLeftFlower,
            "Left",
          );
        }
        sendFlowerSync(
          {
            type: "SUMMON",
            senderId: localParticipant.id,
            hand: "Left",
            flower: curLeftFlower,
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

      const curRightFlower = localHandFlowerRef.current.Right.flower;
      if (isRightSummoned && !prevRight.isSummoned) {
        const justCycled = Date.now() - lastCycleTimeRef.current.Right < 2000;
        if (!justCycled) {
          handleTriggerAction(
            "summon",
            `Right Hand: Summoned ${curRightFlower.toUpperCase()} ✨`,
            curRightFlower,
            "Right",
          );
        }
        sendFlowerSync(
          {
            type: "SUMMON",
            senderId: localParticipant.id,
            hand: "Right",
            flower: curRightFlower,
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
      // Includes 4Hz stationary heartbeat so newly joined or recovering peers receive state immediately
      const now = Date.now();
      if (isLeftSummoned && leftAnchor) {
        const lastTime = lastMoveSendTimeRef.current.Left;
        const lastPos = lastMovePosRef.current.Left;
        const dx = lastPos ? leftAnchor.x - lastPos.x : 1;
        const dy = lastPos ? leftAnchor.y - lastPos.y : 1;
        const hasMoved = dx * dx + dy * dy >= 0.000004;
        const isHeartbeat = now - lastTime >= 250;
        if ((now - lastTime >= 50 && hasMoved) || isHeartbeat) {
          lastMoveSendTimeRef.current.Left = now;
          lastMovePosRef.current.Left = { x: leftAnchor.x, y: leftAnchor.y };
          sendFlowerSync(
            {
              type: "MOVE",
              senderId: localParticipant.id,
              hand: "Left",
              flower: curLeftFlower,
              isSummoned: true,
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
        const hasMoved = dx * dx + dy * dy >= 0.000004;
        const isHeartbeat = now - lastTime >= 250;
        if ((now - lastTime >= 50 && hasMoved) || isHeartbeat) {
          lastMoveSendTimeRef.current.Right = now;
          lastMovePosRef.current.Right = { x: rightAnchor.x, y: rightAnchor.y };
          sendFlowerSync(
            {
              type: "MOVE",
              senderId: localParticipant.id,
              hand: "Right",
              flower: curRightFlower,
              isSummoned: true,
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
            flower: localHandFlowerRef.current.Left.flower,
            isDetected: isLeftDetected,
            isSummoned: isLeftSummoned,
            anchor: isLeftDetected ? leftAnchor : null,
          },
          Right: {
            ...handSelectionsRef.current.Right,
            flower: localHandFlowerRef.current.Right.flower,
            isDetected: isRightDetected,
            isSummoned: isRightSummoned,
            anchor: isRightDetected ? rightAnchor : null,
          },
        };
        handSelectionsRef.current = nextState;
        setHandSelections(nextState);
      }
    },
    [cycleHandFlower, handleTriggerAction, localParticipant.id, performOffering, sendBouquetSync, sendFlowerSync, commitLocalBouquetState],
  );

  // MediaPipe Hand + Coordinated Face Tracking (Single Shared Camera Loop in Video Call Room)
  const {
    status: trackingStatus,
    errorMessage: trackingError,
    handsCount,
    fps: trackingFps,
    latestResultRef,
    isGpuAccelerated,
    activeGesture,
    faceStatus,
  } = useHandTracking({
    videoElement: localVideoEl,
    enabled: isWebcamLive,
    onResults: handleTrackingResults,
    enableFaceTracking: true,
    onFaceResults: handleFaceTrackingResults,
  });
  const inviteLinkRef = useRef<string>(inviteLink);
  useEffect(() => {
    inviteLinkRef.current = inviteLink;
  }, [inviteLink]);

  const inviteCopyControllerRef = useRef<ReturnType<typeof createInviteCopyController> | null>(null);
  useEffect(() => {
    const controller = createInviteCopyController({
      getText: () => inviteLinkRef.current,
      onStateChange: setInviteCopyState,
    });
    inviteCopyControllerRef.current = controller;
    return () => {
      controller.dispose();
      if (inviteCopyControllerRef.current === controller) {
        inviteCopyControllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (inviteCopyState.showManualCopy && manualCopyInputRef.current) {
      const input = manualCopyInputRef.current;
      input.focus();
      input.select();
      input.setSelectionRange?.(0, input.value.length);
    }
  }, [inviteCopyState.showManualCopy]);

  const handleShareInvite = useCallback(async () => {
    if (inviteCopyControllerRef.current) {
      await inviteCopyControllerRef.current.triggerCopy();
      return;
    }
    const result = await copyTextToClipboard(inviteLinkRef.current);
    setInviteCopyState({
      status: result.ok ? "copied" : "error",
      errorMessage: result.ok ? null : result.error,
      showManualCopy: !result.ok && Boolean(inviteLinkRef.current),
    });
  }, []);

  const handleDismissManualCopy = useCallback(() => {
    if (inviteCopyControllerRef.current) {
      inviteCopyControllerRef.current.dismissManualCopy();
    } else {
      setInviteCopyState({ status: "idle", errorMessage: null, showManualCopy: false });
    }
  }, []);

  const handleLeaveCall = useCallback(() => {
    disconnect();
    onReturnToGarden();
  }, [disconnect, onReturnToGarden]);

  // ── Participant-Owned Bouquet Routing ──
  const isLocalBouquetActive = Boolean(
    localBouquetState?.contributions &&
    localBouquetState.contributions.length > 0 &&
    localBouquetState.isActive !== false,
  );
  const isRemoteBouquetActive = Boolean(
    remoteBouquetState?.contributions &&
    remoteBouquetState.contributions.length > 0 &&
    remoteBouquetState.isActive !== false,
  );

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
            type="button"
            disabled={isInviteCopying}
            onClick={handleShareInvite}
            title={
              isInviteCopied
                ? "Link copied!"
                : isInviteCopyError
                  ? "Copy failed — copy manually below or retry"
                  : isInviteCopying
                    ? "Copying invitation link..."
                    : "Click to copy invitation link"
            }
            className={`flex items-center gap-1.5 rounded-full px-2 sm:px-3 py-1 text-[9px] sm:text-xs font-light transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait ${isInviteCopied
              ? "bg-[rgba(0,184,148,0.2)] text-[#00b894] border border-[#00b894]"
              : isInviteCopyError
                ? "bg-[rgba(232,67,147,0.2)] text-rose-200 border border-[rgba(232,67,147,0.5)]"
                : "border border-[rgba(253,203,110,0.25)] bg-[rgba(253,203,110,0.08)] text-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.18)]"
              }`}
          >
            {isInviteCopied ? (
              <span>✓ Link Copied!</span>
            ) : isInviteCopying ? (
              <span>Copying...</span>
            ) : isInviteCopyError ? (
              <span>⚠ Copy Failed</span>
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
              className={`h-2 w-2 rounded-full ${isWebcamLive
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

          {/* Gesture Monitor Toggle (Desktop/Tablet) */}
          <button
            type="button"
            onClick={toggleGestureMonitor}
            title={showGestureMonitor ? "Hide Gesture Monitor HUD" : "Show Gesture Monitor HUD"}
            aria-label={showGestureMonitor ? "Hide Gesture Monitor" : "Show Gesture Monitor"}
            className={`hidden md:flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors cursor-pointer ${showGestureMonitor
              ? "border-[rgba(253,203,110,0.35)] bg-[rgba(253,203,110,0.15)] text-[var(--accent-gold)]"
              : "border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.04)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${showGestureMonitor ? "bg-emerald-400" : "bg-neutral-500"
                }`}
            />
            <span>Gesture Monitor</span>
          </button>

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

      {/* ── Manual Copy Fallback Banner (when automatic clipboard copy fails) ── */}
      {inviteCopyState.showManualCopy && inviteLink && (
        <div
          role="alert"
          aria-label="Manual invitation link copy fallback"
          className="z-40 mb-2 flex w-full max-w-xl flex-col gap-1.5 rounded-2xl border border-[rgba(232,67,147,0.45)] bg-[rgba(14,8,24,0.95)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] backdrop-blur-md shadow-xl min-w-0 shrink-0 select-text"
        >
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="text-[11px] font-medium text-rose-200 truncate">
              ⚠ {inviteCopyState.errorMessage || "Unable to copy automatically. Copy the link below:"}
            </span>
            <button
              type="button"
              onClick={handleDismissManualCopy}
              aria-label="Dismiss copy fallback"
              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] text-stone-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <input
              ref={manualCopyInputRef}
              type="text"
              readOnly
              value={inviteLink}
              aria-label="Manual invitation URL"
              onFocus={(e) => {
                e.currentTarget.select();
                e.currentTarget.setSelectionRange?.(0, inviteLink.length);
              }}
              onClick={(e) => {
                e.currentTarget.select();
                e.currentTarget.setSelectionRange?.(0, inviteLink.length);
              }}
              className="flex-1 min-w-0 select-text rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-[var(--accent-gold)] outline-none focus:border-[var(--accent-gold)]"
            />
            <button
              type="button"
              disabled={isInviteCopying}
              onClick={handleShareInvite}
              className="shrink-0 rounded-lg border border-[rgba(253,203,110,0.35)] bg-[rgba(253,203,110,0.16)] px-2.5 py-1.5 text-[10px] font-medium text-[var(--accent-gold)] hover:bg-[rgba(253,203,110,0.28)] cursor-pointer disabled:opacity-50"
            >
              Retry
            </button>
          </div>
        </div>
      )}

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
      {(() => {
        const isLocalHolding = Boolean(
          localBouquetState?.isHolding &&
          localBouquetState?.isActive !== false &&
          localBouquetState?.contributions.length > 0
        );
        return (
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
                    disabled={isLocalHolding}
                    className={`flex items-center gap-1 bg-transparent border-0 p-0 text-inherit transition-opacity ${
                      isLocalHolding
                        ? "cursor-not-allowed opacity-60"
                        : "cursor-pointer hover:opacity-80"
                    }`}
                    title={
                      isLocalHolding
                        ? "Left Hand · Flower type locked while holding bouquet 🔒"
                        : "Left Hand · Click or Closed Fist ✊ to cycle"
                    }
                    onClick={() => {
                      if (!isLocalHolding) {
                        cycleHandFlower("Left");
                      }
                    }}
                  >
                    <span>{FLOWER_EMOJIS[handSelections.Left.flower]}</span>
                    <span className="font-medium uppercase tracking-wider text-[var(--accent-gold)]">
                      {handSelections.Left.flower}
                    </span>
                    {isLocalHolding && (
                      <span className="text-[10px] ml-0.5 opacity-80" title="Locked while holding bouquet">
                        🔒
                      </span>
                    )}
                    <span
                      className={`inline-block h-1.5 w-1.5 rounded-full ml-0.5 ${
                        handSelections.Left.isSummoned
                          ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                          : "bg-neutral-600"
                      }`}
                      title={handSelections.Left.isSummoned ? "Summoned" : "Dormant"}
                    />
                    <span className="text-[9px] text-[var(--text-muted)] hidden md:inline">
                      {isLocalHolding ? "(🔒)" : handSelections.Left.isSummoned ? "✨" : "(✊)"}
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
                    disabled={isLocalHolding}
                    className={`flex items-center gap-1 bg-transparent border-0 p-0 text-inherit transition-opacity ${
                      isLocalHolding
                        ? "cursor-not-allowed opacity-60"
                        : "cursor-pointer hover:opacity-80"
                    }`}
                    title={
                      isLocalHolding
                        ? "Right Hand · Flower type locked while holding bouquet 🔒"
                        : "Right Hand · Click or Closed Fist ✊ to cycle"
                    }
                    onClick={() => {
                      if (!isLocalHolding) {
                        cycleHandFlower("Right");
                      }
                    }}
                  >
                    <span>{FLOWER_EMOJIS[handSelections.Right.flower]}</span>
                    <span className="font-medium uppercase tracking-wider text-[var(--accent-gold)]">
                      {handSelections.Right.flower}
                    </span>
                    {isLocalHolding && (
                      <span className="text-[10px] ml-0.5 opacity-80" title="Locked while holding bouquet">
                        🔒
                      </span>
                    )}
                    <span
                      className={`inline-block h-1.5 w-1.5 rounded-full ml-0.5 ${
                        handSelections.Right.isSummoned
                          ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                          : "bg-neutral-600"
                      }`}
                      title={handSelections.Right.isSummoned ? "Summoned" : "Dormant"}
                    />
                    <span className="text-[9px] text-[var(--text-muted)] hidden md:inline">
                      {isLocalHolding ? "(🔒)" : handSelections.Right.isSummoned ? "✨" : "(✊)"}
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
              <button
                type="button"
                disabled={isLocalHolding}
                className={`flex items-center gap-1.5 bg-transparent border-0 p-0 text-inherit transition-opacity ${
                  isLocalHolding ? "cursor-default opacity-85" : "cursor-pointer hover:opacity-85"
                }`}
                title={
                  isLocalHolding
                    ? "Holding bouquet · Flower type locked 💐🔒"
                    : isOfferingDetected
                      ? "Both hands together in offering pose · Click to offer flowers to bouquet 💐"
                      : "Bring both hands together or click to offer flowers to bouquet 💐"
                }
                onClick={() => {
                  if (!isLocalHolding) {
                    performOffering();
                  }
                }}
              >
                <span
                  className={`h-2 w-2 rounded-full transition-colors ${
                    isLocalHolding
                      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                      : isOfferingDetected
                        ? "bg-[var(--accent-rose)] animate-pulse shadow-[0_0_8px_rgba(232,67,147,0.8)]"
                        : "bg-neutral-600"
                  }`}
                />
                <span
                  className={
                    isLocalHolding
                      ? "text-emerald-400 font-medium"
                      : isOfferingDetected
                        ? "text-[var(--accent-rose)] font-medium"
                        : "text-[var(--text-muted)] hover:text-[var(--accent-rose)]"
                  }
                >
                  {isLocalHolding ? "💐 Holding" : isOfferingDetected ? "👐 Offering" : "Hands Apart"}
                </span>
              </button>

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
        );
      })()}

      {/* ── Real-Time Palm Pose & Pout Validation Telemetry HUD (Measurable Diagnostics) ── */}
      {showGestureMonitor && (palmTelemetry.Left || palmTelemetry.Right || twoHandTelemetry || poutTelemetry) && (
        <div className="z-30 mb-1 flex items-center justify-center shrink-0 w-full max-w-4xl px-2 animate-fade-in">
          <div className="relative flex w-full flex-col sm:flex-row items-center justify-around gap-2 sm:gap-4 rounded-xl border border-[rgba(253,203,110,0.25)] bg-[rgba(10,6,18,0.85)] px-3 py-1.5 text-[10px] font-mono text-[var(--text-secondary)] shadow-lg backdrop-blur-md select-none transition-all">
            {/* Quick close button in HUD corner */}
            <button
              type="button"
              onClick={toggleGestureMonitor}
              title="Hide Gesture Monitor (can be re-enabled via call controls)"
              className="absolute top-1.5 right-2 flex h-4 w-4 items-center justify-center rounded-full text-stone-400 hover:text-stone-100 hover:bg-stone-800/60 transition-colors text-[10px] cursor-pointer"
              aria-label="Close Gesture Monitor"
            >
              ✕
            </button>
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
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider ${isAccepted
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
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider ${twoHandTelemetry.state === "TRIGGERED"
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

            {/* ── Camera Pout-to-Kiss Diagnostics ── */}
            {poutTelemetry && (
              <div className="flex flex-col gap-0.5 border-t sm:border-t-0 sm:border-l border-[rgba(253,203,110,0.2)] pt-1.5 sm:pt-0 sm:pl-3 min-w-0 max-w-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold uppercase tracking-wider text-[var(--accent-rose)]">Kiss:</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider ${
                      poutTelemetry.phase === "TRIGGERED" || isKissCooldown
                        ? "bg-pink-500/30 text-pink-200 border border-pink-400/60"
                        : poutTelemetry.phase === "CANDIDATE"
                          ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/50"
                          : "bg-white/10 text-stone-300 border border-white/15"
                    }`}
                  >
                    {isKissCooldown ? "SENT" : poutTelemetry.phase}
                  </span>
                  <span className="text-[9px] text-[var(--text-muted)]">
                    ({Math.round(poutTelemetry.holdProgress * 100)}% | {faceStatus})
                  </span>
                </div>
                <div className="text-[9px] text-[var(--text-muted)] truncate">
                  wRatio: {poutTelemetry.metrics ? poutTelemetry.metrics.widthContractionRatio.toFixed(2) : "--"} | asp:{" "}
                  {poutTelemetry.metrics ? poutTelemetry.metrics.aspectGainRatio.toFixed(2) : "--"} | conf:{" "}
                  {poutTelemetry.metrics ? `${Math.round(poutTelemetry.metrics.poutConfidence * 100)}%` : "--"}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Main Video Call Arena ─────────────────────────────────────── */}
      <main
        ref={arenaRef}
        className="relative flex-1 w-full max-w-6xl flex items-center justify-center min-h-0 min-w-0 py-1 sm:py-2 overflow-hidden box-border"
      >
        {/* ── Flying-Kiss Affection Animation Layer ───────────────────── */}
        <FlyingKissOverlay
          kisses={activeKisses}
          onKissComplete={handleKissComplete}
          layout={layout}
        />

        {layout === "desktop" ? (
          /* ── Laptop/Desktop — Layout A: Side-by-Side Equal Importance ─── */
          <div className="grid h-full w-full max-w-full grid-cols-2 gap-2 sm:gap-4 lg:gap-6 items-center justify-center min-w-0 overflow-hidden">
            {/* Local participant */}
            <VideoParticipantPanel
              participant={localParticipant}
              className={`h-full w-full max-w-full min-h-[140px] ${showGestureMonitor ? "max-h-[72vh]" : "max-h-[82vh]"
                } md:aspect-auto`}
              onVideoRef={setLocalVideoEl}
              latestTrackingResultRef={latestResultRef}
              isDebugActive={isDebugActive}
              handFlowerState={handSelections}
              handFlowerStateRef={localHandFlowerRef}
              sharedBouquetState={localBouquetState}
              sharedBouquetStateRef={localBouquetStateRef}
              isBouquetHolder={isLocalBouquetActive}
            />
            {/* Remote participant */}
            <VideoParticipantPanel
              participant={remoteParticipant}
              className={`h-full w-full max-w-full min-h-[140px] ${showGestureMonitor ? "max-h-[72vh]" : "max-h-[82vh]"
                } md:aspect-auto`}
              onVideoRef={setRemoteVideoEl}
              onCopyInvite={handleShareInvite}
              isInviteCopied={isInviteCopied}
              isInviteCopying={isInviteCopying}
              isInviteCopyError={isInviteCopyError}
              handFlowerState={remoteHandSelections}
              handFlowerStateRef={remoteHandFlowerRef}
              sharedBouquetState={remoteBouquetState}
              sharedBouquetStateRef={remoteBouquetStateRef}
              isBouquetHolder={isRemoteBouquetActive}
            />
          </div>
        ) : (
          /* ── Mobile — Layout B: Primary View + Floating PiP (Tap to Swap) ───────── */
          <div className="relative h-full w-full max-w-full flex items-center justify-center overflow-hidden rounded-2xl sm:rounded-3xl border border-[rgba(253,203,110,0.1)] min-w-0">
            {/* Primary View */}
            <VideoParticipantPanel
              participant={isMobilePiPSwapped ? localParticipant : remoteParticipant}
              className="h-full w-full max-w-full"
              onCopyInvite={isMobilePiPSwapped ? undefined : handleShareInvite}
              isInviteCopied={isMobilePiPSwapped ? undefined : isInviteCopied}
              isInviteCopying={isMobilePiPSwapped ? undefined : isInviteCopying}
              isInviteCopyError={isMobilePiPSwapped ? undefined : isInviteCopyError}
              onVideoRef={isMobilePiPSwapped ? setLocalVideoEl : setRemoteVideoEl}
              latestTrackingResultRef={isMobilePiPSwapped ? latestResultRef : undefined}
              isDebugActive={isMobilePiPSwapped ? isDebugActive : undefined}
              handFlowerState={isMobilePiPSwapped ? handSelections : remoteHandSelections}
              handFlowerStateRef={isMobilePiPSwapped ? localHandFlowerRef : remoteHandFlowerRef}
              sharedBouquetState={isMobilePiPSwapped ? localBouquetState : remoteBouquetState}
              sharedBouquetStateRef={isMobilePiPSwapped ? localBouquetStateRef : remoteBouquetStateRef}
              isBouquetHolder={isMobilePiPSwapped ? isLocalBouquetActive : isRemoteBouquetActive}
            />

            {/* Floating Picture-in-Picture: Tap to Swap */}
            <div
              onClick={() => setIsMobilePiPSwapped((prev) => !prev)}
              title="Click to swap view"
              className="absolute top-3 right-3 sm:top-5 sm:right-5 z-20 w-24 h-36 sm:w-36 sm:h-52 shadow-2xl cursor-pointer transition-transform hover:scale-105 active:scale-95"
            >
              <VideoParticipantPanel
                participant={isMobilePiPSwapped ? remoteParticipant : localParticipant}
                className="h-full w-full"
                isFloating={true}
                onVideoRef={!isMobilePiPSwapped ? setLocalVideoEl : setRemoteVideoEl}
                latestTrackingResultRef={!isMobilePiPSwapped ? latestResultRef : undefined}
                isDebugActive={!isMobilePiPSwapped ? isDebugActive : undefined}
                handFlowerState={!isMobilePiPSwapped ? handSelections : remoteHandSelections}
                handFlowerStateRef={!isMobilePiPSwapped ? localHandFlowerRef : remoteHandFlowerRef}
                sharedBouquetState={!isMobilePiPSwapped ? localBouquetState : remoteBouquetState}
                sharedBouquetStateRef={!isMobilePiPSwapped ? localBouquetStateRef : remoteBouquetStateRef}
                isBouquetHolder={!isMobilePiPSwapped ? isLocalBouquetActive : isRemoteBouquetActive}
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
          showGestureMonitor={showGestureMonitor}
          onToggleGestureMonitor={toggleGestureMonitor}
          onToggleAudio={toggleAudio}
          onToggleVideo={toggleVideo}
          onToggleLayout={toggleLayout}
          onLeaveCall={handleLeaveCall}
          onOpenInfo={() => setIsInfoModalOpen(true)}
          onCopyInvite={handleShareInvite}
          isInviteCopied={isInviteCopied}
          isInviteCopying={isInviteCopying}
          isInviteCopyError={isInviteCopyError}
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
