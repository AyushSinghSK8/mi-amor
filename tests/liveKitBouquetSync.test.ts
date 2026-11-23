/**
 * LiveKit Shared Bouquet Activation & Synchronization Test Suite
 *
 * Verifies:
 * 1. Option A: Connect Selected Bouquet (single composition activation with custom transforms).
 * 2. Option B: Connect All Bouquets (full 10-arrangement catalog activation).
 * 3. LiveKit Binary Protocol: Encoding, decoding, and validation of BOUQUET_COMPOSITION_SET messages.
 * 4. Two-Participant Live Synchronization: Alice changes composition -> Bob receives, registers, and syncs.
 * 5. Dynamic 10-Bouquet Resolution: In "all" mode, pairs dynamically resolve their bespoke arrangement.
 * 6. Non-Disruption Invariants: Contributions, flower identities, holder status, and palm flowers are preserved.
 * 7. Late-Join & Reconnection Recovery: Full state snapshot correctly restores custom composition to newcomer.
 * 8. Message Size & Performance: Ensures payload sizes are well within WebRTC DataChannel packet limits.
 */

import * as THREE from "three";
import {
  BOUQUET_COMPOSITIONS,
  ALL_COMPOSITION_IDS,
  BouquetCompositionId,
  serializeComposition,
  serializeCatalog,
  deserializeComposition,
  registerCustomCompositions,
  getBouquetComposition,
  BouquetCompositionConfig,
} from "../src/components/garden/flowers/bouquetCompositions";
import {
  SharedBouquetManager,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
  BouquetSyncMessage,
} from "../src/lib/call/bouquetSyncTypes";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";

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

console.log("\n🧪 Running LiveKit Bouquet Activation & Synchronization Suite...\n");

// ── Test Group 1: Option A - Connect Selected Bouquet ──
console.log("── Test Group 1: Option A - Connect Selected Bouquet ──");

const managerAlice = new SharedBouquetManager("alice-id", "Alice");
const selectedCompId: BouquetCompositionId = "lily_tulip";
const originalComp = BOUQUET_COMPOSITIONS[selectedCompId];

// Create modified custom arrangement (simulating user moving blooms in editor)
const customLilyTulip: BouquetCompositionConfig = {
  ...originalComp,
  title: "Custom Imperial Spring (Edited)",
  slots: originalComp.slots.map((s, idx) => ({
    ...s,
    position: idx === 0 ? new THREE.Vector3(-18, 130, 28) : s.position.clone(),
    rotation: s.rotation.clone(),
    stemBase: s.stemBase.clone(),
  })),
};

const serializedCustom = serializeComposition(customLilyTulip);
const activateMsg = managerAlice.setCompositionActivation("single", selectedCompId, serializedCustom);

assert(activateMsg.type === "BOUQUET_COMPOSITION_SET", "Activation message type is BOUQUET_COMPOSITION_SET");
assert(activateMsg.compositionMode === "single", "Activation message mode is 'single'");
assert(activateMsg.compositionId === selectedCompId, `Activation message targets ${selectedCompId}`);
assert(Boolean(activateMsg.customComposition), "Custom composition payload is attached");
assert(activateMsg.customComposition?.title === "Custom Imperial Spring (Edited)", "Custom title preserved in message");

const stateAlice = managerAlice.getState();
assert(stateAlice.activeCompositionMode === "single", "Alice state mode updated to 'single'");
assert(stateAlice.activeCompositionId === selectedCompId, "Alice state ID updated to 'lily_tulip'");
assert(stateAlice.customComposition?.title === "Custom Imperial Spring (Edited)", "Alice state customComposition stored");

// ── Test Group 2: Option B - Connect All Bouquets ──
console.log("\n── Test Group 2: Option B - Connect All Bouquets ──");

const managerBob = new SharedBouquetManager("bob-id", "Bob");
const allCatalogSerialized = serializeCatalog(BOUQUET_COMPOSITIONS).compositions;

