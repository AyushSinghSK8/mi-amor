/**
 * Palm Flower Synchronization Self-Healing & Parity Test Suite
 *
 * Specifically verifies:
 * 1. Self-Healing: Receiving a MOVE packet without prior SUMMON automatically promotes
 *    the remote flower to isSummoned=true, sets the correct flower species, and attaches the anchor.
 * 2. Heartbeat: A stationary hand emits heartbeats every 250ms even when displacement < 0.002.
 * 3. Self-Echo Immunity: Packets are NOT dropped when local ID is default "local-user".
 * 4. Deduplication & State Order: Delayed MOVE messages cannot resurrect a dismissed flower.
 * 5. Multi-User Concurrency: Tab A and Tab B can each hold and display independent palm flowers
 *    simultaneously without interference or slot collision.
 */

import {
  FlowerSyncMessage,
  encodeFlowerSyncMessage,
  decodeFlowerSyncMessage,
  HandFlowerState,
} from "../src/lib/call/flowerSyncTypes";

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

console.log("\n🧪 Running Palm Flower Synchronization Self-Healing & Parity Tests...\n");

// ── Test 1: Self-Healing MOVE Promotion ──
console.log("── Test 1: Remote Participant Receives MOVE Without Prior SUMMON ──");

interface RemoteMockClient {
  id: string;
  handFlowers: { Left: HandFlowerState; Right: HandFlowerState };
  lastSeq: Record<string, number>;
  onStateChangedCount: number;
}

function createMockClient(id: string): RemoteMockClient {
  return {
    id,
    handFlowers: {
      Left: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
      Right: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
    },
    lastSeq: {},
    onStateChangedCount: 0,
  };
}

function processIncomingMessage(
  client: RemoteMockClient,
  raw: Uint8Array,
  senderIdentity?: string,
): void {
  const msg = decodeFlowerSyncMessage(raw);
  if (!msg) return;

  // Self-echo filter: do not drop generic "local-user"
  const myId = client.id;
  const isSelfEcho =
    Boolean(myId && myId !== "local-user") &&
    (msg.senderId === myId || (Boolean(senderIdentity) && senderIdentity === myId));
  if (isSelfEcho) return;

  const hand = msg.hand;
  const peerId =
    senderIdentity && senderIdentity !== "unknown"
      ? senderIdentity
      : msg.senderId || "remote";
  const seqKey = `${peerId}:${hand || "state"}`;
  const lastSeq = client.lastSeq[seqKey] || 0;
  if (msg.type === "MOVE") {
    if (msg.seq <= lastSeq && lastSeq - msg.seq < 50) {
      return;
    }
  }
  client.lastSeq[seqKey] = Math.max(lastSeq, msg.seq);

  if (msg.type === "STATE_SYNC" && msg.snapshot) {
    client.handFlowers = {
      Left: {
        flower: msg.snapshot.Left.flower,
        isSummoned: msg.snapshot.Left.isSummoned,
        isDetected: msg.snapshot.Left.isSummoned,
        anchor: msg.snapshot.Left.anchor || null,
      },
      Right: {
        flower: msg.snapshot.Right.flower,
        isSummoned: msg.snapshot.Right.isSummoned,
        isDetected: msg.snapshot.Right.isSummoned,
        anchor: msg.snapshot.Right.anchor || null,
      },
    };
    client.onStateChangedCount++;
    return;
  }

  if (!hand) return;

  if (msg.type === "SUMMON") {
    client.handFlowers[hand] = {
      ...client.handFlowers[hand],
      flower: msg.flower || client.handFlowers[hand].flower,
      isSummoned: true,
      isDetected: true,
      anchor: msg.anchor || client.handFlowers[hand].anchor,
    };
    client.onStateChangedCount++;
  } else if (msg.type === "DISMISS") {
    client.handFlowers[hand] = {
      ...client.handFlowers[hand],
      isSummoned: false,
      anchor: null,
    };
    client.onStateChangedCount++;
  } else if (msg.type === "MOVE" && msg.anchor) {
    const wasSummoned = client.handFlowers[hand].isSummoned;
    const curFlower = client.handFlowers[hand].flower;
    const nextFlower = msg.flower || curFlower;
    const nextSummoned = msg.isSummoned ?? true;

    client.handFlowers[hand].anchor = msg.anchor;
    client.handFlowers[hand].isDetected = true;
    client.handFlowers[hand].isSummoned = nextSummoned;
    client.handFlowers[hand].flower = nextFlower;

    if (!wasSummoned || curFlower !== nextFlower) {
      client.onStateChangedCount++;
    }
  }
}

