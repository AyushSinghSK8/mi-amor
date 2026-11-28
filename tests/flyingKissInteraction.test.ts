/**
 * flyingKissInteraction.test.ts
 *
 * Comprehensive regression and verification test suite for the Flying-Kiss Interaction
 * in the Video Call Room.
 *
 * Verifies:
 * 1. Local trigger & cooldown timing enforcement (1500ms debounce).
 * 2. Binary message encoding, decoding, and data corruption resilience.
 * 3. Monotonic sequence deduplication and replay attack prevention.
 * 4. Multi-peer sequence isolation and peer disconnect cleanup.
 * 5. Non-interference with bouquet sync, flower lock, and hand tracking topics.
 * 6. Reduced-motion accessibility properties and visual particle invariants.
 * 7. VideoCallRoom.tsx, CallControls.tsx, and FlyingKissOverlay.tsx architectural invariants.
 */

import {
  FlyingKissManager,
  FlyingKissMessage,
  encodeFlyingKissMessage,
  decodeFlyingKissMessage,
  KISS_SYNC_TOPIC,
} from "../src/lib/call/kissSyncTypes";
import {
  DEFAULT_REMOTE_PARTICIPANT_ID,
  resolveRemoteParticipantOnDisconnect,
} from "../src/hooks/useLiveKitRoom";
import { BOUQUET_SYNC_TOPIC, SharedBouquetManager } from "../src/lib/call/bouquetSyncTypes";
import { FLOWER_SYNC_TOPIC } from "../src/lib/call/flowerSyncTypes";
import * as fs from "fs";
import * as path from "path";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("🧪 Running Flying-Kiss Interaction Verification Suite...\n");

// ── Test Group 1: Local Trigger & Cooldown Enforcement ──
console.log("── Test Group 1: Local Trigger & Cooldown Timing Enforcement ──");

const manager = new FlyingKissManager(1500);

// Initially can trigger
assert(manager.canTrigger(1000), "Initial state can trigger a kiss");
assert(manager.getRemainingCooldown(1000) === 0, "Initial remaining cooldown is 0ms");

// First trigger at t = 1000ms
const kiss1 = manager.createKissMessage("local-user-1", "Alice", undefined, 1000);
assert(kiss1 !== null, "Initial trigger returns a valid FlyingKissMessage");
assert(kiss1?.senderId === "local-user-1", "Sender ID matches local user");
assert(kiss1?.senderName === "Alice", "Sender name matches local user");
assert(kiss1?.seq === 1, "First kiss has sequence number 1");
assert(manager.getLocalSeq() === 1, "Manager tracks local sequence count of 1");

// Immediate subsequent trigger at t = 1200ms (200ms elapsed < 1500ms)
assert(!manager.canTrigger(1200), "Subsequent trigger during active cooldown is not permitted");
assert(manager.getRemainingCooldown(1200) === 1300, "Remaining cooldown is exactly 1300ms");
const blockedKiss = manager.createKissMessage("local-user-1", "Alice", undefined, 1200);
assert(blockedKiss === null, "createKissMessage returns null while cooldown is active");

// Boundary check at t = 2499ms (1499ms elapsed < 1500ms)
assert(!manager.canTrigger(2499), "Trigger at cooldown boundary minus 1ms is still blocked");
assert(manager.createKissMessage("local-user-1", "Alice", undefined, 2499) === null, "Message blocked at boundary");

// Boundary check at t = 2500ms (1500ms elapsed >= 1500ms)
assert(manager.canTrigger(2500), "Trigger at exactly 1500ms elapsed is permitted");
assert(manager.getRemainingCooldown(2500) === 0, "Remaining cooldown is 0ms at cooldown expiration");
const kiss2 = manager.createKissMessage("local-user-1", "Alice", { x: 0.5, y: 0.5 }, 2500);
assert(kiss2 !== null, "Trigger immediately after 1500ms cooldown elapses succeeds");
assert(kiss2?.seq === 2, "Sequence number is monotonically incremented to 2");
assert(kiss2?.origin?.x === 0.5 && kiss2?.origin?.y === 0.5, "Origin coordinates are preserved");