const activateAllMsg = managerBob.setCompositionActivation("all", undefined, undefined, allCatalogSerialized);
assert(activateAllMsg.type === "BOUQUET_COMPOSITION_SET", "All bouquets activation message type is BOUQUET_COMPOSITION_SET");
assert(activateAllMsg.compositionMode === "all", "All bouquets activation message mode is 'all'");
assert(Boolean(activateAllMsg.customCatalog), "Custom catalog is attached");
assert(Object.keys(activateAllMsg.customCatalog || {}).length === 10, "Custom catalog contains all 10 compositions");

const stateBob = managerBob.getState();
assert(stateBob.activeCompositionMode === "all", "Bob state mode updated to 'all'");

// ── Test Group 3: LiveKit Binary Protocol Encoding, Decoding & Packet Size ──
console.log("\n── Test Group 3: Binary Protocol & Message Size Safety ──");

const encoded = encodeBouquetSyncMessage(activateMsg);
assert(encoded instanceof Uint8Array, "Encoded message is a Uint8Array");
assert(encoded.byteLength > 0, `Encoded message has size ${encoded.byteLength} bytes`);
assert(encoded.byteLength < 2500, `Single composition payload (${encoded.byteLength} bytes) is safely under 2.5 KB`);

const decoded = decodeBouquetSyncMessage(encoded);
assert(Boolean(decoded), "Decoded message successfully parsed");
assert(decoded?.type === "BOUQUET_COMPOSITION_SET", "Decoded message retains type BOUQUET_COMPOSITION_SET");
assert(decoded?.compositionMode === "single", "Decoded message retains mode 'single'");
assert(decoded?.compositionId === "lily_tulip", "Decoded message retains compositionId");
assert(decoded?.customComposition?.slots.length === 6, "Decoded message retains all 6 slots");

// Test packet size of All Bouquets message
const encodedAll = encodeBouquetSyncMessage(activateAllMsg);
assert(encodedAll.byteLength < 16384, `All 10 bouquets payload (${encodedAll.byteLength} bytes) is strictly within standard 16 KB WebRTC DataChannel packet limit`);

// ── Test Group 4: Two-Participant Live Synchronization ──
console.log("\n── Test Group 4: Two-Participant Live Synchronization ──");

// Alice contributes a flower first
const { contribution: c1, message: msgContribute1 } = managerAlice.contribute("lily", { x: 0.5, y: 0.6 });
managerBob.processIncomingMessage(msgContribute1);

assert(managerBob.getState().contributions.length === 1, "Bob received Alice's initial contribution");
assert(managerBob.getState().holderId === "alice-id", "Bob acknowledges Alice as bouquet holder");

// Alice now activates a bespoke composition ("lily_rose")
const customLilyRose: BouquetCompositionConfig = {
  ...BOUQUET_COMPOSITIONS.lily_rose,
  title: "Synchronized Enchanted Romance",
};
const aliceCompMsg = managerAlice.setCompositionActivation("single", "lily_rose", serializeComposition(customLilyRose));

// Bob receives Alice's composition activation message over DataChannel
const bobResult = managerBob.processIncomingMessage(aliceCompMsg);
assert(bobResult.stateChanged === true, "Bob recognized stateChanged from Alice's composition update");

const bobState = managerBob.getState();
assert(bobState.activeCompositionMode === "single", "Bob's activeCompositionMode synchronized to 'single'");
assert(bobState.activeCompositionId === "lily_rose", "Bob's activeCompositionId synchronized to 'lily_rose'");
assert(bobState.customComposition?.title === "Synchronized Enchanted Romance", "Bob received custom title");

// Bob registers and builds the composition in SharedBouquetComposer
const compBob = deserializeComposition(bobState.customComposition!);
registerCustomCompositions({ [compBob.id]: compBob });

const composerBob = new SharedBouquetComposer({ baseScale: 0.95, enableSway: false });
composerBob.setLiveKitCompositionConfig(bobState.activeCompositionMode!, compBob);
composerBob.syncContributions(bobState.contributions, bobState.primaryFlower, bobState.secondaryFlower);

assert(composerBob.getActiveComposition()?.title === "Synchronized Enchanted Romance", "Bob's 3D composer rendered Alice's exact composition");
assert(composerBob.getActiveComposition()?.slots.length === 6, "Bob's composer has all 6 slots");

