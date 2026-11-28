/**
 * Shared Bouquet Synchronization Protocol & State Machine for mi-amor
 *
 * Defines the permanent, append-only shared bouquet data model,
 * deterministic event ordering, tie-breaking reconciliation, and
 * DataChannel binary serialization for Phase 4 Milestone 3.
 *
 * Invariant Principles:
 * 1. ONE SHARED BOUQUET: Both participants contribute to the same bouquet.
 * 2. PERMANENT & APPEND-ONLY: Contributions are never removed or overwritten.
 * 3. DETERMINISTIC ORDERING: Event ordering uses a multi-tier composite key
 *    (order, timestamp, contributorId, id) that is immune to device clock skew.
 * 4. SIMULTANEOUS OFFERING RESILIENCE: Concurrent contributions are reconciled
 *    deterministically without losing either contribution.
 * 5. DEDUPLICATION: Message idempotency by unique contribution ID prevents network duplicates.
 * 6. LATE-JOIN RECOVERY: Full state snapshot request/sync restores complete bouquet on reconnect.
 * 7. ZERO VIDEO/LANDMARK OVERHEAD: Only compact normalized metadata and anchors are exchanged.
 */

import { FlowerType } from "@/components/garden/flowers/types";
import {
  BouquetCompositionId,
  SerializedCompositionConfig,
  LiveKitBouquetMode,
} from "@/components/garden/flowers/bouquetCompositions";

/**
 * A permanent contribution to the shared bouquet.
 */
export interface BouquetContribution {
  /** Unique deterministic identifier: e.g. "bqc_<contributorId>_<timestamp>_<order>_<rand>" */
  id: string;
  /** Primary flower type selected by the contributor (e.g. Right hand) */
  flower: FlowerType;
  /** Secondary flower type selected by the contributor (e.g. Left hand) */
  secondaryFlower?: FlowerType;
  /** Unique LiveKit participant identity of the contributor */
  contributorId: string;
  /** Display name for toasts and HUD (e.g. "You" or "Partner") */
  contributorName: string;
  /** Deterministic zero-based chronological contribution index */
  order: number;
  /** Causal creation order when first offered (preserves relative sequence across re-indexing) */
  creationOrder?: number;
  /** Creation timestamp in milliseconds */
  timestamp: number;
  /** Deterministic pseudo-random seed for 3D visual cluster slot placement */
  slotSeed: number;
}

/**
 * Normalized 3D midpoint between cupped palms [0, 1].
 */
export interface TwoHandAnchor {
  /** Normalized horizontal center [0, 1] */
  x: number;
  /** Normalized vertical center [0, 1] */
  y: number;
  /** Normalized depth */
  z?: number;
  /** Normalized hand span across palms/wrists for scale adaptation */
  span?: number;
}

export interface BouquetSlotAssignment {
  index: number;
  species: FlowerType;
  role?: string;
}

/**
 * Complete synchronized state of the ONE shared bouquet.
 */
export interface SharedBouquetState {
  /** Complete, append-only history of all contributed flowers in this participant's bouquet */
  contributions: BouquetContribution[];
  /** Participant ID of the owner of this bouquet */
  ownerId?: string | null;
  /** Participant ID of the holder (for backward compatibility, matches ownerId) */
  holderId: string | null;
  /** Current normalized two-hand anchor of the holder */
  holderAnchor: TwoHandAnchor | null;
  /** Whether the owner's hands are currently in holding posture */
  isHolding: boolean;
  /** Whether this bouquet is active (true when summoned/contributed, false when cleared) */
  isActive?: boolean;
  /** Monotonic state version sequence number */
  version: number;
  /** Last update timestamp */
  lastUpdated: number;
  /** Active primary flower species in the cohesive bouquet */
  primaryFlower?: FlowerType;
  /** Active secondary flower species in the cohesive bouquet */
  secondaryFlower?: FlowerType;
  /** Active LiveKit composition mode: "single" locks to a selected composition; "all" dynamically resolves from 10 catalog */
  activeCompositionMode?: LiveKitBouquetMode;
  /** Pinned composition ID when activeCompositionMode is "single" */
  activeCompositionId?: BouquetCompositionId;
  /** Serialized custom composition data for the active composition (so peers without local files render identically) */
  customComposition?: SerializedCompositionConfig;
  /** Custom compositions catalog for "all" mode */
  customCatalog?: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>>;
  /** Authoritative 6-bloom slot species assignments defining the exact arrangement */
  slots?: BouquetSlotAssignment[];
}

/**
 * Action types supported over the bouquet DataChannel.
 */
export type BouquetSyncAction =
  | "BOUQUET_CONTRIBUTE"
  | "BOUQUET_MOVE"
  | "BOUQUET_STATE_REQ"
  | "BOUQUET_STATE_SYNC"
  | "BOUQUET_COMPOSITION_SET"
  | "BOUQUET_CLEAR";

/**
 * DataChannel payload schema for shared bouquet synchronization.
 */
export interface BouquetSyncMessage {
  type: BouquetSyncAction;
  senderId: string;
  timestamp: number;
  seq: number;
  moveSeq?: number;
  version?: number;
  ownerId?: string;
  contribution?: BouquetContribution;
  holderId?: string | null;
  anchor?: TwoHandAnchor | null;
  isHolding?: boolean;
  isActive?: boolean;
  stateSnapshot?: SharedBouquetState;
  primaryFlower?: FlowerType;
  secondaryFlower?: FlowerType;
  compositionMode?: LiveKitBouquetMode;
  compositionId?: BouquetCompositionId;
  customComposition?: SerializedCompositionConfig;
  customCatalog?: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>>;
  slots?: BouquetSlotAssignment[];
}

export const BOUQUET_SYNC_TOPIC = "mi-amor:bouquet-sync";

/**
 * Computes the authoritative 6 bloom slot species assignments for any primary/secondary flower pairing.
 */
export function computeBouquetSlots(
  primary: FlowerType = "rose",
  secondary: FlowerType = "rose",
  customComp?: SerializedCompositionConfig,
): BouquetSlotAssignment[] {
  // If customComp explicitly matches this pairing and has 6 slots, use its slot assignments
  if (
    customComp &&
    customComp.slots &&
    customComp.slots.length === 6 &&
    customComp.primarySpecies === primary &&
    customComp.secondarySpecies === secondary
  ) {
    return customComp.slots.map((s) => ({
      index: s.index,
      species: s.species,
      role: s.role,
    }));
  }
  // Canonical authoritative slot mapping: slots 0..2 are primary, slots 3..5 are secondary
  return [
    { index: 0, species: primary, role: "focal" },
    { index: 1, species: primary, role: "crown" },
    { index: 2, species: primary, role: "mid_right" },
    { index: 3, species: secondary, role: "mid_left" },
    { index: 4, species: secondary, role: "accent" },
    { index: 5, species: secondary, role: "rear_depth" },
  ];
}

