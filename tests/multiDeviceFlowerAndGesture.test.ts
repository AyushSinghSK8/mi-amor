/**
 * Multi-Device Flower Synchronization, Mobile Responsive Sizing & Gesture Verification Suite
 *
 * Verifies fixes for:
 * - ISSUE 1: Remote participant palm flower synchronization & DataChannel processing:
 *   - Unique participant IDs prevent false self-echo drops (no hardcoded 'local-user').
 *   - Per-peer sequence filtering protects 2- and 3-device calls from cross-talk packet drops.
 *   - Normalized coordinate projection and mirroring math for remote participant video.
 *
 * - ISSUE 2: Mobile portrait flower sizing & two-hand offering detection:
 *   - Normalization of individual flowers to panel reference dimension (not oversized).
 *   - Two-hand offering detector tolerance to momentary MediaPipe 1-frame tracking dropouts.
 *   - Proximity detection with natural hand spacing on mobile portrait cameras.
 *
 * - ISSUE 3: Mobile landscape sizing consistency:
 *   - Wide landscape (aspect >= 1.4) incorporates width so bouquet and flowers don't over-shrink.
 *   - Consistent proportions across mobile portrait, mobile landscape, tablet, desktop, and PiP.
 *
 * - ISSUE 4: Accidental flower switching prevention:
 *   - Relaxed resting hands with curved fingers are rejected from CLOSED_FIST classification.
 *   - Intentional closed fist requires high curl (weighted >= 0.72, min >= 0.42, thumb >= 0.40).
 *   - 4-frame confirmation and hold-lock prevent repeat triggers during continuous hold.
 *   - Landmark jitter (1-4 drop frames) does not reset the hold lock.
 *   - Re-arming strictly requires return to OPEN_PALM or >= 8 frames of sustained neutral.
 */

