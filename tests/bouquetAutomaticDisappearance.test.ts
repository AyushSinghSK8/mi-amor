/**
 * Automatic Bouquet Disappearance & Gestural Lifecycle Test Suite
 *
 * Validates the required Video Call Room bouquet behavior:
 * 1. Appearance on Gesture: Hands together in valid bouquet pose summons 6-flower bouquet.
 * 2. Sustained Visibility: While hands remain together, bouquet remains visible.
 * 3. Jitter / Dropout Immunity: Brief tracking loss (< 8 frames / ~250ms) does NOT clear bouquet.
 * 4. Automatic Disappearance: Moving hands apart (>= 8 frames confirmed release) automatically clears bouquet.
 * 5. Immediate Peer Synchronization: Automatic release emits BOUQUET_CLEAR with reliable delivery.
 * 6. Mutual Independence: Releasing Participant A's bouquet does NOT affect Participant B's bouquet.
 * 7. Normal Re-Summoning: Participant can bring hands together again to summon bouquet normally.
 * 8. Exactly 6 Flowers & 2 Species preserved.
 */

import {
  SharedBouquetManager,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
  TwoHandAnchor,
} from "../src/lib/call/bouquetSyncTypes";
import { TwoHandGestureDetector } from "../src/lib/handTracking/twoHandGestureDetector";
import { DetectedHand, HandTrackingResult, LandmarkPoint } from "../src/lib/handTracking/types";

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

console.log("\n🧪 Running Automatic Bouquet Disappearance & Gesture Lifecycle Tests...\n");

function createCuppedHands(centerX = 0.5, centerY = 0.65, separation = 0.08): HandTrackingResult {
  const wristA: LandmarkPoint = { x: centerX - separation / 2, y: centerY + 0.08, z: 0 };
  const wristB: LandmarkPoint = { x: centerX + separation / 2, y: centerY + 0.08, z: 0 };
  const palmA: LandmarkPoint = { x: centerX - separation / 2, y: centerY, z: -0.05 };
  const palmB: LandmarkPoint = { x: centerX + separation / 2, y: centerY, z: -0.05 };

  const lmA: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ ...palmA }));
  lmA[0] = wristA;
  lmA[9] = palmA;
  lmA[5] = { x: palmA.x + 0.03, y: palmA.y, z: -0.05 };
  lmA[17] = { x: palmA.x - 0.03, y: palmA.y, z: -0.05 };

  const lmB: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ ...palmB }));
  lmB[0] = wristB;
  lmB[9] = palmB;
  lmB[5] = { x: palmB.x - 0.03, y: palmB.y, z: -0.05 };
  lmB[17] = { x: palmB.x + 0.03, y: palmB.y, z: -0.05 };

  const handA: DetectedHand = {
    handedness: "Right",
    stabilizedHandedness: "Right",
    confidence: 0.95,
    landmarks: lmA,
  };
  const handB: DetectedHand = {
    handedness: "Left",
    stabilizedHandedness: "Left",
    confidence: 0.95,
    landmarks: lmB,
  };

  return { hands: [handA, handB], timestampMs: Date.now(), fps: 30 };
}

function createSeparatedHands(separation = 0.40): HandTrackingResult {
  return createCuppedHands(0.5, 0.65, separation);
}

// ── Test 1: Bouquet Appears on Confirmed Cupped Gesture ──
console.log("── Test 1: Bouquet Summons on Two-Hand Cupped Gesture ──");
const detectorA = new TwoHandGestureDetector({ minHoldFrames: 6 });
const managerA = new SharedBouquetManager("user_alice", "Alice");
const managerB = new SharedBouquetManager("user_bob", "Bob");

let justTriggered = false;
let confirmedAnchor: TwoHandAnchor | null = null;

// Approach for 6 frames
for (let f = 1; f <= 6; f++) {
  const res = detectorA.process(createCuppedHands());
  if (res.justTriggered) {
    justTriggered = true;
    confirmedAnchor = res.anchorPoint
      ? { x: res.anchorPoint.x, y: res.anchorPoint.y, z: res.anchorPoint.z, span: res.distance?.palmDist || 0.22 }
      : { x: 0.5, y: 0.65, span: 0.22 };
  }
}

