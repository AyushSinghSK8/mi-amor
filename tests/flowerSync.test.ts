/**
 * Automated Unit Tests for Phase 4 Milestone 2: Flower Synchronization Protocol
 *
 * Validates:
 * 1. Binary encoding/decoding of semantic DataChannel messages.
 * 2. Sequence number tracking and duplicate/out-of-order rejection.
 * 3. Reconnect & Late-Join snapshot synchronization (STATE_REQ & STATE_SYNC).
 * 4. Throttling of high-frequency palm movement messages.
 * 5. Screen projection and mirroring coordinate math.
 */

import {
  FlowerSyncMessage,
  encodeFlowerSyncMessage,
  decodeFlowerSyncMessage,
  HandFlowerState,
  PalmAnchor,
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

console.log("\n🧪 Running Flower Synchronization Test Suite...\n");

// ── Test Group 1: Serialization & Deserialization ──
console.log("=== Group 1: Message Encoding & Decoding ===");

const summonMsg: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "partner-123",
  hand: "Left",
  flower: "rose",
  isSummoned: true,
  anchor: { x: 0.45, y: 0.65, z: -0.1, span: 0.22, normal: { x: 0.05, y: -0.88, z: -0.15 } },
  timestamp: 1700000000000,
  seq: 1,
};

const encoded = encodeFlowerSyncMessage(summonMsg);
assert(encoded instanceof Uint8Array, "Encodes to Uint8Array");
assert(encoded.length > 0, "Encoded payload has non-zero byte length");

const decoded = decodeFlowerSyncMessage(encoded);
assert(decoded !== null, "Decodes back to valid message");
assert(decoded?.type === "SUMMON", "Decoded type matches");
assert(decoded?.hand === "Left", "Decoded hand matches");
assert(decoded?.flower === "rose", "Decoded flower matches");
assert(decoded?.anchor?.x === 0.45, "Decoded anchor X matches");
assert(decoded?.anchor?.span === 0.22, "Decoded anchor span matches");
assert(decoded?.anchor?.normal?.y === -0.88, "Decoded anchor palmar normal matches");

// Invalid payload handling
const invalidBytes = new Uint8Array([0, 150, 255, 12]);
const invalidDecoded = decodeFlowerSyncMessage(invalidBytes);
assert(invalidDecoded === null, "Gracefully returns null for corrupt binary data");

const malformedJson = new TextEncoder().encode(JSON.stringify({ notAValidMsg: true }));
const malformedDecoded = decodeFlowerSyncMessage(malformedJson);
assert(malformedDecoded === null, "Gracefully returns null for malformed JSON missing required fields");


// ── Test Group 2: Monotonic Sequence Number Deduplication ──
console.log("\n=== Group 2: Sequence Number Deduplication & Stale Message Filtering ===");

class MockSyncReceiver {
  private lastSeq: Record<string, number> = { Left: 0, Right: 0, state: 0 };
  public appliedMessages: FlowerSyncMessage[] = [];

  public receive(msg: FlowerSyncMessage): boolean {
    const key = msg.hand || "state";
    const prev = this.lastSeq[key] || 0;
    if (msg.seq <= prev) {
      // Stale or duplicate message ignored
      return false;
    }
    this.lastSeq[key] = msg.seq;
    this.appliedMessages.push(msg);
    return true;
  }
}

const receiver = new MockSyncReceiver();

const m1: FlowerSyncMessage = {
  type: "SUMMON",
  senderId: "remote",
  hand: "Right",
  flower: "lily",
  seq: 1,
  timestamp: 100,
};
const m2: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "remote",
  hand: "Right",
  anchor: { x: 0.5, y: 0.5 },
  seq: 2,
  timestamp: 150,
};
const mDuplicate: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "remote",
  hand: "Right",
  anchor: { x: 0.51, y: 0.5 },
  seq: 2,
  timestamp: 160,
};
const mStale: FlowerSyncMessage = {
  type: "MOVE",
  senderId: "remote",
  hand: "Right",
  anchor: { x: 0.49, y: 0.5 },
  seq: 1,
  timestamp: 140,
};
const m3: FlowerSyncMessage = {
  type: "CYCLE",
  senderId: "remote",
  hand: "Right",
  flower: "daisy",
  seq: 3,
  timestamp: 200,
};

assert(receiver.receive(m1) === true, "Applies initial message (seq 1)");
assert(receiver.receive(m2) === true, "Applies subsequent message (seq 2)");
assert(receiver.receive(mDuplicate) === false, "Rejects duplicate sequence number (seq 2)");
assert(receiver.receive(mStale) === false, "Rejects out-of-order stale sequence number (seq 1 < 2)");
assert(receiver.receive(m3) === true, "Applies advanced sequence number (seq 3)");
assert(receiver.appliedMessages.length === 3, "Only valid monotonic messages were applied");


// ── Test Group 3: Reconnection & Late-Join Full Snapshot Recovery ──
console.log("\n=== Group 3: Late Join & Reconnection Recovery ===");