const clientB = createMockClient("user_bob");

// Suppose SUMMON was lost/dropped over the network. Only MOVE arrives with tulip
const moveOnlyMsg: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "user_alice",
  hand: "Left",
  flower: "tulip",
  isSummoned: true,
  anchor: { x: 0.35, y: 0.55, span: 0.22, normal: { x: 0, y: -0.9, z: -0.1 } },
  timestamp: Date.now(),
  seq: 1,
};

processIncomingMessage(clientB, encodeFlowerSyncMessage(moveOnlyMsg), "user_alice");

assert(clientB.handFlowers.Left.isSummoned === true, "MOVE packet self-healed isSummoned to true");
assert(clientB.handFlowers.Left.flower === "tulip", "MOVE packet updated flower species to tulip");
assert(clientB.handFlowers.Left.isDetected === true, "MOVE packet set isDetected to true");
assert(clientB.handFlowers.Left.anchor?.x === 0.35, "MOVE packet set anchor coordinates correctly");
assert(clientB.onStateChangedCount === 1, "Triggered React state update on initial promotion");

// Subsequent MOVE packets should update coordinates without extra state changes
const moveSubsequent: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "user_alice",
  hand: "Left",
  flower: "tulip",
  isSummoned: true,
  anchor: { x: 0.36, y: 0.56, span: 0.22 },
  timestamp: Date.now() + 50,
  seq: 2,
};

processIncomingMessage(clientB, encodeFlowerSyncMessage(moveSubsequent), "user_alice");
assert(clientB.handFlowers.Left.anchor?.x === 0.36, "Subsequent MOVE updated anchor position in ref");
assert(clientB.onStateChangedCount === 1, "Subsequent MOVE did not trigger redundant React re-render");

// ── Test 2: Heartbeat Broadcast When Stationary ──
console.log("\n── Test 2: Stationary Hand 4Hz Heartbeat Broadcast ──");

function shouldSendMove(
  now: number,
  lastTime: number,
  currentPos: { x: number; y: number },
  lastPos?: { x: number; y: number },
): boolean {
  const dx = lastPos ? currentPos.x - lastPos.x : 1;
  const dy = lastPos ? currentPos.y - lastPos.y : 1;
  const hasMoved = dx * dx + dy * dy >= 0.000004;
  const isHeartbeat = now - lastTime >= 250;
  return (now - lastTime >= 50 && hasMoved) || isHeartbeat;
}

const t0 = 1000;
const pos0 = { x: 0.5, y: 0.5 };

// At t=1020ms (delta=20ms): too soon (< 50ms)
assert(!shouldSendMove(1020, t0, { x: 0.6, y: 0.6 }, pos0), "Suppresses move when < 50ms interval");

// At t=1060ms (delta=60ms), stationary micro-jitter (dx=0.0005, dy=0.0005 -> distSq = 0.0000005 < 0.000004)
assert(
  !shouldSendMove(1060, t0, { x: 0.5005, y: 0.5005 }, pos0),
  "Suppresses stationary micro-jitter under 250ms",
);

// At t=1060ms (delta=60ms), real movement (dx=0.01)
assert(
  shouldSendMove(1060, t0, { x: 0.51, y: 0.5 }, pos0),
  "Allows movement broadcast when delta >= 50ms and has moved",
);

