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

/**
 * Complete synchronized state of the ONE shared bouquet.
 */
export interface SharedBouquetState {
  /** Complete, append-only history of all contributed flowers */
  contributions: BouquetContribution[];
  /** Participant ID of whoever most recently contributed (the current holder) */
  holderId: string | null;
  /** Current normalized two-hand anchor of the holder */
  holderAnchor: TwoHandAnchor | null;
  /** Whether the holder's hands are currently in the holding/offering posture */
  isHolding: boolean;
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
}

/**
 * Action types supported over the bouquet DataChannel.
 */
export type BouquetSyncAction =
  | "BOUQUET_CONTRIBUTE"
  | "BOUQUET_MOVE"
  | "BOUQUET_STATE_REQ"
  | "BOUQUET_STATE_SYNC"
  | "BOUQUET_COMPOSITION_SET";

/**
 * DataChannel payload schema for shared bouquet synchronization.
 */
export interface BouquetSyncMessage {
  type: BouquetSyncAction;
  senderId: string;
  timestamp: number;
  seq: number;
  contribution?: BouquetContribution;
  holderId?: string | null;
  anchor?: TwoHandAnchor | null;
  isHolding?: boolean;
  stateSnapshot?: SharedBouquetState;
  compositionMode?: LiveKitBouquetMode;
  compositionId?: BouquetCompositionId;
  customComposition?: SerializedCompositionConfig;
  customCatalog?: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>>;
}

export const BOUQUET_SYNC_TOPIC = "mi-amor:bouquet-sync";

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
    (item.holderAnchor === null || isValidAnchor(item.holderAnchor)) &&
    typeof item.isHolding === "boolean" &&
    typeof item.version === "number" &&
    Number.isFinite(item.version) &&
    typeof item.lastUpdated === "number" &&
    Number.isFinite(item.lastUpdated)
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
      type !== "BOUQUET_COMPOSITION_SET"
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
    }

    return parsed as BouquetSyncMessage;
  } catch {
    return null;
  }
}

/**
 * Deterministic Shared Bouquet State Manager.
 *
 * Implements the complete single-bouquet state machine, local contributions,
 * remote message ingestion, deduplication, conflict reconciliation, and late-join recovery.
 */
export class SharedBouquetManager {
  private state: SharedBouquetState;
  private clientId: string;
  private clientName: string;
  private localSeq = 0;
  private remoteLastSeq: Map<string, number> = new Map();
  private contributionIds: Set<string> = new Set();

  constructor(
    clientId: string,
    clientName = "You",
    initialState?: Partial<SharedBouquetState>,
  ) {
    this.clientId = clientId;
    this.clientName = clientName;

    const initialContributions = reconcileContributions(initialState?.contributions || []);
    for (const c of initialContributions) {
      this.contributionIds.add(c.id);
    }
    const latestContribution = initialContributions.length > 0 ? initialContributions[initialContributions.length - 1] : undefined;

    this.state = {
      contributions: initialContributions,
      holderId: initialState?.holderId ?? (latestContribution ? latestContribution.contributorId : null),
      holderAnchor: initialState?.holderAnchor ?? null,
      isHolding: initialState?.isHolding ?? false,
      version: initialState?.version ?? (initialContributions.length > 0 ? initialContributions.length : 0),
      lastUpdated: initialState?.lastUpdated ?? Date.now(),
      primaryFlower: initialState?.primaryFlower ?? latestContribution?.flower ?? "rose",
      secondaryFlower: initialState?.secondaryFlower ?? latestContribution?.secondaryFlower ?? latestContribution?.flower ?? "rose",
      activeCompositionMode: initialState?.activeCompositionMode ?? "all",
      activeCompositionId: initialState?.activeCompositionId ?? "lily_rose",
      customComposition: initialState?.customComposition,
      customCatalog: initialState?.customCatalog,
    };
  }

  /**
   * Returns a clean, read-only snapshot of the current shared bouquet state.
   */
  public getState(): Readonly<SharedBouquetState> {
    return this.state;
  }

