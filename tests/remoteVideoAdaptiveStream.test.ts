/**
 * remoteVideoAdaptiveStream.test.ts
 *
 * Regression suite verifying LiveKit RemoteVideoTrack adaptiveStream attachment,
 * PiP/layout element swap stability, video-only MediaStream construction, and
 * clean track detachment on unsubscribe/disconnect.
 */

import * as fs from "fs";
import * as path from "path";
import {
  RemoteParticipant,
  RemoteTrackPublication,
  Track,
  type RemoteVideoTrack,
} from "livekit-client";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

class MockVideoElement {
  nodeName = "VIDEO";
  tagName = "VIDEO";
  style: Record<string, string> = {};
  clientWidth: number;
  clientHeight: number;
  offsetWidth: number;
  offsetHeight: number;
  offsetTop = 40;
  offsetLeft = 40;
  offsetParent: unknown = null;
  hidden = false;
  muted = false;
  autoplay = true;
  playsInline = true;
  srcObject: MediaStream | null = null;
  constructor(width = 640, height = 480) {
    this.clientWidth = width;
    this.clientHeight = height;
    this.offsetWidth = width;
    this.offsetHeight = height;
  }
  addEventListener() {}
  removeEventListener() {}
  async play() {}
  pause() {}
}

class TestRemoteParticipant extends RemoteParticipant {
  public registerPublication(publication: RemoteTrackPublication): void {
    this.addTrackPublication(publication);
  }
}

class MockMediaStream {
  id = `mock-stream-${Math.random().toString(36).slice(2, 7)}`;
  private tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = [...tracks];
  }
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  addTrack(t: MediaStreamTrack) {
    if (!this.tracks.includes(t)) this.tracks.push(t);
  }
  removeTrack(t: MediaStreamTrack) {
    this.tracks = this.tracks.filter((existing) => existing !== t);
  }
  addEventListener() {}
  removeEventListener() {}
}

function installDomMocks() {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDoc = g.document;
  const prevHtmlVideo = g.HTMLVideoElement;
  const prevHtmlAudio = g.HTMLAudioElement;
  const prevMediaStream = g.MediaStream;
  const prevGetComputedStyle = g.getComputedStyle;
  const prevIO = g.IntersectionObserver;
  const prevRO = g.ResizeObserver;

  let intersectionCb: ((entries: Array<{ target: unknown; isIntersecting: boolean }>) => void) | null =
    null;

  g.HTMLVideoElement = MockVideoElement;
  g.HTMLAudioElement = class {};
  g.MediaStream = MockMediaStream;
  g.window = {
    innerWidth: 1280,
    innerHeight: 720,
    pageXOffset: 0,
    pageYOffset: 0,
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  g.document = {
    pictureInPictureElement: null,
    hidden: false,
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {},
    createElement: () => new MockVideoElement(),
  };
  g.getComputedStyle = () => ({ display: "block" });
  g.IntersectionObserver = class {
    constructor(cb: (entries: Array<{ target: unknown; isIntersecting: boolean }>) => void) {
      intersectionCb = cb;
    }
    observe() {}
    unobserve() {}
  };
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
  };

  return {
    triggerIntersect: (target: unknown, isIntersecting: boolean) => {
      intersectionCb?.([{ target, isIntersecting }]);
    },
    restore: () => {
      g.window = prevWindow;
      g.document = prevDoc;
      g.HTMLVideoElement = prevHtmlVideo;
      g.HTMLAudioElement = prevHtmlAudio;
      g.MediaStream = prevMediaStream;
      g.getComputedStyle = prevGetComputedStyle;
      g.IntersectionObserver = prevIO;
      g.ResizeObserver = prevRO;
    },
  };
}

function createFakeVideoTrack() {
  return {
    id: "remote-video-track-1",
    kind: "video",
    readyState: "live",
    enabled: true,
    muted: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    stop: () => {},
  } as unknown as MediaStreamTrack;
}