// ── Test Group 2: Binary Serialization & Deserialization ──
console.log("\n── Test Group 2: Binary Message Encoding & Decoding ──");

const testMessage: FlyingKissMessage = {
  type: "FLYING_KISS",
  senderId: "alice-uuid",
  senderName: "Alice",
  timestamp: 1732400000000,
  seq: 42,
  origin: { x: 0.45, y: 0.55 },
};

const encoded = encodeFlyingKissMessage(testMessage);
assert(encoded instanceof Uint8Array, "Encoded message is an instance of Uint8Array");
assert(encoded.byteLength > 0, "Encoded payload is not empty");

const decoded = decodeFlyingKissMessage(encoded);
assert(decoded !== null, "Decoded message is not null");
assert(decoded?.type === "FLYING_KISS", "Decoded type matches 'FLYING_KISS'");
assert(decoded?.senderId === "alice-uuid", "Decoded senderId matches original");
assert(decoded?.senderName === "Alice", "Decoded senderName matches original");
assert(decoded?.timestamp === 1732400000000, "Decoded timestamp matches original");
assert(decoded?.seq === 42, "Decoded sequence number matches original");
assert(decoded?.origin?.x === 0.45 && decoded?.origin?.y === 0.55, "Decoded origin coordinates match original");

// Corrupted or invalid payload handling
const invalidBuffer = new Uint8Array([0, 1, 2, 3, 4]);
const decodedInvalid = decodeFlyingKissMessage(invalidBuffer);
assert(decodedInvalid === null, "Invalid binary payload decodes safely to null without crashing");

// Valid JSON with incorrect type
const wrongTypeBuffer = new TextEncoder().encode(JSON.stringify({ type: "SOME_OTHER_EVENT", seq: 1 }));
const decodedWrongType = decodeFlyingKissMessage(wrongTypeBuffer);
assert(decodedWrongType === null, "Payload with non-matching event type is safely rejected");

// Non-object JSON
const numberJsonBuffer = new TextEncoder().encode("42");
assert(decodeFlyingKissMessage(numberJsonBuffer) === null, "Non-object JSON payload is safely rejected");

// ── Test Group 3: Sequence Deduplication & Monotonic Ordering ──
console.log("\n── Test Group 3: Sequence Deduplication & Monotonic Ordering ──");

const peerManager = new FlyingKissManager(1500);

// Incoming kiss seq 1 from Bob
const bobKiss1: FlyingKissMessage = {
  type: "FLYING_KISS",
  senderId: "bob-uuid",
  senderName: "Bob",
  timestamp: 2000,
  seq: 1,
};

let accepted = peerManager.processIncomingKiss(bobKiss1);
assert(accepted, "Initial sequence 1 from remote peer is accepted");
assert(peerManager.getPeerLastSeq("bob-uuid") === 1, "Last seen sequence for Bob is recorded as 1");

// Duplicate kiss seq 1 from Bob (network retransmission)
accepted = peerManager.processIncomingKiss(bobKiss1);
assert(!accepted, "Duplicate sequence 1 from Bob is rejected");
assert(peerManager.getPeerLastSeq("bob-uuid") === 1, "Last seen sequence for Bob remains 1");

// Out-of-order / replay kiss seq 0 from Bob
const bobKiss0: FlyingKissMessage = {
  ...bobKiss1,
  seq: 0,
};
accepted = peerManager.processIncomingKiss(bobKiss0);
assert(!accepted, "Replay/out-of-order sequence (seq 0 <= seq 1) is rejected");
assert(peerManager.getPeerLastSeq("bob-uuid") === 1, "Sequence for Bob remains 1");

// Monotonically advancing sequence 2 from Bob
const bobKiss2: FlyingKissMessage = {
  ...bobKiss1,
  seq: 2,
  timestamp: 3600,
};
accepted = peerManager.processIncomingKiss(bobKiss2);
assert(accepted, "Monotonically incremented sequence 2 from Bob is accepted");
assert(peerManager.getPeerLastSeq("bob-uuid") === 2, "Last seen sequence for Bob updated to 2");

// ── Test Group 4: Multi-Peer Isolation & Disconnect Cleanup ──
console.log("\n── Test Group 4: Multi-Peer Isolation & Disconnect Cleanup ──");