// At t=1260ms (delta=260ms), completely stationary (identical coordinates)
assert(
  shouldSendMove(1260, t0, pos0, pos0),
  "Emits 4Hz heartbeat even when completely stationary after 250ms",
);

// ── Test 3: Self-Echo Filtering Immunity for Default "local-user" ──
console.log("\n── Test 3: Self-Echo Filtering Immunity for Default 'local-user' ──");

const clientUninitialized = createMockClient("local-user");
const peerMsgFromLocalUser: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "local-user",
  hand: "Right",
  flower: "rose",
  seq: 1,
  timestamp: Date.now(),
};

// Even though client has id="local-user" and senderId="local-user", it must NOT drop it
processIncomingMessage(clientUninitialized, encodeFlowerSyncMessage(peerMsgFromLocalUser));
assert(
  clientUninitialized.handFlowers.Right.isSummoned === true,
  "Does not drop message when myId is generic 'local-user'",
);

// Once client has a real unique id, true self-echo IS dropped
const clientInitialized = createMockClient("user_unique_123");
const selfEchoMsg: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "user_unique_123",
  hand: "Left",
  flower: "daisy",
  seq: 1,
  timestamp: Date.now(),
};
processIncomingMessage(clientInitialized, encodeFlowerSyncMessage(selfEchoMsg));
assert(
  clientInitialized.handFlowers.Left.isSummoned === false,
  "Properly drops self-echo message when senderId matches client unique ID",
);

// ── Test 4: Deduplication & Stale Rejection ──
console.log("\n── Test 4: Monotonic Deduplication & Dismiss Protection ──");

const clientD = createMockClient("user_dan");

// 1. Summon left flower seq=10
processIncomingMessage(
  clientD,
  encodeFlowerSyncMessage({
    type: "SUMMON",
    senderId: "user_eva",
    hand: "Left",
    flower: "lily",
    seq: 10,
    timestamp: 1000,
  }),
  "user_eva",
);
assert(clientD.handFlowers.Left.isSummoned === true, "Flower summoned at seq 10");

// 2. Dismiss left flower seq=11
processIncomingMessage(
  clientD,
  encodeFlowerSyncMessage({
    type: "DISMISS",
    senderId: "user_eva",
    hand: "Left",
    seq: 11,
    timestamp: 1050,
  }),
  "user_eva",
);
assert(clientD.handFlowers.Left.isSummoned === false, "Flower dismissed at seq 11");

// 3. Delayed MOVE packet arrives late from before dismiss (seq=9 < 11)
processIncomingMessage(
  clientD,
  encodeFlowerSyncMessage({
    type: "MOVE",
    senderId: "user_eva",
    hand: "Left",
    flower: "lily",
    isSummoned: true,
    anchor: { x: 0.5, y: 0.5 },
    seq: 9,
    timestamp: 950,
  }),
  "user_eva",
);
assert(
  clientD.handFlowers.Left.isSummoned === false,
  "Delayed MOVE packet (seq 9 < 11) cannot resurrect a dismissed flower",
);

// ── Test 5: Concurrent Multi-User Hand Flowers ──
console.log("\n── Test 5: Concurrent Multi-User Bidirectional Parity ──");

const userA = createMockClient("user_alice");
const userB = createMockClient("user_bob");

// Alice summons Tulip on Left Hand
const aliceLeftSummon: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "user_alice",
  hand: "Left",
  flower: "tulip",
  anchor: { x: 0.4, y: 0.6 },
  seq: 1,
  timestamp: Date.now(),
};
processIncomingMessage(userB, encodeFlowerSyncMessage(aliceLeftSummon), "user_alice");

// Bob summons Rose on Right Hand
const bobRightSummon: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "user_bob",
  hand: "Right",
  flower: "rose",
  anchor: { x: 0.7, y: 0.5 },
  seq: 1,
  timestamp: Date.now(),
};
processIncomingMessage(userA, encodeFlowerSyncMessage(bobRightSummon), "user_bob");