  /**
   * Returns the local participant/client identity.
   */
  public getClientId(): string {
    return this.clientId;
  }

  /**
   * Updates the local participant identity and display name (e.g. after LiveKit session connects).
   */
  public setClientId(clientId: string, clientName?: string): void {
    this.clientId = clientId;
    if (clientName) {
      this.clientName = clientName;
    }
  }

  /**
   * Returns whether the local participant is the active bouquet holder.
   */
  public isLocalHolder(): boolean {
    return this.state.holderId === this.clientId;
  }

  /**
   * Creates and commits a new contribution from the local participant.
   * Advances the bouquet version and transfers holder status to the local participant.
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
      this.state.contributions.length,
      timestamp,
      secFlower,
    );

    this.contributionIds.add(contribution.id);
    const updatedContributions = reconcileContributions([...this.state.contributions, contribution]);

    this.state = {
      ...this.state,
      contributions: updatedContributions,
      holderId: this.clientId,
      holderAnchor: anchor !== undefined ? anchor : this.state.holderAnchor,
      isHolding: true,
      version: this.state.version + 1,
      lastUpdated: timestamp,
      primaryFlower: flower,
      secondaryFlower: secFlower,
    };

    const message: BouquetSyncMessage = {
      type: "BOUQUET_CONTRIBUTE",
      senderId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      contribution,
      holderId: this.clientId,
      anchor: this.state.holderAnchor,
      isHolding: true,
    };

    return { contribution, message };
  }

  /**
   * Updates the holder's two-hand midpoint anchor and holding posture.
   * Returns a BOUQUET_MOVE message to broadcast if local user is the current holder.
   */
  public setHolderAnchor(
    anchor: TwoHandAnchor | null,
    isHolding = true,
    timestamp = Date.now(),
  ): BouquetSyncMessage | null {
    if (!this.isLocalHolder()) {
      return null;
    }

    this.state = {
      ...this.state,
      holderAnchor: anchor,
      isHolding,
      lastUpdated: timestamp,
    };

    return {
      type: "BOUQUET_MOVE",
      senderId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      holderId: this.clientId,
      anchor,
      isHolding,
    };
  }

  /**
   * Updates the holder's active holding state (e.g. cupped hands detected vs hands separated/lost).
   */
  public setHolderHolding(
    isHolding: boolean,
    timestamp = Date.now(),
  ): BouquetSyncMessage | null {
    if (!this.isLocalHolder()) {
      return null;
    }
    if (this.state.isHolding === isHolding) {
      return null;
    }

    this.state = {
      ...this.state,
      isHolding,
      lastUpdated: timestamp,
    };

    return {
      type: "BOUQUET_MOVE",
      senderId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      holderId: this.clientId,
      anchor: this.state.holderAnchor,
      isHolding,
    };
  }

  /**
   * Gracefully handles a remote participant disconnecting, clearing stale remote holding state.
   */
  public handleRemoteDisconnect(peerId: string, timestamp = Date.now()): boolean {
    if (this.state.holderId === peerId) {
      this.state = {
        ...this.state,
        isHolding: false,
        holderAnchor: null,
        lastUpdated: timestamp,
      };
      return true;
    }
    return false;
  }

  /**
   * Creates a BOUQUET_STATE_REQ message to query active peers for the bouquet state
   * upon initial room entry or reconnection.
   */
  public createStateRequest(timestamp = Date.now()): BouquetSyncMessage {
    return {
      type: "BOUQUET_STATE_REQ",
      senderId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
    };
  }

