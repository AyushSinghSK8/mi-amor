/**
 * Flower Synchronization Protocol Types for mi-amor Video Call Room
 *
 * Defines lightweight semantic messages and normalized coordinate payloads
 * exchanged over LiveKit DataChannel.
 *
 * Principles:
 * 1. Normalized Anchors Only: NEVER transmits video frames or raw landmarks.
 * 2. Reliable Discrete Events: SUMMON, DISMISS, CYCLE, STATE_REQ, STATE_SYNC use reliable transport.
 * 3. Throttled Movement: MOVE uses lossy transport throttled to ~15-20fps.
 * 4. Deduplication: Monotonic sequence numbers protect against out-of-order or duplicate delivery.
 * 5. Complete Reconnect/Late-Join Recovery: STATE_REQ / STATE_SYNC recovers active flowers.
 */

import { FlowerType } from "@/components/garden/flowers/types";

export type HandSide = "Left" | "Right";

export interface PalmAnchor {
  x: number; // Normalized MediaPipe X coordinate [0, 1]
  y: number; // Normalized MediaPipe Y coordinate [0, 1]
  z?: number; // Normalized depth coordinate
  span?: number; // Normalized hand span (e.g. wrist to middle MCP) for proportional scaling
  normal?: { x: number; y: number; z: number }; // Normalized 3D palmar surface normal
  vFingerY?: number; // Normalized vertical finger direction component [-1, 1]
}

export interface HandFlowerState {
  flower: FlowerType;
  isSummoned: boolean;
  isDetected: boolean;
  anchor: PalmAnchor | null;
  lastUpdated?: number;
}

export type FlowerSyncAction =
  | "SUMMON"
  | "DISMISS"
  | "CYCLE"
  | "MOVE"
  | "STATE_REQ"
  | "STATE_SYNC";

export interface FlowerSyncMessage {
  type: FlowerSyncAction;
  senderId: string;
  hand?: HandSide;
  flower?: FlowerType;
  isSummoned?: boolean;
  anchor?: PalmAnchor;
  timestamp: number;
  seq: number;
  /** Full snapshot payload for late-join or reconnection recovery */
  snapshot?: {
    Left: {
      flower: FlowerType;
      isSummoned: boolean;
      anchor?: PalmAnchor | null;
    };
    Right: {
      flower: FlowerType;
      isSummoned: boolean;
      anchor?: PalmAnchor | null;
    };
  };
}

export const FLOWER_SYNC_TOPIC = "mi-amor:flower-sync";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encodes a FlowerSyncMessage into a compact Uint8Array for WebRTC DataChannel transport.
 */
export function encodeFlowerSyncMessage(msg: FlowerSyncMessage): Uint8Array {
  const jsonStr = JSON.stringify(msg);
  return encoder.encode(jsonStr);
}

/**
 * Safely decodes a Uint8Array into a typed FlowerSyncMessage.
 * Returns null if the data is corrupt or not matching the expected schema.
 */
export function decodeFlowerSyncMessage(data: Uint8Array): FlowerSyncMessage | null {
  try {
    const jsonStr = decoder.decode(data);
    const parsed = JSON.parse(jsonStr);

    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.type !== "string" ||
      typeof parsed.senderId !== "string"
    ) {
      return null;
    }

    return parsed as FlowerSyncMessage;
  } catch {
    return null;
  }
}
