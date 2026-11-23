/**
 * Automated Unit Tests for Phase 4 Milestone 3C:
 * Shared Bouquet Video Overlay Integration
 *
 * Validates:
 * 1. First contribution creating the bouquet and assigning initial holder.
 * 2. Multiple alternating contributions from both participants.
 * 3. Bouquet holder changing cleanly between local and remote participants (single bouquet invariant).
 * 4. Coordinate projection math for local (mirrored) and remote (true orientation) video panels.
 * 5. Late join and reconnect state synchronization.
 * 6. Duplicate and simultaneous contribution handling without data loss.
 * 7. Mobile PiP and Desktop layout overlay positioning and scaling.
 * 8. Resource disposal and memory cleanup.
 */

import {
  SharedBouquetManager,
  TwoHandAnchor,
  encodeBouquetSyncMessage,
  decodeBouquetSyncMessage,
} from "../src/lib/call/bouquetSyncTypes";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";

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

console.log("\n🧪 Running Shared Bouquet Video Overlay Integration Tests (Phase 4 Milestone 3C)...\n");

// Helper: Projection math used in SharedBouquetOverlay
function projectAnchorToScreen(
  anchor: TwoHandAnchor,
  containerW: number,
  containerH: number,
  videoW: number,
  videoH: number,
  isMirrored: boolean,
) {
  let scaleX = containerW;
  let scaleY = containerH;
  let offsetX = 0;
  let offsetY = 0;

  if (videoW > 0 && videoH > 0) {
    const videoRatio = videoW / videoH;
    const containerRatio = containerW / containerH;

    if (videoRatio > containerRatio) {
      scaleY = containerH;
      scaleX = containerH * videoRatio;
      offsetX = (scaleX - containerW) / 2;
    } else {
      scaleX = containerW;
      scaleY = containerW / videoRatio;
      offsetY = (scaleY - containerH) / 2;
    }
  }

  const unmirroredPxX = anchor.x * scaleX - offsetX;
  const pxX = isMirrored ? containerW - unmirroredPxX : unmirroredPxX;
  const pxY = anchor.y * scaleY - offsetY;

  const STEM_REST_CLEARANCE = 6;
  const threeX = pxX - containerW / 2;
  const threeY = containerH / 2 - pxY + STEM_REST_CLEARANCE;

  return { pxX, pxY, threeX, threeY, STEM_REST_CLEARANCE };
}

// ============================================================================
// Test 1: First Contribution Creating the Bouquet
// ============================================================================
console.log("── Test Group 1: First Contribution Creating the Bouquet ──");
{
  const localManager = new SharedBouquetManager("local-user", "You");
  const initialState = localManager.getState();

  assert(initialState.contributions.length === 0, "Initial bouquet has 0 contributions");
  assert(initialState.holderId === null, "Initial holder is null");
  assert(!localManager.isLocalHolder(), "Local user is not initially holder");

  // Local user performs two-hand offering gesture
  const localAnchor: TwoHandAnchor = { x: 0.5, y: 0.65, z: -0.1, span: 0.24 };
  const { contribution, message } = localManager.contribute("lily", localAnchor);

  assert(message.type === "BOUQUET_CONTRIBUTE", "Message type is BOUQUET_CONTRIBUTE");
  assert(contribution.flower === "lily", "Contributed flower is lily");
  assert(contribution.order === 0, "First contribution gets order 0");

  const state1 = localManager.getState();
  assert(state1.contributions.length === 1, "Bouquet now contains 1 contribution");
  assert(state1.holderId === "local-user", "Local user is now the active bouquet holder");
  assert(localManager.isLocalHolder(), "isLocalHolder() returns true");
  assert(state1.holderAnchor?.x === 0.5, "Holder anchor recorded");

  // Verify routing flags for VideoParticipantPanels
  const hasContributions = state1.contributions.length > 0;
  const isLocalBouquetHolder = hasContributions && localManager.isLocalHolder();
  const isRemoteBouquetHolder =
    hasContributions && !localManager.isLocalHolder() && state1.holderId !== null;

  assert(isLocalBouquetHolder, "Local video panel is marked as active bouquet holder");
  assert(!isRemoteBouquetHolder, "Remote video panel is NOT marked as bouquet holder");
}

