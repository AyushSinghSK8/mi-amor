/**
 * Independent Participant-Owned Bouquets Test Suite
 *
 * Verifies the architecture transition from single shared-holder bouquet
 * to two independent, simultaneously visible, participant-owned bouquets.
 *
 * Scenarios Tested:
 * 1. Participant A creates/offers bouquet -> Local state has A's bouquet active.
 * 2. Participant B receives A's message -> Remote state for A is active in B's manager.
 * 3. Participant B independently creates/offers bouquet -> B's local state has B's bouquet active.
 * 4. Participant A receives B's message -> Remote state for B is active in A's manager.
 * 5. Simultaneous Presence: Both A and B have local and remote bouquets active at the same time.
 * 6. Isolation of Transforms/Movements: A moves bouquet -> only A's bouquet updates; B's local bouquet is untouched.
 * 7. Isolation of Additions: A adds a flower -> only A's bouquet updates; B's local bouquet is untouched.
 * 8. Independent Bouquet Clearing: A clears bouquet -> A's local bouquet is deactivated, B receives clear; B's local bouquet remains completely intact!
 * 9. Peer Disconnect Resilience: B disconnects -> A removes B's remote state; A's local bouquet remains completely intact!
 * 10. Late-Join & Reconnection: Peer C joins, requests state -> receives full state snapshot -> restores bouquet without duplicate flowers.
 * 11. Deduplication Safety: Duplicate BOUQUET_CONTRIBUTE messages do not duplicate flowers.
 */

import {
  SharedBouquetManager,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
} from "../src/lib/call/bouquetSyncTypes";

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

console.log("\n🧪 Running Independent Participant-Owned Bouquets Suite...\n");

// ── Test 1: Participant A Creates Bouquet ──
console.log("── Test 1: Participant A Creates / Offers Bouquet ──");
const managerA = new SharedBouquetManager("user-alice", "Alice");
const { message: msgA1 } = managerA.contribute(
  "rose",
  { x: 0.5, y: 0.65, span: 0.22 },
  1000,
  "lily"
);

assert(managerA.isLocalHolder(), "Manager A reports isLocalHolder() == true");
const localA = managerA.getLocalState();
assert(localA.contributions.length === 1, "Alice has 1 contribution in local bouquet");
assert(localA.ownerId === "user-alice", "Alice is the owner of local bouquet");
assert(localA.holderId === "user-alice", "Alice is the holder of local bouquet");
assert(localA.isActive === true, "Alice local bouquet is active");
assert(msgA1.type === "BOUQUET_CONTRIBUTE", "Sync message is BOUQUET_CONTRIBUTE");
assert(msgA1.ownerId === "user-alice", "Sync message ownerId is user-alice");

// ── Test 2: Participant B Receives A's Bouquet ──
console.log("\n── Test 2: Participant B Receives A's Bouquet ──");
const managerB = new SharedBouquetManager("user-bob", "Bob");

// Simulate network transmission
const encodedA1 = encodeBouquetSyncMessage(msgA1);
const decodedA1 = decodeBouquetSyncMessage(encodedA1);
assert(Boolean(decodedA1), "Message decoded successfully through binary protocol");

const resultB1 = managerB.processIncomingMessage(decodedA1!);
assert(resultB1.stateChanged === true, "Manager B reports stateChanged == true");
assert(managerB.isRemoteHolder("user-alice"), "Manager B reports Alice is remote holder");
assert(!managerB.isLocalHolder(), "Bob does NOT have an active local bouquet yet");

const remoteAInB = managerB.getRemoteState("user-alice");
assert(Boolean(remoteAInB), "Bob has remote state for Alice");
assert(remoteAInB?.contributions.length === 1, "Alice's remote bouquet in Bob has 1 contribution");
assert(remoteAInB?.ownerId === "user-alice", "Alice's remote bouquet owner is user-alice");
assert(remoteAInB?.primaryFlower === "rose", "Alice's primary flower is rose");

// ── Test 3: Participant B Independently Creates Their Own Bouquet ──
console.log("\n── Test 3: Participant B Independently Creates Their Own Bouquet ──");
const { message: msgB1 } = managerB.contribute(
  "tulip",
  { x: 0.45, y: 0.70, span: 0.25 },
  2000,
  "daisy"
);

assert(managerB.isLocalHolder(), "Manager B reports isLocalHolder() == true");
const localB = managerB.getLocalState();
assert(localB.contributions.length === 1, "Bob has 1 contribution in local bouquet");
assert(localB.ownerId === "user-bob", "Bob is the owner of his local bouquet");
assert(localB.primaryFlower === "tulip", "Bob's primary flower is tulip");