async function runTests() {
  console.log("🧪 Running Remote Video AdaptiveStream & Playback Regression Tests...\n");
  const env = installDomMocks();

  try {
    // ── Test 1: Unattached RemoteVideoTrack with adaptiveStream disables SFU video ──
    {
      const sentSettings: Array<{ disabled?: boolean }> = [];
      const signalClient = {
        sendUpdateTrackSettings: (s: { disabled?: boolean }) => sentSettings.push(s),
        sendUpdateSubscription: () => {},
      };
      const rp = new TestRemoteParticipant(
        signalClient as never,
        "PA_1",
        "partner",
        "Partner",
      );
      const pub = new RemoteTrackPublication(Track.Kind.Video, {
        sid: "TR_V_1",
        type: Track.Kind.Video,
        name: "camera",
        muted: false,
        width: 1280,
        height: 720,
        simulcast: true,
        source: Track.Source.Camera,
      } as never, true);
      rp.registerPublication(pub);

      const mediaTrack = createFakeVideoTrack();
      const subscribedPub = rp.addSubscribedMediaTrack(
        mediaTrack,
        "TR_V_1",
        new MockMediaStream([mediaTrack]) as unknown as MediaStream,
        { getStats: async () => new Map() } as never,
        {},
      )!;
      const track = subscribedPub.track as RemoteVideoTrack;
      track.setStreamState(Track.StreamState.Active);

      assert(
        sentSettings.some((s) => s.disabled === true),
        "Baseline reproduction: unattached RemoteVideoTrack sends UpdateTrackSettings(disabled=true)",
      );
      track.stopMonitor();
      pub.setTrack(undefined);
    }

    // ── Test 2: Attached RemoteVideoTrack stays enabled and preserves visibility across PiP swap ──
    {
      const sentSettings: Array<{ disabled?: boolean; width?: number; height?: number }> = [];
      const signalClient = {
        sendUpdateTrackSettings: (s: { disabled?: boolean; width?: number; height?: number }) =>
          sentSettings.push({ disabled: s.disabled, width: s.width, height: s.height }),
        sendUpdateSubscription: () => {},
      };
      const rp = new TestRemoteParticipant(
        signalClient as never,
        "PA_2",
        "partner",
        "Partner",
      );
      const pub = new RemoteTrackPublication(Track.Kind.Video, {
        sid: "TR_V_2",
        type: Track.Kind.Video,
        name: "camera",
        muted: false,
        width: 1280,
        height: 720,
        simulcast: true,
        source: Track.Source.Camera,
      } as never, true);
      rp.registerPublication(pub);

      const mediaTrack = createFakeVideoTrack();
      const subscribedPub = rp.addSubscribedMediaTrack(
        mediaTrack,
        "TR_V_2",
        new MockMediaStream([mediaTrack]) as unknown as MediaStream,
        { getStats: async () => new Map() } as never,
        {},
      )!;
      const track = subscribedPub.track as RemoteVideoTrack;

      const el1 = new MockVideoElement() as unknown as HTMLVideoElement;
      // Pre-populate srcObject as VideoParticipantPanel does, verifying LiveKit reuses it
      const existingStream = new MockMediaStream([mediaTrack]) as unknown as MediaStream;
      el1.srcObject = existingStream;

      track.attach(el1);
      env.triggerIntersect(el1, true);
      track.setStreamState(Track.StreamState.Active);

      await new Promise((r) => setTimeout(r, 140));

      assert(el1.srcObject === existingStream, "track.attach reuses matching MediaStream without churn");
      assert(pub.isEnabled === true, "Attached RemoteVideoTrack keeps publication.isEnabled === true");
      assert(
        sentSettings.every((s) => s.disabled === false),
        "Attached RemoteVideoTrack never emits disabled=true to SFU",
      );
      assert(
        sentSettings.some((s) => (s.width ?? 0) >= 640 && (s.height ?? 0) >= 480),
        "AdaptiveStream signals actual rendered video dimensions to SFU",
      );

      // Simulate mobile PiP swap: attach new element before detaching old element
      const el2 = new MockVideoElement(144, 208) as unknown as HTMLVideoElement;
      track.attach(el2);
      env.triggerIntersect(el2, true);
      track.detach(el1);

      await new Promise((r) => setTimeout(r, 140));

      assert(
        pub.isEnabled === true && sentSettings.every((s) => s.disabled === false),
        "Attaching replacement element before detaching old prevents disabled=true flicker on PiP swap",
      );

      track.detach(el2);
      track.stopMonitor();
      pub.setTrack(undefined);
    }

    // ── Test 3: Source wiring guarantees in useLiveKitRoom, VideoCallRoom, VideoParticipantPanel ──
    {
      const useLiveKitSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/hooks/useLiveKitRoom.ts"),
        "utf-8",
      );
      const videoCallSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/components/call/VideoCallRoom.tsx"),
        "utf-8",
      );
      const panelSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/components/call/VideoParticipantPanel.tsx"),
        "utf-8",
      );

      assert(
        useLiveKitSrc.includes("syncRemoteVideoAttachment") &&
          useLiveKitSrc.includes("track.attach(element)"),
        "useLiveKitRoom attaches remote video track to mounted HTMLVideoElement",
      );
      assert(
        useLiveKitSrc.includes("remoteVideoElement") &&
          videoCallSrc.includes("remoteVideoElement: remoteVideoEl"),
        "VideoCallRoom passes active remoteVideoEl into useLiveKitRoom",
      );
      assert(
        useLiveKitSrc.includes("getAudioTracks().length === 0") &&
          /<video[\s\S]*?\bmuted\b(?!=\{)/.test(panelSrc),
        "Remote <video> stays video-only and muted so audio plays exclusively via audioElementRef without autoplay blocking",
      );
    }
  } finally {
    env.restore();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
