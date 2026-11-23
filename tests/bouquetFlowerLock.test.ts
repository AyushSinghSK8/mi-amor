/**
 * bouquetFlowerLock.test.ts
 *
 * Formal verification and regression test suite for flower-type locking
 * while actively holding a bouquet in the Video Call Room.
 *
 * Verifies:
 * 1. Attempting to change flower type while holding a bouquet (locked).
 * 2. Changing flower type after releasing it (unlocked).
 * 3. Two participants holding separate bouquets (independent locking, no cross-contamination).
 * 4. Incoming synchronization updates while a bouquet is held (rejected/protected).
 * 5. Preservation of position, orientation, sway, and slot configuration while held.
 * 6. VideoCallRoom.tsx source code architecture and locking invariants.
 */

import {
  SharedBouquetManager,
  decodeBouquetSyncMessage,
  encodeBouquetSyncMessage,
  BouquetSyncMessage,
} from "../src/lib/call/bouquetSyncTypes";
import { FlowerType } from "../src/components/garden/flowers/types";
import * as fs from "fs";
import * as path from "path";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("🧪 Running Video Call Bouquet Flower Lock Verification Suite...\n");

// ── Test Group 1: Local Bouquet Flower Locking While Holding ──
console.log("── Test Group 1: Local Bouquet Flower Locking While Holding ──");

const managerAlice = new SharedBouquetManager("alice-id", "Alice");

// Initially, Alice is not holding anything
assert(!managerAlice.isLocalHolding(), "Alice is not initially holding a bouquet");
assert(!managerAlice.isFlowerLocked(), "Alice's flower selection is not initially locked");

// Alice contributes Rose (primary) and Lily (secondary) to form a bouquet
const { message: initialOfferingMsg } = managerAlice.contribute(
  "rose",
  { x: 0.5, y: 0.65, span: 0.22 },
  Date.now(),
  "lily",
);

assert(managerAlice.isLocalHolding(), "Alice is now actively holding her bouquet");
assert(managerAlice.isFlowerLocked(), "Alice's flower selection is locked while holding");
assert(managerAlice.getLocalState().primaryFlower === "rose", "Bouquet primary flower is 'rose'");
assert(managerAlice.getLocalState().secondaryFlower === "lily", "Bouquet secondary flower is 'lily'");

const originalSlots = [...(managerAlice.getLocalState().slots || [])];
assert(originalSlots.length > 0, "Bouquet has computed slots assigned");
const originalSpecies = originalSlots.map((s) => s.species);

// Attempt 1: Alice attempts to contribute a different flower species ('tulip' & 'daisy') while holding
const { message: blockedMsg } = managerAlice.contribute(
  "tulip",
  { x: 0.52, y: 0.66, span: 0.23 },
  Date.now() + 100,
  "daisy",
);

assert(managerAlice.getLocalState().primaryFlower === "rose", "Primary flower remains locked to 'rose' despite attempt to switch to 'tulip'");
assert(managerAlice.getLocalState().secondaryFlower === "lily", "Secondary flower remains locked to 'lily' despite attempt to switch to 'daisy'");

const slotsAfterAttempt = managerAlice.getLocalState().slots || [];
assert(
  JSON.stringify(slotsAfterAttempt.map((s) => s.species)) === JSON.stringify(originalSpecies),
  "Bouquet slot flower types were NOT modified while holding",
);

// Attempt 2: Re-activation in 'all' mode while holding does not shuffle slots
managerAlice.setCompositionActivation("all", undefined, undefined, undefined, Date.now() + 200);
assert(
  JSON.stringify((managerAlice.getLocalState().slots || []).map((s) => s.species)) === JSON.stringify(originalSpecies),
  "setCompositionActivation in 'all' mode preserves held slots without swapping flowers",
);


// ── Test Group 2: Changing Flower Type After Releasing Bouquet ──
console.log("\n── Test Group 2: Changing Flower Type After Releasing Bouquet ──");

// Alice releases the bouquet
const clearMsg = managerAlice.clearBouquet();
assert(!managerAlice.isLocalHolding(), "Alice is no longer holding after release (clearBouquet)");
assert(!managerAlice.isFlowerLocked(), "Alice's flower selection is unlocked after release");
assert(managerAlice.getLocalState().contributions.length === 0, "Contributions cleared on release");

