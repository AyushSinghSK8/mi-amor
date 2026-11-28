"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  Room,
  RoomEvent,
  Track,
  RemoteTrack,
  RemoteTrackPublication,
  RemoteParticipant,
  ConnectionState,
} from "livekit-client";
import { ParticipantInfo, CallConnectionStatus } from "@/components/call/types";
import {
  initializeRoomLocalMediaWithIntents,
  isLocalCameraPublicationEnabled,
  isLocalMicrophonePublicationEnabled,
} from "@/lib/call/localMediaInitSync";

export const DEFAULT_REMOTE_PARTICIPANT_ID = "remote-partner";

export interface UseLiveKitRoomOptions {
  enabled: boolean;
  roomId: string;
  participantName?: string;
  remoteVideoElement?: HTMLVideoElement | null;
  onDataReceived?: (payload: Uint8Array, participantIdentity: string, topic?: string) => void;
  onParticipantDisconnected?: (participantIdentity: string) => void;
}

/**
 * Resolves the state update for `remoteParticipant` when LiveKit fires ParticipantDisconnected,
 * preserving the real departed participant identity until the next peer connects or room resets
 * so downstream sync/kiss managers never reset the placeholder `"remote-partner"`.
 */
export function resolveRemoteParticipantOnDisconnect(
  prev: ParticipantInfo,
  departedParticipantIdentity?: string | null,
  lastKnownRealRemoteId?: string | null,
): { nextState: ParticipantInfo; departedIdentity: string | null } {
  const realDepartedId =
    (departedParticipantIdentity && departedParticipantIdentity !== DEFAULT_REMOTE_PARTICIPANT_ID
      ? departedParticipantIdentity
      : null) ||
    (lastKnownRealRemoteId && lastKnownRealRemoteId !== DEFAULT_REMOTE_PARTICIPANT_ID
      ? lastKnownRealRemoteId
      : null) ||
    (prev.id && prev.id !== DEFAULT_REMOTE_PARTICIPANT_ID ? prev.id : null);

  return {
    departedIdentity: realDepartedId,
    nextState: {
      id: realDepartedId ?? DEFAULT_REMOTE_PARTICIPANT_ID,
      name: "Partner",
      isLocal: false,
      stream: null,
      hasAudio: true,
      hasVideo: true,
      connectionStatus: "waiting",
    },
  };
}

export type PublishDataOutcome = "sent" | "skipped-disconnected" | "error";

function withParticipantPatch(
  prev: ParticipantInfo,
  patch: Partial<ParticipantInfo>,
): ParticipantInfo {
  const nextId = patch.id !== undefined ? patch.id : prev.id;
  const nextName = patch.name !== undefined ? patch.name : prev.name;
  const nextIsLocal = patch.isLocal !== undefined ? patch.isLocal : prev.isLocal;
  const nextStream = patch.stream !== undefined ? patch.stream : prev.stream;
  const nextHasAudio = patch.hasAudio !== undefined ? patch.hasAudio : prev.hasAudio;
  const nextHasVideo = patch.hasVideo !== undefined ? patch.hasVideo : prev.hasVideo;
  const nextConnectionStatus =
    patch.connectionStatus !== undefined ? patch.connectionStatus : prev.connectionStatus;

  if (
    prev.id === nextId &&
    prev.name === nextName &&
    prev.isLocal === nextIsLocal &&
    prev.stream === nextStream &&
    prev.hasAudio === nextHasAudio &&
    prev.hasVideo === nextHasVideo &&
    prev.connectionStatus === nextConnectionStatus
  ) {
    return prev;
  }

  return {
    id: nextId,
    name: nextName,
    isLocal: nextIsLocal,
    stream: nextStream,
    hasAudio: nextHasAudio,
    hasVideo: nextHasVideo,
    connectionStatus: nextConnectionStatus,
  };
}