// Peer Charlie joins and sends seq 1
const charlieKiss1: FlyingKissMessage = {
  type: "FLYING_KISS",
  senderId: "charlie-uuid",
  senderName: "Charlie",
  timestamp: 4000,
  seq: 1,
};
accepted = peerManager.processIncomingKiss(charlieKiss1);
assert(accepted, "Sequence 1 from Charlie is accepted independently");
assert(peerManager.getPeerLastSeq("charlie-uuid") === 1, "Charlie sequence is tracked independently as 1");
assert(peerManager.getPeerLastSeq("bob-uuid") === 2, "Bob sequence remains 2 (isolated)");

// Bob disconnects and is reset
peerManager.resetPeer("bob-uuid");
assert(peerManager.getPeerLastSeq("bob-uuid") === 0, "Bob sequence resets to 0 upon disconnect");
assert(peerManager.getPeerLastSeq("charlie-uuid") === 1, "Charlie sequence is undisturbed by Bob's disconnect");

// Bob reconnects with a fresh sequence starting at 1
const bobReconnectedKiss1: FlyingKissMessage = {
  ...bobKiss1,
  seq: 1,
  timestamp: 5000,
};
accepted = peerManager.processIncomingKiss(bobReconnectedKiss1);
assert(accepted, "Reconnected Bob starting back at seq 1 is cleanly accepted");
assert(peerManager.getPeerLastSeq("bob-uuid") === 1, "Bob sequence is now 1 in fresh session");

// Full manager reset
peerManager.reset();
assert(peerManager.getPeerLastSeq("bob-uuid") === 0, "All peer states cleared on full reset");
assert(peerManager.getPeerLastSeq("charlie-uuid") === 0, "Charlie state cleared on full reset");
assert(peerManager.getLocalSeq() === 0, "Local sequence cleared on full reset");

// ── Test Group 5: Non-Interference with Bouquet & Flower Sync ──
console.log("\n── Test Group 5: Non-Interference with Bouquet & Flower Sync ──");

assert(KISS_SYNC_TOPIC === "mi-amor:kiss-sync", "KISS_SYNC_TOPIC is dedicated and isolated");
assert(
  (KISS_SYNC_TOPIC as string) !== (BOUQUET_SYNC_TOPIC as string),
  "KISS_SYNC_TOPIC does not collide with BOUQUET_SYNC_TOPIC"
);
assert(
  (KISS_SYNC_TOPIC as string) !== (FLOWER_SYNC_TOPIC as string),
  "KISS_SYNC_TOPIC does not collide with FLOWER_SYNC_TOPIC"
);

// Verify bouquet manager state is completely unaffected by kiss activity
const bouquetManager = new SharedBouquetManager("alice-id", "Alice");
bouquetManager.contribute("rose", { x: 0.5, y: 0.6, span: 0.2 }, 1000, "tulip");
const flowerTypeBefore = bouquetManager.getLocalState().primaryFlower;
const isHeldBefore = bouquetManager.isLocalHolding();

// Dispatch multiple kiss actions
manager.createKissMessage("alice-id", "Alice", undefined, 6000);
manager.createKissMessage("alice-id", "Alice", undefined, 7600);

const flowerTypeAfter = bouquetManager.getLocalState().primaryFlower;
const isHeldAfter = bouquetManager.isLocalHolding();

assert(flowerTypeBefore === flowerTypeAfter, "Kiss activity does not alter flower type");
assert(isHeldBefore === isHeldAfter, "Kiss activity does not alter bouquet hold state");

// ── Test Group 6: Architectural Invariants in VideoCallRoom, CallControls, & FlyingKissOverlay ──
console.log("\n── Test Group 6: Component Architectural Invariants ──");

const videoCallRoomPath = path.resolve(__dirname, "../src/components/call/VideoCallRoom.tsx");
const callControlsPath = path.resolve(__dirname, "../src/components/call/CallControls.tsx");
const flyingKissOverlayPath = path.resolve(__dirname, "../src/components/call/FlyingKissOverlay.tsx");