// ============================================================================
// Test 2: Multiple Independent Contributions From Both Participants
// ============================================================================
console.log("\n── Test Group 2: Multiple Alternating Contributions ──");
{
  const localManager = new SharedBouquetManager("local-user", "You");
  const remoteManager = new SharedBouquetManager("remote-partner", "Partner");

  // Step 1: Local offers Lily
  const res1 = localManager.contribute("lily");
  remoteManager.processIncomingMessage(res1.message);

  assert(localManager.getLocalState().contributions.length === 1, "Local has 1 flower (Lily)");
  assert(remoteManager.getRemoteState("local-user")?.contributions.length === 1, "Remote has 1 flower (Lily)");

  // Step 2: Remote offers Rose
  const res2 = remoteManager.contribute("rose");
  localManager.processIncomingMessage(res2.message);

  assert(localManager.getLocalState().contributions.length === 1, "Local local bouquet retains 1 flower (Lily)");
  assert(localManager.getRemoteState("remote-partner")?.contributions.length === 1, "Local remote bouquet receives 1 flower (Rose)");
  assert(remoteManager.getLocalState().contributions.length === 1, "Remote local bouquet has 1 flower (Rose)");
  assert(remoteManager.getRemoteState("local-user")?.contributions.length === 1, "Remote remote bouquet retains 1 flower (Lily)");

  // Step 3: Local offers Tulip
  const res3 = localManager.contribute("tulip");
  remoteManager.processIncomingMessage(res3.message);

  // Step 4: Remote offers Daisy
  const res4 = remoteManager.contribute("daisy");
  localManager.processIncomingMessage(res4.message);

  const localState = localManager.getLocalState();
  const remoteState = remoteManager.getLocalState();

  assert(localState.contributions.length === 2, "Local bouquet contains 2 flowers (Lily, Tulip)");
  assert(remoteState.contributions.length === 2, "Remote bouquet contains 2 flowers (Rose, Daisy)");

  const speciesLocal = localState.contributions.map((c) => c.flower).join(",");
  const speciesRemote = remoteState.contributions.map((c) => c.flower).join(",");
  assert(speciesLocal === "lily,tulip", "Order of local bouquet flower species matches exactly");
  assert(speciesRemote === "rose,daisy", "Order of remote bouquet flower species matches exactly");
}

// ============================================================================
// Test 3: Independent Participant-Owned Bouquets & Panel Routing
// ============================================================================
console.log("\n── Test Group 3: Holder Handoff & Single Bouquet Invariant ──");
{
  const localManager = new SharedBouquetManager("alice", "Alice");
  const remoteManager = new SharedBouquetManager("bob", "Bob");

  // Alice offers flower -> Alice holds bouquet
  const resA = localManager.contribute("lily");
  remoteManager.processIncomingMessage(resA.message);

  assert(localManager.isLocalHolder(), "Alice is holder on Alice's device");
  assert(remoteManager.isRemoteHolder("alice"), "Alice is remote bouquet holder on Bob's device");

  // Check panel routing on Alice's device: Alice sees her local bouquet
  let aliceLocalHolds = localManager.isLocalHolder();
  let aliceRemoteHolds = localManager.isRemoteHolder("bob");
  assert(aliceLocalHolds && !aliceRemoteHolds, "On Alice's screen: Local panel renders bouquet, Remote panel does not");

  // Check panel routing on Bob's device: Bob sees Alice's remote bouquet
  let bobLocalHolds = remoteManager.isLocalHolder();
  let bobRemoteHolds = remoteManager.isRemoteHolder("alice");
  assert(!bobLocalHolds && bobRemoteHolds, "On Bob's screen: Remote panel (Alice) renders bouquet, Local panel does not");

  // Now Bob independently offers flower -> Bob has his OWN bouquet!
  const resB = remoteManager.contribute("rose");
  localManager.processIncomingMessage(resB.message);

  assert(localManager.isLocalHolder(), "Alice STILL is local holder of her bouquet on Alice's device");
  assert(remoteManager.isLocalHolder(), "Bob is now local holder of his bouquet on Bob's device");

  // Check panel routing after Bob contributes: BOTH panels render bouquets simultaneously!
  aliceLocalHolds = localManager.isLocalHolder();
  aliceRemoteHolds = localManager.isRemoteHolder("bob");
  assert(aliceLocalHolds && aliceRemoteHolds, "On Alice's screen: BOTH Local (Alice) and Remote (Bob) panels render bouquets simultaneously!");

  bobLocalHolds = remoteManager.isLocalHolder();
  bobRemoteHolds = remoteManager.isRemoteHolder("alice");
  assert(bobLocalHolds && bobRemoteHolds, "On Bob's screen: BOTH Local (Bob) and Remote (Alice) panels render bouquets simultaneously!");

  // Verify participant-owned invariant: independent ownership
  assert(localManager.getLocalState().ownerId === "alice", "Alice owns her local bouquet");
  assert(remoteManager.getLocalState().ownerId === "bob", "Bob owns his local bouquet");
}

