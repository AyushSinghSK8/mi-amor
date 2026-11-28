/**
 * localMediaInitRace.test.ts
 *
 * Regression tests for the LiveKit microphone (and camera) initialization race condition:
 * - Toggling microphone OFF before connection finishes must keep microphone disabled after joining.
 * - Toggling microphone OFF while enableCameraAndMicrophone() is in flight reconciles to OFF.
 * - Toggling microphone OFF -> ON -> OFF rapidly during initialization reconciles to the latest intent.
 * - UI helper reads real LiveKit local microphone publication state accurately.
 * - Camera toggling before/during connection is similarly respected without altering video pipeline settings.
 */

import * as fs from "fs";
import * as path from "path";
import { Track } from "livekit-client";
import {
  initializeRoomLocalMediaWithIntents,
  isLocalCameraPublicationEnabled,
  isLocalMicrophonePublicationEnabled,
  type LocalParticipantMediaLike,
  type LocalTrackPublicationLike,
} from "@/lib/call/localMediaInitSync";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

function createMockParticipant() {
  const calls: string[] = [];
  let micPub: LocalTrackPublicationLike | undefined;
  let camPub: LocalTrackPublicationLike | undefined;
  let blockEnableDeferred: (() => void) | null = null;

  const participant: LocalParticipantMediaLike = {
    get isMicrophoneEnabled() {
      return Boolean(micPub && !micPub.isMuted);
    },
    get isCameraEnabled() {
      return Boolean(camPub && !camPub.isMuted);
    },
    getTrackPublication(source: Track.Source) {
      if (source === Track.Source.Microphone) return micPub;
      if (source === Track.Source.Camera) return camPub;
      return undefined;
    },
    async enableCameraAndMicrophone() {
      calls.push("enableCameraAndMicrophone:start");
      if (blockEnableDeferred) {
        await new Promise<void>((resolve) => {
          const prev = blockEnableDeferred!;
          blockEnableDeferred = () => {
            prev();
            resolve();
          };
        });
      }
      camPub = { isMuted: false, track: {} };
      micPub = { isMuted: false, track: {} };
      calls.push("enableCameraAndMicrophone:done");
    },
    async setMicrophoneEnabled(enabled: boolean) {
      calls.push(`setMicrophoneEnabled(${enabled})`);
      if (enabled) {
        micPub = { isMuted: false, track: {} };
      } else if (micPub) {
        micPub = { ...micPub, isMuted: true };
      }
    },
    async setCameraEnabled(enabled: boolean) {
      calls.push(`setCameraEnabled(${enabled})`);
      if (enabled) {
        camPub = { isMuted: false, track: {} };
      } else if (camPub) {
        camPub = { ...camPub, isMuted: true };
      }
    },
  };

  return {
    participant,
    calls,
    pauseEnableCameraAndMicrophone() {
      let release!: () => void;
      const promise = new Promise<void>((r) => {
        release = r;
      });
      blockEnableDeferred = () => release();
      return {
        release: () => blockEnableDeferred?.(),
        waitReady: () => promise,
      };
    },
  };
}