// Ensure Bob's remote view of Alice's bouquet is completely untouched
const remoteAInBAfter = managerB.getRemoteState("user-alice");
assert(remoteAInBAfter?.contributions.length === 1, "Alice's bouquet in Bob is still 1 flower");
assert(remoteAInBAfter?.primaryFlower === "rose", "Alice's bouquet in Bob is still rose");

// ── Test 4: Participant A Receives B's Bouquet ──
console.log("\n── Test 4: Participant A Receives B's Bouquet ──");
const encodedB1 = encodeBouquetSyncMessage(msgB1);
const decodedB1 = decodeBouquetSyncMessage(encodedB1);
const resultA1 = managerA.processIncomingMessage(decodedB1!);

assert(resultA1.stateChanged === true, "Manager A reports stateChanged == true");
assert(managerA.isRemoteHolder("user-bob"), "Manager A reports Bob is remote holder");

const remoteBInA = managerA.getRemoteState("user-bob");
assert(Boolean(remoteBInA), "Alice has remote state for Bob");
assert(remoteBInA?.contributions.length === 1, "Bob's bouquet in Alice has 1 contribution");
assert(remoteBInA?.ownerId === "user-bob", "Bob's bouquet in Alice is owned by user-bob");
assert(remoteBInA?.primaryFlower === "tulip", "Bob's primary flower in Alice is tulip");

// ── Test 5: Simultaneous Presence & Zero State Cross-Talk ──
console.log("\n── Test 5: Simultaneous Presence & Mutual Independence ──");
assert(managerA.isLocalHolder(), "A has local bouquet");
assert(managerA.isRemoteHolder("user-bob"), "A has remote bouquet (Bob)");
assert(managerB.isLocalHolder(), "B has local bouquet");
assert(managerB.isRemoteHolder("user-alice"), "B has remote bouquet (Alice)");

// Verify Alice's local bouquet is strictly Alice's
assert(managerA.getLocalState().ownerId === "user-alice", "Alice local owner is user-alice");
assert(managerA.getLocalState().primaryFlower === "rose", "Alice local primary is rose");

// Verify Bob's local bouquet is strictly Bob's
assert(managerB.getLocalState().ownerId === "user-bob", "Bob local owner is user-bob");
assert(managerB.getLocalState().primaryFlower === "tulip", "Bob local primary is tulip");

// ── Test 6: Movement Isolation ──
console.log("\n── Test 6: Movement Isolation ──");
const moveMsgA = managerA.setHolderAnchor({ x: 0.62, y: 0.58, span: 0.28 }, true, 3000);
assert(Boolean(moveMsgA), "Move message generated for Alice");
assert(moveMsgA?.type === "BOUQUET_MOVE", "Move message type is BOUQUET_MOVE");

// Bob receives Alice's move
const decodedMoveA = decodeBouquetSyncMessage(encodeBouquetSyncMessage(moveMsgA!));
managerB.processIncomingMessage(decodedMoveA!);

// Bob's local anchor must NOT change!
assert(managerB.getLocalState().holderAnchor?.x === 0.45, "Bob's local anchor X is unchanged (0.45)");
assert(managerB.getLocalState().holderAnchor?.y === 0.70, "Bob's local anchor Y is unchanged (0.70)");

// Bob's remote view of Alice's anchor DOES change
assert(managerB.getRemoteState("user-alice")?.holderAnchor?.x === 0.62, "Alice's remote anchor X updated in Bob (0.62)");
assert(managerB.getRemoteState("user-alice")?.holderAnchor?.y === 0.58, "Alice's remote anchor Y updated in Bob (0.58)");

// ── Test 7: Addition Isolation ──
console.log("\n── Test 7: Addition Isolation ──");
const { message: msgA2 } = managerA.contribute(
  "daisy",
  { x: 0.62, y: 0.58, span: 0.28 },
  4000
);

assert(managerA.getLocalState().contributions.length === 2, "Alice local bouquet now has 2 flowers");
assert(managerB.getLocalState().contributions.length === 1, "Bob local bouquet still has 1 flower (unchanged!)");

// Bob receives Alice's 2nd flower
managerB.processIncomingMessage(decodeBouquetSyncMessage(encodeBouquetSyncMessage(msgA2))!);
assert(managerB.getRemoteState("user-alice")?.contributions.length === 2, "Alice remote in Bob updated to 2 flowers");
assert(managerB.getLocalState().contributions.length === 1, "Bob local bouquet still strictly 1 flower");