// Now Alice can summon and contribute a new flower species ('tulip' & 'daisy')
const { message: newBouquetMsg } = managerAlice.contribute(
  "tulip",
  { x: 0.5, y: 0.65, span: 0.22 },
  Date.now() + 300,
  "daisy",
);

assert(managerAlice.isLocalHolding(), "Alice is holding her new bouquet");
assert(managerAlice.isFlowerLocked(), "Alice's flower selection is locked again for the new bouquet");
assert(managerAlice.getLocalState().primaryFlower === "tulip", "New bouquet primary flower is 'tulip'");
assert(managerAlice.getLocalState().secondaryFlower === "daisy", "New bouquet secondary flower is 'daisy'");
const newSpecies = (managerAlice.getLocalState().slots || []).map((s) => s.species);
assert(newSpecies.includes("tulip") || newSpecies.includes("daisy"), "New bouquet slots reflect 'tulip' and 'daisy'");


// ── Test Group 3: Two Participants Holding Separate Bouquets (Independent Locking) ──
console.log("\n── Test Group 3: Two Participants Holding Separate Bouquets (Independent Locking) ──");

const p1Alice = new SharedBouquetManager("alice", "Alice");
const p2Bob = new SharedBouquetManager("bob", "Bob");

// Alice holds a bouquet with Daisy & Tulip
const { message: aliceOffer } = p1Alice.contribute("daisy", { x: 0.5, y: 0.6 }, Date.now(), "tulip");
p2Bob.processIncomingMessage(aliceOffer);

assert(p1Alice.isFlowerLocked(), "Alice is locked while holding her bouquet");
assert(!p2Bob.isFlowerLocked(), "Bob is NOT locked when Alice is holding (no cross-locking)");
assert(p2Bob.isFlowerLocked("alice"), "Bob recognizes that Alice's bouquet is locked");
assert(!p2Bob.isFlowerLocked("bob"), "Bob recognizes that Bob's own flower selection is free");

// Bob offers his own independent bouquet with Rose & Rose
const { message: bobOffer } = p2Bob.contribute("rose", { x: 0.55, y: 0.62 }, Date.now() + 50, "rose");
p1Alice.processIncomingMessage(bobOffer);

assert(p1Alice.isFlowerLocked("alice"), "Alice remains locked to her 'daisy' & 'tulip' bouquet");
assert(p2Bob.isFlowerLocked("bob"), "Bob is now locked to his 'rose' & 'rose' bouquet");
assert(p1Alice.getLocalState().primaryFlower === "daisy", "Alice's primary flower is preserved as 'daisy'");
assert(p2Bob.getLocalState().primaryFlower === "rose", "Bob's primary flower is preserved as 'rose'");

// Alice releases her bouquet, while Bob continues to hold his
const aliceClear = p1Alice.clearBouquet();
p2Bob.processIncomingMessage(aliceClear);

assert(!p1Alice.isFlowerLocked(), "Alice is unlocked after releasing her bouquet");
assert(p2Bob.isFlowerLocked(), "Bob remains locked to his bouquet while still holding");
assert(!p2Bob.isFlowerLocked("alice"), "Bob recognizes Alice's bouquet is no longer locked");


// ── Test Group 4: Incoming Synchronization Updates While Bouquet is Held ──
console.log("\n── Test Group 4: Incoming Synchronization Updates While Bouquet is Held ──");

const managerHost = new SharedBouquetManager("host-id", "Host");
const managerGuest = new SharedBouquetManager("guest-id", "Guest");

// Guest creates and holds a bouquet with Rose & Lily
const { message: guestOffer } = managerGuest.contribute("rose", { x: 0.5, y: 0.6 }, Date.now(), "lily");
managerHost.processIncomingMessage(guestOffer);

assert(managerHost.isFlowerLocked("guest-id"), "Host observes Guest is holding and locked");
const guestInitialSlots = managerHost.getRemoteState("guest-id")?.slots?.map((s) => s.species) || [];