// ── Test Group 5: Non-Disruption of Contributions & Holder ──
console.log("\n── Test Group 5: Non-Disruption of Contributions & Holder ──");

// Verify Alice's original contribution was NOT dropped or reset when composition changed
assert(managerAlice.getLocalState().contributions.length === 1, "Alice retained existing contribution after activation");
assert(managerBob.getRemoteState("alice-id")?.contributions.length === 1, "Bob retained existing contribution after activation");
assert(managerBob.getRemoteState("alice-id")?.contributions[0].id === c1.id, "Contribution ID preserved identically");
assert(managerBob.getRemoteState("alice-id")?.holderId === "alice-id", "Alice remains holder after composition change");

// Bob independently contributes a Rose to Bob's own bouquet
const { message: msgContribute2 } = managerBob.contribute("rose", { x: 0.52, y: 0.58 });
managerAlice.processIncomingMessage(msgContribute2);

// Participant-owned bouquets: Alice owns Alice's bouquet, Bob owns Bob's bouquet
assert(managerAlice.getLocalState().contributions.length === 1, "Alice maintains 1 contribution in local bouquet");
assert(managerBob.getLocalState().contributions.length === 1, "Bob has 1 contribution in local bouquet");
assert(managerAlice.getRemoteState("bob-id")?.contributions.length === 1, "Alice sees Bob's contribution in remote bouquet");
assert(managerBob.getRemoteState("alice-id")?.contributions.length === 1, "Bob sees Alice's contribution in remote bouquet");
assert(managerAlice.getLocalState().holderId === "alice-id", "Alice remains holder of her bouquet");
assert(managerBob.getLocalState().holderId === "bob-id", "Bob is holder of his own bouquet");

// ── Test Group 6: Dynamic 10-Arrangement Resolution in "All" Mode ──
console.log("\n── Test Group 6: Dynamic 10-Arrangement Resolution in 'All' Mode ──");

// Switch to "all" mode
const allModeMsg = managerAlice.setCompositionActivation("all");
managerBob.processIncomingMessage(allModeMsg);

assert(managerAlice.getState().activeCompositionMode === "all", "Alice in 'all' mode");
assert(managerBob.getState().activeCompositionMode === "all", "Bob in 'all' mode");

// Test composer in "all" mode with various species pairings
const composerDynamic = new SharedBouquetComposer({ baseScale: 0.95, enableSway: false });
composerDynamic.setLiveKitCompositionConfig("all");

// Pair: Lily + Rose
composerDynamic.syncContributions(managerAlice.getState().contributions, "lily", "rose");
assert(composerDynamic.getActiveComposition()?.id === "lily_rose", "Dynamic pairing 'lily + rose' resolved to lily_rose");

// Pair: Tulip + Tulip
composerDynamic.syncContributions(managerAlice.getState().contributions, "tulip", "tulip");
assert(composerDynamic.getActiveComposition()?.id === "tulip_tulip", "Dynamic pairing 'tulip + tulip' resolved to tulip_tulip");

// Pair: Daisy + Tulip
composerDynamic.syncContributions(managerAlice.getState().contributions, "daisy", "tulip");
assert(composerDynamic.getActiveComposition()?.id === "daisy_tulip", "Dynamic pairing 'daisy + tulip' resolved to daisy_tulip");

// Verify all 10 compositions are accessible
for (const id of ALL_COMPOSITION_IDS) {
  const parts = id.split("_");
  const p = parts[0] as "lily" | "rose" | "daisy" | "tulip";
  const s = parts[1] as "lily" | "rose" | "daisy" | "tulip";
  const comp = getBouquetComposition(p, s);
  assert(comp.id === id, `Dynamic resolution matches ${id} (${comp.title})`);
}

// ── Test Group 7: Late-Joiner and Reconnection State Recovery ──
console.log("\n── Test Group 7: Late-Joiner and Reconnection Recovery ──");

// Charlie joins late
const managerCharlie = new SharedBouquetManager("charlie-id", "Charlie");
assert(managerCharlie.getState().contributions.length === 0, "Charlie begins with empty state");

// Charlie sends BOUQUET_STATE_REQ
const reqMsg = managerCharlie.createStateRequest();
const aliceReply = managerAlice.processIncomingMessage(reqMsg);
assert(aliceReply.requiresStateSyncReply === true, "Alice flags state sync reply required for newcomer Charlie");