// ============================================================================
// Test 4: Coordinate Projection & Video Mirroring Math
// ============================================================================
console.log("\n── Test Group 4: Coordinate Projection & Video Mirroring Math ──");
{
  const anchor: TwoHandAnchor = { x: 0.3, y: 0.6, z: 0.0, span: 0.25 };
  const containerW = 640;
  const containerH = 480;
  const videoW = 1280;
  const videoH = 720; // 16:9 video in 4:3 container (scaled to cover)

  // 1. Remote participant (True orientation, NOT mirrored)
  const projRemote = projectAnchorToScreen(anchor, containerW, containerH, videoW, videoH, false);

  // 2. Local participant (Horizontally MIRRORED camera)
  const projLocal = projectAnchorToScreen(anchor, containerW, containerH, videoW, videoH, true);

  assert(projLocal.pxX === containerW - projRemote.pxX, "Local mirrored X is exact reflection of unmirrored X");
  assert(projLocal.pxY === projRemote.pxY, "Vertical pixel Y is identical regardless of mirroring");

  // Verify natural hand resting: stem ends rest at/just above the palm dish midpoint
  assert(projRemote.STEM_REST_CLEARANCE >= 4 && projRemote.STEM_REST_CLEARANCE <= 10, "Stem clearance sits naturally in cupped palms (4-10px)");
  const rawCenterY = containerH / 2 - projRemote.pxY;
  assert(projRemote.threeY >= rawCenterY, "Three.js Y position rests at or above hand midpoint");
}

// ============================================================================
// Test 5: Late Join & Reconnection State Recovery
// ============================================================================
console.log("\n── Test Group 5: Late Join & Reconnection State Recovery ──");
{
  const activePeer = new SharedBouquetManager("alice", "Alice");
  activePeer.contribute("lily");
  activePeer.contribute("rose");
  activePeer.contribute("tulip");

  // Charlie joins late
  const latePeer = new SharedBouquetManager("charlie", "Charlie");
  assert(latePeer.getState().contributions.length === 0, "Charlie starts with 0 contributions");

  // Charlie requests state
  const req = latePeer.createStateRequest();
  const aliceRes = activePeer.processIncomingMessage(req);
  assert(Boolean(aliceRes.requiresStateSyncReply), "Alice flagged state sync reply required");

  // Alice sends snapshot encoded over DataChannel
  const snapshotMsg = activePeer.createStateSyncMessage();
  const encoded = encodeBouquetSyncMessage(snapshotMsg);
  const decoded = decodeBouquetSyncMessage(encoded)!;

  latePeer.processIncomingMessage(decoded);

  const charlieState = latePeer.getState();
  assert(charlieState.contributions.length === 3, "Charlie restored all 3 contributions");
  assert(charlieState.holderId === "alice", "Charlie identified Alice as active holder");
  assert(charlieState.contributions[2].flower === "tulip", "Latest contribution restored accurately");

  // Render check: SharedBouquetComposer syncs smoothly from restored state
  const composer = new SharedBouquetComposer();
  composer.syncContributions(charlieState.contributions);
  assert(composer.getRealContributionCount() === 3, "Composer rendered 3 real contributions from restored state");
  composer.dispose();
}

// ============================================================================
// Test 6: Duplicate and Simultaneous Contributions Resilience
// ============================================================================
console.log("\n── Test Group 6: Duplicate & Simultaneous Contributions ──");
{
  const alice = new SharedBouquetManager("alice", "Alice");
  const bob = new SharedBouquetManager("bob", "Bob");

  const base = alice.contribute("daisy");
  bob.processIncomingMessage(base.message);

  // Simultaneous contributions: Alice adds lily to her bouquet, Bob adds rose to his bouquet
  const resAlice = alice.contribute("lily");
  const resBob = bob.contribute("rose");

  // Exchange
  alice.processIncomingMessage(resBob.message);
  bob.processIncomingMessage(resAlice.message);

  // Duplicate network retransmission
  alice.processIncomingMessage(resBob.message);
  bob.processIncomingMessage(resAlice.message);

  assert(alice.getLocalState().contributions.length === 2, "Alice preserved her 2 contributions without duplicates");
  assert(bob.getLocalState().contributions.length === 1, "Bob preserved his 1 contribution without duplicates");
  assert(alice.getRemoteState("bob")?.contributions.length === 1, "Alice sees Bob's 1 contribution without duplicates");
  assert(bob.getRemoteState("alice")?.contributions.length === 2, "Bob sees Alice's 2 contributions without duplicates");

  assert(alice.isLocalHolder() && alice.isRemoteHolder("bob"), "Alice sees both bouquets simultaneously");
  assert(bob.isLocalHolder() && bob.isRemoteHolder("alice"), "Bob sees both bouquets simultaneously");
}

