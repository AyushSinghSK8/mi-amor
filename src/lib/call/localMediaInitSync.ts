/**
 * localMediaInitSync.ts
 *
 * Deterministic local microphone & camera initialization reconciliation for LiveKit calls.
 *
 * Solves initialization race conditions when a user toggles mute/camera OFF before
 * `/api/livekit/token` resolves, while `room.connect()` runs, or mid-`enableCameraAndMicrophone()`,
 * and keeps React UI state aligned with actual LiveKit local publication state.
 */

import { Track } from "livekit-client";

export interface LocalTrackPublicationLike {
  isMuted?: boolean;
  track?: unknown;
}

export interface LocalParticipantMediaLike {
  isMicrophoneEnabled: boolean;
  isCameraEnabled: boolean;
  getTrackPublication?: (source: Track.Source) => LocalTrackPublicationLike | undefined;
  enableCameraAndMicrophone: () => Promise<unknown>;
  setMicrophoneEnabled: (enabled: boolean) => Promise<unknown>;
  setCameraEnabled: (enabled: boolean) => Promise<unknown>;
}

/**
 * Resolves the actual local microphone publication enabled state (`true` only when active & unmuted).
 */
export function isLocalMicrophonePublicationEnabled(
  participant:
    | Pick<LocalParticipantMediaLike, "isMicrophoneEnabled" | "getTrackPublication">
    | null
    | undefined,
): boolean {
  if (!participant) return false;
  const pub = participant.getTrackPublication?.(Track.Source.Microphone);
  if (pub) {
    return Boolean(!pub.isMuted && participant.isMicrophoneEnabled);
  }
  return Boolean(participant.isMicrophoneEnabled);
}

/**
 * Resolves the actual local camera publication enabled state (`true` only when active & unmuted).
 */
export function isLocalCameraPublicationEnabled(
  participant:
    | Pick<LocalParticipantMediaLike, "isCameraEnabled" | "getTrackPublication">
    | null
    | undefined,
): boolean {
  if (!participant) return false;
  const pub = participant.getTrackPublication?.(Track.Source.Camera);
  if (pub) {
    return Boolean(!pub.isMuted && participant.isCameraEnabled);
  }
  return Boolean(participant.isCameraEnabled);
}

/**
 * Initializes LiveKit camera & microphone respecting the user's latest intended muted/video-off states
 * before requesting tracks and reconciles any toggles that arrived mid-initialization.
 */
export async function initializeRoomLocalMediaWithIntents(params: {
  localParticipant: LocalParticipantMediaLike;
  getIntendedAudioMuted: () => boolean;
  getIntendedVideoOff: () => boolean;
  isCancelled: () => boolean;
}): Promise<void> {
  const { localParticipant, getIntendedAudioMuted, getIntendedVideoOff, isCancelled } = params;
  if (isCancelled()) return;

  const initialWantMic = !getIntendedAudioMuted();
  const initialWantCam = !getIntendedVideoOff();

  if (initialWantMic && initialWantCam) {
    await localParticipant.enableCameraAndMicrophone();
  } else {
    if (initialWantCam) {
      await localParticipant.setCameraEnabled(true);
    }
    if (!isCancelled() && initialWantMic) {
      await localParticipant.setMicrophoneEnabled(true);
    }
  }

  // Reconcile up to 4 passes if user toggled mic or camera during async track capture/publishing
  for (let pass = 0; pass < 4; pass += 1) {
    if (isCancelled()) return;

    const desiredMic = !getIntendedAudioMuted();
    const actualMic = isLocalMicrophonePublicationEnabled(localParticipant);
    const desiredCam = !getIntendedVideoOff();
    const actualCam = isLocalCameraPublicationEnabled(localParticipant);

    if (actualMic === desiredMic && actualCam === desiredCam) {
      break;
    }

    if (actualMic !== desiredMic) {
      await localParticipant.setMicrophoneEnabled(desiredMic);
    }
    if (!isCancelled() && actualCam !== desiredCam) {
      await localParticipant.setCameraEnabled(desiredCam);
    }
  }
}
