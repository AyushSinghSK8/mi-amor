/**
 * Type definitions for the mi-amor Video Call Room and Hand Interaction architecture.
 */

export type CallLayout = "desktop" | "mobile";

export type CallConnectionStatus =
  | "idle"
  | "requesting-permissions"
  | "ready"
  | "connecting"
  | "connected"
  | "error";

export interface ParticipantInfo {
  id: string;
  name: string;
  isLocal: boolean;
  stream: MediaStream | null;
  hasAudio: boolean;
  hasVideo: boolean;
  connectionStatus: "connected" | "connecting" | "waiting";
}

/**
 * Hand Gesture Types for future MediaPipe integration.
 * - 'open_palm': Spawns / holds a 3D flower naturally anchored to palm center.
 * - 'closed_fist': Triggers cycling / morphing into the next flower variety with debouncing.
 * - 'pointing' / 'pinch': Reserved for future picking and bouquet placement.
 */
export type HandGesture =
  | "open_palm"
  | "closed_fist"
  | "pointing"
  | "pinch"
  | "none";

export type FlowerVariety =
  | "particle_lily"
  | "rose"
  | "lotus"
  | "jasmine"
  | "sunflower";

export interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHand {
  handedness: "Left" | "Right";
  landmarks: HandLandmark[];
  gesture: HandGesture;
  confidence: number;
  lastGestureChangeTime: number; // For debounce management (e.g. 400ms fist hold)
  anchoredFlower?: {
    variety: FlowerVariety;
    scale: number;
    bloomProgress: number;
    position: [number, number, number];
    rotation: [number, number, number];
  };
}

export interface SharedBouquetState {
  flowers: Array<{
    id: string;
    variety: FlowerVariety;
    contributedBy: "local" | "remote";
    addedAt: number;
    position: [number, number, number];
  }>;
  isComplete: boolean;
}