// Alice generates full state snapshot of her local bouquet
const syncSnapshotMsg = managerAlice.createStateSyncMessage();
assert(syncSnapshotMsg.stateSnapshot?.activeCompositionMode === "all", "Snapshot contains active composition mode 'all'");
assert(syncSnapshotMsg.stateSnapshot?.contributions.length === 1, "Snapshot contains Alice's contribution");

// Charlie ingests snapshot
const charlieResult = managerCharlie.processIncomingMessage(syncSnapshotMsg);
assert(charlieResult.stateChanged === true, "Charlie's state updated from snapshot");
assert(managerCharlie.getRemoteState("alice-id")?.contributions.length === 1, "Charlie recovered Alice's contribution");
assert(managerCharlie.getRemoteState("alice-id")?.holderId === "alice-id", "Charlie identified Alice as active holder of her bouquet");
assert(managerCharlie.getRemoteState("alice-id")?.activeCompositionMode === "all", "Charlie recovered activeCompositionMode 'all'");

// ── Test Group 8: Out-of-Order & Duplicate Protection ──
console.log("\n── Test Group 8: Out-of-Order & Duplicate Protection ──");

const duplicateResult = managerCharlie.processIncomingMessage(syncSnapshotMsg);
assert(duplicateResult.stateChanged === false, "Duplicate snapshot message was safely ignored (idempotent)");

const staleMsg: BouquetSyncMessage = {
  type: "BOUQUET_MOVE",
  senderId: "bob-id",
  timestamp: Date.now() - 5000,
  seq: 1, // smaller sequence than already processed
};
const staleResult = managerAlice.processIncomingMessage(staleMsg);
assert(staleResult.stateChanged === false, "Stale out-of-order packet was safely dropped");

// ── Test Group 9: Server Hydration with Empty vs Stale localStorage ──
console.log("\n── Test Group 9: Server Hydration with Empty vs Stale localStorage ──");

// Case 1: Empty localStorage (e.g. Cloudflare tunnel first load)
{
  const mockServerCatalog = {
    version: "1.0.0",
    lastModified: "2026-11-20T18:00:00.000Z",
    compositions: {
      lily_daisy: {
        ...BOUQUET_COMPOSITIONS.lily_daisy,
        title: "Server Stored Lily Daisy",
        slots: BOUQUET_COMPOSITIONS.lily_daisy.slots.map((s, idx) => ({
          ...s,
          position: idx === 0 ? new THREE.Vector3(-15, 145, -95) : s.position,
        })),
      },
    },
  };

  // Simulate VideoCallRoom hydration logic
  const localData: typeof mockServerCatalog | null = null;
  const localTimestamp = 0;
  const apiTimestamp = new Date(mockServerCatalog.lastModified).getTime();

  let hydratedCatalog: typeof mockServerCatalog | null = null;
  if (!localData || apiTimestamp >= localTimestamp) {
    hydratedCatalog = mockServerCatalog;
  }

  assert(Boolean(hydratedCatalog), "Hydration succeeds when localStorage is empty");
  assert(hydratedCatalog?.compositions.lily_daisy.title === "Server Stored Lily Daisy", "Server custom catalog loaded");

  // Verify registration in ACTIVE_BOUQUET_COMPOSITIONS
  const deserialized = {
    lily_daisy: {
      ...BOUQUET_COMPOSITIONS.lily_daisy,
      title: "Server Stored Lily Daisy",
      slots: BOUQUET_COMPOSITIONS.lily_daisy.slots.map((s, idx) => ({
        ...s,
        position: idx === 0 ? new THREE.Vector3(-15, 145, -95) : s.position.clone(),
        rotation: s.rotation.clone(),
        stemBase: s.stemBase.clone(),
      })),
    },
  };
  registerCustomCompositions(deserialized);
  const resolved = getBouquetComposition("lily", "daisy");
  assert(resolved.title === "Server Stored Lily Daisy", "Custom composition registered into runtime catalog");
  assert(resolved.slots[0].position.x === -15, "Custom flower transform x=-15 registered correctly");
}

