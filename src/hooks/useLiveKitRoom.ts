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

export interface UseLiveKitRoomOptions {
  enabled: boolean;
  roomId: string;
  participantName?: string;
  onDataReceived?: (payload: Uint8Array, participantIdentity: string, topic?: string) => void;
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
  ) => Promise<void>;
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
  onDataReceived,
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

  // Generate unique local participant ID post-mount to preserve uniqueness while keeping SSR deterministic
  useEffect(() => {
    const timer = setTimeout(() => {
      setLocalParticipant((prev) => {
        if (prev.id === "local-user") {
          const uniqueId =
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
              ? `user_${crypto.randomUUID().slice(0, 8)}`
              : `user_${Math.random().toString(36).substring(2, 9)}`;
          return { ...prev, id: uniqueId };
        }
        return prev;
      });
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const [remoteParticipant, setRemoteParticipant] = useState<ParticipantInfo>({
    id: "remote-partner",
    name: "Partner",
    isLocal: false,
    stream: null,
    hasAudio: true,
    hasVideo: true,
    connectionStatus: "waiting",
  });

  const roomRef = useRef<Room | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteTracksRef = useRef<{
    videoTrack?: RemoteTrack;
    audioTrack?: RemoteTrack;
  }>({});
  const isConnectingRef = useRef<boolean>(false);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);

  // Compute absolute shareable invitation link
  const inviteLink =
    typeof window !== "undefined"
      ? `${window.location.origin}/?scene=call&room=${encodeURIComponent(roomId)}`
      : "";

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
        return;
      }

      console.log(
        "[LiveKit] Constructed local MediaStream from room tracks:",
        tracks.map((t) => `${t.kind}:${t.id} (${t.readyState}, enabled=${t.enabled})`),
      );
      const stream = new MediaStream(tracks);
      localStreamRef.current = stream;
      setLocalParticipant((prev) => ({
        ...prev,
        id: room.localParticipant.identity || prev.id,
        name: room.localParticipant.name || prev.name,
        stream,
        hasAudio: !room.localParticipant.isMicrophoneEnabled ? false : true,
        hasVideo: !room.localParticipant.isCameraEnabled ? false : true,
        connectionStatus: "connected",
      }));
    }
  }, []);

  // Helper to construct remote MediaStream from subscribed tracks
  const updateRemoteStream = useCallback((participant: RemoteParticipant) => {
    const tracks: MediaStreamTrack[] = [];
    if (remoteTracksRef.current.videoTrack?.mediaStreamTrack) {
      tracks.push(remoteTracksRef.current.videoTrack.mediaStreamTrack);
    }
    if (remoteTracksRef.current.audioTrack?.mediaStreamTrack) {
      tracks.push(remoteTracksRef.current.audioTrack.mediaStreamTrack);
    }

    const stream = tracks.length > 0 ? new MediaStream(tracks) : null;
    const hasActiveVideo = Boolean(remoteTracksRef.current.videoTrack && !remoteTracksRef.current.videoTrack.isMuted);
    const hasActiveAudio = Boolean(remoteTracksRef.current.audioTrack && !remoteTracksRef.current.audioTrack.isMuted);

    setRemoteParticipant({
      id: participant.identity,
      name: participant.name || "Partner",
      isLocal: false,
      stream,
      hasAudio: hasActiveAudio,
      hasVideo: hasActiveVideo,
      connectionStatus: "connected",
    });
  }, []);

  // Connect to LiveKit Room
  const connectToRoom = useCallback(async () => {
    if (!enabled || !roomId || isConnectingRef.current) return;
    isConnectingRef.current = true;
    setError(null);
    setConnectionStatus("connecting");

    try {
      // 1. Fetch access token from server endpoint
      const tokenRes = await fetch(
        `/api/livekit/token?room=${encodeURIComponent(roomId)}&name=${encodeURIComponent(participantName)}`,
      );

      if (!tokenRes.ok) {
        throw new Error(`Token request failed with status ${tokenRes.status}`);
      }

      const tokenData = await tokenRes.json();

      if (tokenData.identity) {
        setLocalParticipant((prev) => ({ ...prev, id: tokenData.identity }));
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
          localStreamRef.current = fallbackStream;
          setLocalParticipant((prev) => ({
            ...prev,
            stream: fallbackStream,
            connectionStatus: "connected",
          }));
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
        setRemoteParticipant((prev) => ({
          ...prev,
          id: participant.identity,
          name: participant.name || "Partner",
          connectionStatus: "connected",
        }));
      });

      // Remote Participant Disconnected
      room.on(RoomEvent.ParticipantDisconnected, () => {
        remoteTracksRef.current = {};
        setRemoteParticipant({
          id: "remote-partner",
          name: "Partner",
          isLocal: false,
          stream: null,
          hasAudio: true,
          hasVideo: true,
          connectionStatus: "waiting",
        });
      });

      // DataChannel Messages Received (Flower Sync, Gestures, State Sync)
      room.on(
        RoomEvent.DataReceived,
        (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
          const senderId = participant?.identity || "unknown";
          onDataReceivedRef.current?.(payload, senderId, topic);
        },
      );

      // Remote Track Subscribed
      room.on(
        RoomEvent.TrackSubscribed,
        (track: RemoteTrack, _publication: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (track.kind === Track.Kind.Video) {
            remoteTracksRef.current.videoTrack = track;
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
          } else if (track.kind === Track.Kind.Audio) {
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
          updateLocalStreamFromRoom(room);
        }
      });

      room.on(RoomEvent.TrackUnmuted, (_pub, participant) => {
        if (!participant.isLocal) {
          updateRemoteStream(participant as RemoteParticipant);
        } else {
          updateLocalStreamFromRoom(room);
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
      console.log("[LiveKit] Room connected. Connection state:", room.state);

      const localId = room.localParticipant.identity || tokenData.identity || `user_${Math.random().toString(36).substring(2, 9)}`;
      const localName = room.localParticipant.name || participantName;
      setLocalParticipant((prev) => ({
        ...prev,
        id: localId,
        name: localName,
        connectionStatus: "connected",
      }));

      // 4. Publish local audio and video tracks
      console.log("[LiveKit] Enabling camera and microphone...");
      await room.localParticipant.enableCameraAndMicrophone();
      console.log("[LiveKit] Camera and microphone enabled. Track publications:", room.localParticipant.videoTrackPublications.size);
      updateLocalStreamFromRoom(room);

      // Check if remote participants already in room
      const existingRemote = Array.from(room.remoteParticipants.values())[0];
      if (existingRemote) {
        setRemoteParticipant((prev) => ({
          ...prev,
          id: existingRemote.identity,
          name: existingRemote.name || "Partner",
          connectionStatus: "connected",
        }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect to video call";
      setError(msg);
      setConnectionStatus("error");
    } finally {
      isConnectingRef.current = false;
    }
  }, [enabled, roomId, participantName, updateLocalStreamFromRoom, updateRemoteStream]);

  // Clean disconnect
  const disconnect = useCallback(() => {
    if (roomRef.current && roomRef.current.state !== ConnectionState.Disconnected) {
      roomRef.current.disconnect();
      roomRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    if (audioElementRef.current) {
      audioElementRef.current.srcObject = null;
      audioElementRef.current = null;
    }

    remoteTracksRef.current = {};
    setConnectionStatus("idle");
    setLocalParticipant((prev) => ({ ...prev, stream: null, connectionStatus: "waiting" }));
    setRemoteParticipant((prev) => ({ ...prev, stream: null, connectionStatus: "waiting" }));
  }, []);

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

  // Independent audio mute toggle
  const toggleAudio = useCallback(() => {
    const nextMuted = !isAudioMuted;
    setIsAudioMuted(nextMuted);

    if (roomRef.current?.localParticipant) {
      void roomRef.current.localParticipant.setMicrophoneEnabled(!nextMuted);
    } else if (localStreamRef.current) {
      // Fallback local stream mute
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }

    setLocalParticipant((prev) => ({ ...prev, hasAudio: !nextMuted }));
  }, [isAudioMuted]);

  // Independent camera toggle
  const toggleVideo = useCallback(async () => {
    const nextVideoOff = !isVideoOff;
    setIsVideoOff(nextVideoOff);

    try {
      if (roomRef.current?.localParticipant) {
        await roomRef.current.localParticipant.setCameraEnabled(!nextVideoOff);
        updateLocalStreamFromRoom(roomRef.current);
      } else if (localStreamRef.current) {
        // Fallback local stream video toggle
        localStreamRef.current.getVideoTracks().forEach((t) => {
          t.enabled = !nextVideoOff;
        });
      }

      setLocalParticipant((prev) => ({ ...prev, hasVideo: !nextVideoOff }));
    } catch (err) {
      console.warn("Camera toggle failed:", err);
      setIsVideoOff(!nextVideoOff);
    }
  }, [isVideoOff, updateLocalStreamFromRoom]);

  // Encapsulated DataChannel publisher (safe fallback if disconnected or local-only)
  const publishData = useCallback(
    async (data: Uint8Array, options?: { reliable?: boolean; topic?: string }) => {
      if (!roomRef.current || roomRef.current.state !== ConnectionState.Connected) {
        return;
      }
      try {
        await roomRef.current.localParticipant.publishData(data as unknown as Uint8Array<ArrayBuffer>, {
          reliable: options?.reliable ?? true,
          topic: options?.topic ?? "mi-amor:flower-sync",
        });
      } catch (err) {
        console.warn("LiveKit publishData failed:", err);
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