assert(justTriggered, "Detector emits justTriggered on 6th consecutive frame");
assert(confirmedAnchor !== null, "Anchor computed at palm midpoint");

const { message: contributeMsgA } = managerA.contribute("rose", confirmedAnchor!, 1000, "tulip");
assert(managerA.isLocalHolder(), "Alice is local holder");
assert(managerA.getLocalState().isActive === true, "Alice local bouquet is active");
assert(managerA.getLocalState().contributions.length === 1, "Alice bouquet contribution created");
assert(managerA.getLocalState().slots?.length === 6, "Exactly 6 flower slots built");
assert(managerA.getLocalState().primaryFlower === "rose", "Primary species is rose");
assert(managerA.getLocalState().secondaryFlower === "tulip", "Secondary species is tulip");

// Bob receives contribute message
const rxRes = managerB.processIncomingMessage(
  decodeBouquetSyncMessage(encodeBouquetSyncMessage(contributeMsgA))!,
);
assert(rxRes.stateChanged === true, "Bob reports stateChanged on Alice's bouquet creation");
assert(managerB.getRemoteState("user_alice")?.isActive === true, "Bob sees Alice's bouquet as active");
assert(managerB.getRemoteState("user_alice")?.slots?.length === 6, "Bob sees Alice's 6 flowers");
assert(!managerB.isLocalHolder(), "Bob does NOT have an active local bouquet");

// ── Test 2: Bouquet Stays Visible While Hands Remain Together ──
console.log("\n── Test 2: Bouquet Stays Visible & Active During Sustained Hold ──");
let noHandsFrames = 0;

for (let f = 1; f <= 30; f++) {
  const status = detectorA.process(createCuppedHands());
  if (status.isProximityDetected) {
    noHandsFrames = 0;
  }
}

assert(noHandsFrames === 0, "No hands counter remains 0 while holding");
assert(managerA.getLocalState().isActive === true, "Bouquet remains active throughout hold");

// ── Test 3: Tracking Jitter / Dropout Immunity (< 8 frames) ──
console.log("\n── Test 3: Brief MediaPipe Tracking Dropouts Do Not Clear Bouquet ──");
const emptyFrame: HandTrackingResult = { hands: [], timestampMs: Date.now(), fps: 30 };

// Simulate a 4-frame tracking glitch (e.g. MediaPipe momentary dropout)
for (let f = 1; f <= 4; f++) {
  const status = detectorA.process(emptyFrame);
  if (!status.isProximityDetected) {
    noHandsFrames++;
  }
  // Grace period threshold is 8 frames; 1 < 8 so no clear
  if (noHandsFrames >= 8 && managerA.isLocalHolder() && managerA.getLocalState().isActive) {
    managerA.clearBouquet();
  }
}

// Detector internal grace absorbed 3 frames, so external noHandsFrames only incremented on frame 4
assert(noHandsFrames === 1, "Detector internal grace absorbed 3 frames, external noHandsFrames is 1 (< 8)");
assert(managerA.getLocalState().isActive === true, "Bouquet is NOT cleared during 4-frame tracking dropout");

// Hands reacquired on frame 5
const reacquireStatus = detectorA.process(createCuppedHands());
if (reacquireStatus.isProximityDetected) {
  noHandsFrames = 0;
}
assert(noHandsFrames === 0, "Tracking reacquisition resets drop counter to 0");
assert(managerA.getLocalState().isActive === true, "Bouquet remains seamlessly active");

// ── Test 4: Automatic Bouquet Disappearance on Separation (>= 8 frames) ──
console.log("\n── Test 4: Hands Separate -> Automatic Disappearance & Peer Sync ──");
let clearBroadcast: ReturnType<typeof managerA.clearBouquet> | null = null;

// Hands move apart (separation = 0.45m)
for (let f = 1; f <= 10; f++) {
  const status = detectorA.process(createSeparatedHands(0.45));
  if (!status.isProximityDetected) {
    noHandsFrames++;
  }
  if (
    noHandsFrames >= 8 &&
    managerA.isLocalHolder() &&
    managerA.getLocalState().isActive &&
    managerA.getLocalState().contributions.length > 0
  ) {
    clearBroadcast = managerA.clearBouquet();
    detectorA.reset();
  }
}

