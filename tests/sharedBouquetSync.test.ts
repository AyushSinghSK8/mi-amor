/**
 * Automated Unit Tests for Phase 4 Milestone 3A:
 * Shared Bouquet Data Model & Synchronization Protocol
 *
 * Validates:
 * 1. One participant contributing multiple flowers (sequential, monotonic orders, holder tracking).
 * 2. Alternating contributions from both participants (A -> B -> A -> B; holder updates).
 * 3. Duplicate contribution messages (network retransmission deduplication).
 * 4. Simultaneous contributions (split-second race condition resolution without data loss).
 * 5. Conflicting state versions / divergence resolution (network partition recovery).
 * 6. Late-join state recovery (BOUQUET_STATE_REQ and BOUQUET_STATE_SYNC).
 * 7. Reconnection and repeated state synchronization.
 * 8. Invalid or malformed incoming messages (strict binary decode & schema validation).
 * 9. Permanent preservation invariant (append-only set union; no contribution ever lost).
 */

import {
  SharedBouquetManager,
  computeSlotSeed,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
  BouquetSyncMessage,
} from "../src/lib/call/bouquetSyncTypes";

let testsPassed = 0;
let testsFailed = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    testsPassed++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${details ? ` - ${details}` : ""}`);
    testsFailed++;
  }
}

console.log("\n🧪 Running Shared Bouquet Synchronization Test Suite (Phase 4 Milestone 3A)...\n");

// ============================================================================
// Test 1: One participant contributing multiple flowers
// ============================================================================
console.log("── Test Group 1: Single Participant Multiple Contributions ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  const initialState = alice.getState();
  assert(initialState.contributions.length === 0, "Initial state has 0 contributions");
  assert(initialState.holderId === null, "Initial state has no holder");
  assert(initialState.version === 0, "Initial state version is 0");
  assert(!alice.isLocalHolder(), "Alice is not initially holder");

  // Contribution 1: Lily
  const res1 = alice.contribute("lily", { x: 0.5, y: 0.6, z: -0.2 });
  const msg1 = res1.message;
  assert(msg1.type === "BOUQUET_CONTRIBUTE", "Message 1 is BOUQUET_CONTRIBUTE");
  assert(msg1.contribution?.flower === "lily", "Contribution 1 is lily");
  assert(msg1.contribution?.order === 0, "Contribution 1 order is 0");
  assert(msg1.contribution?.contributorId === "peer-alice", "Contributor is Alice");
  assert(msg1.contribution?.slotSeed === computeSlotSeed(msg1.contribution!.id), "Deterministic slotSeed matches FNV-1a hash");

  const state1 = alice.getState();
  assert(state1.contributions.length === 1, "Alice state has 1 contribution");
  assert(state1.holderId === "peer-alice", "Alice is holder after contribution 1");
  assert(state1.version === 1, "State version incremented to 1");
  assert(state1.holderAnchor?.x === 0.5, "Holder anchor updated");
  assert(alice.isLocalHolder(), "Alice reports isLocalHolder() == true");

  // Contribution 2: Rose
  const res2 = alice.contribute("rose");
  const msg2 = res2.message;
  assert(msg2.contribution?.flower === "rose", "Contribution 2 is rose");
  assert(msg2.contribution?.order === 1, "Contribution 2 order is 1");

  const state2 = alice.getState();
  assert(state2.contributions.length === 2, "Alice state has 2 contributions");
  assert(state2.contributions[0].order === 0 && state2.contributions[1].order === 1, "Orders are strictly monotonic [0, 1]");
  assert(state2.version === 2, "State version incremented to 2");

  // Contribution 3: Daisy
  const res3 = alice.contribute("daisy");
  const msg3 = res3.message;
  assert(msg3.contribution?.flower === "daisy", "Contribution 3 is daisy");
  assert(msg3.contribution?.order === 2, "Contribution 3 order is 2");

  const state3 = alice.getState();
  assert(state3.contributions.length === 3, "Alice state has 3 contributions");
  assert(
    state3.contributions.map((c) => c.order).join(",") === "0,1,2",
    "Orders are contiguous [0, 1, 2]"
  );
  assert(state3.version === 3, "State version incremented to 3");
  assert(state3.holderId === "peer-alice", "Alice remains holder");
}

// ============================================================================
// Test 2: Alternating contributions from both participants
// ============================================================================
console.log("\n── Test Group 2: Alternating Contributions (A -> B -> A -> B) ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  const bob = new SharedBouquetManager("peer-bob", "Bob");

  // Step 1: Alice contributes Lily
  const resA1 = alice.contribute("lily");
  const procB1 = bob.processIncomingMessage(resA1.message);
  assert(procB1.stateChanged, "Bob processed Alice's contribution");
  assert(procB1.newContribution?.flower === "lily", "Bob recognized new contribution");
  assert(bob.getState().holderId === "peer-alice", "Bob sees Alice as holder");
  assert(bob.getState().contributions.length === 1, "Bob has 1 contribution");

  // Step 2: Bob contributes Rose
  const resB1 = bob.contribute("rose");
  const procA1 = alice.processIncomingMessage(resB1.message);
  assert(procA1.stateChanged, "Alice processed Bob's contribution");
  assert(alice.getState().holderId === "peer-bob", "Alice sees Bob as holder");
  assert(alice.getState().contributions.length === 2, "Alice has 2 contributions");
  assert(bob.getState().holderId === "peer-bob", "Bob sees Bob as holder");

  // Step 3: Alice contributes Tulip
  const resA2 = alice.contribute("tulip");
  const procB2 = bob.processIncomingMessage(resA2.message);
  assert(procB2.stateChanged, "Bob processed Alice's second contribution");
  assert(alice.getState().holderId === "peer-alice", "Alice is holder again");
  assert(bob.getState().holderId === "peer-alice", "Bob sees Alice as holder again");
  assert(alice.getState().contributions.length === 3, "Alice has 3 contributions");
  assert(bob.getState().contributions.length === 3, "Bob has 3 contributions");

  // Step 4: Bob contributes Daisy
  const resB2 = bob.contribute("daisy");
  const procA2 = alice.processIncomingMessage(resB2.message);
  assert(procA2.stateChanged, "Alice processed Bob's second contribution");
  assert(alice.getState().holderId === "peer-bob", "Alice sees Bob as holder after step 4");
  assert(bob.getState().holderId === "peer-bob", "Bob sees Bob as holder after step 4");
  assert(alice.getState().contributions.length === 4, "Alice has 4 contributions");
  assert(bob.getState().contributions.length === 4, "Bob has 4 contributions");

  const aFlowers = alice.getState().contributions.map((c) => `${c.flower}(${c.order})`).join(",");
  const bFlowers = bob.getState().contributions.map((c) => `${c.flower}(${c.order})`).join(",");
  assert(aFlowers === "lily(0),rose(1),tulip(2),daisy(3)", "Alice flowers contiguous 0..3");
  assert(aFlowers === bFlowers, "Both peers have identical contributions order");
}

// ============================================================================
// Test 3: Duplicate contribution messages (network retransmission)
// ============================================================================
console.log("\n── Test Group 3: Duplicate Contribution Messages (Deduplication) ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  const bob = new SharedBouquetManager("peer-bob", "Bob");

  const resA1 = alice.contribute("lily");
  bob.processIncomingMessage(resA1.message);
  const versionBefore = bob.getState().version;
  const countBefore = bob.getState().contributions.length;

  // Re-send identical message (same seq, same contribution ID)
  const resDup1 = bob.processIncomingMessage(resA1.message);
  assert(!resDup1.stateChanged, "Identical retransmitted message was dropped");
  assert(bob.getState().version === versionBefore, "Version unchanged after retransmission");
  assert(bob.getState().contributions.length === countBefore, "Contribution count unchanged");

  // Re-send same contribution with a higher seq (app-level retransmission)
  const fakeMsgWithNewSeq: BouquetSyncMessage = {
    ...resA1.message,
    seq: 9999,
  };
  const resDup2 = bob.processIncomingMessage(fakeMsgWithNewSeq);
  assert(!resDup2.stateChanged, "Contribution with duplicate ID dropped even with higher seq");
  assert(bob.getState().version === versionBefore, "Version unchanged after duplicate ID");
  assert(bob.getState().contributions.length === countBefore, "No duplicate contributions added");
}

// ============================================================================
// Test 4: Simultaneous contributions (race condition resolution)
// ============================================================================
console.log("\n── Test Group 4: Simultaneous Contributions (Zero Data Loss) ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  const bob = new SharedBouquetManager("peer-bob", "Bob");

  // Common baseline: 1 flower
  const baseRes = alice.contribute("lily");
  bob.processIncomingMessage(baseRes.message);
  assert(alice.getState().contributions.length === 1, "Baseline has 1 flower");

  // Both simultaneously contribute without having received each other's message yet!
  // Both will assign order = 1 locally.
  const resA = alice.contribute("rose");
  const resB = bob.contribute("daisy");

  assert(resA.contribution.order === 1, "Alice created contribution at order 1");
  assert(resB.contribution.order === 1, "Bob created contribution at order 1");

  // Cross-exchange messages
  const procA = alice.processIncomingMessage(resB.message);
  const procB = bob.processIncomingMessage(resA.message);

  assert(procA.stateChanged, "Alice reconciled Bob's concurrent contribution");
  assert(procB.stateChanged, "Bob reconciled Alice's concurrent contribution");

  const aContribs = alice.getState().contributions;
  const bContribs = bob.getState().contributions;

  assert(aContribs.length === 3, "Alice preserved both concurrent contributions (total 3)");
  assert(bContribs.length === 3, "Bob preserved both concurrent contributions (total 3)");

  // Check deterministic ordering match between both peers
  const aIds = aContribs.map((c) => c.id).join(",");
  const bIds = bContribs.map((c) => c.id).join(",");
  assert(aIds === bIds, "Both peers converged to identical contribution order");

  const aOrders = aContribs.map((c) => c.order).join(",");
  const bOrders = bContribs.map((c) => c.order).join(",");
  assert(aOrders === "0,1,2", "Alice contributions re-indexed contiguously [0, 1, 2]");
  assert(bOrders === "0,1,2", "Bob contributions re-indexed contiguously [0, 1, 2]");

  assert(alice.getState().holderId === bob.getState().holderId, "Both peers agree on the same bouquet holder");
}

// ============================================================================
// Test 5: Conflicting state versions / divergence resolution (Partition)
// ============================================================================
console.log("\n── Test Group 5: Divergence Resolution After Network Partition ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  const bob = new SharedBouquetManager("peer-bob", "Bob");

  // Common root
  const root = alice.contribute("lily");
  bob.processIncomingMessage(root.message);

  // Network partition: Alice adds 2 flowers while disconnected
  const cA1 = alice.contribute("rose");
  const cA2 = alice.contribute("tulip");

  // Bob adds 2 flowers while disconnected
  const cB1 = bob.contribute("daisy");
  const cB2 = bob.contribute("rose");

  assert(alice.getState().contributions.length === 3, "Alice has 3 flowers before sync");
  assert(bob.getState().contributions.length === 3, "Bob has 3 flowers before sync");

  // Partition heals: Alice sends state snapshot to Bob
  const syncFromAlice = alice.createStateSyncMessage();
  bob.processIncomingMessage(syncFromAlice);

  // Bob sends state snapshot to Alice
  const syncFromBob = bob.createStateSyncMessage();
  alice.processIncomingMessage(syncFromBob);

  // Both must now have all 5 unique contributions!
  const aState = alice.getState();
  const bState = bob.getState();

  assert(aState.contributions.length === 5, "Alice has all 5 flowers after partition merge");
  assert(bState.contributions.length === 5, "Bob has all 5 flowers after partition merge");

  const allIds = new Set([
    root.contribution.id,
    cA1.contribution.id,
    cA2.contribution.id,
    cB1.contribution.id,
    cB2.contribution.id,
  ]);

  const aHasAll = aState.contributions.every((c) => allIds.has(c.id));
  const bHasAll = bState.contributions.every((c) => allIds.has(c.id));
  assert(aHasAll, "Alice preserved all 5 distinct contributions");
  assert(bHasAll, "Bob preserved all 5 distinct contributions");

  const aIdOrder = aState.contributions.map((c) => c.id).join(",");
  const bIdOrder = bState.contributions.map((c) => c.id).join(",");
  assert(aIdOrder === bIdOrder, "Deterministic order matches between peers after divergence");
  assert(aState.holderId === bState.holderId, "Holder matches after divergence");
}

// ============================================================================
// Test 6: Late-join state recovery
// ============================================================================
console.log("\n── Test Group 6: Late-Join State Recovery ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  alice.contribute("lily");
  alice.contribute("rose");
  alice.contribute("daisy");

  // Late joiner Charlie joins with empty state
  const charlie = new SharedBouquetManager("peer-charlie", "Charlie");
  assert(charlie.getState().contributions.length === 0, "Charlie starts empty");

  // Charlie requests state
  const reqMsg = charlie.createStateRequest();
  const aliceResp = alice.processIncomingMessage(reqMsg);
  assert(Boolean(aliceResp.requiresStateSyncReply), "Alice recognized state request and flagged reply needed");

  // Alice sends state snapshot over binary DataChannel
  const snapshotMsg = alice.createStateSyncMessage();
  const encoded = encodeBouquetSyncMessage(snapshotMsg);
  const decoded = decodeBouquetSyncMessage(encoded);
  assert(decoded !== null, "Snapshot message cleanly encoded and decoded through binary channel");

  const charlieResp = charlie.processIncomingMessage(decoded!);
  assert(charlieResp.stateChanged, "Charlie ingested state snapshot");

  const cState = charlie.getState();
  const aState = alice.getState();
  assert(cState.contributions.length === 3, "Charlie restored all 3 contributions");
  assert(cState.holderId === "peer-alice", "Charlie sees Alice as holder");
  assert(cState.version >= aState.version, "Charlie version reflects synchronized state");
  assert(
    cState.contributions.map((c) => c.id).join(",") === aState.contributions.map((c) => c.id).join(","),
    "Charlie restored identical contribution order"
  );
}

// ============================================================================
// Test 7: Reconnection and repeated state synchronization
// ============================================================================
console.log("\n── Test Group 7: Reconnection and Repeated State Synchronization ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  alice.contribute("lily");
  alice.contribute("rose");

  const charlie = new SharedBouquetManager("peer-charlie", "Charlie");
  const snap1 = alice.createStateSyncMessage();
  charlie.processIncomingMessage(snap1);

  const verAfterSnap1 = charlie.getState().version;
  const countAfterSnap1 = charlie.getState().contributions.length;
  assert(countAfterSnap1 === 2, "Charlie has 2 contributions after first sync");

  // Repeated sync with identical state
  const snap2 = alice.createStateSyncMessage();
  const resRepeat = charlie.processIncomingMessage(snap2);
  assert(resRepeat.stateChanged, "State snapshot processed");
  assert(charlie.getState().contributions.length === 2, "No duplicate contributions created on repeat sync");
  assert(charlie.getState().version === verAfterSnap1, "Version does not falsely blow up on identical state");

  // Alice contributes a new flower while connected
  alice.contribute("tulip");
  const snap3 = alice.createStateSyncMessage();
  charlie.processIncomingMessage(snap3);
  assert(charlie.getState().contributions.length === 3, "Charlie received updated contribution");
  assert(charlie.getState().version > verAfterSnap1, "Version properly updated when new contribution added");
}

// ============================================================================
// Test 8: Invalid or malformed incoming messages
// ============================================================================
console.log("\n── Test Group 8: Invalid and Malformed Incoming Messages ──");
{
  const encoder = new TextEncoder();

  // 1. Corrupted non-JSON binary bytes
  const garbage = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);
  assert(decodeBouquetSyncMessage(garbage) === null, "Corrupt binary rejected");

  // 2. JSON string but not object
  assert(decodeBouquetSyncMessage(encoder.encode('"just a string"')) === null, "Primitive JSON string rejected");
  assert(decodeBouquetSyncMessage(encoder.encode('12345')) === null, "JSON number rejected");
  assert(decodeBouquetSyncMessage(encoder.encode('null')) === null, "JSON null rejected");

  // 3. Unknown message type
  const badType = {
    type: "BOUQUET_EXPLODE",
    senderId: "test",
    timestamp: Date.now(),
    seq: 1,
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(badType))) === null, "Unknown message type rejected");

  // 4. Missing or blank senderId
  const emptySender = {
    type: "BOUQUET_STATE_REQ",
    senderId: "   ",
    timestamp: Date.now(),
    seq: 1,
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(emptySender))) === null, "Blank senderId rejected");

  // 5. Invalid timestamp (NaN)
  const nanTime = {
    type: "BOUQUET_STATE_REQ",
    senderId: "test",
    timestamp: NaN,
    seq: 1,
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(nanTime))) === null, "NaN timestamp rejected");

  // 6. Invalid sequence number
  const nanSeq = {
    type: "BOUQUET_STATE_REQ",
    senderId: "test",
    timestamp: Date.now(),
    seq: "one",
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(nanSeq))) === null, "Non-number seq rejected");

  // 7. BOUQUET_CONTRIBUTE with invalid flower type
  const badFlower = {
    type: "BOUQUET_CONTRIBUTE",
    senderId: "test",
    timestamp: Date.now(),
    seq: 1,
    contribution: {
      id: "c-1",
      flower: "sunflower", // invalid!
      contributorId: "test",
      contributorName: "Test",
      order: 0,
      timestamp: Date.now(),
      slotSeed: 1234,
    },
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(badFlower))) === null, "Invalid flower type rejected");

  // 8. BOUQUET_CONTRIBUTE with negative order
  const negOrder = {
    type: "BOUQUET_CONTRIBUTE",
    senderId: "test",
    timestamp: Date.now(),
    seq: 1,
    contribution: {
      id: "c-1",
      flower: "rose",
      contributorId: "test",
      contributorName: "Test",
      order: -5,
      timestamp: Date.now(),
      slotSeed: 1234,
    },
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(negOrder))) === null, "Negative order rejected");

  // 9. BOUQUET_MOVE with NaN coordinate
  const badMove = {
    type: "BOUQUET_MOVE",
    senderId: "test",
    timestamp: Date.now(),
    seq: 1,
    anchor: { x: NaN, y: 0.5 },
  };
  assert(decodeBouquetSyncMessage(encoder.encode(JSON.stringify(badMove))) === null, "NaN anchor coordinate rejected");

  // 10. Valid message cleanly decodes
  const validMsg: BouquetSyncMessage = {
    type: "BOUQUET_MOVE",
    senderId: "peer-valid",
    timestamp: Date.now(),
    seq: 42,
    anchor: { x: 0.5, y: 0.5, z: 0.0, span: 0.15 },
    isHolding: true,
  };
  const decodedValid = decodeBouquetSyncMessage(encodeBouquetSyncMessage(validMsg));
  assert(decodedValid !== null, "Valid BOUQUET_MOVE decoded successfully");
  assert(decodedValid?.seq === 42 && decodedValid.anchor?.x === 0.5, "Decoded fields match original");
}

// ============================================================================
// Test 9: Permanent preservation invariant (25+ mixed operations stress test)
// ============================================================================
console.log("\n── Test Group 9: Permanent Preservation Invariant Stress Test ──");
{
  const alice = new SharedBouquetManager("peer-alice", "Alice");
  const bob = new SharedBouquetManager("peer-bob", "Bob");
  const charlie = new SharedBouquetManager("peer-charlie", "Charlie");

  const createdContributionIds = new Set<string>();
  const flowers: Array<"lily" | "rose" | "daisy" | "tulip"> = ["lily", "rose", "daisy", "tulip"];

  // Perform 25 mixed operations
  for (let i = 0; i < 25; i++) {
    const f = flowers[i % flowers.length];
    const actorIdx = i % 3;

    if (actorIdx === 0) {
      const res = alice.contribute(f);
      createdContributionIds.add(res.contribution.id);
      bob.processIncomingMessage(res.message);
      charlie.processIncomingMessage(res.message);
    } else if (actorIdx === 1) {
      const res = bob.contribute(f);
      createdContributionIds.add(res.contribution.id);
      alice.processIncomingMessage(res.message);
      charlie.processIncomingMessage(res.message);
    } else {
      const res = charlie.contribute(f);
      createdContributionIds.add(res.contribution.id);
      alice.processIncomingMessage(res.message);
      bob.processIncomingMessage(res.message);
    }

    // Interleave anchor move
    if (i % 4 === 0) {
      const move = alice.setHolderAnchor({ x: 0.1 * i, y: 0.2 * i });
      if (move) {
        bob.processIncomingMessage(move);
        charlie.processIncomingMessage(move);
      }
    }
  }

  const finalA = alice.getState().contributions;
  const finalB = bob.getState().contributions;
  const finalC = charlie.getState().contributions;

  assert(finalA.length === 25, `Alice preserved all 25 contributions (got ${finalA.length})`);
  assert(finalB.length === 25, `Bob preserved all 25 contributions (got ${finalB.length})`);
  assert(finalC.length === 25, `Charlie preserved all 25 contributions (got ${finalC.length})`);

  // Verify not one single contribution ID was lost
  let allPreserved = true;
  for (const id of createdContributionIds) {
    if (!finalA.some((c) => c.id === id) || !finalB.some((c) => c.id === id) || !finalC.some((c) => c.id === id)) {
      allPreserved = false;
      break;
    }
  }
  assert(allPreserved, "Every single created contribution ID is permanently preserved across all peers");

  // Verify contiguous monotonic ordering [0..24] on all peers
  const aOrders = finalA.map((c) => c.order);
  const bOrders = finalB.map((c) => c.order);
  const cOrders = finalC.map((c) => c.order);

  const isContiguousA = aOrders.every((val, idx) => val === idx);
  const isContiguousB = bOrders.every((val, idx) => val === idx);
  const isContiguousC = cOrders.every((val, idx) => val === idx);

  assert(isContiguousA, "Alice contributions are strictly contiguous 0..24");
  assert(isContiguousB, "Bob contributions are strictly contiguous 0..24");
  assert(isContiguousC, "Charlie contributions are strictly contiguous 0..24");

  // Verify all peers have the identical ID sequence
  const strA = finalA.map((c) => c.id).join(",");
  const strB = finalB.map((c) => c.id).join(",");
  const strC = finalC.map((c) => c.id).join(",");
  assert(strA === strB && strB === strC, "All peers reached exact identical final contribution sequence");

  // Verify all slot seeds are deterministically valid
  const seedsValid = finalA.every((c) => c.slotSeed === computeSlotSeed(c.id));
  assert(seedsValid, "All 25 slotSeeds are valid deterministic FNV-1a hashes");
}

// ============================================================================
console.log("\n── Test Group 10: Dual Flower Representation & Holding Lifecycle ──");
{
  const alice = new SharedBouquetManager("alice", "Alice");
  const bob = new SharedBouquetManager("bob", "Bob");

  // Alice offers with Left=tulip, Right=rose
  const { contribution, message } = alice.contribute("rose", { x: 0.5, y: 0.6 }, Date.now(), "tulip");

  assert(contribution.flower === "rose", "Primary contribution flower is rose");
  assert(contribution.secondaryFlower === "tulip", "Secondary contribution flower is tulip");
  assert(alice.getState().primaryFlower === "rose", "Alice state primary flower is rose");
  assert(alice.getState().secondaryFlower === "tulip", "Alice state secondary flower is tulip");
  assert(alice.getState().isHolding === true, "Alice state isHolding is true on contribution");

  // Bob ingests Alice's contribution
  const res = bob.processIncomingMessage(message);
  assert(res.stateChanged === true, "Bob ingested Alice's dual-flower contribution");
  assert(bob.getState().primaryFlower === "rose", "Bob state primary flower matches Alice");
  assert(bob.getState().secondaryFlower === "tulip", "Bob state secondary flower matches Alice");
  assert(bob.getState().isHolding === true, "Bob recognizes holder is actively holding");

  // Alice separates hands -> holding becomes false
  const releaseMsg = alice.setHolderHolding(false);
  assert(releaseMsg !== null, "Alice generated holding release message");
  assert(releaseMsg?.isHolding === false, "Release message has isHolding == false");
  assert(alice.getState().isHolding === false, "Alice state updated isHolding == false");

  // Bob receives release message
  if (releaseMsg) {
    const bobRes = bob.processIncomingMessage(releaseMsg);
    assert(bobRes.stateChanged === true, "Bob processed Alice's release message");
    assert(bob.getState().isHolding === false, "Bob recognizes Alice is no longer holding bouquet");
  }

  // Alice rejoins holding
  const resumeMsg = alice.setHolderHolding(true);
  assert(resumeMsg?.isHolding === true, "Resume message has isHolding == true");
  assert(alice.getState().isHolding === true, "Alice isHolding resumed to true");

  // Remote disconnect handling
  const cleared = bob.handleRemoteDisconnect("alice");
  assert(cleared === true, "Bob cleared remote bouquet on Alice disconnect");
  assert(bob.getState().isHolding === false, "Bob state isHolding is false after disconnect");
  assert(bob.getState().holderAnchor === null, "Bob state holderAnchor cleared after disconnect");
}

// ============================================================================
// Final Results
// ============================================================================
console.log(`\n======================================================`);
console.log(`Shared Bouquet Sync Test Results: ${testsPassed} passed, ${testsFailed} failed`);
console.log(`======================================================\n`);

if (testsFailed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