/**
 * Diagnostic logger for bouquet synchronization lifecycle events.
 * Identifies sender, type, version, publish/receive status and decision.
 * Explicitly ignores high-frequency per-frame movement.
 */
export function logBouquetSync(
  direction: "TX" | "RX" | "DECISION" | "RECONSTRUCT",
  details: {
    senderId?: string;
    ownerId?: string;
    type?: string;
    version?: number;
    seq?: number;
    flowerCount?: number;
    primaryFlower?: string;
    secondaryFlower?: string;
    slotsCount?: number;
    slotsBuilt?: number;
    species?: string[];
    status?:
    | "PUBLISHED"
    | "FAILED"
    | "ACCEPTED"
    | "REJECTED"
    | "IGNORED"
    | "AUTO_HEAL_REQUESTED"
    | "SNAPSHOT_APPLIED"
    | "CONTRIBUTION_ADDED"
    | "CONTRIBUTION_UPDATED"
    | "COMPOSITION_SET"
    | "BOUQUET_CLEARED"
    | "STALE_VERSION_DROPPED"
    | "DUPLICATE_SNAPSHOT_DROPPED"
    | "STALE_CLEAR_DROPPED"
    | "SUCCESS"
    | string;
    reason?: string;
  }
): void {
  if (details.type === "BOUQUET_MOVE") return;
  const tag = `[BouquetSync:${direction}]`;
  if (direction === "TX") {
    const owner = details.ownerId || details.senderId || "local";
    console.log(
      `${tag} Type: ${details.type || "MSG"} (v${details.version ?? "?"}) | Owner: ${owner} | Flowers: ${details.flowerCount ?? "?"} | Primary: ${details.primaryFlower ?? "?"} | Secondary: ${details.secondaryFlower ?? "?"} | Slots: ${details.slotsCount ?? 6}`
    );
  } else if (direction === "RX") {
    console.log(
      `${tag} Type: ${details.type || "MSG"} (v${details.version ?? "?"}) | Sender: ${details.senderId ?? "?"} | Flowers: ${details.flowerCount ?? "?"} | Primary: ${details.primaryFlower ?? "?"} | Secondary: ${details.secondaryFlower ?? "?"}`
    );
  } else if (direction === "RECONSTRUCT") {
    console.log(
      `${tag} Owner: ${details.ownerId ?? "?"} | Version: v${details.version ?? "?"} | Expected Flowers: ${details.flowerCount ?? "?"} | Built Slots: ${details.slotsBuilt ?? "?"} | Species: [${(details.species ?? []).join(", ")}] | Status: ${details.status ?? "SUCCESS"}`
    );
  } else {
    const verStr = details.version !== undefined ? `v${details.version}` : (details.seq !== undefined ? `seq:${details.seq}` : "");
    const statusStr = details.status ? ` | Status: ${details.status}` : "";
    const reasonStr = details.reason ? ` | Reason: ${details.reason}` : "";
    console.log(`${tag} ${details.type} (${verStr}) | Peer: ${details.senderId}${statusStr}${reasonStr}`);
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const VALID_FLOWER_TYPES: ReadonlySet<string> = new Set<FlowerType>([
  "lily",
  "rose",
  "daisy",
  "tulip",
]);

/**
 * FNV-1a 32-bit hash returning a deterministic unsigned integer seed for visual cluster slots.
 */
export function computeSlotSeed(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Factory creating a well-formed BouquetContribution.
 */
export function createBouquetContribution(
  flower: FlowerType,
  contributorId: string,
  contributorName: string,
  currentOrder: number,
  timestamp = Date.now(),
  secondaryFlower?: FlowerType,
): BouquetContribution {
  const randomSuffix = Math.random().toString(36).substring(2, 8);
  const id = `bqc_${contributorId}_${timestamp}_${currentOrder}_${randomSuffix}`;
  return {
    id,
    flower,
    secondaryFlower: secondaryFlower || flower,
    contributorId,
    contributorName,
    order: currentOrder,
    creationOrder: currentOrder,
    timestamp,
    slotSeed: computeSlotSeed(id),
  };
}

/**
 * Deterministic comparator for bouquet contributions.
 *
 * Sorting Rules:
 * 1. Primary: creationOrder ?? order (original causal order; protects against device clock skew and divergence)
 * 2. Secondary: timestamp (chronological tie-breaker for simultaneous contributions)
 * 3. Tertiary: contributorId lexicographical comparison (deterministic symmetry on all peers)
 * 4. Quaternary: unique contribution id
 */
export function compareBouquetContributions(
  a: BouquetContribution,
  b: BouquetContribution,
): number {
  const ordA = a.creationOrder ?? a.order;
  const ordB = b.creationOrder ?? b.order;
  if (ordA !== ordB) {
    return ordA - ordB;
  }
  if (a.timestamp !== b.timestamp) {
    return a.timestamp - b.timestamp;
  }
  if (a.contributorId !== b.contributorId) {
    return a.contributorId < b.contributorId ? -1 : 1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
}

/**
 * Reconciles an array of contributions into a deduplicated, deterministically ordered,
 * consecutively indexed list (0, 1, 2, ...).
 * Guarantees zero lost contributions and identical results across all devices.
 */
export function reconcileContributions(
  contributions: Iterable<BouquetContribution>,
): BouquetContribution[] {
  const deduplicated = new Map<string, BouquetContribution>();
  for (const c of contributions) {
    if (!deduplicated.has(c.id)) {
      deduplicated.set(c.id, {
        ...c,
        creationOrder: c.creationOrder ?? c.order,
      });
    }
  }

  const sorted = Array.from(deduplicated.values()).sort(compareBouquetContributions);

  // Normalize to strict contiguous sequence 0, 1, 2, ...
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].order = i;
  }

  return sorted;
}

/**
 * Encodes a BouquetSyncMessage into a compact Uint8Array.
 */
export function encodeBouquetSyncMessage(msg: BouquetSyncMessage): Uint8Array {
  const jsonStr = JSON.stringify(msg);
  return encoder.encode(jsonStr);
}

/**
 * Validates whether an unknown object satisfies the BouquetContribution schema.
 */
function isValidContribution(c: unknown): c is BouquetContribution {
  if (!c || typeof c !== "object") return false;
  const item = c as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    item.id.length > 0 &&
    typeof item.flower === "string" &&
    VALID_FLOWER_TYPES.has(item.flower as FlowerType) &&
    (item.secondaryFlower === undefined ||
      (typeof item.secondaryFlower === "string" &&
        VALID_FLOWER_TYPES.has(item.secondaryFlower as FlowerType))) &&
    typeof item.contributorId === "string" &&
    item.contributorId.length > 0 &&
    typeof item.contributorName === "string" &&
    typeof item.order === "number" &&
    Number.isFinite(item.order) &&
    item.order >= 0 &&
    (item.creationOrder === undefined ||
      (typeof item.creationOrder === "number" && Number.isFinite(item.creationOrder))) &&
    typeof item.timestamp === "number" &&
    Number.isFinite(item.timestamp) &&
    typeof item.slotSeed === "number" &&
    Number.isFinite(item.slotSeed)
  );
}

/**
 * Validates whether an unknown object satisfies the TwoHandAnchor schema.
 */
function isValidAnchor(a: unknown): a is TwoHandAnchor {
  if (!a || typeof a !== "object") return false;
  const item = a as Record<string, unknown>;
  return (
    typeof item.x === "number" &&
    Number.isFinite(item.x) &&
    typeof item.y === "number" &&
    Number.isFinite(item.y) &&
    (item.z === undefined || (typeof item.z === "number" && Number.isFinite(item.z))) &&
    (item.span === undefined || (typeof item.span === "number" && Number.isFinite(item.span)))
  );
}

/**
 * Validates whether an unknown object satisfies the SharedBouquetState schema.
 */
function isValidStateSnapshot(s: unknown): s is SharedBouquetState {
  if (!s || typeof s !== "object") return false;
  const item = s as Record<string, unknown>;
  return (
    Array.isArray(item.contributions) &&
    item.contributions.every(isValidContribution) &&
    (item.holderId === null || typeof item.holderId === "string") &&
    (item.holderAnchor === null || item.holderAnchor === undefined || isValidAnchor(item.holderAnchor)) &&
    typeof item.isHolding === "boolean" &&
    typeof item.version === "number" &&
    Number.isFinite(item.version) &&
    typeof item.lastUpdated === "number" &&
    Number.isFinite(item.lastUpdated) &&
    (item.slots === undefined ||
      (Array.isArray(item.slots) &&
        item.slots.every(
          (sl: unknown) =>
            sl &&
            typeof sl === "object" &&
            typeof (sl as Record<string, unknown>).index === "number" &&
            typeof (sl as Record<string, unknown>).species === "string"
        )))
  );
}

/**
 * Safely decodes and strictly validates a Uint8Array into a typed BouquetSyncMessage.
 * Returns null if the data is corrupt, truncated, or fails schema validation.
 */
export function decodeBouquetSyncMessage(data: Uint8Array): BouquetSyncMessage | null {
  try {
    const jsonStr = decoder.decode(data);
    const parsed = JSON.parse(jsonStr);

    if (!parsed || typeof parsed !== "object") return null;

    const type = parsed.type;
    if (
      type !== "BOUQUET_CONTRIBUTE" &&
      type !== "BOUQUET_MOVE" &&
      type !== "BOUQUET_STATE_REQ" &&
      type !== "BOUQUET_STATE_SYNC" &&
      type !== "BOUQUET_COMPOSITION_SET" &&
      type !== "BOUQUET_CLEAR"
    ) {
      return null;
    }

    if (typeof parsed.senderId !== "string" || parsed.senderId.trim().length === 0) {
      return null;
    }

    if (typeof parsed.timestamp !== "number" || !Number.isFinite(parsed.timestamp)) {
      return null;
    }

    if (typeof parsed.seq !== "number" || !Number.isFinite(parsed.seq)) {
      return null;
    }

    // Payload-specific validation
    if (type === "BOUQUET_CONTRIBUTE") {
      if (!isValidContribution(parsed.contribution)) {
        return null;
      }
      if (parsed.stateSnapshot !== undefined && !isValidStateSnapshot(parsed.stateSnapshot)) {
        return null;
      }
    } else if (type === "BOUQUET_MOVE") {
      if (parsed.anchor !== undefined && parsed.anchor !== null && !isValidAnchor(parsed.anchor)) {
        return null;
      }
      if (parsed.isHolding !== undefined && typeof parsed.isHolding !== "boolean") {
        return null;
      }
    } else if (type === "BOUQUET_STATE_SYNC") {
      if (!isValidStateSnapshot(parsed.stateSnapshot)) {
        return null;
      }
    } else if (type === "BOUQUET_COMPOSITION_SET") {
      if (parsed.compositionMode !== undefined && parsed.compositionMode !== "single" && parsed.compositionMode !== "all") {
        return null;
      }
      if (parsed.stateSnapshot !== undefined && !isValidStateSnapshot(parsed.stateSnapshot)) {
        return null;
      }
    } else if (type === "BOUQUET_CLEAR") {
      if (parsed.stateSnapshot !== undefined && !isValidStateSnapshot(parsed.stateSnapshot)) {
        return null;
      }
    }

    return parsed as BouquetSyncMessage;
  } catch {
    return null;
  }
}

/**
 * Compares two SharedBouquetState snapshots by structural values rather than object identity
 * so redundant identity/state updates never trigger unnecessary React re-renders.
 */
export function areSharedBouquetStatesEqual(
  a: Readonly<SharedBouquetState> | null | undefined,
  b: Readonly<SharedBouquetState> | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  if (
    a.version !== b.version ||
    (a.ownerId ?? null) !== (b.ownerId ?? null) ||
    a.holderId !== b.holderId ||
    a.isHolding !== b.isHolding ||
    Boolean(a.isActive) !== Boolean(b.isActive) ||
    a.primaryFlower !== b.primaryFlower ||
    a.secondaryFlower !== b.secondaryFlower ||
    a.activeCompositionMode !== b.activeCompositionMode ||
    a.activeCompositionId !== b.activeCompositionId ||
    a.contributions.length !== b.contributions.length
  ) {
    return false;
  }

  const aAnchor = a.holderAnchor;
  const bAnchor = b.holderAnchor;
  if (Boolean(aAnchor) !== Boolean(bAnchor)) {
    return false;
  }
  if (
    aAnchor &&
    bAnchor &&
    (aAnchor.x !== bAnchor.x ||
      aAnchor.y !== bAnchor.y ||
      (aAnchor.z ?? 0) !== (bAnchor.z ?? 0) ||
      (aAnchor.span ?? 0) !== (bAnchor.span ?? 0))
  ) {
    return false;
  }

  for (let i = 0; i < a.contributions.length; i++) {
    const ac = a.contributions[i];
    const bc = b.contributions[i];
    if (
      ac.id !== bc.id ||
      ac.flower !== bc.flower ||
      ac.secondaryFlower !== bc.secondaryFlower ||
      ac.contributorId !== bc.contributorId ||
      ac.contributorName !== bc.contributorName ||
      ac.order !== bc.order
    ) {
      return false;
    }
  }

  const aSlots = a.slots;
  const bSlots = b.slots;
  if ((aSlots?.length ?? 0) !== (bSlots?.length ?? 0)) {
    return false;
  }
  if (aSlots && bSlots) {
    for (let i = 0; i < aSlots.length; i++) {
      if (
        aSlots[i].index !== bSlots[i].index ||
        aSlots[i].species !== bSlots[i].species ||
        aSlots[i].role !== bSlots[i].role
      ) {
        return false;
      }
    }
  }

  return (
    a.customComposition?.id === b.customComposition?.id &&
    a.customComposition?.title === b.customComposition?.title &&
    (a.customComposition?.slots?.length ?? 0) === (b.customComposition?.slots?.length ?? 0) &&
    (a.customCatalog === b.customCatalog ||
      (a.customCatalog ? Object.keys(a.customCatalog).length : 0) ===
        (b.customCatalog ? Object.keys(b.customCatalog).length : 0))
  );
}

/**
 * Deterministic Participant-Owned Bouquet State Manager.
 *
 * Implements independent, participant-owned bouquet state machines:
 * - Each participant owns, displays, and controls their own bouquet.
 * - Local gestures and actions mutate localState only.
 * - Remote messages mutate the remoteStates map keyed by msg.senderId only.
 * - Simultaneous bouquets remain visible on their respective panels without cross-contamination.
 * - Disconnection or clearing of one participant's bouquet never affects the other's.
 */
export class SharedBouquetManager {
  private localState: SharedBouquetState;
  private remoteStates: Map<string, SharedBouquetState> = new Map();
  private clientId: string;
  private clientName: string;
  private localSeq = 0;
  private localMoveSeq = 0;
  private remoteLastSeq: Map<string, number> = new Map();
  private remoteLastMoveSeq: Map<string, number> = new Map();
  private localContributionIds: Set<string> = new Set();
  private remoteContributionIds: Map<string, Set<string>> = new Map();

  constructor(
    clientId: string,
    clientName = "You",
    initialState?: Partial<SharedBouquetState>,
  ) {
    this.clientId = clientId;
    this.clientName = clientName;

    const initialContributions = reconcileContributions(initialState?.contributions || []);
    for (const c of initialContributions) {
      this.localContributionIds.add(c.id);
    }
    const latestContribution =
      initialContributions.length > 0
        ? initialContributions[initialContributions.length - 1]
        : undefined;

    this.localState = {
      contributions: initialContributions,
      ownerId: initialState?.ownerId ?? clientId,
      holderId: initialState?.holderId ?? (initialContributions.length > 0 ? clientId : null),
      holderAnchor: initialState?.holderAnchor ?? null,
      isHolding: initialState?.isHolding ?? false,
      isActive: initialState?.isActive ?? (initialContributions.length > 0),
      version:
        initialState?.version ??
        (initialContributions.length > 0 ? initialContributions.length : 0),
      lastUpdated: initialState?.lastUpdated ?? Date.now(),
      primaryFlower: initialState?.primaryFlower ?? latestContribution?.flower ?? "rose",
      secondaryFlower:
        initialState?.secondaryFlower ??
        latestContribution?.secondaryFlower ??
        latestContribution?.flower ??
        "rose",
      activeCompositionMode: initialState?.activeCompositionMode ?? "all",
      activeCompositionId: initialState?.activeCompositionId ?? "lily_rose",
      customComposition: initialState?.customComposition,
      customCatalog: initialState?.customCatalog,
    };
  }

  private createInitialBouquetState(ownerId: string): SharedBouquetState {
    const slots = computeBouquetSlots("rose", "rose");
    return {
      contributions: [],
      ownerId,
      holderId: null,
      holderAnchor: null,
      isHolding: false,
      isActive: false,
      version: 0,
      lastUpdated: Date.now(),
      primaryFlower: "rose",
      secondaryFlower: "rose",
      activeCompositionMode: "all",
      activeCompositionId: "lily_rose",
      slots,
    };
  }

  /**
   * Returns the clean, read-only state of the local participant's bouquet.
   */
  public getLocalState(): Readonly<SharedBouquetState> {
    return this.localState;
  }

  /**
   * Alias for getLocalState() for explicit clarity.
   */
  public getLocalBouquetState(): Readonly<SharedBouquetState> {
    return this.localState;
  }

  /**
   * Returns the clean, read-only state of a remote participant's bouquet.
   * If peerId is omitted, returns the primary remote bouquet (if any).
   */
  public getRemoteState(peerId?: string): Readonly<SharedBouquetState> | null {
    if (peerId) {
      return this.remoteStates.get(peerId) || null;
    }
    const first = this.remoteStates.values().next();
    return first.done ? null : first.value;
  }

  /**
   * Alias for getRemoteState() for explicit clarity.
   */
  public getRemoteBouquetState(peerId?: string): Readonly<SharedBouquetState> | null {
    return this.getRemoteState(peerId);
  }

  /**
   * Returns all active remote bouquet states.
   */
  public getAllRemoteStates(): ReadonlyMap<string, SharedBouquetState> {
    return this.remoteStates;
  }

  /**
   * General accessor returning local state, a specific owner's state, or fallback.
   */
  public getState(ownerId?: string): Readonly<SharedBouquetState> {
    if (ownerId && ownerId !== this.clientId) {
      return this.remoteStates.get(ownerId) || this.createInitialBouquetState(ownerId);
    }
    if (this.localState.contributions.length > 0 || this.localState.isActive) {
      return this.localState;
    }
    if (this.remoteStates.size === 1) {
      return Array.from(this.remoteStates.values())[0];
    }
    return this.localState;
  }

  /**
   * Returns the local participant identity.
   */
  public getClientId(): string {
    return this.clientId;
  }

  /**
   * Updates the local participant identity and display name (e.g. after LiveKit session connects).
   * Migrates local contributions and owner attributes from the temporary initial client ID.
   */
  public setClientId(clientId: string, clientName?: string): boolean {
    const oldClientId = this.clientId;
    this.clientId = clientId;
    if (clientName) {
      this.clientName = clientName;
    }

    if (oldClientId && oldClientId !== clientId) {
      const hasActiveOrOwnedBouquet =
        this.localState.contributions.length > 0 ||
        Boolean(this.localState.isActive) ||
        Boolean(this.localState.isHolding);

      let stateChanged = false;
      let newHolderId = this.localState.holderId;
      if (this.localState.holderId === oldClientId) {
        newHolderId = clientId;
        stateChanged = true;
      } else if (!this.localState.holderId && hasActiveOrOwnedBouquet) {
        newHolderId = clientId;
        stateChanged = true;
      }

      const updatedContributions = this.localState.contributions.map((c) => {
        if (c.contributorId === oldClientId) {
          stateChanged = true;
          return {
            ...c,
            contributorId: clientId,
            contributorName: clientName || c.contributorName,
          };
        }
        return c;
      });

      if (stateChanged) {
        this.localState = {
          ...this.localState,
          ownerId: clientId,
          holderId: newHolderId,
          contributions: updatedContributions,
          lastUpdated: Date.now(),
        };
        return true;
      }

      // Empty/inactive local bouquet: keep ownerId synchronized without churn or bogus holderId assignment
      if (this.localState.ownerId !== clientId) {
        this.localState.ownerId = clientId;
      }
    }
    return false;
  }

  /**
   * Returns whether the local participant has an active bouquet.
   */
  public isLocalHolder(): boolean {
    return Boolean(this.localState.contributions.length > 0 && this.localState.isActive !== false);
  }

  /**
   * Returns whether the local participant is actively holding their bouquet.
   */
  public isLocalHolding(): boolean {
    return Boolean(
      this.localState.isHolding &&
      this.localState.isActive !== false &&
      this.localState.contributions.length > 0
    );
  }

  /**
   * Returns whether a remote participant has an active bouquet.
   */
  public isRemoteHolder(peerId?: string): boolean {
    const remote = this.getRemoteState(peerId);
    return Boolean(remote && remote.contributions.length > 0 && remote.isActive !== false);
  }

  /**
   * Returns whether a remote participant is actively holding their bouquet.
   */
  public isRemoteHolding(peerId?: string): boolean {
    const remote = this.getRemoteState(peerId);
    return Boolean(
      remote &&
      remote.isHolding &&
      remote.isActive !== false &&
      remote.contributions.length > 0
    );
  }

  /**
   * Returns whether a participant's flower type is currently locked.
   * A flower type is locked whenever the participant is actively holding their bouquet.
   */
  public isFlowerLocked(ownerId?: string): boolean {
    if (!ownerId || ownerId === this.clientId) {
      return this.isLocalHolding();
    }
    return this.isRemoteHolding(ownerId);
  }

  /**
   * Creates an authoritative state snapshot of the local participant's bouquet.
   */
  public createStateSnapshot(): SharedBouquetState {
    const slots =
      this.localState.slots && this.localState.slots.length > 0
        ? this.localState.slots.map((s) => ({ ...s }))
        : computeBouquetSlots(
          this.localState.primaryFlower || "rose",
          this.localState.secondaryFlower || "rose",
          this.localState.customComposition,
        );
    return {
      contributions: this.localState.contributions.map((c) => ({ ...c })),
      ownerId: this.clientId,
      holderId: this.clientId,
      holderAnchor: this.localState.holderAnchor ? { ...this.localState.holderAnchor } : null,
      isHolding: this.localState.isHolding,
      isActive: this.localState.isActive ?? (this.localState.contributions.length > 0),
      version: this.localState.version,
      lastUpdated: this.localState.lastUpdated,
      primaryFlower: this.localState.primaryFlower,
      secondaryFlower: this.localState.secondaryFlower,
      activeCompositionMode: this.localState.activeCompositionMode,
      activeCompositionId: this.localState.activeCompositionId,
      customComposition: this.localState.customComposition,
      customCatalog: this.localState.customCatalog,
      slots,
    };
  }

  /**
   * Creates and commits a new contribution to the local participant's bouquet.
   */
  public contribute(
    flower: FlowerType,
    anchor?: TwoHandAnchor | null,
    timestamp = Date.now(),
    secondaryFlower?: FlowerType,
  ): { contribution: BouquetContribution; message: BouquetSyncMessage } {
    const secFlower = secondaryFlower || flower;
    const contribution = createBouquetContribution(
      flower,
      this.clientId,
      this.clientName,
      this.localState.contributions.length,
      timestamp,
      secFlower,
    );

    const isCurrentlyHolding = Boolean(
      this.localState.isHolding &&
      this.localState.isActive !== false &&
      this.localState.contributions.length > 0
    );
    const lockedPrimary =
      isCurrentlyHolding && this.localState.primaryFlower ? this.localState.primaryFlower : flower;
    const lockedSecondary =
      isCurrentlyHolding && this.localState.secondaryFlower
        ? this.localState.secondaryFlower
        : secFlower;

    this.localContributionIds.add(contribution.id);
    const updatedContributions = reconcileContributions([...this.localState.contributions, contribution]);
    const computedSlots =
      isCurrentlyHolding && this.localState.slots && this.localState.slots.length > 0
        ? this.localState.slots
        : computeBouquetSlots(lockedPrimary, lockedSecondary, this.localState.customComposition);

    this.localState = {
      ...this.localState,
      contributions: updatedContributions,
      ownerId: this.clientId,
      holderId: this.clientId,
      holderAnchor: anchor !== undefined ? anchor : this.localState.holderAnchor,
      isHolding: true,
      isActive: true,
      version: this.localState.version + 1,
      lastUpdated: timestamp,
      primaryFlower: lockedPrimary,
      secondaryFlower: lockedSecondary,
      slots: computedSlots,
    };

    const message: BouquetSyncMessage = {
      type: "BOUQUET_CONTRIBUTE",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      version: this.localState.version,
      stateSnapshot: this.createStateSnapshot(),
      contribution,
      holderId: this.clientId,
      anchor: this.localState.holderAnchor,
      isHolding: true,
      isActive: true,
      primaryFlower: lockedPrimary,
      secondaryFlower: lockedSecondary,
      compositionMode: this.localState.activeCompositionMode,
      compositionId: this.localState.activeCompositionId,
      customComposition: this.localState.customComposition,
      customCatalog: this.localState.customCatalog,
      slots: computedSlots,
    };

    return { contribution, message };
  }

  /**
   * Updates the local participant's hand anchor and holding posture.
   */
  public setHolderAnchor(
    anchor: TwoHandAnchor | null,
    isHolding = true,
    timestamp = Date.now(),
  ): BouquetSyncMessage | null {
    this.localState = {
      ...this.localState,
      holderAnchor: anchor,
      isHolding,
      lastUpdated: timestamp,
    };

    return {
      type: "BOUQUET_MOVE",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      moveSeq: ++this.localMoveSeq,
      version: this.localState.version,
      holderId: this.clientId,
      anchor,
      isHolding,
    };
  }

  /**
   * Updates the local participant's active holding posture.
   */
  public setHolderHolding(
    isHolding: boolean,
    timestamp = Date.now(),
  ): BouquetSyncMessage | null {
    if (this.localState.isHolding === isHolding) {
      return null;
    }

    this.localState = {
      ...this.localState,
      isHolding,
      lastUpdated: timestamp,
    };

    return {
      type: "BOUQUET_MOVE",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      moveSeq: ++this.localMoveSeq,
      version: this.localState.version,
      holderId: this.clientId,
      anchor: this.localState.holderAnchor,
      isHolding,
    };
  }

  /**
   * Clears the local participant's bouquet without affecting any remote bouquets.
   */
  public clearBouquet(timestamp = Date.now()): BouquetSyncMessage {
    this.localState = {
      ...this.localState,
      contributions: [],
      isActive: false,
      isHolding: false,
      holderAnchor: null,
      version: this.localState.version + 1,
      lastUpdated: timestamp,
    };
    this.localContributionIds.clear();

    return {
      type: "BOUQUET_CLEAR",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      version: this.localState.version,
      stateSnapshot: this.createStateSnapshot(),
      holderId: this.clientId,
      isActive: false,
    };
  }

  /**
   * Activates a composition config for the local bouquet.
   */
  public setCompositionActivation(
    mode: LiveKitBouquetMode,
    compositionId?: BouquetCompositionId,
    customComposition?: SerializedCompositionConfig,
    customCatalog?: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>>,
    timestamp = Date.now(),
  ): BouquetSyncMessage {
    const isCurrentlyHolding = Boolean(
      this.localState.isHolding &&
      this.localState.isActive !== false &&
      this.localState.contributions.length > 0
    );
    const effectiveCustom =
      mode === "single"
        ? customComposition !== undefined
          ? customComposition
          : this.localState.customComposition
        : undefined;
    const computedSlots =
      isCurrentlyHolding && mode === "all" && this.localState.slots && this.localState.slots.length > 0
        ? this.localState.slots
        : computeBouquetSlots(
            this.localState.primaryFlower || "rose",
            this.localState.secondaryFlower || "rose",
            effectiveCustom,
          );

    this.localState = {
      ...this.localState,
      activeCompositionMode: mode,
      activeCompositionId: compositionId || this.localState.activeCompositionId,
      customComposition: effectiveCustom,
      customCatalog: customCatalog !== undefined ? customCatalog : this.localState.customCatalog,
      version: this.localState.version + 1,
      lastUpdated: timestamp,
      slots: computedSlots,
    };

    return {
      type: "BOUQUET_COMPOSITION_SET",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      version: this.localState.version,
      compositionMode: mode,
      compositionId: compositionId || this.localState.activeCompositionId,
      customComposition: effectiveCustom,
      customCatalog,
      slots: computedSlots,
    };
  }

  /**
   * Gracefully handles a remote participant disconnecting: removes only their remote bouquet,
   * leaving the local participant's bouquet 100% intact.
   */
  public handleRemoteDisconnect(peerId: string): boolean {
    let changed = false;
    if (this.remoteStates.has(peerId)) {
      this.remoteStates.delete(peerId);
      this.remoteContributionIds.delete(peerId);
      this.remoteLastSeq.delete(peerId);
      this.remoteLastMoveSeq.delete(peerId);
      changed = true;
    }
    // Also reset fallback if single-peer match
    if (this.localState.holderId === peerId) {
      this.localState = {
        ...this.localState,
        isHolding: false,
        holderAnchor: null,
      };
      changed = true;
    }
    return changed;
  }

  /**
   * Creates a state request to query active peers for their bouquet states.
   */
  public createStateRequest(timestamp = Date.now()): BouquetSyncMessage {
    return {
      type: "BOUQUET_STATE_REQ",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
    };
  }

  /**
   * Creates an authoritative state snapshot of the local participant's bouquet.
   */
  public createStateSyncMessage(timestamp = Date.now()): BouquetSyncMessage {
    return {
      type: "BOUQUET_STATE_SYNC",
      senderId: this.clientId,
      ownerId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      version: this.localState.version,
      stateSnapshot: this.createStateSnapshot(),
    };
  }

  /**
   * Ingests, validates, deduplicates, and routes an incoming DataChannel message.
   *
   * Guarantees:
   * - Ignores self-echoed messages.
   * - Movement messages use independent moveSeq checks and never block/drop state messages.
   * - Authoritative state messages use monotonically increasing versioning & deterministic reconciliation.
   * - Missing remote bouquets on movement trigger auto-healing state sync requests.
   * - localState is 100% immune to remote messages.
   * - Simultaneous bouquets are preserved independently.
   */
  public processIncomingMessage(
    msg: BouquetSyncMessage,
    senderIdentity?: string,
  ): {
    stateChanged: boolean;
    newContribution?: BouquetContribution;
    requiresStateSyncReply?: boolean;
    targetOwnerId?: string;
  } {
    // 1. Ignore self-echoed messages
    if (msg.senderId === this.clientId || (senderIdentity && senderIdentity === this.clientId)) {
      return { stateChanged: false };
    }

    const peerId = senderIdentity || msg.senderId;

    // 2. Peer requesting state sync reply (late join, reconnect, or auto-healing recovery)
    if (msg.type === "BOUQUET_STATE_REQ") {
      logBouquetSync("DECISION", {
        senderId: peerId,
        type: msg.type,
        seq: msg.seq,
        version: msg.version,
        status: "ACCEPTED",
        reason: "Peer requested authoritative state snapshot",
      });
      return { stateChanged: false, requiresStateSyncReply: true };
    }

    // 3. Continuous holder movement (BOUQUET_MOVE)
    // Filtered by independent moveSeq (or seq fallback) to prevent dropping state changes
    if (msg.type === "BOUQUET_MOVE") {
      const lastSeq = this.remoteLastSeq.get(peerId) || 0;
      const lastMoveSeq = this.remoteLastMoveSeq.get(peerId) || 0;

      if (msg.moveSeq !== undefined) {
        if (msg.moveSeq <= lastMoveSeq && msg.moveSeq !== 0) {
          return { stateChanged: false };
        }
        this.remoteLastMoveSeq.set(peerId, msg.moveSeq);
      } else {
        // Fallback for legacy messages without moveSeq: filter against general remoteLastSeq
        if (msg.seq <= lastSeq && msg.seq !== 0) {
          return { stateChanged: false };
        }
      }
      this.remoteLastSeq.set(peerId, Math.max(lastSeq, msg.seq));

      const existingPeer = this.remoteStates.get(peerId);
      if (!existingPeer || !existingPeer.isActive || existingPeer.contributions.length === 0) {
        // Self-healing: peer is moving a bouquet that we do not have or is inactive.
        // Request immediate state sync from this peer!
        logBouquetSync("DECISION", {
          senderId: peerId,
          type: msg.type,
          seq: msg.seq,
          version: msg.version,
          status: "AUTO_HEAL_REQUESTED",
          reason: "Received movement for missing or inactive peer bouquet; requesting state sync",
        });
        return { stateChanged: false, requiresStateSyncReply: true };
      }

      const updatedPeerState: SharedBouquetState = {
        ...existingPeer,
        holderAnchor: msg.anchor !== undefined ? msg.anchor : existingPeer.holderAnchor,
        isHolding: msg.isHolding ?? existingPeer.isHolding,
        lastUpdated: Math.max(existingPeer.lastUpdated, msg.timestamp),
      };
      this.remoteStates.set(peerId, updatedPeerState);
      return { stateChanged: true, targetOwnerId: peerId };
    }

    // Update general sequence tracker for this peer
    const lastSeq = this.remoteLastSeq.get(peerId) || 0;
    this.remoteLastSeq.set(peerId, Math.max(lastSeq, msg.seq));

    // For state-changing messages (BOUQUET_STATE_SYNC, BOUQUET_CONTRIBUTE, BOUQUET_CLEAR, BOUQUET_COMPOSITION_SET),
    // we use authoritative versioning and reconciliation, NEVER monotonic movement sequence filtering!
    const existingPeer = this.remoteStates.get(peerId);

    // 4. Ingest authoritative full remote state snapshot (BOUQUET_STATE_SYNC)
    if (msg.type === "BOUQUET_STATE_SYNC" && msg.stateSnapshot) {
      const snap = msg.stateSnapshot;
      const isStale = existingPeer && snap.version < existingPeer.version;
      const isDuplicate =
        existingPeer &&
        snap.version === existingPeer.version &&
        snap.contributions.length <= existingPeer.contributions.length;

      if (isStale || isDuplicate) {
        logBouquetSync("DECISION", {
          senderId: peerId,
          type: msg.type,
          seq: msg.seq,
          version: snap.version,
          status: isStale ? "STALE_VERSION_DROPPED" : "DUPLICATE_SNAPSHOT_DROPPED",
          reason: `Snapshot v${snap.version} <= existing v${existingPeer?.version}`,
        });
        return { stateChanged: false };
      }

      const reconciled = reconcileContributions(snap.contributions);
      const latest = reconciled.length > 0 ? reconciled[reconciled.length - 1] : undefined;
      const newVersion = Math.max(existingPeer?.version || 0, snap.version);
      const isPeerCurrentlyHolding = Boolean(
        existingPeer &&
        existingPeer.holderId === peerId &&
        existingPeer.isHolding &&
        existingPeer.isActive !== false &&
        existingPeer.contributions.length > 0
      );
      const resolvedPrimary =
        isPeerCurrentlyHolding && existingPeer?.primaryFlower
          ? existingPeer.primaryFlower
          : (snap.primaryFlower ?? latest?.flower ?? "rose");
      const resolvedSecondary =
        isPeerCurrentlyHolding && existingPeer?.secondaryFlower
          ? existingPeer.secondaryFlower
          : (snap.secondaryFlower ?? latest?.secondaryFlower ?? latest?.flower ?? "rose");
      const resolvedSlots =
        isPeerCurrentlyHolding && existingPeer?.slots && existingPeer.slots.length > 0
          ? existingPeer.slots
          : (snap.slots ??
            msg.slots ??
            computeBouquetSlots(resolvedPrimary, resolvedSecondary, snap.customComposition));

      const newPeerState: SharedBouquetState = {
        contributions: reconciled,
        ownerId: peerId,
        holderId: peerId,
        holderAnchor: snap.holderAnchor ? { ...snap.holderAnchor } : null,
        isHolding: snap.isHolding,
        isActive: snap.isActive ?? (reconciled.length > 0),
        version: newVersion,
        lastUpdated: Math.max(existingPeer?.lastUpdated || 0, snap.lastUpdated),
        primaryFlower: resolvedPrimary,
        secondaryFlower: resolvedSecondary,
        activeCompositionMode: snap.activeCompositionMode ?? existingPeer?.activeCompositionMode ?? "all",
        activeCompositionId: snap.activeCompositionId ?? existingPeer?.activeCompositionId ?? "lily_rose",
        customComposition: snap.customComposition ?? existingPeer?.customComposition,
        customCatalog: snap.customCatalog ?? existingPeer?.customCatalog,
        slots: resolvedSlots,
      };

      this.remoteStates.set(peerId, newPeerState);
      this.remoteContributionIds.set(peerId, new Set(reconciled.map((c) => c.id)));

      logBouquetSync("DECISION", {
        senderId: peerId,
        type: msg.type,
        seq: msg.seq,
        version: newVersion,
        status: "SNAPSHOT_APPLIED",
        reason: `${reconciled.length} flowers reconciled, active: ${newPeerState.isActive}`,
      });

      return { stateChanged: true, targetOwnerId: peerId };
    }

    // 5. Ingest remote contribution to peer's bouquet (BOUQUET_CONTRIBUTE)
    if (msg.type === "BOUQUET_CONTRIBUTE" && msg.contribution) {
      const c = msg.contribution;

      let peerContribSet = this.remoteContributionIds.get(peerId);
      if (!peerContribSet) {
        peerContribSet = new Set<string>();
        this.remoteContributionIds.set(peerId, peerContribSet);
      }

      // If full state snapshot is included, merge contributions for guaranteed completeness
      const allContribs: BouquetContribution[] = msg.stateSnapshot
        ? [...msg.stateSnapshot.contributions]
        : existingPeer
          ? [...existingPeer.contributions]
          : [];

      if (!allContribs.some((item) => item.id === c.id)) {
        allContribs.push(c);
      }

      const reconciled = reconcileContributions(allContribs);
      const isNewContribution = !peerContribSet.has(c.id);
      for (const item of reconciled) {
        peerContribSet.add(item.id);
      }

      const peerBase = existingPeer || this.createInitialBouquetState(peerId);
      const targetVersion = msg.version !== undefined
        ? Math.max(peerBase.version + 1, msg.version)
        : peerBase.version + 1;

      const isPeerCurrentlyHolding = Boolean(
        existingPeer &&
        existingPeer.holderId === peerId &&
        existingPeer.isHolding &&
        existingPeer.isActive !== false &&
        existingPeer.contributions.length > 0
      );
      const resolvedPrimary =
        isPeerCurrentlyHolding && existingPeer?.primaryFlower
          ? existingPeer.primaryFlower
          : (msg.primaryFlower ?? msg.stateSnapshot?.primaryFlower ?? c.flower);
      const resolvedSecondary =
        isPeerCurrentlyHolding && existingPeer?.secondaryFlower
          ? existingPeer.secondaryFlower
          : (msg.secondaryFlower ?? msg.stateSnapshot?.secondaryFlower ?? c.secondaryFlower ?? c.flower);
      const resolvedSlots =
        isPeerCurrentlyHolding && existingPeer?.slots && existingPeer.slots.length > 0
          ? existingPeer.slots
          : (msg.slots ??
            msg.stateSnapshot?.slots ??
            computeBouquetSlots(
              resolvedPrimary,
              resolvedSecondary,
              msg.customComposition ?? msg.stateSnapshot?.customComposition
            ));

      const updatedPeerState: SharedBouquetState = {
        ...peerBase,
        contributions: reconciled,
        ownerId: peerId,
        holderId: peerId,
        holderAnchor: msg.anchor !== undefined ? msg.anchor : peerBase.holderAnchor,
        isHolding: msg.isHolding ?? true,
        isActive: true,
        version: targetVersion,
        lastUpdated: Math.max(peerBase.lastUpdated, msg.timestamp),
        primaryFlower: resolvedPrimary,
        secondaryFlower: resolvedSecondary,
        activeCompositionMode: msg.compositionMode ?? peerBase.activeCompositionMode ?? "all",
        activeCompositionId: msg.compositionId ?? peerBase.activeCompositionId ?? "lily_rose",
        customComposition: msg.customComposition ?? peerBase.customComposition,
        customCatalog: msg.customCatalog ?? peerBase.customCatalog,
        slots: resolvedSlots,
      };

      this.remoteStates.set(peerId, updatedPeerState);

      logBouquetSync("DECISION", {
        senderId: peerId,
        type: msg.type,
        seq: msg.seq,
        version: targetVersion,
        status: isNewContribution ? "CONTRIBUTION_ADDED" : "CONTRIBUTION_UPDATED",
        reason: `Total flowers: ${reconciled.length}`,
      });

      return {
        stateChanged: true,
        newContribution: isNewContribution ? c : undefined,
        targetOwnerId: peerId,
      };
    }

    // 6. Ingest remote composition activation (BOUQUET_COMPOSITION_SET)
    if (msg.type === "BOUQUET_COMPOSITION_SET") {
      const peerBase = existingPeer || this.createInitialBouquetState(peerId);
      const mode = msg.compositionMode ?? peerBase.activeCompositionMode;
      const targetVersion = msg.version !== undefined
        ? Math.max(peerBase.version + 1, msg.version)
        : peerBase.version + 1;
      const effectiveCustom =
        mode === "single"
          ? msg.customComposition !== undefined
            ? msg.customComposition
            : peerBase.customComposition
          : undefined;
      const isPeerCurrentlyHolding = Boolean(
        peerBase.holderId === peerId &&
        peerBase.isHolding &&
        peerBase.isActive !== false &&
        peerBase.contributions.length > 0
      );
      const resolvedSlots =
        isPeerCurrentlyHolding && mode === "all" && peerBase.slots && peerBase.slots.length > 0
          ? peerBase.slots
          : (msg.slots ??
            computeBouquetSlots(
              peerBase.primaryFlower || "rose",
              peerBase.secondaryFlower || "rose",
              effectiveCustom
            ));

      const updatedPeerState: SharedBouquetState = {
        ...peerBase,
        activeCompositionMode: mode,
        activeCompositionId: msg.compositionId ?? peerBase.activeCompositionId,
        customComposition: effectiveCustom,
        customCatalog: msg.customCatalog !== undefined ? msg.customCatalog : peerBase.customCatalog,
        version: targetVersion,
        lastUpdated: msg.timestamp,
        slots: resolvedSlots,
      };
      this.remoteStates.set(peerId, updatedPeerState);

      logBouquetSync("DECISION", {
        senderId: peerId,
        type: msg.type,
        seq: msg.seq,
        version: targetVersion,
        status: "COMPOSITION_SET",
      });

      return { stateChanged: true, targetOwnerId: peerId };
    }

    // 7. Ingest remote bouquet clear (BOUQUET_CLEAR)
    if (msg.type === "BOUQUET_CLEAR") {
      if (existingPeer) {
        if (msg.version !== undefined && msg.version < existingPeer.version) {
          logBouquetSync("DECISION", {
            senderId: peerId,
            type: msg.type,
            seq: msg.seq,
            version: msg.version,
            status: "STALE_CLEAR_DROPPED",
            reason: `msg.version ${msg.version} < existing ${existingPeer.version}`,
          });
          return { stateChanged: false };
        }

        const targetVersion = msg.version !== undefined
          ? Math.max(existingPeer.version + 1, msg.version)
          : existingPeer.version + 1;

        const clearedPeerState: SharedBouquetState = {
          ...existingPeer,
          contributions: [],
          isActive: false,
          isHolding: false,
          holderAnchor: null,
          version: targetVersion,
          lastUpdated: msg.timestamp,
        };
        this.remoteStates.set(peerId, clearedPeerState);
        this.remoteContributionIds.get(peerId)?.clear();

        logBouquetSync("DECISION", {
          senderId: peerId,
          type: msg.type,
          seq: msg.seq,
          version: targetVersion,
          status: "BOUQUET_CLEARED",
        });

        return { stateChanged: true, targetOwnerId: peerId };
      }
      return { stateChanged: false };
    }

    return { stateChanged: false };
  }
}

export { SharedBouquetManager as ParticipantBouquetManager };