async function runTests() {
  console.log("Running Local Media Initialization Race tests...\n");

  // 1. User mutes mic BEFORE LiveKit finishes connecting / initializing tracks
  {
    const { participant, calls } = createMockParticipant();
    let intendedMicMuted = false;
    const intendedCamOff = false;

    // User clicks Mute while token fetch / room.connect is loading
    intendedMicMuted = true;

    await initializeRoomLocalMediaWithIntents({
      localParticipant: participant,
      getIntendedAudioMuted: () => intendedMicMuted,
      getIntendedVideoOff: () => intendedCamOff,
      isCancelled: () => false,
    });

    assert(
      !calls.includes("enableCameraAndMicrophone:start") &&
        !calls.includes("setMicrophoneEnabled(true)"),
      "Pre-connect muted mic does not call enableCameraAndMicrophone or enable mic",
    );
    assert(
      calls.includes("setCameraEnabled(true)"),
      "Camera still initializes normally when only microphone was muted before connect",
    );
    assert(
      isLocalMicrophonePublicationEnabled(participant) === false,
      "Actual local mic publication remains disabled/muted after connect",
    );
    assert(
      isLocalCameraPublicationEnabled(participant) === true,
      "Actual local camera publication is active",
    );
  }

  // 2. User mutes mic MID-INITIALIZATION while enableCameraAndMicrophone() is awaiting tracks
  {
    const { participant, calls } = createMockParticipant();
    let intendedMicMuted = false;
    const intendedCamOff = false;

    let releaseEnable!: () => void;
    participant.enableCameraAndMicrophone = async () => {
      calls.push("enableCameraAndMicrophone:start");
      await new Promise<void>((resolve) => {
        releaseEnable = resolve;
      });
      await participant.setCameraEnabled(true);
      await participant.setMicrophoneEnabled(true);
      calls.push("enableCameraAndMicrophone:done");
    };

    const initPromise = initializeRoomLocalMediaWithIntents({
      localParticipant: participant,
      getIntendedAudioMuted: () => intendedMicMuted,
      getIntendedVideoOff: () => intendedCamOff,
      isCancelled: () => false,
    });

    // User clicks Mute while getUserMedia / publish is mid-flight
    intendedMicMuted = true;
    releaseEnable();
    await initPromise;

    assert(
      isLocalMicrophonePublicationEnabled(participant) === false,
      "Mid-connect mute toggle reconciles LiveKit mic publication to OFF after enableCameraAndMicrophone resolves",
    );
    assert(
      calls[calls.length - 1] === "setMicrophoneEnabled(false)",
      "Reconciliation explicitly mutes the published microphone track",
    );
  }

  // 3. User toggles OFF -> ON -> OFF before connection completes
  {
    const { participant } = createMockParticipant();
    let intendedMicMuted = false;
    intendedMicMuted = true;
    intendedMicMuted = false;
    intendedMicMuted = true;

    await initializeRoomLocalMediaWithIntents({
      localParticipant: participant,
      getIntendedAudioMuted: () => intendedMicMuted,
      getIntendedVideoOff: () => false,
      isCancelled: () => false,
    });

    assert(
      isLocalMicrophonePublicationEnabled(participant) === false,
      "Rapid pre-connect toggles settle on final OFF intent",
    );
  }

  // 4. Unmuting after joining muted publishes/enables mic and updates publication state
  {
    const { participant } = createMockParticipant();
    await initializeRoomLocalMediaWithIntents({
      localParticipant: participant,
      getIntendedAudioMuted: () => true,
      getIntendedVideoOff: () => false,
      isCancelled: () => false,
    });
    assert(isLocalMicrophonePublicationEnabled(participant) === false, "Starts muted after join");

    await participant.setMicrophoneEnabled(true);
    assert(
      isLocalMicrophonePublicationEnabled(participant) === true,
      "Post-join unmute enables actual local microphone publication",
    );

    await participant.setMicrophoneEnabled(false);
    assert(
      isLocalMicrophonePublicationEnabled(participant) === false,
      "Post-join mute sets actual publication to muted",
    );
  }

  // 5. Camera pre-connect OFF toggle is also respected cleanly
  {
    const { participant, calls } = createMockParticipant();
    await initializeRoomLocalMediaWithIntents({
      localParticipant: participant,
      getIntendedAudioMuted: () => false,
      getIntendedVideoOff: () => true,
      isCancelled: () => false,
    });
    assert(!calls.includes("setCameraEnabled(true)"), "Pre-connect camera OFF skips camera enable");
    assert(isLocalCameraPublicationEnabled(participant) === false, "Camera remains OFF");
    assert(isLocalMicrophonePublicationEnabled(participant) === true, "Microphone initializes normally");
  }

  // 6. Cancelled session aborts without touching participant
  {
    const { participant, calls } = createMockParticipant();
    await initializeRoomLocalMediaWithIntents({
      localParticipant: participant,
      getIntendedAudioMuted: () => false,
      getIntendedVideoOff: () => false,
      isCancelled: () => true,
    });
    assert(calls.length === 0, "Cancelled init aborts cleanly");
  }

  // 7. Source verification: temporary WebRTC diagnostics removed, race fix wired, LiveKit video config preserved
  {
    const rootDir = path.resolve(__dirname, "..");
    const hookSrc = fs.readFileSync(path.join(rootDir, "src/hooks/useLiveKitRoom.ts"), "utf8");
    const roomSrc = fs.readFileSync(path.join(rootDir, "src/components/call/VideoCallRoom.tsx"), "utf8");

    assert(
      hookSrc.includes("initializeRoomLocalMediaWithIntents") &&
        hookSrc.includes("intendedAudioMutedRef") &&
        hookSrc.includes("syncLocalParticipantMediaStatus") &&
        hookSrc.includes("audioOpChainRef"),
      "useLiveKitRoom uses intent reconciliation and serialized toggle ops",
    );
    assert(
      !hookSrc.includes("webrtcDiagnostics") &&
        !hookSrc.includes("collectLiveKitWebRtcStats") &&
        !roomSrc.includes("DevWebRtcDiagnosticsPanel") &&
        !fs.existsSync(path.join(rootDir, "src/lib/call/webrtcDiagnostics.ts")) &&
        !fs.existsSync(path.join(rootDir, "src/components/call/DevWebRtcDiagnosticsPanel.tsx")),
      "Temporary WebRTC diagnostics files, polling, and UI are cleanly removed",
    );
    assert(
      hookSrc.includes("adaptiveStream: true") &&
        hookSrc.includes("dynacast: true") &&
        hookSrc.includes("simulcast: true") &&
        hookSrc.includes("width: 1280") &&
        hookSrc.includes("height: 720"),
      "LiveKit adaptiveStream/dynacast/simulcast/720p configuration remains untouched",
    );
  }

  console.log("\n✅ All Local Media Initialization Race tests passed!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
