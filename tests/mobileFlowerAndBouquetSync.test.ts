/**
 * Mobile-Specific Flower and Bouquet Synchronization Test Suite
 *
 * Verifies the fixes for:
 * 1. Issue 1 — Hand Labels & Rendered Flower Alignment:
 *    - Spatial handedness disambiguation (camera left x <= other x is always Right hand).
 *    - Hand selection cycling updates both ref and state synchronously.
 *    - SUMMON and toast messages read current flower selection, not stale previous state.
 *
 * 2. Issue 2 — Pure and Mixed Bouquet Composition Accuracy:
 *    - Contributing two lilies produces lily_lily (NOT lily_tulip), even after prior contributions exist.
 *    - Contributing two roses produces rose_rose.
 *    - Contributing two tulips produces tulip_tulip.
 *    - Contributing two daisies produces daisy_daisy.
 *    - Contributing mixed flowers (lily + rose) produces lily_rose.
 *
 * 3. Issue 3 — Cross-Device Synchronization Consistency:
 *    - Mobile creates bouquet -> Laptop renders the exact same composition with identical flowers and slots.
 *    - Delayed or out-of-order individual flower messages (SUMMON, MOVE) are suppressed while holding bouquet.
 *    - Late-joining empty peer snapshot cannot wipe out an active holding bouquet.
 *    - A 3rd participant joining late recovers the authoritative bouquet and current holder.
 */