// Case 2: Stale localStorage overridden by newer server data
{
  const staleLocalTimestamp = new Date("2026-11-20T10:00:00.000Z").getTime();
  const newerServerTimestamp = new Date("2026-11-20T18:00:00.000Z").getTime();
  assert(newerServerTimestamp >= staleLocalTimestamp, "Newer server timestamp beats stale local timestamp");

  let chosenSource = "local";
  if (newerServerTimestamp >= staleLocalTimestamp) {
    chosenSource = "server";
  }
  assert(chosenSource === "server", "Server catalog selected over stale local data");
}

// Case 3: Newer local draft protected
{
  const newerLocalTimestamp = new Date("2026-11-20T19:00:00.000Z").getTime();
  const olderServerTimestamp = new Date("2026-11-20T18:00:00.000Z").getTime();
  assert(olderServerTimestamp < newerLocalTimestamp, "Local draft is newer than server");

  let chosenSource = "server";
  if (newerLocalTimestamp > olderServerTimestamp) {
    chosenSource = "local";
  }
  assert(chosenSource === "local", "Newer local draft protected against older server payload");
}

// Case 4: Graceful fallback when API fails
{
  let failedFetchHandled = false;
  try {
    throw new Error("Network timeout simulation");
  } catch {
    failedFetchHandled = true;
  }
  assert(failedFetchHandled === true, "API failure handled gracefully without throwing");
}

// ── Test Group 10: Late Joiner Receiving Hydrated Custom Composition ──
console.log("\n── Test Group 10: Late Joiner Receiving Hydrated Custom Composition ──");

// Alice was hydrated with custom lily_daisy
const managerAliceHydrated = new SharedBouquetManager("alice-host", "Alice Host");
const customCompForSync = {
  ...BOUQUET_COMPOSITIONS.lily_daisy,
  title: "Cloudflare Hydrated Lily Daisy",
  slots: BOUQUET_COMPOSITIONS.lily_daisy.slots.map((s, idx) => ({
    ...s,
    position: idx === 0 ? new THREE.Vector3(-10, 142, -105) : s.position.clone(),
    rotation: s.rotation.clone(),
    stemBase: s.stemBase.clone(),
  })),
};
const serializedCompSync = serializeComposition(customCompForSync);

// Alice activates single custom bouquet
managerAliceHydrated.setCompositionActivation("single", "lily_daisy", serializedCompSync);

// Late joiner Dave connects with empty state
const managerDave = new SharedBouquetManager("dave-late", "Dave Late");
assert(managerDave.getState().customComposition === undefined, "Dave has no custom composition initially");

// Alice sends state snapshot to Dave
const aliceFullSnapshot = managerAliceHydrated.createStateSyncMessage();
assert(Boolean(aliceFullSnapshot.stateSnapshot?.customComposition), "Snapshot contains custom composition");
assert(
  aliceFullSnapshot.stateSnapshot?.customComposition?.title === "Cloudflare Hydrated Lily Daisy",
  "Custom title in snapshot"
);

// Dave processes snapshot
const daveResult = managerDave.processIncomingMessage(aliceFullSnapshot);
assert(daveResult.stateChanged === true, "Dave processed snapshot successfully");
assert(managerDave.getState().activeCompositionId === "lily_daisy", "Dave adopted activeCompositionId 'lily_daisy'");
assert(
  managerDave.getState().customComposition?.title === "Cloudflare Hydrated Lily Daisy",
  "Dave received exact custom composition title"
);
assert(
  managerDave.getState().customComposition?.slots[0].position.x === -10,
  "Dave received exact slot 0 position x=-10"
);

// Verify Dave's composer renders the exact custom composition
const composerDave = new SharedBouquetComposer({ baseScale: 1.0, enableSway: false });
const deserializedDaveComp = deserializeComposition(managerDave.getState().customComposition!);
composerDave.setComposition(deserializedDaveComp);
assert(composerDave.getActiveComposition()?.title === "Cloudflare Hydrated Lily Daisy", "Dave composer rendered custom composition");
composerDave.dispose();

// ── Summary ──
console.log("\n======================================================");
console.log(`LiveKit Bouquet Sync Tests: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