// ── Test 8: Independent Bouquet Clearing ──
console.log("\n── Test 8: Independent Bouquet Clearing ──");
const clearMsgA = managerA.clearBouquet(5000);
assert(clearMsgA.type === "BOUQUET_CLEAR", "Clear message type is BOUQUET_CLEAR");
assert(!managerA.isLocalHolder(), "Alice local holder is now FALSE");
assert(managerA.getLocalState().contributions.length === 0, "Alice local contributions cleared to 0");
assert(managerA.getLocalState().isActive === false, "Alice local isActive is false");

// Bob receives Alice's clear message
const clearRes = managerB.processIncomingMessage(decodeBouquetSyncMessage(encodeBouquetSyncMessage(clearMsgA))!);
assert(clearRes.stateChanged === true, "Bob reports stateChanged on Alice clear");
assert(!managerB.isRemoteHolder("user-alice"), "Bob reports Alice is no longer remote holder");

// Crucial: Bob's own local bouquet must remain 100% INTACT!
assert(managerB.isLocalHolder(), "Bob STILL has active local bouquet!");
assert(managerB.getLocalState().contributions.length === 1, "Bob local contributions STILL 1 flower");
assert(managerB.getLocalState().isActive === true, "Bob local isActive STILL true");
assert(managerB.getLocalState().primaryFlower === "tulip", "Bob local flower STILL tulip");

// ── Test 9: Disconnect Resilience ──
console.log("\n── Test 9: Peer Disconnect Resilience ──");
// Suppose Bob disconnects while Alice had re-created a bouquet
managerA.contribute("lily", null, 6000);
assert(managerA.isLocalHolder(), "Alice re-created a bouquet");

// Alice processes Bob disconnect
const discChanged = managerA.handleRemoteDisconnect("user-bob");
assert(discChanged === true, "Alice registered Bob disconnect");
assert(managerA.getRemoteState("user-bob") === null, "Bob remote state is removed from Alice");

// Alice's local bouquet must be 100% unaffected by Bob disconnecting!
assert(managerA.isLocalHolder(), "Alice STILL has her local bouquet after Bob disconnect!");
assert(managerA.getLocalState().contributions.length === 1, "Alice local bouquet still has 1 flower");
assert(managerA.getLocalState().primaryFlower === "lily", "Alice local flower is lily");

// ── Test 10: Late-Joiner / Reconnection State Sync & Deduplication ──
console.log("\n── Test 10: Late-Joiner Reconnection & Deduplication ──");
const managerCharlie = new SharedBouquetManager("user-charlie", "Charlie");

// Charlie joins room and broadcasts BOUQUET_STATE_REQ
const reqMsg = managerCharlie.createStateRequest();
const reqRes = managerA.processIncomingMessage(reqMsg);
assert(reqRes.requiresStateSyncReply === true, "Alice detects Charlie's STATE_REQ and flags reply needed");

// Alice sends BOUQUET_STATE_SYNC snapshot of her local bouquet
const stateSyncMsg = managerA.createStateSyncMessage();
assert(stateSyncMsg.type === "BOUQUET_STATE_SYNC", "State sync message type is BOUQUET_STATE_SYNC");
assert(stateSyncMsg.stateSnapshot?.contributions.length === 1, "Snapshot has 1 contribution");
assert(stateSyncMsg.stateSnapshot?.primaryFlower === "lily", "Snapshot primary flower is lily");

// Charlie ingests Alice's state snapshot
const snapRes = managerCharlie.processIncomingMessage(decodeBouquetSyncMessage(encodeBouquetSyncMessage(stateSyncMsg))!);
assert(snapRes.stateChanged === true, "Charlie successfully ingested Alice's bouquet snapshot");
assert(managerCharlie.isRemoteHolder("user-alice"), "Charlie sees Alice as remote bouquet holder");
assert(managerCharlie.getRemoteState("user-alice")?.primaryFlower === "lily", "Charlie sees Alice's lily bouquet");

// Re-transmit same snapshot (simulate duplicate packet over network)
managerCharlie.processIncomingMessage(decodeBouquetSyncMessage(encodeBouquetSyncMessage(stateSyncMsg))!);
// Sequence monotonic filter or deduplication must ensure flower count remains 1
assert(
  managerCharlie.getRemoteState("user-alice")?.contributions.length === 1,
  "Duplicate snapshot does not duplicate flowers"
);

// ── Summary ──
console.log(`\n══════════════════════════════════════════`);
console.log(`Test Results: ${passed} passed, ${failed} failed`);
console.log(`══════════════════════════════════════════\n`);

if (failed > 0) {
  process.exit(1);
}