const videoCallRoomSrc = fs.readFileSync(videoCallRoomPath, "utf-8");
const callControlsSrc = fs.readFileSync(callControlsPath, "utf-8");
const flyingKissOverlaySrc = fs.readFileSync(flyingKissOverlayPath, "utf-8");

// VideoCallRoom checks
assert(
  videoCallRoomSrc.includes("KISS_SYNC_TOPIC"),
  "VideoCallRoom imports and references KISS_SYNC_TOPIC"
);
assert(
  videoCallRoomSrc.includes("handleSendFlyingKiss"),
  "VideoCallRoom defines handleSendFlyingKiss handler"
);
assert(
  videoCallRoomSrc.includes("FlyingKissOverlay"),
  "VideoCallRoom mounts FlyingKissOverlay component"
);
assert(
  videoCallRoomSrc.includes("isKissCooldown"),
  "VideoCallRoom tracks isKissCooldown state"
);
assert(
  videoCallRoomSrc.includes('e.key === "k" || e.key === "K"') &&
    videoCallRoomSrc.includes("isDevFallbackAllowed"),
  "VideoCallRoom gates keyboard shortcut 'k' / 'K' strictly as a dev/debug fallback"
);
assert(
  !videoCallRoomSrc.includes("onSendFlyingKiss={handleSendFlyingKiss}"),
  "VideoCallRoom does not expose a separate primary CallControls kiss button"
);
assert(
  videoCallRoomSrc.includes("enableFaceTracking: true") &&
    videoCallRoomSrc.includes("handleFaceTrackingResults") &&
    videoCallRoomSrc.includes("projectMouthOriginToArena"),
  "VideoCallRoom connects unified camera face tracking and mouth-origin trajectory projection"
);

assert(
  videoCallRoomSrc.includes("isSelfEcho"),
  "VideoCallRoom filters self-echoed kiss packets"
);
assert(
  videoCallRoomSrc.includes("kissManagerRef.current.resetPeer(remoteParticipant.id)"),
  "VideoCallRoom cleans up peer tracking state upon remote participant disconnect"
);
assert(
  videoCallRoomSrc.includes("kissManager.reset()"),
  "VideoCallRoom resets kiss manager state upon component unmount"
);
assert(
  videoCallRoomSrc.includes("topic === KISS_SYNC_TOPIC"),
  "VideoCallRoom performs fast-path topic routing for KISS_SYNC_TOPIC"
);

// CallControls checks: must NOT expose a visible primary kiss button
assert(
  !callControlsSrc.includes("onSendFlyingKiss"),
  "CallControls does not declare or expose an interactive primary Flying Kiss button"
);
assert(
  !callControlsSrc.includes("Send Flying Kiss to Partner") &&
    !callControlsSrc.includes("💋"),
  "CallControls contains zero recipient-facing kiss trigger button"
);

// FlyingKissOverlay checks
assert(
  flyingKissOverlaySrc.includes("prefers-reduced-motion"),
  "FlyingKissOverlay checks prefers-reduced-motion media query"
);
assert(
  flyingKissOverlaySrc.includes('role="status"'),
  "FlyingKissOverlay includes accessible role='status'"
);
assert(
  flyingKissOverlaySrc.includes('aria-live="polite"'),
  "FlyingKissOverlay includes aria-live='polite' for screen readers"
);
assert(
  flyingKissOverlaySrc.includes("pointer-events-none"),
  "FlyingKissOverlay has pointer-events-none to prevent blocking video interaction"
);
assert(
  flyingKissOverlaySrc.includes("flyingKissArcL2R") &&
    flyingKissOverlaySrc.includes("flyingKissArcR2L") &&
    flyingKissOverlaySrc.includes("flyingKissFloatMobile") &&
    flyingKissOverlaySrc.includes("flyingKissReducedMotion"),
  "FlyingKissOverlay defines keyframe animations for all directions, mobile, and reduced motion"
);

assert(
  flyingKissOverlaySrc.includes("[container-type:size]") &&
    flyingKissOverlaySrc.includes("cqw") &&
    flyingKissOverlaySrc.includes("cqh"),
  "FlyingKissOverlay uses container-type: size and cqw/cqh units to prevent clipping on any aspect ratio"
);