export interface UseLiveKitRoomReturn {
  roomName: string;
  inviteLink: string;
  isLiveKitConfigured: boolean;
  connectionStatus: CallConnectionStatus;
  localParticipant: ParticipantInfo;
  remoteParticipant: ParticipantInfo;
  isAudioMuted: boolean;
  isVideoOff: boolean;
  error: string | null;
  toggleAudio: () => void;
  toggleVideo: () => Promise<void>;
  disconnect: () => void;
  retry: () => void;
  publishData: (
    data: Uint8Array,
    options?: { reliable?: boolean; topic?: string },
  ) => Promise<PublishDataOutcome>;
}

/**
 * useLiveKitRoom: Complete LiveKit WebRTC Real-Time Two-Person Calling Hook
 *
 * Handles:
 * - Server token acquisition from /api/livekit/token
 * - WebRTC room connection, disconnection, and reconnection
 * - Local camera and microphone publishing with strict independent toggling
 * - Remote participant discovery, video/audio track subscription, and departure
 * - Graceful fallback to local preview if environment credentials are not yet configured
 */
export function useLiveKitRoom({
  enabled,
  roomId,
  participantName = "You",
  remoteVideoElement = null,
  onDataReceived,
  onParticipantDisconnected,
}: UseLiveKitRoomOptions): UseLiveKitRoomReturn {
  const [isLiveKitConfigured, setIsLiveKitConfigured] = useState<boolean>(true);
  const [connectionStatus, setConnectionStatus] = useState<CallConnectionStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(false);
  const [isVideoOff, setIsVideoOff] = useState<boolean>(false);

  const onDataReceivedRef = useRef(onDataReceived);
  useEffect(() => {
    onDataReceivedRef.current = onDataReceived;
  }, [onDataReceived]);

  const onParticipantDisconnectedRef = useRef(onParticipantDisconnected);
  useEffect(() => {
    onParticipantDisconnectedRef.current = onParticipantDisconnected;
  }, [onParticipantDisconnected]);

  const fallbackLocalIdRef = useRef<string | null>(null);
  const getOrCreateFallbackLocalId = useCallback((): string => {
    if (!fallbackLocalIdRef.current) {
      fallbackLocalIdRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `user_${crypto.randomUUID().slice(0, 8)}`
          : `user_${Math.random().toString(36).substring(2, 9)}`;
    }
    return fallbackLocalIdRef.current;
  }, []);

  const [localParticipant, setLocalParticipant] = useState<ParticipantInfo>(() => ({
    // Deterministic initial ID to prevent React SSR hydration mismatch (#418); updated to unique ID post-mount
    id: "local-user",
    name: participantName,
    isLocal: true,
    stream: null,
    hasAudio: true,
    hasVideo: true,
    connectionStatus: "connecting",
  }));

  // Generate at most one stable unique local participant ID per mount while preserving SSR determinism
  useEffect(() => {
    const timer = setTimeout(() => {
      const uniqueId = getOrCreateFallbackLocalId();
      setLocalParticipant((prev) => {
        if (prev.id !== "local-user" || prev.id === uniqueId) {
          return prev;
        }
        return withParticipantPatch(prev, { id: uniqueId });
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [getOrCreateFallbackLocalId]);

  const [remoteParticipant, setRemoteParticipant] = useState<ParticipantInfo>({
    id: DEFAULT_REMOTE_PARTICIPANT_ID,
    name: "Partner",
    isLocal: false,
    stream: null,
    hasAudio: true,
    hasVideo: true,
    connectionStatus: "waiting",
  });

  const roomRef = useRef<Room | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteTracksRef = useRef<{
    videoTrack?: RemoteTrack;
    audioTrack?: RemoteTrack;
  }>({});
  const remoteVideoElementRef = useRef<HTMLVideoElement | null>(remoteVideoElement);
  const attachedRemoteVideoRef = useRef<{
    track: RemoteTrack;
    element: HTMLVideoElement;
  } | null>(null);
  const lastRealRemoteIdRef = useRef<string | null>(null);
  const isConnectingRef = useRef<boolean>(false);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const intendedAudioMutedRef = useRef<boolean>(false);
  const intendedVideoOffRef = useRef<boolean>(false);
  const isMediaInitializingRef = useRef<boolean>(false);
  const pendingAudioOpsRef = useRef<number>(0);
  const pendingVideoOpsRef = useRef<number>(0);
  const audioOpChainRef = useRef<Promise<void>>(Promise.resolve());
  const videoOpChainRef = useRef<Promise<void>>(Promise.resolve());
  const connectSessionRef = useRef<number>(0);

  const syncRemoteVideoAttachment = useCallback(
    (track: RemoteTrack | undefined, element: HTMLVideoElement | null) => {
      const prev = attachedRemoteVideoRef.current;

      if (!track || !element) {
        if (prev) {
          try {
            prev.track.detach(prev.element);
          } catch {
            // Ignore detach error on unmounted/ended tracks
          }
          attachedRemoteVideoRef.current = null;
        }
        return;
      }

      if (prev && prev.track === track && prev.element === element) {
        return;
      }

      // Attach the new element before detaching the old one during layout/PiP swaps
      // so adaptiveStream never briefly sees 0 attached elements and pauses the SFU track.
      track.attach(element);
      attachedRemoteVideoRef.current = { track, element };

      if (prev && (prev.track !== track || prev.element !== element)) {
        try {
          prev.track.detach(prev.element);
        } catch {
          // Ignore detach error on previous element/track
        }
      }
    },
    [],
  );

  useEffect(() => {
    remoteVideoElementRef.current = remoteVideoElement ?? null;
    syncRemoteVideoAttachment(remoteTracksRef.current.videoTrack, remoteVideoElement ?? null);
  }, [remoteVideoElement, syncRemoteVideoAttachment]);

  // Compute absolute shareable invitation link only once roomId is initialized
  const inviteLink =
    typeof window !== "undefined" && roomId
      ? `${window.location.origin}/?scene=call&room=${encodeURIComponent(roomId)}`
      : "";

  // Synchronize React & localParticipant media flags from the actual LiveKit publication state
  // (deferring to intended user state while async initialization or toggles are still settling)
  const syncLocalParticipantMediaStatus = useCallback((room: Room) => {
    const micPending = isMediaInitializingRef.current || pendingAudioOpsRef.current > 0;
    const camPending = isMediaInitializingRef.current || pendingVideoOpsRef.current > 0;

    const effectiveAudioEnabled = micPending
      ? !intendedAudioMutedRef.current
      : isLocalMicrophonePublicationEnabled(room.localParticipant);

    const effectiveVideoEnabled = camPending
      ? !intendedVideoOffRef.current
      : isLocalCameraPublicationEnabled(room.localParticipant);

    if (!micPending) {
      intendedAudioMutedRef.current = !effectiveAudioEnabled;
    }
    if (!camPending) {
      intendedVideoOffRef.current = !effectiveVideoEnabled;
    }

    setIsAudioMuted(!effectiveAudioEnabled);
    setIsVideoOff(!effectiveVideoEnabled);
    setLocalParticipant((prev) =>
      withParticipantPatch(prev, {
        hasAudio: effectiveAudioEnabled,
        hasVideo: effectiveVideoEnabled,
      }),
    );
  }, []);

  // Helper to construct local MediaStream from room's published tracks
  const updateLocalStreamFromRoom = useCallback((room: Room) => {
    const videoPub = Array.from(room.localParticipant.videoTrackPublications.values())[0];
    const audioPub = Array.from(room.localParticipant.audioTrackPublications.values())[0];

    const tracks: MediaStreamTrack[] = [];
    if (videoPub?.track?.mediaStreamTrack) {
      tracks.push(videoPub.track.mediaStreamTrack);
    }
    if (audioPub?.track?.mediaStreamTrack) {
      tracks.push(audioPub.track.mediaStreamTrack);
    }

    if (tracks.length > 0) {
      // Prevent recreating MediaStream if the underlying tracks are identical (avoids stream ID churn)
      const currentTracks = localStreamRef.current?.getTracks() || [];
      const isIdentical =
        currentTracks.length === tracks.length &&
        tracks.every((t) => currentTracks.includes(t));

      if (isIdentical && localStreamRef.current) {
        syncLocalParticipantMediaStatus(room);
        return;
      }

      console.log(
        "[LiveKit] Constructed local MediaStream from room tracks:",
        tracks.map((t) => `${t.kind}:${t.id} (${t.readyState}, enabled=${t.enabled})`),
      );
      const stream = new MediaStream(tracks);
      localStreamRef.current = stream;
      setLocalParticipant((prev) =>
        withParticipantPatch(prev, {
          id: room.localParticipant.identity || prev.id,
          name: room.localParticipant.name || prev.name,
          stream,
          connectionStatus: "connected",
        }),
      );
    }

    syncLocalParticipantMediaStatus(room);
  }, [syncLocalParticipantMediaStatus]);

  // Helper to construct remote video-only MediaStream from subscribed video track
  // (remote audio plays through dedicated audioElementRef to avoid duplicate playback & autoplay blocks)
  const updateRemoteStream = useCallback((participant: RemoteParticipant) => {
    const videoMediaTrack = remoteTracksRef.current.videoTrack?.mediaStreamTrack ?? null;
    let stream: MediaStream | null = null;

    if (videoMediaTrack) {
      const elStream = remoteVideoElementRef.current?.srcObject;
      if (
        elStream instanceof MediaStream &&
        elStream.getVideoTracks().includes(videoMediaTrack) &&
        elStream.getAudioTracks().length === 0
      ) {
        stream = elStream;
      } else if (
        remoteStreamRef.current &&
        remoteStreamRef.current.getVideoTracks().includes(videoMediaTrack) &&
        remoteStreamRef.current.getAudioTracks().length === 0
      ) {
        stream = remoteStreamRef.current;
      } else {
        stream = new MediaStream([videoMediaTrack]);
      }
    }

    remoteStreamRef.current = stream;

    const hasActiveVideo = Boolean(
      remoteTracksRef.current.videoTrack && !remoteTracksRef.current.videoTrack.isMuted,
    );
    const hasActiveAudio = Boolean(
      remoteTracksRef.current.audioTrack && !remoteTracksRef.current.audioTrack.isMuted,
    );

    if (participant.identity && participant.identity !== DEFAULT_REMOTE_PARTICIPANT_ID) {
      lastRealRemoteIdRef.current = participant.identity;
    }

    setRemoteParticipant((prev) =>
      withParticipantPatch(prev, {
        id: participant.identity,
        name: participant.name || "Partner",
        isLocal: false,
        stream,
        hasAudio: hasActiveAudio,
        hasVideo: hasActiveVideo,
        connectionStatus: "connected",
      }),
    );
  }, []);

  // Connect to LiveKit Room
  const connectToRoom = useCallback(async () => {
    if (!enabled || !roomId || isConnectingRef.current) return;
    const sessionId = ++connectSessionRef.current;
    const isSessionCancelled = () => connectSessionRef.current !== sessionId;
    isConnectingRef.current = true;
    setError(null);
    setConnectionStatus("connecting");

    try {
      // 1. Fetch access token from server endpoint
      const tokenRes = await fetch(
        `/api/livekit/token?room=${encodeURIComponent(roomId)}&name=${encodeURIComponent(participantName)}`,
      );
      if (isSessionCancelled()) return;

      if (!tokenRes.ok) {
        throw new Error(`Token request failed with status ${tokenRes.status}`);
      }

      const tokenData = await tokenRes.json();
      if (isSessionCancelled()) return;

      if (tokenData.identity) {
        setLocalParticipant((prev) => withParticipantPatch(prev, { id: tokenData.identity }));
      }

      // Check if credentials are configured on server
      if (tokenData.configured === false) {
        setIsLiveKitConfigured(false);
        setConnectionStatus("ready");

        // Fallback: Start local preview camera so local UI works seamlessly
        try {
          const fallbackStream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
            audio: true,
          });
          if (isSessionCancelled()) {
            fallbackStream.getTracks().forEach((t) => t.stop());
            return;
          }
          fallbackStream.getAudioTracks().forEach((t) => {
            t.enabled = !intendedAudioMutedRef.current;
          });
          fallbackStream.getVideoTracks().forEach((t) => {
            t.enabled = !intendedVideoOffRef.current;
          });
          localStreamRef.current = fallbackStream;
          setLocalParticipant((prev) =>
            withParticipantPatch(prev, {
              stream: fallbackStream,
              hasAudio: !intendedAudioMutedRef.current,
              hasVideo: !intendedVideoOffRef.current,
              connectionStatus: "connected",
            }),
          );
        } catch {
          // Ignore fallback device error if permissions not granted
        }

        isConnectingRef.current = false;
        return;
      }

      setIsLiveKitConfigured(true);

      // 2. Instantiate LiveKit Client Room
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: {
          resolution: { width: 1280, height: 720, frameRate: 30 },
          facingMode: "user",
        },
        publishDefaults: {
          simulcast: true,
        },
      });
      roomRef.current = room;

      // ── Event Handlers ──
      room.on(RoomEvent.Connected, () => {
        setConnectionStatus("connected");
      });

      room.on(RoomEvent.Reconnecting, () => {
        setConnectionStatus("connecting");
      });

      room.on(RoomEvent.Reconnected, () => {
        setConnectionStatus("connected");
      });

      room.on(RoomEvent.Disconnected, () => {
        setConnectionStatus("idle");
      });

      // Remote Participant Connected
      room.on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
        if (participant.identity && participant.identity !== DEFAULT_REMOTE_PARTICIPANT_ID) {
          lastRealRemoteIdRef.current = participant.identity;
        }
        setRemoteParticipant((prev) => ({
          ...prev,
          id: participant.identity,
          name: participant.name || "Partner",
          connectionStatus: "connected",
        }));
      });

      // Remote Participant Disconnected
      room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
        syncRemoteVideoAttachment(undefined, remoteVideoElementRef.current);
        if (remoteTracksRef.current.audioTrack && audioElementRef.current) {
          try {
            remoteTracksRef.current.audioTrack.detach(audioElementRef.current);
          } catch {
            // Ignore detach error on ended audio track
          }
        }
        remoteTracksRef.current = {};
        remoteStreamRef.current = null;
        const departedArgId = participant?.identity;
        const cachedRealId = lastRealRemoteIdRef.current;
        const resolvedDepartedId =
          (departedArgId && departedArgId !== DEFAULT_REMOTE_PARTICIPANT_ID ? departedArgId : null) ||
          (cachedRealId && cachedRealId !== DEFAULT_REMOTE_PARTICIPANT_ID ? cachedRealId : null);

        if (resolvedDepartedId) {
          onParticipantDisconnectedRef.current?.(resolvedDepartedId);
        }
        if (lastRealRemoteIdRef.current === resolvedDepartedId) {
          lastRealRemoteIdRef.current = null;
        }

        setRemoteParticipant(
          (prev) =>
            resolveRemoteParticipantOnDisconnect(prev, departedArgId, cachedRealId).nextState,
        );
      });

      // DataChannel Messages Received (Flower Sync, Gestures, State Sync)
      room.on(
        RoomEvent.DataReceived,
        (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
          const senderId = participant?.identity || "unknown";
          if (
            participant?.identity &&
            participant.identity !== DEFAULT_REMOTE_PARTICIPANT_ID &&
            room.remoteParticipants.has(participant.identity)
          ) {
            lastRealRemoteIdRef.current = participant.identity;
          }
          onDataReceivedRef.current?.(payload, senderId, topic);
        },
      );

      // Remote Track Subscribed
      room.on(
        RoomEvent.TrackSubscribed,
        (track: RemoteTrack, _publication: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (track.kind === Track.Kind.Video) {
            remoteTracksRef.current.videoTrack = track;
            // Attach to the live video element so adaptiveStream observes visibility & size
            syncRemoteVideoAttachment(track, remoteVideoElementRef.current);
          } else if (track.kind === Track.Kind.Audio) {
            remoteTracksRef.current.audioTrack = track;
            // Attach to dedicated audio element for reliable mobile playback
            if (!audioElementRef.current) {
              audioElementRef.current = new Audio();
              audioElementRef.current.autoplay = true;
            }
            track.attach(audioElementRef.current);
          }
          updateRemoteStream(participant);
        },
      );

      // Remote Track Unsubscribed
      room.on(
        RoomEvent.TrackUnsubscribed,
        (track: RemoteTrack, _publication: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (track.kind === Track.Kind.Video) {
            remoteTracksRef.current.videoTrack = undefined;
            syncRemoteVideoAttachment(undefined, remoteVideoElementRef.current);
          } else if (track.kind === Track.Kind.Audio) {
            if (audioElementRef.current) {
              try {
                track.detach(audioElementRef.current);
              } catch {
                // Ignore detach error on ended audio track
              }
            }
            remoteTracksRef.current.audioTrack = undefined;
          }
          updateRemoteStream(participant);
        },
      );

      // Track Muted / Unmuted
      room.on(RoomEvent.TrackMuted, (_pub, participant) => {
        if (!participant.isLocal) {
          updateRemoteStream(participant as RemoteParticipant);
        } else {
          syncLocalParticipantMediaStatus(room);
        }
      });

      room.on(RoomEvent.TrackUnmuted, (_pub, participant) => {
        if (!participant.isLocal) {
          updateRemoteStream(participant as RemoteParticipant);
        } else {
          syncLocalParticipantMediaStatus(room);
        }
      });

      // Local Track Published / Unpublished
      room.on(RoomEvent.LocalTrackPublished, () => {
        updateLocalStreamFromRoom(room);
      });

      room.on(RoomEvent.LocalTrackUnpublished, () => {
        updateLocalStreamFromRoom(room);
      });

      // 3. Connect to room sequentially
      console.log("[LiveKit] Connecting to WebRTC room:", tokenData.url);
      await room.connect(tokenData.url, tokenData.token);
      if (isSessionCancelled()) {
        if (room.state !== ConnectionState.Disconnected) {
          room.disconnect();
        }
        return;
      }
      console.log("[LiveKit] Room connected. Connection state:", room.state);

      const localId = room.localParticipant.identity || tokenData.identity || getOrCreateFallbackLocalId();
      const localName = room.localParticipant.name || participantName;
      setLocalParticipant((prev) =>
        withParticipantPatch(prev, {
          id: localId,
          name: localName,
          connectionStatus: "connected",
        }),
      );

      // 4. Publish local audio and video tracks while strictly respecting pre/mid-connect mute toggles
      console.log("[LiveKit] Enabling camera and microphone (with intent reconciliation)...");
      isMediaInitializingRef.current = true;
      try {
        await initializeRoomLocalMediaWithIntents({
          localParticipant: room.localParticipant,
          getIntendedAudioMuted: () => intendedAudioMutedRef.current,
          getIntendedVideoOff: () => intendedVideoOffRef.current,
          isCancelled: isSessionCancelled,
        });
      } finally {
        isMediaInitializingRef.current = false;
      }
      if (isSessionCancelled()) return;

      console.log("[LiveKit] Camera and microphone initialized. Track publications:", room.localParticipant.videoTrackPublications.size);
      updateLocalStreamFromRoom(room);
      syncLocalParticipantMediaStatus(room);

      // Check if remote participants already in room
      const existingRemote = Array.from(room.remoteParticipants.values())[0];
      if (existingRemote) {
        if (existingRemote.identity && existingRemote.identity !== DEFAULT_REMOTE_PARTICIPANT_ID) {
          lastRealRemoteIdRef.current = existingRemote.identity;
        }
        const existingVideoTrack = Array.from(existingRemote.videoTrackPublications.values()).find(
          (pub) => pub.track,
        )?.track;
        const existingAudioTrack = Array.from(existingRemote.audioTrackPublications.values()).find(
          (pub) => pub.track,
        )?.track;
        if (existingVideoTrack) {
          remoteTracksRef.current.videoTrack = existingVideoTrack;
          syncRemoteVideoAttachment(existingVideoTrack, remoteVideoElementRef.current);
        }
        if (existingAudioTrack) {
          remoteTracksRef.current.audioTrack = existingAudioTrack;
          if (!audioElementRef.current) {
            audioElementRef.current = new Audio();
            audioElementRef.current.autoplay = true;
          }
          existingAudioTrack.attach(audioElementRef.current);
        }
        if (existingVideoTrack || existingAudioTrack) {
          updateRemoteStream(existingRemote);
        } else {
          setRemoteParticipant((prev) =>
            withParticipantPatch(prev, {
              id: existingRemote.identity,
              name: existingRemote.name || "Partner",
              connectionStatus: "connected",
            }),
          );
        }
      } else {
        lastRealRemoteIdRef.current = null;
        setRemoteParticipant({
          id: DEFAULT_REMOTE_PARTICIPANT_ID,
          name: "Partner",
          isLocal: false,
          stream: null,
          hasAudio: true,
          hasVideo: true,
          connectionStatus: "waiting",
        });
      }
    } catch (err) {
      if (!isSessionCancelled()) {
        const msg = err instanceof Error ? err.message : "Failed to connect to video call";
        setError(msg);
        setConnectionStatus("error");
      }
    } finally {
      if (!isSessionCancelled()) {
        isConnectingRef.current = false;
      }
    }
  }, [
    enabled,
    roomId,
    participantName,
    updateLocalStreamFromRoom,
    syncLocalParticipantMediaStatus,
    updateRemoteStream,
    syncRemoteVideoAttachment,
    getOrCreateFallbackLocalId,
  ]);

  // Clean disconnect
  const disconnect = useCallback(() => {
    connectSessionRef.current += 1;
    isConnectingRef.current = false;
    isMediaInitializingRef.current = false;
    intendedAudioMutedRef.current = false;
    intendedVideoOffRef.current = false;
    syncRemoteVideoAttachment(undefined, remoteVideoElementRef.current);

    if (remoteTracksRef.current.audioTrack && audioElementRef.current) {
      try {
        remoteTracksRef.current.audioTrack.detach(audioElementRef.current);
      } catch {
        // Ignore detach error on disconnect
      }
    }

    const activeRoom = roomRef.current;
    const cachedRealId = lastRealRemoteIdRef.current;
    if (activeRoom) {
      for (const remote of activeRoom.remoteParticipants.values()) {
        if (remote.identity && remote.identity !== DEFAULT_REMOTE_PARTICIPANT_ID) {
          onParticipantDisconnectedRef.current?.(remote.identity);
        }
      }
      if (activeRoom.state !== ConnectionState.Disconnected) {
        activeRoom.disconnect();
      }
      roomRef.current = null;
    } else if (cachedRealId && cachedRealId !== DEFAULT_REMOTE_PARTICIPANT_ID) {
      onParticipantDisconnectedRef.current?.(cachedRealId);
    }
    lastRealRemoteIdRef.current = null;

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    if (audioElementRef.current) {
      audioElementRef.current.srcObject = null;
      audioElementRef.current = null;
    }

    remoteTracksRef.current = {};
    remoteStreamRef.current = null;
    setIsAudioMuted(false);
    setIsVideoOff(false);
    setConnectionStatus("idle");
    setLocalParticipant((prev) =>
      withParticipantPatch(prev, { stream: null, connectionStatus: "waiting" }),
    );
    setRemoteParticipant(
      (prev) => resolveRemoteParticipantOnDisconnect(prev, undefined, cachedRealId).nextState,
    );
  }, [syncRemoteVideoAttachment]);

  // Connect on mount when enabled
  useEffect(() => {
    let isCancelled = false;

    if (enabled) {
      queueMicrotask(() => {
        if (!isCancelled) {
          void connectToRoom();
        }
      });
    }

    return () => {
      isCancelled = true;
      disconnect();
    };
  }, [enabled, connectToRoom, disconnect]);

  // Independent audio mute toggle (respects loading/connecting state and serializes against LiveKit)
  const toggleAudio = useCallback(() => {
    const nextMuted = !intendedAudioMutedRef.current;
    intendedAudioMutedRef.current = nextMuted;
    setIsAudioMuted(nextMuted);
    setLocalParticipant((prev) => withParticipantPatch(prev, { hasAudio: !nextMuted }));

    const activeFallbackStream = localStreamRef.current;
    if (!roomRef.current && activeFallbackStream) {
      activeFallbackStream.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
      return;
    }

    pendingAudioOpsRef.current += 1;
    audioOpChainRef.current = audioOpChainRef.current
      .then(async () => {
        const room = roomRef.current;
        if (!room || room.state !== ConnectionState.Connected || isMediaInitializingRef.current) {
          return;
        }
        const desiredEnabled = !intendedAudioMutedRef.current;
        try {
          await room.localParticipant.setMicrophoneEnabled(desiredEnabled);
        } catch (err) {
          console.warn("Microphone toggle failed:", err);
        }
        updateLocalStreamFromRoom(room);
      })
      .finally(() => {
        pendingAudioOpsRef.current = Math.max(0, pendingAudioOpsRef.current - 1);
        const room = roomRef.current;
        if (room && room.state === ConnectionState.Connected && !isMediaInitializingRef.current && pendingAudioOpsRef.current === 0) {
          syncLocalParticipantMediaStatus(room);
        }
      });
  }, [updateLocalStreamFromRoom, syncLocalParticipantMediaStatus]);

  // Independent camera toggle (respects loading/connecting state and serializes against LiveKit)
  const toggleVideo = useCallback(async () => {
    const nextVideoOff = !intendedVideoOffRef.current;
    intendedVideoOffRef.current = nextVideoOff;
    setIsVideoOff(nextVideoOff);
    setLocalParticipant((prev) => withParticipantPatch(prev, { hasVideo: !nextVideoOff }));

    if (!roomRef.current && localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = !nextVideoOff;
      });
      return;
    }

    pendingVideoOpsRef.current += 1;
    const op = videoOpChainRef.current
      .then(async () => {
        const room = roomRef.current;
        if (!room || room.state !== ConnectionState.Connected || isMediaInitializingRef.current) {
          return;
        }
        const desiredEnabled = !intendedVideoOffRef.current;
        try {
          await room.localParticipant.setCameraEnabled(desiredEnabled);
        } catch (err) {
          console.warn("Camera toggle failed:", err);
        }
        updateLocalStreamFromRoom(room);
      })
      .finally(() => {
        pendingVideoOpsRef.current = Math.max(0, pendingVideoOpsRef.current - 1);
        const room = roomRef.current;
        if (room && room.state === ConnectionState.Connected && !isMediaInitializingRef.current && pendingVideoOpsRef.current === 0) {
          syncLocalParticipantMediaStatus(room);
        }
      });
    videoOpChainRef.current = op;
    await op;
  }, [updateLocalStreamFromRoom, syncLocalParticipantMediaStatus]);

  // Encapsulated DataChannel publisher (safe fallback if disconnected or local-only)
  const publishData = useCallback(
    async (
      data: Uint8Array,
      options?: { reliable?: boolean; topic?: string },
    ): Promise<PublishDataOutcome> => {
      if (!roomRef.current || roomRef.current.state !== ConnectionState.Connected) {
        return "skipped-disconnected";
      }
      try {
        await roomRef.current.localParticipant.publishData(data as unknown as Uint8Array<ArrayBuffer>, {
          reliable: options?.reliable ?? true,
          topic: options?.topic ?? "mi-amor:flower-sync",
        });
        return "sent";
      } catch (err) {
        console.warn("LiveKit publishData failed:", err);
        return "error";
      }
    },
    [],
  );

  return {
    roomName: roomId,
    inviteLink,
    isLiveKitConfigured,
    connectionStatus,
    localParticipant,
    remoteParticipant,
    isAudioMuted,
    isVideoOff,
    error,
    toggleAudio,
    toggleVideo,
    disconnect,
    retry: connectToRoom,
    publishData,
  };
}
