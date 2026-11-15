"use client";

import { useState, useEffect, useCallback, useRef } from "react";

export interface UseLocalMediaOptions {
  enabled?: boolean;
  video?: boolean | MediaTrackConstraints;
  audio?: boolean | MediaTrackConstraints;
}

export interface UseLocalMediaReturn {
  stream: MediaStream | null;
  isLoading: boolean;
  error: string | null;
  isAudioMuted: boolean;
  isVideoOff: boolean;
  toggleAudio: () => void;
  toggleVideo: () => Promise<void>;
  retry: () => void;
}

/**
 * Custom hook to safely manage user webcam and microphone.
 * Only triggers permission prompt when `enabled` is true.
 * Handles robust camera off/on toggling with hardware track lifecycle.
 */
export function useLocalMedia(
  options: UseLocalMediaOptions = { enabled: false },
): UseLocalMediaReturn {
  const { enabled = false, video = true, audio = true } = options;

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(false);
  const [isVideoOff, setIsVideoOff] = useState<boolean>(false);

  const streamRef = useRef<MediaStream | null>(null);
  const isAudioMutedRef = useRef<boolean>(false);
  const isVideoOffRef = useRef<boolean>(false);
  const isTogglingVideoRef = useRef<boolean>(false);

  // Stop all active tracks and release hardware
  const stopAllTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.stop();
      });
      streamRef.current = null;
    }
    setStream(null);
  }, []);

  const startMedia = useCallback(async () => {
    if (!enabled) return;

    if (
      typeof window === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setError("Webcam and microphone access are not supported in this browser environment.");
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video:
          video === true
            ? {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              facingMode: "user",
            }
            : video,
        audio: audio,
      });

      // Synchronize initial track states according to refs
      mediaStream.getAudioTracks().forEach((t) => {
        t.enabled = !isAudioMutedRef.current;
      });
      mediaStream.getVideoTracks().forEach((t) => {
        t.enabled = !isVideoOffRef.current;
      });

      streamRef.current = mediaStream;
      setStream(mediaStream);
      setIsLoading(false);
    } catch (err: unknown) {
      setIsLoading(false);
      if (err instanceof Error) {
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
          setError("Camera access was not granted. Please allow camera permissions to join the video garden.");
        } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
          setError("No camera or microphone hardware was detected on this device.");
        } else {
          setError(err.message || "Failed to access camera.");
        }
      } else {
        setError("Failed to access camera.");
      }
    }
  }, [enabled, video, audio]);

  useEffect(() => {
    let isCancelled = false;

    if (enabled) {
      queueMicrotask(() => {
        if (!isCancelled) {
          void startMedia();
        }
      });
    }

    return () => {
      isCancelled = true;
      stopAllTracks();
    };
  }, [enabled, startMedia, stopAllTracks]);

  // Independent microphone muting without reacquiring permissions or affecting video
  const toggleAudio = useCallback(() => {
    const nextMuted = !isAudioMuted;
    setIsAudioMuted(nextMuted);
    isAudioMutedRef.current = nextMuted;

    if (streamRef.current) {
      const audioTracks = streamRef.current.getAudioTracks();
      audioTracks.forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
  }, [isAudioMuted]);

  // Independent camera toggle without touching audio tracks or resetting MediaStream
  const toggleVideo = useCallback(async () => {
    if (isTogglingVideoRef.current) return;
    isTogglingVideoRef.current = true;

    try {
      const nextVideoOff = !isVideoOff;
      setIsVideoOff(nextVideoOff);
      isVideoOffRef.current = nextVideoOff;

      if (streamRef.current) {
        const videoTracks = streamRef.current.getVideoTracks();
        if (videoTracks.length > 0) {
          videoTracks.forEach((track) => {
            track.enabled = !nextVideoOff;
          });
        } else if (!nextVideoOff) {
          // Reacquire video track from hardware if none exists
          setIsLoading(true);
          setError(null);

          const videoConstraints =
            video === true
              ? {
                width: { ideal: 1280 },
                height: { ideal: 720 },
                facingMode: "user",
              }
              : video;

          const freshStream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
          });

          const newVideoTrack = freshStream.getVideoTracks()[0];
          if (newVideoTrack && streamRef.current) {
            newVideoTrack.enabled = true;
            streamRef.current.addTrack(newVideoTrack);
            setStream(streamRef.current);
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error) {
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
          setError("Camera permission was denied when reactivating. Please enable camera access.");
        } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
          setError("Camera hardware was not found during reactivation.");
        } else {
          setError(err.message || "Failed to turn camera back on.");
        }
      } else {
        setError("Failed to turn camera back on.");
      }
      setIsVideoOff(true);
      isVideoOffRef.current = true;
    } finally {
      setIsLoading(false);
      isTogglingVideoRef.current = false;
    }
  }, [isVideoOff, video]);

  return {
    stream,
    isLoading,
    error,
    isAudioMuted,
    isVideoOff,
    toggleAudio,
    toggleVideo,
    retry: startMedia,
  };
}