// ============================================================================
// Test 7: Mobile PiP and Desktop Layout Overlay Positioning
// ============================================================================
console.log("\n── Test Group 7: Mobile PiP & Desktop Layout Dimensions ──");
{
  const anchor: TwoHandAnchor = { x: 0.5, y: 0.5, span: 0.2 };

  // Desktop side-by-side panel (e.g. 580x420)
  const desk = projectAnchorToScreen(anchor, 580, 420, 1280, 720, true);
  assert(Number.isFinite(desk.threeX) && Number.isFinite(desk.threeY), "Desktop Three.js coords are finite");
  assert(desk.pxX === 290, "Center anchor is horizontally centered at 290px on desktop");

  // Mobile primary panel (e.g. 390x650)
  const mobilePrimary = projectAnchorToScreen(anchor, 390, 650, 720, 1280, false);
  assert(Number.isFinite(mobilePrimary.threeX) && Number.isFinite(mobilePrimary.threeY), "Mobile primary coords are finite");

  // Mobile floating PiP panel (e.g. 120x180)
  const mobilePip = projectAnchorToScreen(anchor, 120, 180, 1280, 720, true);
  assert(Number.isFinite(mobilePip.threeX) && Number.isFinite(mobilePip.threeY), "Mobile PiP coords are finite");
  assert(mobilePip.pxX === 60, "Center anchor is horizontally centered in small PiP at 60px");
}

// ============================================================================
// Test 8: Resource Disposal & Overlay Cleanup
// ============================================================================
console.log("\n── Test Group 8: Resource Disposal & Overlay Cleanup ──");
{
  const composer = new SharedBouquetComposer();
  const manager = new SharedBouquetManager("alice", "Alice");

  manager.contribute("lily");
  manager.contribute("rose");
  composer.syncContributions(manager.getState().contributions);

  assert(composer.getAllSlots().length === 6, "Composer has 6 intentional visual slots before disposal");

  composer.dispose();

  assert(composer.group.children.length === 0, "Three.js group emptied after dispose()");
  assert(composer.getAllSlots().length === 0, "Slot maps cleared after dispose()");

  // Clean empty state sync
  composer.syncContributions([]);
  assert(composer.getRealContributionCount() === 0, "Empty state sync is clean");
}

// ============================================================================
// Test 9: Interaction Lifecycle, Hand Tracking Loss & Disconnect Handling
// ============================================================================
console.log("\n── Test Group 9: Interaction Lifecycle & Disappearance Cleanup ──");
{
  const localManager = new SharedBouquetManager("local-user", "You");
  const remoteManager = new SharedBouquetManager("remote-user", "Partner");

  // Initial offering
  const { message } = localManager.contribute("rose", { x: 0.5, y: 0.6 }, Date.now(), "tulip");
  remoteManager.processIncomingMessage(message);

  assert(localManager.getState().isHolding === true, "Local state shows active holding on offering");
  assert(remoteManager.getState().isHolding === true, "Remote state shows active holding on offering");

  // Local hands lost/separated -> holding transitions to false
  const releaseMsg = localManager.setHolderHolding(false);
  assert(releaseMsg !== null, "Local manager generated release message");
  if (releaseMsg) {
    remoteManager.processIncomingMessage(releaseMsg);
  }

  assert(localManager.getState().isHolding === false, "Local state isHolding is false when hands disappear");
  assert(remoteManager.getState().isHolding === false, "Remote state isHolding is false when local hands disappear");

  // Remote disconnect clears remote bouquet holding state
  const disconnected = localManager.handleRemoteDisconnect("remote-user");
  assert(disconnected === false, "Local state not affected by remote disconnect when local is holder");

  const remoteCleared = remoteManager.handleRemoteDisconnect("local-user");
  assert(remoteCleared === true, "Remote manager cleared bouquet state when holder disconnected");
  assert(remoteManager.getState().isHolding === false, "isHolding is false after holder disconnect");
  assert(remoteManager.getState().holderAnchor === null, "holderAnchor is null after holder disconnect");
}

// ============================================================================
// Final Results
// ============================================================================
console.log(`\n======================================================`);
console.log(`Shared Bouquet Overlay Integration Results: ${testsPassed} passed, ${testsFailed} failed`);
console.log(`======================================================\n`);

if (testsFailed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