// ── Test Group 7: LiveKit ParticipantDisconnected Identity Preservation & Reconnect ──
console.log("\n── Test Group 7: Real Remote Participant ID Disconnect & Reconnect Regression ──");

const useLiveKitRoomPath = path.resolve(__dirname, "../src/hooks/useLiveKitRoom.ts");
const useLiveKitRoomSrc = fs.readFileSync(useLiveKitRoomPath, "utf-8");

// Connected remote participant disconnects -> real LiveKit identity must be preserved across waiting transition
const connectedPeer = {
  id: "peer-alice-lk-99",
  name: "Alice",
  isLocal: false,
  stream: null,
  hasAudio: true,
  hasVideo: true,
  connectionStatus: "connected" as const,
};

const disconnectResult = resolveRemoteParticipantOnDisconnect(
  connectedPeer,
  "peer-alice-lk-99",
  "peer-alice-lk-99",
);
assert(
  disconnectResult.departedIdentity === "peer-alice-lk-99",
  "resolveRemoteParticipantOnDisconnect returns real departed LiveKit identity"
);
assert(
  disconnectResult.nextState.id === "peer-alice-lk-99" &&
    disconnectResult.nextState.connectionStatus === "waiting",
  "ParticipantDisconnected preserves departed peer identity into waiting state rather than clobbering with remote-partner"
);

// Fallback when placeholder id already exists in state
const placeholderDisconnect = resolveRemoteParticipantOnDisconnect(
  {
    ...connectedPeer,
    id: DEFAULT_REMOTE_PARTICIPANT_ID,
  },
  undefined,
  null,
);
assert(
  placeholderDisconnect.departedIdentity === null,
  "Disconnect on unpopulated placeholder does not yield remote-partner as a real departed peer"
);

// End-to-end FlyingKissManager sequence continuity across disconnect -> same-identity reconnect
const reconnectKissManager = new FlyingKissManager(1500);
assert(
  reconnectKissManager.processIncomingKiss(
    {
      type: "FLYING_KISS",
      senderId: "peer-alice-lk-99",
      senderName: "Alice",
      timestamp: 1000,
      seq: 1,
    },
    "peer-alice-lk-99",
  ) === true &&
    reconnectKissManager.processIncomingKiss(
      {
        type: "FLYING_KISS",
        senderId: "peer-alice-lk-99",
        senderName: "Alice",
        timestamp: 3000,
        seq: 2,
      },
      "peer-alice-lk-99",
    ) === true,
  "Initial session kisses seq 1..2 accepted for peer-alice-lk-99"
);

// Prior to Phase 4.6 fix, VideoCallRoom received remoteParticipant.id === 'remote-partner' and never cleared alice's seq!
if (disconnectResult.departedIdentity) {
  reconnectKissManager.resetPeer(disconnectResult.departedIdentity);
}
assert(
  reconnectKissManager.getPeerLastSeq("peer-alice-lk-99") === 0,
  "Real departed identity resets peer sequence state completely"
);
assert(
  reconnectKissManager.processIncomingKiss(
    {
      type: "FLYING_KISS",
      senderId: "peer-alice-lk-99",
      senderName: "Alice",
      timestamp: 6000,
      seq: 1,
    },
    "peer-alice-lk-99",
  ) === true,
  "Reconnecting with same LiveKit identity and fresh seq = 1 succeeds cleanly"
);

// Structural wiring checks ensuring VideoCallRoom and useLiveKitRoom never reset "remote-partner" prematurely
assert(
  useLiveKitRoomSrc.includes("resolveRemoteParticipantOnDisconnect") &&
    useLiveKitRoomSrc.includes("onParticipantDisconnected"),
  "useLiveKitRoom preserves real identity and exposes participant disconnect hook"
);
assert(
  videoCallRoomSrc.includes("remoteParticipant.id !== DEFAULT_REMOTE_PARTICIPANT_ID") &&
    videoCallRoomSrc.includes("onParticipantDisconnected: resetRemotePeerSyncState") &&
    videoCallRoomSrc.includes("}, [roomId])"),
  "VideoCallRoom guards against resetting 'remote-partner' and cleans kiss manager across room changes"
);

console.log("\n✨ All Flying-Kiss Interaction verification tests passed successfully!");