  /**
   * Activates a new LiveKit bouquet composition or mode and produces a synchronization message.
   */
  public setCompositionActivation(
    mode: LiveKitBouquetMode,
    compositionId?: BouquetCompositionId,
    customComposition?: SerializedCompositionConfig,
    customCatalog?: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>>,
    timestamp = Date.now(),
  ): BouquetSyncMessage {
    this.state = {
      ...this.state,
      activeCompositionMode: mode,
      activeCompositionId: compositionId || this.state.activeCompositionId,
      customComposition: mode === "single" ? (customComposition !== undefined ? customComposition : this.state.customComposition) : undefined,
      customCatalog: customCatalog !== undefined ? customCatalog : this.state.customCatalog,
      version: this.state.version + 1,
      lastUpdated: timestamp,
    };

    return {
      type: "BOUQUET_COMPOSITION_SET",
      senderId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      compositionMode: mode,
      compositionId: compositionId || this.state.activeCompositionId,
      customComposition: mode === "single" ? customComposition : undefined,
      customCatalog,
    };
  }

  /**
   * Creates an authoritative BOUQUET_STATE_SYNC snapshot message to reply to
   * peer state requests or reconcile diverged peers.
   */
  public createStateSyncMessage(timestamp = Date.now()): BouquetSyncMessage {
    return {
      type: "BOUQUET_STATE_SYNC",
      senderId: this.clientId,
      timestamp,
      seq: ++this.localSeq,
      stateSnapshot: {
        contributions: this.state.contributions.map((c) => ({ ...c })),
        holderId: this.state.holderId,
        holderAnchor: this.state.holderAnchor ? { ...this.state.holderAnchor } : null,
        isHolding: this.state.isHolding,
        version: this.state.version,
        lastUpdated: this.state.lastUpdated,
        primaryFlower: this.state.primaryFlower,
        secondaryFlower: this.state.secondaryFlower,
        activeCompositionMode: this.state.activeCompositionMode,
        activeCompositionId: this.state.activeCompositionId,
        customComposition: this.state.customComposition,
        customCatalog: this.state.customCatalog,
      },
    };
  }