// Host receives an out-of-order or malicious STATE_SYNC trying to change Guest's flower to 'tulip'
const spoofedStateSync: BouquetSyncMessage = {
  type: "BOUQUET_STATE_SYNC",
  senderId: "guest-id",
  ownerId: "guest-id",
  timestamp: Date.now() + 200,
  seq: 99,
  version: 10,
  isHolding: true,
  stateSnapshot: {
    ...managerGuest.getLocalState(),
    version: 10,
    primaryFlower: "tulip" as FlowerType,
    secondaryFlower: "tulip" as FlowerType,
  },
};

managerHost.processIncomingMessage(spoofedStateSync);
const hostPeerState = managerHost.getRemoteState("guest-id");
assert(hostPeerState?.primaryFlower === "rose", "Host protected Guest's held bouquet: primaryFlower remained 'rose'");
assert(hostPeerState?.secondaryFlower === "lily", "Host protected Guest's held bouquet: secondaryFlower remained 'lily'");
assert(
  JSON.stringify(hostPeerState?.slots?.map((s) => s.species)) === JSON.stringify(guestInitialSlots),
  "Host protected Guest's held bouquet: slots were not swapped to 'tulip'",
);


// ── Test Group 5: Position & Orientation Movement Preservation While Held ──
console.log("\n── Test Group 5: Position & Orientation Movement Preservation While Held ──");

const initialAnchor = managerGuest.getLocalState().holderAnchor;
const moveMsg = managerGuest.setHolderAnchor({ x: 0.72, y: 0.44, z: -0.1, span: 0.28 }, true, Date.now() + 300);
assert(moveMsg !== null, "Movement update generated successfully while holding");
managerHost.processIncomingMessage(moveMsg!);

const movedPeerState = managerHost.getRemoteState("guest-id");
assert(movedPeerState?.holderAnchor?.x === 0.72, "Anchor x moved smoothly to 0.72");
assert(movedPeerState?.holderAnchor?.y === 0.44, "Anchor y moved smoothly to 0.44");
assert(movedPeerState?.holderAnchor?.span === 0.28, "Anchor span updated to 0.28");
assert(movedPeerState?.primaryFlower === "rose", "Primary flower remains locked to 'rose' during continuous movement");
assert(movedPeerState?.secondaryFlower === "lily", "Secondary flower remains locked to 'lily' during continuous movement");


// ── Test Group 6: VideoCallRoom.tsx Architecture & Invariants ──
console.log("\n── Test Group 6: VideoCallRoom.tsx Architecture & Invariants ──");

const videoCallRoomCode = fs.readFileSync(
  path.join(__dirname, "../src/components/call/VideoCallRoom.tsx"),
  "utf8",
);

assert(
  videoCallRoomCode.includes("bouquetManagerRef.current.isLocalHolding()") ||
  videoCallRoomCode.includes("localBouquetStateRef.current?.isHolding"),
  "VideoCallRoom checks isLocalHolding() to guard flower cycling",
);

assert(
  videoCallRoomCode.includes("!isHoldingBouquet &&\n            hand.gesture?.name === \"CLOSED_FIST\"") ||
  videoCallRoomCode.includes("!isHoldingBouquet && hand.gesture?.name === \"CLOSED_FIST\"") ||
  videoCallRoomCode.includes("!isHoldingBouquet &&"),
  "Closed fist gesture requires !isHoldingBouquet before cycling flower",
);

assert(
  videoCallRoomCode.includes("isSenderHoldingBouquet && (msg.type === \"SUMMON\" || msg.type === \"MOVE\" || msg.type === \"CYCLE\")"),
  "Incoming CYCLE messages are suppressed when sender is holding bouquet",
);

assert(
  videoCallRoomCode.includes("disabled={isLocalHolding}"),
  "Left and Right hand UI badges are disabled={isLocalHolding} when bouquet is held",
);

assert(
  videoCallRoomCode.includes("Flower type locked while holding bouquet 🔒"),
  "UI buttons communicate locked status to user via tooltip and lock icon",
);

console.log("\n======================================================");
console.log("All Video Call Bouquet Flower Lock Tests: PASSED");
console.log("======================================================\n");
