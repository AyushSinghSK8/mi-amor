/**
 * kissSyncTypes.ts
 *
 * Lightweight Flying-Kiss Interaction protocol and synchronization types
 * for the mi-amor Video Call Room over LiveKit DataChannel.
 *
 * Principles:
 * 1. Semantic-Only Payload: Transmits lightweight timestamps, sender IDs, and sequence numbers.
 * 2. Deduplication & Cooldown: Rejects duplicate sequence numbers and enforces minimum cooldown intervals.
 * 3. Topic Isolation: Uses isolated DataChannel topic ("mi-amor:kiss-sync") preventing any crosstalk
 *    with flower or bouquet sync channels.
 * 4. Zero Allocation Parsing: Safe JSON parsing with schema validation.
 */

export interface FlyingKissMessage {
  type: "FLYING_KISS";
  senderId: string;
  senderName?: string;
  timestamp: number;
  seq: number;
  /** Normalized mouth origin coordinate [0, 1] in unmirrored sender camera space */
  origin?: { x: number; y: number };
}

export const KISS_SYNC_TOPIC = "mi-amor:kiss-sync";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function sanitizeOrigin(origin: unknown): { x: number; y: number } | undefined {
  if (!origin || typeof origin !== "object") return undefined;
  const candidate = origin as { x?: unknown; y?: unknown };
  if (
    typeof candidate.x === "number" &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === "number" &&
    Number.isFinite(candidate.y)
  ) {
    return {
      x: clamp01(candidate.x),
      y: clamp01(candidate.y),
    };
  }
  return undefined;
}

/**
 * Encodes a FlyingKissMessage into a compact binary Uint8Array payload for DataChannel transmission.
 */
export function encodeFlyingKissMessage(msg: FlyingKissMessage): Uint8Array {
  return encoder.encode(JSON.stringify(msg));
}

/**
 * Safely decodes and validates a binary payload into a FlyingKissMessage.
 * Returns null if the payload is malformed or invalid.
 */
export function decodeFlyingKissMessage(data: Uint8Array): FlyingKissMessage | null {
  try {
    const jsonStr = decoder.decode(data);
    const parsed = JSON.parse(jsonStr);

    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.type === "FLYING_KISS" &&
      typeof parsed.senderId === "string" &&
      typeof parsed.timestamp === "number" &&
      Number.isFinite(parsed.timestamp) &&
      typeof parsed.seq === "number" &&
      Number.isFinite(parsed.seq)
    ) {
      const sanitizedOrigin = sanitizeOrigin(parsed.origin);
      return {
        type: "FLYING_KISS",
        senderId: parsed.senderId,
        senderName: typeof parsed.senderName === "string" ? parsed.senderName : undefined,
        timestamp: parsed.timestamp,
        seq: parsed.seq,
        ...(sanitizedOrigin ? { origin: sanitizedOrigin } : {}),
      };
    }
  } catch {
    // Malformed JSON ignored safely
  }
  return null;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ProjectMouthOriginOptions {
  sender: "local" | "remote";
  layout: "desktop" | "mobile";
  isMirrored: boolean;
  isMobilePiPSwapped?: boolean;
  videoSize?: { width: number; height: number } | null;
  sourcePanelRect?: RectLike | null;
  targetPanelRect?: RectLike | null;
  arenaRect?: RectLike | null;
}

export interface ProjectedKissTrajectory {
  /** Normalized [0, 1] start point within the arena overlay */
  originArena: { x: number; y: number };
  /** Normalized [0, 1] arrival point within the arena overlay */
  targetArena: { x: number; y: number };
}

/**
 * Projects a normalized unmirrored camera mouth coordinate [0, 1] into normalized
 * Arena coordinates [0, 1] accounting for CSS object-cover cropping, horizontal mirroring,
 * and responsive desktop/mobile PiP layouts.
 */