  /**
   * Ingests, validates, deduplicates, and reconciles an incoming DataChannel message.
   *
   * Guarantees:
   * - Ignores self-echoed messages.
   * - Deduplicates retransmitted contributions.
   * - Reconciles simultaneous contributions without losing either one.
   * - Merges late-join and reconnect state snapshots without dropping local contributions.
   */
  public processIncomingMessage(msg: BouquetSyncMessage): {
    stateChanged: boolean;
    newContribution?: BouquetContribution;
    requiresStateSyncReply?: boolean;
  } {
    // 1. Ignore self-echoed messages
    if (msg.senderId === this.clientId) {
      return { stateChanged: false };
    }

    // 2. Monotonic sequence filtering per remote peer
    const lastSeq = this.remoteLastSeq.get(msg.senderId) || 0;
    if (msg.seq <= lastSeq && msg.type !== "BOUQUET_STATE_REQ") {
      // Out-of-order or duplicate packet
      return { stateChanged: false };
    }
    this.remoteLastSeq.set(msg.senderId, msg.seq);

    // 3. Peer is requesting current state (late join or reconnect)
    if (msg.type === "BOUQUET_STATE_REQ") {
      return { stateChanged: false, requiresStateSyncReply: true };
    }

    // 4. Ingest full state snapshot (from late join or reconnect)
    if (msg.type === "BOUQUET_STATE_SYNC" && msg.stateSnapshot) {
      const snap = msg.stateSnapshot;

      // Stale or empty late-join protection:
      // If local node already has active contributions and incoming snapshot has NONE,
      // never allow the empty snapshot to clear local contributions or holder state.
      if (this.state.contributions.length > 0 && snap.contributions.length === 0) {
        return { stateChanged: false, requiresStateSyncReply: true };
      }

      // Union contributions: never remove existing local contributions!
      const combined = new Map<string, BouquetContribution>();
      for (const c of this.state.contributions) {
        combined.set(c.id, c);
      }
      let addedCount = 0;
      for (const c of snap.contributions) {
        if (!combined.has(c.id)) {
          combined.set(c.id, c);
          this.contributionIds.add(c.id);
          addedCount++;
        }
      }

      const reconciled = reconcileContributions(combined.values());

      // Determine holder: the author of the latest reconciled contribution, or snapshot holder
      let reconciledHolderId = snap.holderId;
      if (reconciled.length > 0) {
        reconciledHolderId = reconciled[reconciled.length - 1].contributorId;
      }

      const isLocalHolder = reconciledHolderId === this.clientId;
      const latestContribution = reconciled.length > 0 ? reconciled[reconciled.length - 1] : undefined;
      const newVersion = Math.max(this.state.version, snap.version) + (addedCount > 0 ? 1 : 0);

      this.state = {
        contributions: reconciled,
        holderId: reconciledHolderId,
        holderAnchor: isLocalHolder
          ? this.state.holderAnchor
          : snap.holderAnchor
          ? { ...snap.holderAnchor }
          : this.state.holderAnchor,
        isHolding: isLocalHolder ? this.state.isHolding : snap.isHolding,
        version: newVersion,
        lastUpdated: Math.max(this.state.lastUpdated, snap.lastUpdated),
        primaryFlower: latestContribution?.flower ?? snap.primaryFlower ?? this.state.primaryFlower ?? "rose",
        secondaryFlower:
          latestContribution?.secondaryFlower ??
          latestContribution?.flower ??
          snap.secondaryFlower ??
          this.state.secondaryFlower ??
          "rose",
        activeCompositionMode: snap.activeCompositionMode ?? this.state.activeCompositionMode,
        activeCompositionId: snap.activeCompositionId ?? this.state.activeCompositionId,
        customComposition: snap.customComposition ?? this.state.customComposition,
        customCatalog: snap.customCatalog ?? this.state.customCatalog,
      };

      return { stateChanged: true };
    }

    // Ingest explicit composition activation from remote peer
    if (msg.type === "BOUQUET_COMPOSITION_SET") {
      const mode = msg.compositionMode ?? this.state.activeCompositionMode;
      this.state = {
        ...this.state,
        activeCompositionMode: mode,
        activeCompositionId: msg.compositionId ?? this.state.activeCompositionId,
        customComposition: mode === "single" ? (msg.customComposition !== undefined ? msg.customComposition : this.state.customComposition) : undefined,
        customCatalog: msg.customCatalog !== undefined ? msg.customCatalog : this.state.customCatalog,
        version: this.state.version + 1,
        lastUpdated: msg.timestamp,
      };
      return { stateChanged: true };
    }

    // 5. Ingest remote contribution
    if (msg.type === "BOUQUET_CONTRIBUTE" && msg.contribution) {
      const c = msg.contribution;

      // Deduplication: ignore if we already have this contribution
      if (this.contributionIds.has(c.id)) {
        return { stateChanged: false };
      }

      this.contributionIds.add(c.id);

      // Reconcile and append contribution without losing any existing items
      const updatedContributions = reconcileContributions([...this.state.contributions, c]);

      // Holder becomes the author of the latest contribution in the reconciled list
      const latestContributor = updatedContributions[updatedContributions.length - 1].contributorId;

      this.state = {
        ...this.state,
        contributions: updatedContributions,
        holderId: latestContributor,
        holderAnchor: msg.anchor !== undefined ? msg.anchor : this.state.holderAnchor,
        isHolding: msg.isHolding ?? true,
        version: this.state.version + 1,
        lastUpdated: Math.max(this.state.lastUpdated, msg.timestamp),
        primaryFlower: c.flower,
        secondaryFlower: c.secondaryFlower ?? c.flower,
      };

      return { stateChanged: true, newContribution: c };
    }

    // 6. Ingest continuous holder hand movement
    if (msg.type === "BOUQUET_MOVE") {
      // Only apply anchor updates if the message sender is the acknowledged holder
      if (this.state.holderId === msg.senderId) {
        this.state = {
          ...this.state,
          holderAnchor: msg.anchor !== undefined ? msg.anchor : this.state.holderAnchor,
          isHolding: msg.isHolding ?? this.state.isHolding,
          lastUpdated: Math.max(this.state.lastUpdated, msg.timestamp),
        };
        return { stateChanged: true };
      }
      return { stateChanged: false };
    }

    return { stateChanged: false };
  }
}