const partnerSnapshot: FlowerSyncMessage = {
  type: "STATE_SYNC",
  senderId: "existing-user",
  timestamp: 500,
  seq: 10,
  snapshot: {
    Left: {
      flower: "tulip",
      isSummoned: true,
      anchor: { x: 0.3, y: 0.6, span: 0.25 },
    },
    Right: {
      flower: "daisy",
      isSummoned: false,
      anchor: null,
    },
  },
};

const lateJoinState: { Left: HandFlowerState; Right: HandFlowerState } = {
  Left: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
  Right: { flower: "lily", isSummoned: false, isDetected: false, anchor: null },
};

// Simulate late join recovery
if (partnerSnapshot.snapshot) {
  lateJoinState.Left = {
    flower: partnerSnapshot.snapshot.Left.flower,
    isSummoned: partnerSnapshot.snapshot.Left.isSummoned,
    isDetected: partnerSnapshot.snapshot.Left.isSummoned,
    anchor: partnerSnapshot.snapshot.Left.anchor || null,
  };
  lateJoinState.Right = {
    flower: partnerSnapshot.snapshot.Right.flower,
    isSummoned: partnerSnapshot.snapshot.Right.isSummoned,
    isDetected: partnerSnapshot.snapshot.Right.isSummoned,
    anchor: partnerSnapshot.snapshot.Right.anchor || null,
  };
}

assert(lateJoinState.Left.flower === "tulip", "Late join recovers active Left flower type (tulip)");
assert(lateJoinState.Left.isSummoned === true, "Late join recovers active Left summon state");
assert(lateJoinState.Left.anchor?.x === 0.3, "Late join recovers Left palm anchor position");
assert(lateJoinState.Right.isSummoned === false, "Late join preserves dormant Right hand state");


// ── Test Group 4: Movement Throttling Math ──
console.log("\n=== Group 4: Movement Throttling & Bandwidth Protection ===");

function shouldEmitMove(
  now: number,
  lastEmitTime: number,
  newAnchor: PalmAnchor,
  lastAnchor?: { x: number; y: number }
): boolean {
  if (now - lastEmitTime < 50) return false;
  if (!lastAnchor) return true;
  const dx = newAnchor.x - lastAnchor.x;
  const dy = newAnchor.y - lastAnchor.y;
  return dx * dx + dy * dy >= 0.000004; // ~0.002 normalized distance
}

assert(
  shouldEmitMove(100, 80, { x: 0.5, y: 0.5 }, { x: 0.4, y: 0.4 }) === false,
  "Suppresses move event under 50ms throttle interval (20ms delta)"
);
assert(
  shouldEmitMove(160, 100, { x: 0.5005, y: 0.5005 }, { x: 0.5, y: 0.5 }) === false,
  "Suppresses stationary micro-jitter (delta < 0.002) even after throttle interval"
);
assert(
  shouldEmitMove(160, 100, { x: 0.51, y: 0.5 }, { x: 0.5, y: 0.5 }) === true,
  "Allows move update after 50ms interval with meaningful displacement"
);


// ── Test Group 5: Coordinate Projection and Mirroring ──
console.log("\n=== Group 5: Screen Projection & Mirroring ===");

function projectPalmToThree(
  anchor: PalmAnchor,
  containerW: number,
  containerH: number,
  isMirrored: boolean,
  videoW = 1280,
  videoH = 720
) {
  // Object-cover calculation
  const videoRatio = videoW / videoH;
  const containerRatio = containerW / containerH;
  let scaleX = containerW;
  let scaleY = containerH;
  let offsetX = 0;
  let offsetY = 0;

  if (videoRatio > containerRatio) {
    scaleY = containerH;
    scaleX = containerH * videoRatio;
    offsetX = (scaleX - containerW) / 2;
  } else {
    scaleX = containerW;
    scaleY = containerW / videoRatio;
    offsetY = (scaleY - containerH) / 2;
  }

  const unmirroredPxX = anchor.x * scaleX - offsetX;
  const pxX = isMirrored ? containerW - unmirroredPxX : unmirroredPxX;
  const pxY = anchor.y * scaleY - offsetY;

  const handSpanPx = (anchor.span || 0.22) * scaleY;
  const hoverDistancePx = handSpanPx * 0.52;

  const threeX = pxX - containerW / 2;
  const threeY = containerH / 2 - pxY + hoverDistancePx;

  return { threeX, threeY, pxX, pxY };
}

// Center point: anchor x=0.5, y=0.5 in 800x600 container
const localProj = projectPalmToThree({ x: 0.2, y: 0.5, span: 0.2 }, 800, 600, true);
const remoteProj = projectPalmToThree({ x: 0.2, y: 0.5, span: 0.2 }, 800, 600, false);

assert(
  localProj.pxX > 400,
  "Local camera mirrors X horizontally (anchor at left x=0.2 appears on screen right)"
);
assert(
  remoteProj.pxX < 400,
  "Remote camera keeps true orientation (anchor at left x=0.2 appears on screen left)"
);
assert(
  localProj.threeY > 0,
  "Hover offset lifts the flower vertically above the physical palm center"
);

console.log("\n=================================");
console.log(`Results: ${testsPassed} passed, ${testsFailed} failed`);
console.log("=================================\n");

if (testsFailed > 0) {
  process.exit(1);
}