export function projectMouthOriginToArena(
  origin: { x: number; y: number } | null | undefined,
  options: ProjectMouthOriginOptions,
): ProjectedKissTrajectory {
  const {
    sender,
    layout,
    isMirrored,
    isMobilePiPSwapped = false,
    videoSize,
    sourcePanelRect,
    targetPanelRect,
    arenaRect,
  } = options;

  // Resolve fallback panel geometry in Arena [0..1] when DOM rects aren't present
  const fallbackSourceBox: RectLike =
    layout === "desktop"
      ? sender === "local"
        ? { left: 0, top: 0, width: 0.485, height: 1 }
        : { left: 0.515, top: 0, width: 0.485, height: 1 }
      : sender === "local"
        ? isMobilePiPSwapped
          ? { left: 0, top: 0, width: 1, height: 1 }
          : { left: 0.72, top: 0.04, width: 0.24, height: 0.28 }
        : isMobilePiPSwapped
          ? { left: 0.72, top: 0.04, width: 0.24, height: 0.28 }
          : { left: 0, top: 0, width: 1, height: 1 };

  const fallbackTargetBox: RectLike =
    layout === "desktop"
      ? sender === "local"
        ? { left: 0.515, top: 0, width: 0.485, height: 1 }
        : { left: 0, top: 0, width: 0.485, height: 1 }
      : sender === "local"
        ? isMobilePiPSwapped
          ? { left: 0.72, top: 0.04, width: 0.24, height: 0.28 }
          : { left: 0, top: 0, width: 1, height: 1 }
        : isMobilePiPSwapped
          ? { left: 0, top: 0, width: 1, height: 1 }
          : { left: 0.72, top: 0.04, width: 0.24, height: 0.28 };

  const hasValidDomArena = Boolean(arenaRect && arenaRect.width > 10 && arenaRect.height > 10);
  const effectiveSrcPanel: RectLike =
    hasValidDomArena && sourcePanelRect && sourcePanelRect.width > 10 && sourcePanelRect.height > 10 && arenaRect
      ? {
          left: (sourcePanelRect.left - arenaRect.left) / arenaRect.width,
          top: (sourcePanelRect.top - arenaRect.top) / arenaRect.height,
          width: sourcePanelRect.width / arenaRect.width,
          height: sourcePanelRect.height / arenaRect.height,
        }
      : fallbackSourceBox;

  const effectiveTargetPanel: RectLike =
    hasValidDomArena && targetPanelRect && targetPanelRect.width > 10 && targetPanelRect.height > 10 && arenaRect
      ? {
          left: (targetPanelRect.left - arenaRect.left) / arenaRect.width,
          top: (targetPanelRect.top - arenaRect.top) / arenaRect.height,
          width: targetPanelRect.width / arenaRect.width,
          height: targetPanelRect.height / arenaRect.height,
        }
      : fallbackTargetBox;

  const targetArena = {
    x: Math.max(0.08, Math.min(0.92, effectiveTargetPanel.left + effectiveTargetPanel.width * 0.5)),
    y: Math.max(0.10, Math.min(0.88, effectiveTargetPanel.top + effectiveTargetPanel.height * 0.45)),
  };

  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
    return {
      originArena: {
        x: Math.max(0.06, Math.min(0.94, effectiveSrcPanel.left + effectiveSrcPanel.width * 0.5)),
        y: Math.max(0.08, Math.min(0.90, effectiveSrcPanel.top + effectiveSrcPanel.height * 0.55)),
      },
      targetArena,
    };
  }

  // Convert normalized camera coordinate through object-cover aspect crop inside source panel
  const panelW = hasValidDomArena && sourcePanelRect && sourcePanelRect.width > 0 ? sourcePanelRect.width : effectiveSrcPanel.width * 1000;
  const panelH = hasValidDomArena && sourcePanelRect && sourcePanelRect.height > 0 ? sourcePanelRect.height : effectiveSrcPanel.height * 600;

  let unmirroredPanelX = clamp01(origin.x);
  let panelY = clamp01(origin.y);

  if (videoSize && videoSize.width > 0 && videoSize.height > 0 && panelW > 0 && panelH > 0) {
    const videoRatio = videoSize.width / videoSize.height;
    const panelRatio = panelW / panelH;
    let scaleX = panelW;
    let scaleY = panelH;
    let offsetX = 0;
    let offsetY = 0;

    if (videoRatio > panelRatio) {
      scaleY = panelH;
      scaleX = panelH * videoRatio;
      offsetX = (scaleX - panelW) * 0.5;
    } else {
      scaleX = panelW;
      scaleY = panelW / videoRatio;
      offsetY = (scaleY - panelH) * 0.5;
    }

    unmirroredPanelX = (clamp01(origin.x) * scaleX - offsetX) / panelW;
    panelY = (clamp01(origin.y) * scaleY - offsetY) / panelH;
  }

  const panelX = Math.max(0.06, Math.min(0.94, isMirrored ? 1.0 - unmirroredPanelX : unmirroredPanelX));
  const clampedPanelY = Math.max(0.06, Math.min(0.94, panelY));

  return {
    originArena: {
      x: Math.max(0.04, Math.min(0.96, effectiveSrcPanel.left + panelX * effectiveSrcPanel.width)),
      y: Math.max(0.04, Math.min(0.96, effectiveSrcPanel.top + clampedPanelY * effectiveSrcPanel.height)),
    },
    targetArena,
  };
}