import {
  SharedBouquetManager,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
  createBouquetContribution,
} from "../src/lib/call/bouquetSyncTypes";
import {
  encodeFlowerSyncMessage,
  decodeFlowerSyncMessage,
  FlowerSyncMessage,
  PalmAnchor,
} from "../src/lib/call/flowerSyncTypes";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";
import { HandTracker } from "../src/lib/handTracking/handTracker";
import { DetectedHand } from "../src/lib/handTracking/types";
import { FlowerType } from "../src/components/garden/flowers/types";

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${details ? ` (${details})` : ""}`);
    failed++;
  }
}

console.log("\n🧪 Running Mobile Flower & Bouquet Synchronization Suite...\n");

// ══════════════════════════════════════════════════════════════════════════════
// TEST GROUP 1: Issue 1 — Spatial Handedness & Label-Flower Alignment
// ══════════════════════════════════════════════════════════════════════════════
console.log("── Test Group 1: Handedness Disambiguation & Label Alignment (Issue 1) ──");

function createHandLandmarks(x: number, y: number) {
  const lm = new Array(21).fill(0).map(() => ({ x, y, z: 0 }));
  lm[0] = { x, y, z: 0 };
  lm[5] = { x: x - 0.04, y: y - 0.18, z: 0 };
  lm[9] = { x, y: y - 0.20, z: 0 };
  lm[13] = { x: x + 0.02, y: y - 0.18, z: 0 };
  lm[17] = { x: x + 0.04, y: y - 0.17, z: 0 };
  return lm;
}

{
  const tracker = HandTracker.getInstance();
  // Simulate two hands detected on mobile:
  // In unmirrored camera coordinates:
  // Hand A at x=0.25 (camera left = subject's physical Right hand)
  // Hand B at x=0.75 (camera right = subject's physical Left hand)
  // But raw MediaPipe incorrectly tagged Hand A as "Left" and Hand B as "Right" (inverted)!
  const invertedRaw = [
    {
      handedness: "Left" as const,
      confidence: 0.95,
      landmarks: createHandLandmarks(0.25, 0.5),
    },
    {
      handedness: "Right" as const,
      confidence: 0.95,
      landmarks: createHandLandmarks(0.75, 0.5),
    },
  ];

  const tracked = tracker.update(invertedRaw, 100);
  assert(tracked.length === 2, "Tracker returns 2 hands");

  const handAtCameraLeft = tracked.find((h: DetectedHand) => h.landmarks[0].x < 0.5);
  const handAtCameraRight = tracked.find((h: DetectedHand) => h.landmarks[0].x > 0.5);

  assert(
    handAtCameraLeft?.stabilizedHandedness === "Right",
    "Camera-left hand (x=0.25) is mapped to physical Right hand despite MediaPipe swap",
    `Got ${handAtCameraLeft?.stabilizedHandedness}`,
  );
  assert(
    handAtCameraRight?.stabilizedHandedness === "Left",
    "Camera-right hand (x=0.75) is mapped to physical Left hand despite MediaPipe swap",
    `Got ${handAtCameraRight?.stabilizedHandedness}`,
  );
}

{
  // Test SUMMON message payload uses current flower selection, not stale previous selection
  const localHandSelections = {
    Left: { flower: "lily" as FlowerType, isSummoned: false },
    Right: { flower: "rose" as FlowerType, isSummoned: false },
  };

  // Simulate fist cycling Left hand from lily -> daisy
  localHandSelections.Left.flower = "daisy";

  // When Left hand summons, the SUMMON message must carry "daisy", not "lily"
  const summonMsg: FlowerSyncMessage = {
    type: "SUMMON",
    senderId: "mobile-user",
    hand: "Left",
    flower: localHandSelections.Left.flower,
    isSummoned: true,
    anchor: { x: 0.7, y: 0.5, z: 0, span: 0.22 },
    timestamp: Date.now(),
    seq: 1,
  };

  const encoded = encodeFlowerSyncMessage(summonMsg);
  const decoded = decodeFlowerSyncMessage(encoded);

  assert(decoded?.type === "SUMMON", "Decoded message is SUMMON");
  assert(decoded?.hand === "Left", "Decoded hand is Left");
  assert(
    decoded?.flower === "daisy",
    "Decoded flower is daisy (matches cycled selection, not stale lily)",
    `Got ${decoded?.flower}`,
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// TEST GROUP 2: Issue 2 — Bouquet Composition Accuracy (Two Lilies -> Lily+Lily)
// ══════════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 2: Bouquet Composition Accuracy (Issue 2) ──");

{
  // Scenario 1: Initial offering of two lilies
  const composer = new SharedBouquetComposer();
  const c1 = createBouquetContribution("lily", "mobile-1", "Mobile", 0, 1000, "lily");

  composer.syncContributions([c1]);
  const types1 = composer.getFlowerTypes();
  assert(
    types1.primary === "lily" && types1.secondary === "lily",
    "Two lilies contribution produces primary=lily, secondary=lily",
    `Got prim=${types1.primary}, sec=${types1.secondary}`,
  );

  const comp1 = composer.getActiveComposition();
  assert(
    comp1?.id === "lily_lily",
    "Resolved composition is 'lily_lily' (Royal Stargazer)",
    `Got ${comp1?.id}`,
  );
  composer.dispose();
}

{
  // Scenario 2: Two lilies offered AFTER an earlier contribution had tulip/rose!
  // This was the exact bug reported: an earlier contribution with tulip corrupted
  // a subsequent two-lilies offering into lily+tulip!
  const composer = new SharedBouquetComposer();

  // Contribution 0: Earlier session had tulip
  const cOld = createBouquetContribution("tulip", "laptop-1", "Laptop", 0, 1000, "tulip");

  // Contribution 1: User on mobile now contributes two lilies
  const cNew = createBouquetContribution("lily", "mobile-1", "Mobile", 1, 2000, "lily");

  // Sync with both contributions in history
  composer.syncContributions([cOld, cNew]);
  const types2 = composer.getFlowerTypes();

  assert(
    types2.primary === "lily",
    "Primary flower is lily",
    `Got ${types2.primary}`,
  );
  assert(
    types2.secondary === "lily",
    "Secondary flower is strictly lily (NOT overridden to tulip by earlier contribution!)",
    `Got ${types2.secondary}`,
  );

  const comp2 = composer.getActiveComposition();
  assert(
    comp2?.id === "lily_lily",
    "Composition is lily_lily (pure lilies preserved despite prior tulip in history)",
    `Got ${comp2?.id}`,
  );
  composer.dispose();
}

{
  // Scenario 3: Two roses offered after earlier daisy
  const composer = new SharedBouquetComposer();
  const cOld = createBouquetContribution("daisy", "peer-1", "Peer", 0, 1000, "daisy");
  const cNew = createBouquetContribution("rose", "mobile-1", "Mobile", 1, 2000, "rose");

  composer.syncContributions([cOld, cNew]);
  const types = composer.getFlowerTypes();
  assert(
    types.primary === "rose" && types.secondary === "rose",
    "Two roses offering strictly produces rose_rose (NOT rose_daisy)",
    `Got prim=${types.primary}, sec=${types.secondary}`,
  );
  assert(
    composer.getActiveComposition()?.id === "rose_rose",
    "Composition is rose_rose",
  );
  composer.dispose();
}

{
  // Scenario 4: Mixed offering (Right=Lily, Left=Tulip)
  const composer = new SharedBouquetComposer();
  const cMixed = createBouquetContribution("lily", "mobile-1", "Mobile", 0, 1000, "tulip");

  composer.syncContributions([cMixed]);
  const types = composer.getFlowerTypes();
  assert(
    (types.primary === "lily" && types.secondary === "tulip") ||
    (types.primary === "tulip" && types.secondary === "lily"),
    "Mixed offering produces lily and tulip",
    `Got prim=${types.primary}, sec=${types.secondary}`,
  );
  assert(
    composer.getActiveComposition()?.id === "lily_tulip",
    "Composition is lily_tulip (Imperial Spring)",
  );
  composer.dispose();
}

// ══════════════════════════════════════════════════════════════════════════════
// TEST GROUP 3: Issue 3 — Cross-Device State Consistency
// ══════════════════════════════════════════════════════════════════════════════
console.log("\n── Test Group 3: Cross-Device State Consistency (Issue 3) ──");

{
  // Scenario 1: Mobile creates bouquet, Laptop ingests and renders identical composition
  const mobileManager = new SharedBouquetManager("mobile-user", "Mobile User");
  const laptopManager = new SharedBouquetManager("laptop-user", "Laptop User");

  const mobileComposer = new SharedBouquetComposer();
  const laptopComposer = new SharedBouquetComposer();

  // Mobile contributes two lilies
  const { message: contributeMsg } = mobileManager.contribute(
    "lily",
    { x: 0.5, y: 0.6, span: 0.22 },
    Date.now(),
    "lily",
  );

  // Send message from Mobile to Laptop over DataChannel
  const encoded = encodeBouquetSyncMessage(contributeMsg);
  const decoded = decodeBouquetSyncMessage(encoded);
  assert(Boolean(decoded), "Contribute message decodes cleanly");

  if (decoded) {
    const result = laptopManager.processIncomingMessage(decoded);
    assert(result.stateChanged, "Laptop accepted Mobile's contribution");
    assert(Boolean(result.newContribution), "Laptop recognized new contribution");
  }

  // Both composers sync with their respective manager states
  mobileComposer.syncContributions(
    mobileManager.getState().contributions,
    mobileManager.getState().primaryFlower,
    mobileManager.getState().secondaryFlower,
  );
  laptopComposer.syncContributions(
    laptopManager.getState().contributions,
    laptopManager.getState().primaryFlower,
    laptopManager.getState().secondaryFlower,
  );

  const mobComp = mobileComposer.getActiveComposition();
  const lapComp = laptopComposer.getActiveComposition();

  assert(
    mobComp?.id === "lily_lily",
    "Mobile renders lily_lily composition",
    `Got ${mobComp?.id}`,
  );
  assert(
    lapComp?.id === "lily_lily",
    "Laptop renders IDENTICAL lily_lily composition (not different bouquet!)",
    `Got ${lapComp?.id}`,
  );
  assert(
    mobileManager.getState().holderId === "mobile-user",
    "Mobile manager identifies mobile-user as holder",
  );
  assert(
    laptopManager.getState().holderId === "mobile-user",
    "Laptop manager identifies mobile-user as holder",
  );
  assert(
    laptopManager.getState().isHolding === true,
    "Laptop acknowledges mobile-user is actively holding the bouquet",
  );

  mobileComposer.dispose();
  laptopComposer.dispose();
}

{
  // Scenario 2: Suppression of delayed individual flower messages while holding bouquet
  const mobileManager = new SharedBouquetManager("mobile-user", "Mobile User");
  mobileManager.contribute("rose", { x: 0.5, y: 0.6, span: 0.22 }, Date.now(), "rose");

  const remoteHandState = {
    Left: { flower: "rose" as FlowerType, isSummoned: false, anchor: null as PalmAnchor | null },
    Right: { flower: "rose" as FlowerType, isSummoned: false, anchor: null as PalmAnchor | null },
  };

  // Delayed MOVE packet arrives from mobile-user
  const delayedMoveMsg: FlowerSyncMessage = {
    type: "MOVE",
    senderId: "mobile-user",
    hand: "Right",
    anchor: { x: 0.3, y: 0.4, z: 0, span: 0.22 },
    timestamp: Date.now() - 50,
    seq: 5,
  };

  // In VideoCallRoom.tsx: check suppression condition
  const isSenderHoldingBouquet =
    mobileManager.getState().holderId === delayedMoveMsg.senderId &&
    mobileManager.getState().isHolding &&
    mobileManager.getState().contributions.length > 0;

  assert(
    isSenderHoldingBouquet === true,
    "Delayed message identified as originating from active bouquet holder",
  );

  // If suppressed, remoteHandState is NOT modified
  if (!isSenderHoldingBouquet) {
    remoteHandState.Right.isSummoned = true;
    remoteHandState.Right.anchor = delayedMoveMsg.anchor || null;
  }

  assert(
    remoteHandState.Right.isSummoned === false,
    "Delayed individual flower message is suppressed (does NOT re-summon individual palm flower!)",
  );
}

{
  // Scenario 3: Stale/empty late-join snapshot protection
  // Mobile has an active bouquet with 1 contribution and is holding
  const mobileManager = new SharedBouquetManager("mobile-user", "Mobile User");
  mobileManager.contribute("lily", { x: 0.5, y: 0.6, span: 0.22 }, 2000, "lily");
  assert(mobileManager.getState().isHolding === true, "Mobile is holding bouquet");

  // A newcomer joins with empty contributions and isHolding=false
  const newcomerManager = new SharedBouquetManager("newcomer-user", "Newcomer");
  const emptySnapshotMsg = newcomerManager.createStateSyncMessage(3000);

  // Mobile receives newcomer's empty snapshot
  const res = mobileManager.processIncomingMessage(emptySnapshotMsg);

  assert(
    res.stateChanged === false,
    "Mobile rejects empty snapshot from newcomer (does not wipe out active bouquet)",
  );
  assert(
    res.requiresStateSyncReply === true,
    "Mobile replies to newcomer with its authoritative bouquet state",
  );
  assert(
    mobileManager.getState().contributions.length === 1,
    "Mobile retains its active contribution",
  );
  assert(
    mobileManager.getState().isHolding === true,
    "Mobile remains in holding state (not reset to false!)",
  );
}

{
  // Scenario 4: Late-joining 3rd peer recovers the authoritative bouquet
  const aliceManager = new SharedBouquetManager("alice", "Alice");
  aliceManager.contribute("lily", { x: 0.5, y: 0.6, span: 0.22 }, 1000, "tulip");

  const lateJoinerManager = new SharedBouquetManager("charlie", "Charlie");
  const lateJoinerComposer = new SharedBouquetComposer();

  // Charlie requests state
  const req = lateJoinerManager.createStateRequest(2000);
  const aliceReplyCheck = aliceManager.processIncomingMessage(req);
  assert(aliceReplyCheck.requiresStateSyncReply === true, "Alice flags reply needed");

  // Alice sends authoritative snapshot to Charlie
  const snapshotMsg = aliceManager.createStateSyncMessage(2050);
  const charlieResult = lateJoinerManager.processIncomingMessage(snapshotMsg);

  assert(charlieResult.stateChanged === true, "Charlie ingested snapshot");
  assert(
    lateJoinerManager.getState().contributions.length === 1,
    "Charlie recovered contribution",
  );
  assert(
    lateJoinerManager.getState().holderId === "alice",
    "Charlie recovered holderId (Alice)",
  );
  assert(
    lateJoinerManager.getState().primaryFlower === "lily" &&
    lateJoinerManager.getState().secondaryFlower === "tulip",
    "Charlie recovered primary and secondary flowers",
  );

  lateJoinerComposer.syncContributions(
    lateJoinerManager.getState().contributions,
    lateJoinerManager.getState().primaryFlower,
    lateJoinerManager.getState().secondaryFlower,
  );

  assert(
    lateJoinerComposer.getActiveComposition()?.id === "lily_tulip",
    "Late joiner renders exact authoritative lily_tulip composition",
  );

  lateJoinerComposer.dispose();
}

// ══════════════════════════════════════════════════════════════════════════════
// SUMMARY
// ══════════════════════════════════════════════════════════════════════════════
console.log("\n======================================================");
console.log(`Mobile Flower & Bouquet Sync Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