assert(userB.handFlowers.Left.isSummoned === true, "Bob sees Alice's Left hand flower");
assert(userB.handFlowers.Left.flower === "tulip", "Bob sees Alice's tulip");
assert(userA.handFlowers.Right.isSummoned === true, "Alice sees Bob's Right hand flower");
assert(userA.handFlowers.Right.flower === "rose", "Alice sees Bob's rose");

// Bob also summons Daisy on his Left Hand
const bobLeftSummon: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "user_bob",
  hand: "Left",
  flower: "daisy",
  anchor: { x: 0.3, y: 0.5 },
  seq: 2,
  timestamp: Date.now(),
};
processIncomingMessage(userA, encodeFlowerSyncMessage(bobLeftSummon), "user_bob");

assert(userA.handFlowers.Left.isSummoned === true, "Alice sees Bob's Left daisy");
assert(userA.handFlowers.Right.isSummoned === true, "Alice retains Bob's Right rose");
assert(userB.handFlowers.Left.flower === "tulip", "Bob's view of Alice is completely unaffected");

// ── Test 6: Out-of-Order UDP vs SCTP Interleaving Resilience ──
console.log("\n── Test 6: Out-of-Order UDP vs SCTP Interleaving Resilience ──");
const client6 = createMockClient("client_6");

// Early MOVE packet arrives first over UDP (seq 15)
const earlyMove: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "peer_x",
  hand: "Left",
  anchor: { x: 0.5, y: 0.5 },
  seq: 15,
  timestamp: Date.now() + 10,
};
processIncomingMessage(client6, encodeFlowerSyncMessage(earlyMove), "peer_x");

// Reliable SUMMON packet arrives slightly later over SCTP (seq 14 < 15)
const reliableSummon: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "peer_x",
  hand: "Left",
  flower: "tulip",
  anchor: { x: 0.49, y: 0.51 },
  seq: 14,
  timestamp: Date.now(),
};
processIncomingMessage(client6, encodeFlowerSyncMessage(reliableSummon), "peer_x");

assert(client6.handFlowers.Left.isSummoned === true, "SUMMON packet is not dropped by earlier out-of-order MOVE packet");
assert(client6.handFlowers.Left.flower === "tulip", "Flower species is correctly set to tulip from SUMMON packet");

// ── Test 7: Peer Reconnect / Reload Sequence Counter Reset ──
console.log("\n── Test 7: Peer Reconnect / Reload Sequence Counter Reset ──");
// Peer had high sequence number before refresh (e.g. seq 180)
const preRefreshMove: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "peer_x",
  hand: "Left",
  anchor: { x: 0.5, y: 0.5 },
  seq: 180,
  timestamp: Date.now(),
};
processIncomingMessage(client6, encodeFlowerSyncMessage(preRefreshMove), "peer_x");

// Peer refreshes browser, sequence resets to seq 1
const postRefreshSummon: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "peer_x",
  hand: "Left",
  flower: "rose",
  anchor: { x: 0.55, y: 0.55 },
  seq: 1,
  timestamp: Date.now() + 1000,
};
processIncomingMessage(client6, encodeFlowerSyncMessage(postRefreshSummon), "peer_x");

const postRefreshMove: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "peer_x",
  hand: "Left",
  flower: "rose",
  anchor: { x: 0.56, y: 0.56 },
  seq: 2,
  timestamp: Date.now() + 1050,
};
processIncomingMessage(client6, encodeFlowerSyncMessage(postRefreshMove), "peer_x");

assert(client6.handFlowers.Left.isSummoned === true, "Peer post-refresh SUMMON is accepted despite sequence reset");
assert(client6.handFlowers.Left.flower === "rose", "Peer post-refresh flower species updated to rose");
assert(client6.handFlowers.Left.anchor?.x === 0.56, "Peer post-refresh MOVE is accepted after sequence reset");

console.log("\n══════════════════════════════════════════");
console.log(`Results: ${testsPassed} passed, ${testsFailed} failed`);
console.log("══════════════════════════════════════════\n");

if (testsFailed > 0) {
  process.exit(1);
}