/**
 * Manager handling Flying-Kiss cooldown, sequence numbers, and deduplication
 * for both local triggering and incoming peer messages.
 */
export class FlyingKissManager {
  private localSeq = 0;
  private lastTriggerTime = -Infinity;
  private readonly cooldownMs: number;
  private peerLastSeq: Map<string, number> = new Map();

  constructor(cooldownMs = 1500) {
    this.cooldownMs = cooldownMs;
  }

  /**
   * Checks whether a new kiss can be triggered locally.
   */
  public canTrigger(now = Date.now()): boolean {
    return now - this.lastTriggerTime >= this.cooldownMs;
  }

  /**
   * Remaining cooldown in milliseconds.
   */
  public getRemainingCooldown(now = Date.now()): number {
    if (this.lastTriggerTime === -Infinity) return 0;
    const elapsed = now - this.lastTriggerTime;
    return Math.max(0, this.cooldownMs - elapsed);
  }

  /**
   * Creates a new outgoing FlyingKissMessage if cooldown has elapsed.
   * Returns null if cooldown is currently active.
   */
  public createKissMessage(
    senderId: string,
    senderName?: string,
    origin?: { x: number; y: number },
    now = Date.now(),
  ): FlyingKissMessage | null {
    if (!this.canTrigger(now)) {
      return null;
    }

    this.lastTriggerTime = now;
    return {
      type: "FLYING_KISS",
      senderId,
      senderName,
      timestamp: now,
      seq: ++this.localSeq,
      origin,
    };
  }

  /**
   * Processes an incoming FlyingKissMessage from a peer.
   * Enforces sequence deduplication and returns true if the kiss should be displayed.
   */
  public processIncomingKiss(msg: FlyingKissMessage, peerId = msg.senderId): boolean {
    const lastSeq = this.peerLastSeq.get(peerId) || 0;

    // Deduplication check: reject retransmitted or out-of-order duplicate sequence numbers
    if (msg.seq <= lastSeq) {
      return false;
    }

    this.peerLastSeq.set(peerId, msg.seq);
    return true;
  }

  /**
   * Returns the last processed sequence number for a given peer.
   */
  public getPeerLastSeq(peerId: string): number {
    return this.peerLastSeq.get(peerId) || 0;
  }

  /**
   * Returns the current local sequence counter.
   */
  public getLocalSeq(): number {
    return this.localSeq;
  }

  /**
   * Resets peer tracking state on disconnection or room re-entry.
   */
  public resetPeer(peerId: string): void {
    this.peerLastSeq.delete(peerId);
  }

  /**
   * Resets all internal state.
   */
  public reset(): void {
    this.localSeq = 0;
    this.lastTriggerTime = -Infinity;
    this.peerLastSeq.clear();
  }
}