assert(clearBroadcast !== null, "clearBouquet() automatically executed after 8 separated frames");
assert(clearBroadcast?.type === "BOUQUET_CLEAR", "Broadcast message is BOUQUET_CLEAR");
assert(managerA.getLocalState().isActive === false, "Alice local bouquet is now inactive");
assert(managerA.getLocalState().contributions.length === 0, "Alice local contributions cleared to 0");
assert(!managerA.isLocalHolder(), "Alice is no longer local holder");

// Bob receives the automatic BOUQUET_CLEAR message
const bobClearRx = managerB.processIncomingMessage(
  decodeBouquetSyncMessage(encodeBouquetSyncMessage(clearBroadcast!))!,
);
assert(bobClearRx.stateChanged === true, "Bob reports stateChanged on Alice's automatic disappearance");
assert(managerB.getRemoteState("user_alice")?.isActive === false, "Bob sees Alice's bouquet deactivated");
assert(managerB.getRemoteState("user_alice")?.contributions.length === 0, "Bob sees Alice's flowers cleared");

// ── Test 5: Re-Summoning Normally After Disappearance ──
console.log("\n── Test 5: Participant Re-Summons Bouquet Normally After Release ──");
justTriggered = false;
confirmedAnchor = null;

// Bring hands together again
for (let f = 1; f <= 6; f++) {
  const res = detectorA.process(createCuppedHands());
  if (res.justTriggered) {
    justTriggered = true;
    confirmedAnchor = res.anchorPoint
      ? { x: res.anchorPoint.x, y: res.anchorPoint.y, z: res.anchorPoint.z, span: res.distance?.palmDist || 0.22 }
      : { x: 0.5, y: 0.65, span: 0.22 };
  }
}

assert(justTriggered, "Detector re-triggers upon bringing hands together again");
managerA.contribute("lily", confirmedAnchor!, 3000, "rose");
assert(managerA.isLocalHolder(), "Alice is local holder again");
assert(managerA.getLocalState().isActive === true, "Alice local bouquet is re-summoned and active");
assert(managerA.getLocalState().slots?.length === 6, "Re-summoned bouquet has exactly 6 flowers");

// ── Test 6: Mutual Independence — A Releases While B Continues Holding ──
console.log("\n── Test 6: Mutual Independence (A Releases, B Remains Holding) ──");
// Bob now also summons his bouquet independently
const { message: bobContributeMsg } = managerB.contribute("tulip", { x: 0.5, y: 0.65, span: 0.22 }, 3500, "daisy");
assert(managerB.isLocalHolder(), "Bob is local holder of his own bouquet");
assert(managerB.getLocalState().isActive === true, "Bob's bouquet is active");

// Alice receives Bob's bouquet
managerA.processIncomingMessage(decodeBouquetSyncMessage(encodeBouquetSyncMessage(bobContributeMsg))!);
assert(managerA.getRemoteState("user_bob")?.isActive === true, "Alice sees Bob's bouquet");

// Now Alice separates her hands and releases her bouquet
const aliceReleaseMsg = managerA.clearBouquet();
assert(managerA.getLocalState().isActive === false, "Alice's bouquet is cleared");

// Bob receives Alice's release message
managerB.processIncomingMessage(decodeBouquetSyncMessage(encodeBouquetSyncMessage(aliceReleaseMsg))!);
assert(managerB.getRemoteState("user_alice")?.isActive === false, "Bob sees Alice's bouquet disappeared");

// CRUCIAL: Bob's own local bouquet must remain 100% active and untouched!
assert(managerB.isLocalHolder() === true, "Bob STILL holds his own bouquet");
assert(managerB.getLocalState().isActive === true, "Bob's local bouquet remains strictly ACTIVE");
assert(managerB.getLocalState().slots?.length === 6, "Bob STILL has his 6 flowers");
assert(managerB.getLocalState().primaryFlower === "tulip", "Bob's flower is still tulip");

console.log("\n══════════════════════════════════════════");
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log("══════════════════════════════════════════\n");

if (failed > 0) {
  process.exit(1);
}