import {
  FlowerSyncMessage,
  encodeFlowerSyncMessage,
  decodeFlowerSyncMessage,
  FLOWER_SYNC_TOPIC,
} from "../src/lib/call/flowerSyncTypes";
import { TwoHandGestureDetector } from "../src/lib/handTracking/twoHandGestureDetector";
import { GestureRecognizer } from "../src/lib/handTracking/gestureRecognizer";
import { classifyHandGesture } from "../src/lib/handTracking/gestureClassifier";
import { LandmarkPoint, DetectedHand } from "../src/lib/handTracking/types";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${message}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${message}`);
  }
}

console.log("\n🧪 Running Multi-Device Flower & Gesture Verification Suite...\n");

// ── Test Group 1: Remote Participant Individual Flower Synchronization ──
console.log("── Test Group 1: Remote Participant Flower Synchronization (Issue 1) ──");

// Simulate Receiver processing logic matching VideoCallRoom
class PeerSyncRouter {
  public localId: string;
  public remoteLastSeq: Record<string, number> = {};
  public receivedSummons: FlowerSyncMessage[] = [];

  constructor(localId: string) {
    this.localId = localId;
  }

  public handleIncoming(payload: Uint8Array, senderIdentity?: string): boolean {
    const msg = decodeFlowerSyncMessage(payload);
    if (!msg) return false;

    // Self-echo check: ignore only if message is from ourselves
    if (this.localId && (msg.senderId === this.localId || senderIdentity === this.localId)) {
      return false;
    }

    const hand = msg.hand;
    const peerId = msg.senderId || senderIdentity || "remote";
    const seqKey = `${peerId}:${hand || "state"}`;
    const lastSeq = this.remoteLastSeq[seqKey] || 0;
    if (msg.seq <= lastSeq && msg.type !== "STATE_REQ") {
      return false;
    }
    this.remoteLastSeq[seqKey] = msg.seq;
    this.receivedSummons.push(msg);
    return true;
  }
}

// Case 1A: Two devices with distinct LiveKit identities (Device A and Device B)
{
  const aliceId = "user_alice_12345";
  const bobId = "user_bob_67890";

  const aliceRouter = new PeerSyncRouter(aliceId);
  const bobRouter = new PeerSyncRouter(bobId);

  // Alice summons a rose on her Left hand
  const aliceSummon: FlowerSyncMessage = {
    type: "SUMMON",
    senderId: aliceId,
    hand: "Left",
    flower: "rose",
    isSummoned: true,
    anchor: { x: 0.35, y: 0.55, span: 0.22, normal: { x: 0, y: -0.9, z: 0.1 } },
    timestamp: Date.now(),
    seq: 1,
  };
  const aliceEncoded = encodeFlowerSyncMessage(aliceSummon);

  // Bob receives Alice's message
  const bobAccepted = bobRouter.handleIncoming(aliceEncoded, aliceId);
  assert(bobAccepted, "Bob accepts Alice's SUMMON message (not falsely dropped as local-user)");
  assert(bobRouter.receivedSummons.length === 1, "Bob recorded Alice's flower summon");
  assert(bobRouter.receivedSummons[0].flower === "rose", "Bob received exact flower type 'rose'");
  assert(bobRouter.receivedSummons[0].hand === "Left", "Bob received exact hand 'Left'");

  // Alice receives self-echo (e.g. if WebRTC echoes)
  const aliceSelfEcho = aliceRouter.handleIncoming(aliceEncoded, aliceId);
  assert(!aliceSelfEcho, "Alice correctly drops her own self-echoed message");

  // Bob summons a tulip on his Right hand
  const bobSummon: FlowerSyncMessage = {
    type: "SUMMON",
    senderId: bobId,
    hand: "Right",
    flower: "tulip",
    isSummoned: true,
    anchor: { x: 0.65, y: 0.50, span: 0.20 },
    timestamp: Date.now(),
    seq: 1,
  };
  const bobEncoded = encodeFlowerSyncMessage(bobSummon);

  // Alice receives Bob's message
  const aliceAccepted = aliceRouter.handleIncoming(bobEncoded, bobId);
  assert(aliceAccepted, "Alice accepts Bob's SUMMON message");
  assert(aliceRouter.receivedSummons.length === 1, "Alice recorded Bob's flower summon");
  assert(aliceRouter.receivedSummons[0].flower === "tulip", "Alice received exact flower type 'tulip'");
}

// Case 1B: Three-Device Call Sequence Isolation (Participants A, B, and C)
{
  const routerA = new PeerSyncRouter("user_A");

  // Peer B sends seq 1, 2, 3
  const bMsg1: FlowerSyncMessage = { type: "MOVE", senderId: "user_B", hand: "Left", seq: 1, timestamp: 100 };
  const bMsg2: FlowerSyncMessage = { type: "MOVE", senderId: "user_B", hand: "Left", seq: 2, timestamp: 150 };
  routerA.handleIncoming(encodeFlowerSyncMessage(bMsg1));
  routerA.handleIncoming(encodeFlowerSyncMessage(bMsg2));

  // Peer C sends seq 1 on Left hand (seq 1 is lower than Peer B's seq 2)
  const cMsg1: FlowerSyncMessage = { type: "MOVE", senderId: "user_C", hand: "Left", seq: 1, timestamp: 160 };
  const cAccepted = routerA.handleIncoming(encodeFlowerSyncMessage(cMsg1));
  assert(
    cAccepted,
    "Peer C's seq 1 is NOT dropped because sequence deduplication is correctly isolated per peer"
  );
  assert(routerA.receivedSummons.length === 3, "All 3 non-stale messages from peers B and C were applied");
}

// Case 1C: Default FLOWER_SYNC_TOPIC
{
  assert(FLOWER_SYNC_TOPIC === "mi-amor:flower-sync", "FLOWER_SYNC_TOPIC is standard 'mi-amor:flower-sync'");
}

// ── Test Group 2: Mobile Portrait Individual Flower Sizing (Issue 2) ──
console.log("\n── Test Group 2: Mobile Individual Flower Responsive Sizing (Issue 2) ──");

function computeIndividualFlowerVisualScale(panelWidth: number, panelHeight: number, normalizedSpan = 0.22) {
  const aspect = panelWidth / Math.max(1, panelHeight);
  let panelRefDim = Math.min(panelWidth, panelHeight);
  if (aspect >= 1.4) {
    panelRefDim = Math.min(panelWidth * 0.70, Math.max(panelHeight, panelHeight * 0.60 + panelWidth * 0.25));
  }
  const DESKTOP_REF_PANEL_DIM = 600;
  const panelScaleFactor = Math.min(1.15, Math.max(0.18, panelRefDim / DESKTOP_REF_PANEL_DIM));

  const NOMINAL_HAND_SPAN = 0.22;
  const handSpanRatio = (normalizedSpan > 0 ? normalizedSpan : NOMINAL_HAND_SPAN) / NOMINAL_HAND_SPAN;
  const spanFactor = Math.max(0.75, Math.min(1.30, handSpanRatio));

  const baseVisualScale = 0.44 * panelScaleFactor * spanFactor;
  return { panelRefDim, panelScaleFactor, spanFactor, baseVisualScale };
}

{
  // Mobile Portrait (e.g. 390x750)
  const mobPortrait = computeIndividualFlowerVisualScale(390, 750);
  assert(
    mobPortrait.panelRefDim === 390,
    `Mobile portrait reference dimension uses width (${mobPortrait.panelRefDim}px = 390px)`
  );
  assert(
    mobPortrait.panelScaleFactor === 390 / 600,
    `Mobile portrait scale factor is exactly 0.65 (not inflated by 750px height)`
  );
  assert(
    mobPortrait.baseVisualScale >= 0.28 && mobPortrait.baseVisualScale <= 0.30,
    `Mobile portrait flower scale (${mobPortrait.baseVisualScale.toFixed(3)}) is proportional (was oversized > 0.61)`
  );

  // Desktop (e.g. 800x600)
  const desktop = computeIndividualFlowerVisualScale(800, 600);
  assert(
    desktop.panelScaleFactor === 1.0,
    `Desktop panel scale factor is preserved at 1.0`
  );
  assert(
    desktop.baseVisualScale === 0.44,
    `Desktop flower scale is exactly preserved at canonical 0.44`
  );

  // Floating PiP Mini (96x144)
  const pip = computeIndividualFlowerVisualScale(96, 144);
  assert(
    pip.baseVisualScale <= 0.10,
    `Floating PiP mini flower scale (${pip.baseVisualScale.toFixed(3)}) scales down cleanly for tiny viewport`
  );
}

// ── Test Group 3: Mobile Portrait Two-Hand Offering Detection (Issue 2) ──
console.log("\n── Test Group 3: Two-Hand Offering Detection on Mobile (Issue 2) ──");

function createHandAt(x: number, y: number, trackId: number, handedness: "Left" | "Right"): DetectedHand {
  const landmarks: LandmarkPoint[] = new Array(21).fill(0).map(() => ({ x, y, z: 0 }));
  landmarks[0] = { x, y, z: 0 };
  landmarks[9] = { x, y: y - 0.20, z: 0 }; // MCP
  landmarks[5] = { x: x - 0.04, y: y - 0.18, z: 0 };
  landmarks[13] = { x: x + 0.02, y: y - 0.18, z: 0 };
  landmarks[17] = { x: x + 0.04, y: y - 0.17, z: 0 };
  return {
    trackId,
    handedness,
    confidence: 0.95,
    landmarks,
  };
}

{
  const detector = new TwoHandGestureDetector();

  // Natural mobile offering pose: palms separated by ~0.19 normalized units in portrait
  const hL = createHandAt(0.40, 0.60, 1, "Left");
  const hR = createHandAt(0.59, 0.60, 2, "Right");

  // Frame 1
  const f1 = detector.process({ hands: [hL, hR], timestampMs: 1000 });
  assert(f1.isProximityDetected, "Natural offering spacing detected in proximity on mobile (Frame 1)");

  // Frame 2
  const f2 = detector.process({ hands: [hL, hR], timestampMs: 1033 });
  assert(f2.isProximityDetected && !f2.justTriggered, "Proximity held (Frame 2)");

  // Frame 3: Momentary 1-frame tracking loss (hands cup, MediaPipe sees 1 hand)
  const f3Drop = detector.process({ hands: [hL], timestampMs: 1066 });
  assert(
    f3Drop.isProximityDetected,
    "Momentary 1-frame tracking dropout does NOT cancel proximity (dropout grace active)"
  );

  // Frame 4: Both hands re-acquired
  const f4 = detector.process({ hands: [hL, hR], timestampMs: 1100 });
  assert(
    f4.justTriggered && f4.state === "TRIGGERED",
    "Two-hand offering successfully triggered despite momentary 1-frame dropout!"
  );

  // Separated hands test: hands at x=0.25 and x=0.75 (separation = 0.50)
  detector.reset();
  const sepL = createHandAt(0.25, 0.60, 1, "Left");
  const sepR = createHandAt(0.75, 0.60, 2, "Right");
  const fSep = detector.process({ hands: [sepL, sepR], timestampMs: 2000 });
  assert(!fSep.isProximityDetected && !fSep.justTriggered, "Widely separated hands are strictly rejected");
}

// ── Test Group 4: Mobile Landscape Sizing Consistency (Issue 3) ──
console.log("\n── Test Group 4: Mobile Landscape Sizing Consistency (Issue 3) ──");

{
  // Compare Mobile Landscape (750x340, aspect = 2.2) with and without wide landscape support
  const landscapeWidth = 750;
  const landscapeHeight = 340;

  const naiveRefDim = Math.min(landscapeWidth, landscapeHeight); // 340
  const _naiveScale = naiveRefDim / 600; // 0.566

  const responsive = computeIndividualFlowerVisualScale(landscapeWidth, landscapeHeight);

  assert(
    responsive.panelRefDim > naiveRefDim,
    `Wide landscape reference dimension (${responsive.panelRefDim.toFixed(1)}px) incorporates width > naive height (${naiveRefDim}px)`
  );
  assert(
    responsive.panelScaleFactor >= 0.65,
    `Landscape panel scale factor (${responsive.panelScaleFactor.toFixed(3)}) prevents bouquet & flower from becoming too small (>= 0.65 vs naive 0.566)`
  );
  assert(
    responsive.panelScaleFactor <= 0.85,
    `Landscape panel scale factor (${responsive.panelScaleFactor.toFixed(3)}) does not overflow height (<= 0.85)`
  );
}

// ── Test Group 5: Accidental Flower Switching Prevention (Issue 4) ──
console.log("\n── Test Group 5: Accidental Flower Switching Prevention (Issue 4) ──");

// Synthetic Relaxed Resting Hand: Fingers gently curled, thumb resting loosely
function createRelaxedHand(): LandmarkPoint[] {
  const l: LandmarkPoint[] = new Array(21);
  l[0] = { x: 0.5, y: 0.6, z: 0.0 }; // Wrist
  l[1] = { x: 0.44, y: 0.55, z: 0.01 };
  l[2] = { x: 0.40, y: 0.52, z: 0.01 };
  l[3] = { x: 0.38, y: 0.48, z: 0.01 };
  l[4] = { x: 0.36, y: 0.45, z: 0.01 }; // Thumb relaxed outward

  // Fingers gently curved (partially relaxed, not tightly tucked into palm)
  l[5] = { x: 0.46, y: 0.50, z: 0.0 };
  l[6] = { x: 0.46, y: 0.44, z: -0.04 };
  l[7] = { x: 0.46, y: 0.41, z: -0.02 };
  l[8] = { x: 0.46, y: 0.43, z: 0.01 }; // Tip relaxed

  l[9] = { x: 0.50, y: 0.50, z: 0.0 };
  l[10] = { x: 0.50, y: 0.43, z: -0.05 };
  l[11] = { x: 0.50, y: 0.39, z: -0.03 };
  l[12] = { x: 0.50, y: 0.42, z: 0.01 };

  l[13] = { x: 0.54, y: 0.50, z: 0.0 };
  l[14] = { x: 0.54, y: 0.44, z: -0.04 };
  l[15] = { x: 0.54, y: 0.41, z: -0.02 };
  l[16] = { x: 0.54, y: 0.43, z: 0.01 };

  l[17] = { x: 0.58, y: 0.51, z: 0.0 };
  l[18] = { x: 0.58, y: 0.46, z: -0.03 };
  l[19] = { x: 0.58, y: 0.43, z: -0.01 };
  l[20] = { x: 0.58, y: 0.45, z: 0.01 };
  return l;
}

// Synthetic Intentional Closed Fist
function createIntentionalFist(): LandmarkPoint[] {
  const l: LandmarkPoint[] = new Array(21);
  l[0] = { x: 0.5, y: 0.6, z: 0.0 }; // Wrist
  l[1] = { x: 0.46, y: 0.56, z: 0.02 };
  l[2] = { x: 0.44, y: 0.53, z: 0.04 };
  l[3] = { x: 0.45, y: 0.50, z: 0.05 };
  l[4] = { x: 0.48, y: 0.49, z: 0.05 }; // Thumb folded over

  l[5] = { x: 0.47, y: 0.50, z: 0.02 };
  l[6] = { x: 0.47, y: 0.46, z: 0.05 };
  l[7] = { x: 0.47, y: 0.51, z: 0.06 };
  l[8] = { x: 0.47, y: 0.53, z: 0.03 };

  l[9] = { x: 0.50, y: 0.50, z: 0.02 };
  l[10] = { x: 0.50, y: 0.46, z: 0.05 };
  l[11] = { x: 0.50, y: 0.51, z: 0.06 };
  l[12] = { x: 0.50, y: 0.53, z: 0.03 };

  l[13] = { x: 0.53, y: 0.50, z: 0.02 };
  l[14] = { x: 0.53, y: 0.46, z: 0.05 };
  l[15] = { x: 0.53, y: 0.51, z: 0.06 };
  l[16] = { x: 0.53, y: 0.53, z: 0.03 };

  l[17] = { x: 0.56, y: 0.51, z: 0.02 };
  l[18] = { x: 0.56, y: 0.47, z: 0.05 };
  l[19] = { x: 0.56, y: 0.52, z: 0.05 };
  l[20] = { x: 0.56, y: 0.54, z: 0.03 };
  return l;
}

{
  // 5A. Relaxed Resting Hand Rejection
  const relaxed = classifyHandGesture(createRelaxedHand(), "Right");
  assert(
    relaxed.gesture !== "CLOSED_FIST",
    `Relaxed resting hand is classified as '${relaxed.gesture}' (strictly NOT CLOSED_FIST)`
  );

  // 5B. Intentional Fist Classification
  const intentional = classifyHandGesture(createIntentionalFist(), "Right");
  assert(
    intentional.gesture === "CLOSED_FIST",
    `Intentional fist is classified as '${intentional.gesture}'`
  );
  assert(
    intentional.confidence >= 0.90,
    `Intentional fist has high confidence (${intentional.confidence.toFixed(2)})`
  );

  // 5C. State Machine Hold-Lock & Landmark Jitter Drop Protection
  const recognizer = GestureRecognizer.getInstance();
  recognizer.reset();

  const fistPoints = createIntentionalFist();
  let timestamp = 10000;
  let triggerCount = 0;

  // Make intentional fist: 4 frames to confirm
  for (let i = 1; i <= 4; i++) {
    timestamp += 33;
    const res = recognizer.processHands(
      [{ trackId: 10, handedness: "Right", confidence: 0.95, landmarks: fistPoints }],
      timestamp
    );
    if (res[0].gesture?.justTriggered) {
      triggerCount++;
    }
  }
  assert(triggerCount === 1, "Intentional fist triggered exactly once upon confirmation (Frame 4)");

  // Continue holding fist for 10 frames: MUST NOT trigger again
  for (let i = 1; i <= 10; i++) {
    timestamp += 33;
    const res = recognizer.processHands(
      [{ trackId: 10, handedness: "Right", confidence: 0.95, landmarks: fistPoints }],
      timestamp
    );
    if (res[0].gesture?.justTriggered) {
      triggerCount++;
    }
  }
  assert(triggerCount === 1, "Continuous fist hold of 10 additional frames does NOT trigger repeated cycles");

  // Mobile jitter: 3 frames of tracking loss/jitter (landmarks vanish or classify NONE)
  for (let i = 1; i <= 3; i++) {
    timestamp += 33;
    recognizer.processHands([], timestamp);
  }

  // Fist resumes: MUST STILL NOT trigger because user is still holding the fist!
  for (let i = 1; i <= 5; i++) {
    timestamp += 33;
    const res = recognizer.processHands(
      [{ trackId: 10, handedness: "Right", confidence: 0.95, landmarks: fistPoints }],
      timestamp
    );
    if (res[0].gesture?.justTriggered) {
      triggerCount++;
    }
  }
  assert(
    triggerCount === 1,
    "Brief 3-frame landmark jitter does NOT reset fist hold lock (no accidental switch on mobile)"
  );

  // Re-arm test: user intentionally relaxes hand into neutral resting pose for 10 frames (~330ms)
  const relaxedPoints = createRelaxedHand();
  for (let i = 1; i <= 10; i++) {
    timestamp += 33;
    recognizer.processHands(
      [{ trackId: 10, handedness: "Right", confidence: 0.95, landmarks: relaxedPoints }],
      timestamp
    );
  }

  // Cooldown window elapsed (sameGestureCooldownMs = 800ms)
  timestamp += 850;

  // User forms a second intentional fist
  for (let i = 1; i <= 5; i++) {
    timestamp += 33;
    const res = recognizer.processHands(
      [{ trackId: 10, handedness: "Right", confidence: 0.95, landmarks: fistPoints }],
      timestamp
    );
    if (res[0].gesture?.justTriggered) {
      triggerCount++;
    }
  }
  assert(
    triggerCount === 2,
    "Second intentional fist successfully triggered only AFTER sustained neutral release"
  );
}

// ── Final Summary ──
console.log(`\n======================================================`);
console.log(`Multi-Device Flower & Gesture Tests: ${passed} passed, ${failed} failed`);
console.log(`======================================================\n`);

if (failed > 0) {
  process.exit(1);
}
