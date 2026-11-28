/**
 * phase474RuntimeFixesRegression.test.ts
 *
 * Regression tests covering Phase 4.7.4 runtime fixes:
 * - ISSUE 1: React Maximum update depth exceeded (useLiveKitRoom identity stability,
 *            SharedBouquetManager.setClientId idempotency, structural bouquet state comparison,
 *            and real React 19 StrictMode VideoCallRoom render lifecycle).
 * - ISSUE 2: Real-camera flying-kiss / pout detection (slight contraction + protrusion + blendshape
 *            corroboration, full-lipped calibration, mild-pout EMA immunity, and open-mouth/smile rejection).
 * - ISSUE 3 & Diagnostics: Distinguishing non-fatal MediaPipe WASM XNNPACK stderr INFO from real
 *            thrown exceptions, plus complete privacy-safe window.__miAmorRuntimeDiagnostics() telemetry.
 */

import * as fs from "fs";
import * as path from "path";
import * as React from "react";
import { createRoot } from "react-dom/client";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import {
  areSharedBouquetStatesEqual,
  SharedBouquetManager,
} from "../src/lib/call/bouquetSyncTypes";
import { FACE_LM, PoutGestureDetector } from "../src/lib/faceTracking/poutGestureDetector";
import {
  extractHeadPoseFromMatrix,
  FaceLandmarkerManager,
} from "../src/lib/faceTracking/faceLandmarkerManager";
import { FaceBlendshapeScores, FaceLandmarkPoint } from "../src/lib/faceTracking/types";
import {
  MediaPipeHardwareCapabilities,
  MediaPipeVisionRuntime,
  VisionWasmFileset,
} from "../src/lib/mediapipe/visionRuntime";
import {
  createInferenceSchedulerState,
  planInferenceTick,
  recordFaceInferenceDuration,
  recordHandInferenceDuration,
} from "../src/lib/mediapipe/inferenceScheduler";
import {
  recordDevDataPublishOutcome,
  recordDevFacePipelineEvent,
  recordDevPoutEvaluation,
  resetDevDiagnosticsForTests,
  syncDevSchedulerSnapshot,
} from "../src/lib/mediapipe/devDiagnostics";

let passed = 0;
let failed = 0;

function assert(cond: boolean, desc: string, details?: string): void {
  if (cond) {
    console.log(`  ✓ PASS: ${desc}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${desc}${details ? ` - ${details}` : ""}`);
    failed++;
  }
}

function buildSyntheticFace(opts: {
  cx?: number;
  cy?: number;
  faceScale?: number;
  mouthWidthRatio?: number;
  outerHeightRatio?: number;
  innerApertureRatio?: number;
  cornerLiftRatio?: number;
  rollRad?: number;
  yawDeg?: number;
  pitchDeg?: number;
  cheekCompress?: number;
  zProtrusion?: number;
}): FaceLandmarkPoint[] {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.48;
  const scale = opts.faceScale ?? 0.25;
  const wRatio = opts.mouthWidthRatio ?? 0.52;
  const hRatio = opts.outerHeightRatio ?? 0.165;
  const inRatio = opts.innerApertureRatio ?? 0.015;
  const lift = opts.cornerLiftRatio ?? 0.0;
  const roll = opts.rollRad ?? 0.0;
  const yawRad = ((opts.yawDeg ?? 0) * Math.PI) / 180;
  const pitchRad = ((opts.pitchDeg ?? 0) * Math.PI) / 180;
  const cheekCompress = opts.cheekCompress ?? 0;
  const zProt = opts.zProtrusion ?? 0.06;

  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const transform = (lx: number, ly: number, lz = 0): FaceLandmarkPoint => {
    // Rotate around X axis for head pitch (positive pitch = chin forward / upward head tilt)
    const py = ly * cosP + lz * sinP;
    const pz = -ly * sinP + lz * cosP;
    // Rotate around Y axis for realistic head yaw (positive yaw = right outer eye farther in Z)
    const yx = lx * cosY - pz * sinY;
    const yz = lx * sinY + pz * cosY;
    return {
      x: cx + (yx * cosR - py * sinR) * scale,
      y: cy + (yx * sinR + py * cosR) * scale,
      z: yz * scale,
    };
  };

  const landmarks: FaceLandmarkPoint[] = new Array(468);
  for (let i = 0; i < 468; i++) {
    landmarks[i] = transform(0, 0, 0);
  }

  landmarks[FACE_LM.RIGHT_EYE_OUTER] = transform(-0.5, -0.25, 0.08);
  landmarks[FACE_LM.RIGHT_EYE_INNER] = transform(-0.18, -0.25, 0);
  landmarks[FACE_LM.LEFT_EYE_INNER] = transform(0.18, -0.25, 0);
  landmarks[FACE_LM.LEFT_EYE_OUTER] = transform(0.5, -0.25, 0.08);

  const mouthY = 0.25;
  const halfW = wRatio * 0.5;
  const halfH = hRatio * 0.5;
  const halfIn = inRatio * 0.5;
  const farScale = 1 - Math.abs(Math.sin(yawRad)) * cheekCompress;
  const leftCornerHalfW = yawRad >= 0 ? halfW * farScale : halfW;
  const rightCornerHalfW = yawRad < 0 ? halfW * farScale : halfW;

  landmarks[FACE_LM.MOUTH_RIGHT_CORNER] = transform(-rightCornerHalfW, mouthY - lift, 0.02);
  landmarks[FACE_LM.MOUTH_LEFT_CORNER] = transform(leftCornerHalfW, mouthY - lift, 0.02);
  landmarks[FACE_LM.UPPER_LIP_OUTER_CENTER] = transform(0, mouthY - halfH, 0.02 - zProt);
  landmarks[FACE_LM.LOWER_LIP_OUTER_CENTER] = transform(0, mouthY + halfH, 0.02 - zProt);
  landmarks[FACE_LM.UPPER_LIP_INNER_CENTER] = transform(0, mouthY - halfIn, 0.02 - zProt);
  landmarks[FACE_LM.LOWER_LIP_INNER_CENTER] = transform(0, mouthY + halfIn, 0.02 - zProt);

  return landmarks;
}

function makeFakeFileset(tag: string): VisionWasmFileset {
  return {
    wasmLoaderPath: `/mediapipe/wasm/${tag}.js`,
    wasmBinaryPath: `/mediapipe/wasm/${tag}.wasm`,
  };
}

function makeCapabilities(): MediaPipeHardwareCapabilities {
  return {
    hasWebGL2: true,
    hasWebGL1: true,
    isSoftwareRenderer: false,
    webglRenderer: "ANGLE (NVIDIA GeForce RTX 3060)",
    simdSupported: true,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
    maxTextureSize: 16384,
  };
}

function installBrowserDomMocks() {
  const savedKeys = [
    "window",
    "document",
    "navigator",
    "localStorage",
    "HTMLIFrameElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLMediaElement",
    "ResizeObserver",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "fetch",
  ] as const;

  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const key of savedKeys) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const activeTimers = new Set<ReturnType<typeof setTimeout>>();

  class FakeElement {}
  const doc: Record<string, unknown> = {};

  function makeNode(tag: string): Record<string, unknown> {
    const node: Record<string, unknown> = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      style: {},
      children: [] as unknown[],
      parentNode: null,
      ownerDocument: doc,
      clientWidth: 1280,
      clientHeight: 720,
      videoWidth: 0,
      videoHeight: 0,
      readyState: 0,
      paused: true,
      ended: false,
      srcObject: null,
      appendChild(child: Record<string, unknown>) {
        child.parentNode = node;
        (node.children as unknown[]).push(child);
        return child;
      },
      removeChild(child: Record<string, unknown>) {
        child.parentNode = null;
        node.children = (node.children as unknown[]).filter((x) => x !== child);
        return child;
      },
      insertBefore(child: Record<string, unknown>) {
        (node.children as unknown[]).push(child);
        return child;
      },
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
      removeAttribute() {},
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 640,
        height: 480,
        right: 640,
        bottom: 480,
      }),
      getContext: (type: string) => {
        if (type && type.includes("webgl")) {
          return new Proxy(
            {},
            {
              get(_t, prop: string) {
                if (prop === "getExtension") return () => ({});
                if (prop === "getParameter") {
                  return (p: number) =>
                    p === 0x1f02 ? "WebGL 2.0" : p === 0x8b8c ? "WebGL GLSL ES 3.00" : p === 0x8b4c ? 16 : 4096;
                }
                if (prop === "getShaderPrecisionFormat") {
                  return () => ({ rangeMin: 127, rangeMax: 127, precision: 23 });
                }
                if (prop === "getContextAttributes") return () => ({ alpha: true, antialias: true });
                if (prop === "checkFramebufferStatus") return () => 36053;
                if (prop === "getError") return () => 0;
                if (
                  prop === "createShader" ||
                  prop === "createProgram" ||
                  prop === "createBuffer" ||
                  prop === "createTexture" ||
                  prop === "createFramebuffer" ||
                  prop === "createVertexArray" ||
                  prop === "getUniformLocation"
                ) {
                  return () => ({});
                }
                if (prop === "getAttribLocation") return () => 0;
                if (prop === "getProgramParameter" || prop === "getShaderParameter") return () => true;
                if (prop === "getSupportedExtensions") return () => [];
                if (prop === "canvas") return node;
                if (/^[A-Z0-9_]+$/.test(prop)) {
                  if (prop === "VERSION") return 0x1f02;
                  if (prop === "SHADING_LANGUAGE_VERSION") return 0x8b8c;
                  return 1;
                }
                return () => {};
              },
            },
          );
        }
        return {
          clearRect() {},
          drawImage() {},
          getImageData: () => ({ data: new Uint8ClampedArray(16) }),
          beginPath() {},
          roundRect() {},
          fill() {},
          stroke() {},
          fillText() {},
          measureText: () => ({ width: 50 }),
        };
      },
      play: async () => {},
      querySelector: () => null,
    };
    return node;
  }

  Object.assign(doc, {
    createElement: makeNode,
    createElementNS: (_ns: string, tag: string) => makeNode(tag),
    createTextNode: (t: string) => ({ nodeType: 3, data: t, parentNode: null }),
    createComment: (t: string) => ({ nodeType: 8, data: t, parentNode: null }),
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    documentElement: makeNode("html"),
    body: makeNode("body"),
  });

  const win: Record<string, unknown> = {
    HTMLIFrameElement: FakeElement,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    document: doc,
    navigator: { maxTouchPoints: 0, userAgent: "Mozilla/5.0 Chrome/130.0.0.0", hardwareConcurrency: 8 },
    innerWidth: 1280,
    innerHeight: 800,
    location: {
      href: "http://localhost:3000/?scene=call&room=amor-reg01",
      search: "?scene=call&room=amor-reg01",
      origin: "http://localhost:3000",
    },
    history: {
      state: { __NA: true, scene: "call" },
      replaceState(_d: unknown, _u: string, nextUrl?: string) {
        if (nextUrl) {
          const u = new URL(nextUrl, "http://localhost:3000");
          (win.location as Record<string, string>).href = u.toString();
          (win.location as Record<string, string>).search = u.search;
        }
      },
      pushState() {},
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView = win;

  const setGlobal = (k: string, v: unknown) => {
    Object.defineProperty(globalThis, k, {
      value: v,
      configurable: true,
      writable: true,
    });
  };

  setGlobal("window", win);
  setGlobal("document", doc);
  setGlobal("navigator", win.navigator);
  setGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  setGlobal("HTMLIFrameElement", FakeElement);
  setGlobal("HTMLInputElement", FakeElement);
  setGlobal("HTMLTextAreaElement", FakeElement);
  setGlobal("HTMLMediaElement", win.HTMLMediaElement);
  setGlobal("ResizeObserver", win.ResizeObserver);
  setGlobal("requestAnimationFrame", (cb: (ts: number) => void) => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      cb(performance.now());
    }, 16);
    activeTimers.add(id);
    return id;
  });
  setGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => {
    activeTimers.delete(id);
    clearTimeout(id);
  });

  return {
    win,
    doc,
    makeNode,
    restore() {
      for (const timer of activeTimers) {
        clearTimeout(timer);
      }
      activeTimers.clear();
      for (const key of savedKeys) {
        const desc = previous.get(key);
        if (desc) {
          Object.defineProperty(globalThis, key, desc);
        } else {
          delete (globalThis as Record<string, unknown>)[key];
        }
      }
    },
  };
}

async function runTests() {
  console.log("\n🧪 Running Phase 4.7.4 Runtime Fixes Regression Suite...\n");

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 1: ISSUE 1 — React Maximum Update Depth & Bouquet State Idempotency
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("── Group 1: Issue 1 — Render Loop & Identity Stabilization ──");
  {
    const manager = new SharedBouquetManager("local-user", "You");
    const initialState = manager.getLocalState();

    // Multiple identity changes while empty/inactive must NOT mark localState changed or claim holderId
    const changed1 = manager.setClientId("user_alpha", "You");
    const changed2 = manager.setClientId("user_beta", "You");
    const changed3 = manager.setClientId("user_beta", "You");
    const afterEmptyTransitions = manager.getLocalState();

    assert(
      !changed1 && !changed2 && !changed3,
      "SharedBouquetManager.setClientId returns false across empty identity updates (zero state churn)",
    );
    assert(
      afterEmptyTransitions === initialState &&
        afterEmptyTransitions.holderId === null &&
        afterEmptyTransitions.ownerId === "user_beta" &&
        afterEmptyTransitions.contributions.length === 0,
      "Empty bouquet preserves holderId=null and updates ownerId without creating redundant state objects",
    );

    // Structural comparison checks (clones are equal; meaningful changes are detected)
    const cloneA = { ...afterEmptyTransitions, contributions: [] };
    assert(
      areSharedBouquetStatesEqual(afterEmptyTransitions, cloneA),
      "areSharedBouquetStatesEqual treats structurally identical bouquet snapshots as equal",
    );

    // Active bouquet contribution still migrates ownership/holder cleanly on setClientId
    manager.contribute("rose", { x: 0.5, y: 0.6, span: 0.2 }, 1000, "lily");
    const activeBefore = manager.getLocalState();
    assert(
      !areSharedBouquetStatesEqual(cloneA, activeBefore),
      "areSharedBouquetStatesEqual detects new contributions accurately",
    );

    const changedActive = manager.setClientId("user_gamma", "You");
    const activeAfter = manager.getLocalState();
    const changedRedundant = manager.setClientId("user_gamma", "You");
    assert(
      changedActive &&
        !changedRedundant &&
        activeAfter.holderId === "user_gamma" &&
        activeAfter.ownerId === "user_gamma" &&
        activeAfter.contributions[0].contributorId === "user_gamma",
      "Active bouquet migrates holderId/ownerId/contributorId once cleanly on identity update",
    );

    // Clear (auto-disappearance) still creates distinct inequality for React UI update
    manager.clearBouquet(2000);
    assert(
      !areSharedBouquetStatesEqual(activeAfter, manager.getLocalState()) &&
        manager.getLocalState().isActive === false,
      "Bouquet auto-disappearance remains reactive through areSharedBouquetStatesEqual",
    );

    // Verify useLiveKitRoom uses stable fallback ref & equality guard
    const useLiveKitSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/hooks/useLiveKitRoom.ts"),
      "utf-8",
    );
    assert(
      useLiveKitSrc.includes("fallbackLocalIdRef") &&
        useLiveKitSrc.includes("withParticipantPatch"),
      "useLiveKitRoom uses stable per-mount fallbackLocalIdRef and equality-guarded participant updates",
    );

    // Real React 19 StrictMode VideoCallRoom render & LiveKit identity resolution test
    const dom = installBrowserDomMocks();
    const capturedConsoleErrors: string[] = [];
    const origConsoleError = console.error;
    let unmountedCleanly = false;
    try {
      console.error = (...args: unknown[]) => {
        const text = args.map((a) => String(a)).join(" ");
        capturedConsoleErrors.push(text);
        if (text.includes("Maximum update depth exceeded") || text.includes("Router action")) {
          origConsoleError(...args);
        }
      };

      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes("/api/livekit/token")) {
          await new Promise((r) => setTimeout(r, 40));
          return {
            ok: true,
            json: async () => ({ configured: false, identity: "user_tok777" }),
          } as Response;
        }
        return { ok: false, json: async () => ({}) } as Response;
      }) as typeof fetch;

      // Lazy-require VideoCallRoom after DOM globals exist so window/document checks behave realistically
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { default: VideoCallRoom } = require("../src/components/call/VideoCallRoom") as {
        default: React.ComponentType<{
          onReturnToGarden: () => void;
          initialRoomId?: string;
        }>;
      };

      const container = dom.makeNode("div") as unknown as HTMLElement;
      (dom.doc.body as { appendChild: (el: HTMLElement) => void }).appendChild(container);
      const root = createRoot(container);
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(VideoCallRoom, {
            initialRoomId: "amor-reg01",
            onReturnToGarden: () => {},
          }),
        ),
      );

      await new Promise((r) => setTimeout(r, 220));
      root.unmount();
      unmountedCleanly = true;
    } finally {
      console.error = origConsoleError;
      dom.restore();
    }

    const hasMaxDepthError = capturedConsoleErrors.some((e) =>
      e.includes("Maximum update depth exceeded"),
    );
    const hasRouterError = capturedConsoleErrors.some((e) =>
      e.includes("Router action dispatched before initialization"),
    );
    assert(
      unmountedCleanly && !hasMaxDepthError,
      "React 19 StrictMode VideoCallRoom render & LiveKit identity resolution produces zero Maximum update depth errors",
      capturedConsoleErrors.join(" | "),
    );
    assert(
      !hasRouterError,
      "VideoCallRoom history synchronization triggers zero Next.js Router initialization errors",
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 2: ISSUE 2 — Real-Camera Pout Reliability & False-Positive Protection
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 2: Issue 2 — Real-Camera Pout Discrimination ──");
  {
    // 2A. Realistic webcam pout with slight horizontal contraction (~0.90) & natural blendshapes
    const camDetector = new PoutGestureDetector();
    for (let i = 0; i < 8; i++) {
      camDetector.update(
        buildSyntheticFace({
          mouthWidthRatio: 0.52,
          outerHeightRatio: 0.175,
          innerApertureRatio: 0.015,
          zProtrusion: 0.06,
        }),
        { mouthPucker: 0.04, jawOpen: 0.02, mouthSmileLeft: 0.03, mouthSmileRight: 0.03 },
        i * 100,
      );
    }
    const neutralState = camDetector.update(
      buildSyntheticFace({
        mouthWidthRatio: 0.515,
        outerHeightRatio: 0.175,
        zProtrusion: 0.06,
      }),
      { mouthPucker: 0.03, jawOpen: 0.02 },
      820,
    );
    assert(
      Boolean(neutralState.baseline?.isCalibrated) &&
        neutralState.phase === "IDLE" &&
        (neutralState.metrics?.poutConfidence ?? 1) < 0.15,
      "Real resting webcam frame calibrates cleanly with near-zero poutConfidence (~0)",
    );

    // Genuine kiss pout where 3D protrusion keeps wRatio ~ 0.90 (slight contraction) + blendshape pucker 0.44
    const slightPoutLm = buildSyntheticFace({
      mouthWidthRatio: 0.468, // 0.468 / 0.52 = 0.900
      outerHeightRatio: 0.175, // aspectRatio = 0.374 (gain ~ 1.11)
      innerApertureRatio: 0.022,
      zProtrusion: 0.085,
    });
    const slightPoutBs: FaceBlendshapeScores = {
      mouthPucker: 0.44,
      mouthFunnel: 0.24,
      jawOpen: 0.03,
      mouthSmileLeft: 0.02,
      mouthSmileRight: 0.02,
    };

    const poutStart = camDetector.update(slightPoutLm, slightPoutBs, 1000);
    assert(
      poutStart.phase === "CANDIDATE" && (poutStart.metrics?.poutConfidence ?? 0) > 0.45,
      `Slight-contraction webcam pout (wRatio=${poutStart.metrics?.widthContractionRatio.toFixed(2)}, conf=${Math.round((poutStart.metrics?.poutConfidence ?? 0) * 100)}%) enters CANDIDATE cleanly`,
    );

    const poutMid = camDetector.update(slightPoutLm, slightPoutBs, 1140);
    assert(
      poutMid.phase === "CANDIDATE" && poutMid.holdProgress > 0.5 && poutMid.holdProgress < 1,
      `Hold progress advances smoothly during sustained slight-contraction pout (${Math.round(poutMid.holdProgress * 100)}%)`,
    );

    const poutEnd = camDetector.update(slightPoutLm, slightPoutBs, 1220);
    assert(
      poutEnd.justTriggered === true && poutEnd.phase === "TRIGGERED",
      "Real-camera slight-contraction pout triggers flying kiss after >= 200ms hold",
    );

    // 2B. Protrusion + modest contraction WITHOUT strong blendshapes (weak mouthPucker = 0.20)
    const protDetector = new PoutGestureDetector();
    for (let i = 0; i < 8; i++) {
      protDetector.update(
        buildSyntheticFace({ mouthWidthRatio: 0.50, outerHeightRatio: 0.17, zProtrusion: 0.05 }),
        null,
        i * 100,
      );
    }
    const protPoutLm = buildSyntheticFace({
      mouthWidthRatio: 0.445, // 0.89x contraction
      outerHeightRatio: 0.175, // aspect = 0.393 (gain = 1.156)
      innerApertureRatio: 0.02,
      zProtrusion: 0.09, // delta = +0.04 relative to resting 0.05
    });
    let protTriggers = 0;
    for (let t = 900; t <= 1450; t += 110) {
      const s = protDetector.update(protPoutLm, { mouthPucker: 0.22 }, t);
      if (s.justTriggered) protTriggers++;
    }
    assert(
      protTriggers === 1,
      "Protrusion-driven webcam pout with slight contraction & weak blendshapes triggers cleanly",
    );

    // 2C. Full-lipped user (resting aspectRatio = 0.458) calibrates cleanly instead of hanging in CALIBRATING
    const fullLipDetector = new PoutGestureDetector();
    let fullLipState;
    for (let i = 0; i < 8; i++) {
      fullLipState = fullLipDetector.update(
        buildSyntheticFace({ mouthWidthRatio: 0.48, outerHeightRatio: 0.22, innerApertureRatio: 0.015 }),
        { mouthPucker: 0.02 },
        i * 90,
      );
    }
    assert(
      Boolean(fullLipState?.baseline?.isCalibrated),
      "Full-lipped resting mouth (aspect ~0.46) completes calibration reliably",
    );

    // 2D. Mild pre-pout frames (wRatio=0.89, mouthPucker=0.18) must NOT poison baseline EMA
    const driftDetector = new PoutGestureDetector();
    for (let i = 0; i < 8; i++) {
      driftDetector.update(
        buildSyntheticFace({ mouthWidthRatio: 0.52, outerHeightRatio: 0.165, zProtrusion: 0.06 }),
        { mouthPucker: 0.02 },
        i * 90,
      );
    }
    const baseWidthBefore = driftDetector.getBaseline()?.mouthWidthNorm ?? 0;
    for (let i = 0; i < 14; i++) {
      driftDetector.update(
        buildSyntheticFace({ mouthWidthRatio: 0.465, outerHeightRatio: 0.17, zProtrusion: 0.07 }),
        { mouthPucker: 0.18 },
        900 + i * 90,
      );
    }
    const baseWidthAfter = driftDetector.getBaseline()?.mouthWidthNorm ?? 0;
    assert(
      Math.abs(baseWidthAfter - baseWidthBefore) < 0.002,
      `Mild pre-pout frames never corrupt baseline via EMA (${baseWidthBefore.toFixed(4)} -> ${baseWidthAfter.toFixed(4)})`,
    );

    // 2E. Open mouth where asp increases + smiling must stay strictly rejected
    let openTriggers = 0;
    for (let t = 2500; t <= 3200; t += 90) {
      const openState = driftDetector.update(
        buildSyntheticFace({
          mouthWidthRatio: 0.48,
          outerHeightRatio: 0.29, // asp increases strongly on mouth open!
          innerApertureRatio: 0.15,
        }),
        { jawOpen: 0.42, mouthFunnel: 0.35, mouthPucker: 0.10 },
        t,
      );
      if (openState.metrics?.isPoutCandidate || openState.justTriggered) openTriggers++;
    }
    assert(
      openTriggers === 0,
      "Open mouth where asp rises strongly never enters CANDIDATE or triggers flying kiss",
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 3: ISSUE 3 & Extended Dev Diagnostics Telemetry Validation
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 3: Issue 3 Diagnostics & Slow-Hand Scheduler Validation ──");
  {
    const dom = installBrowserDomMocks();
    const flm = FaceLandmarkerManager.getInstance();
    try {
      resetDevDiagnosticsForTests();
      const runtime = new MediaPipeVisionRuntime({
        loadFileset: async (wasmPath: string) => makeFakeFileset(wasmPath),
        probeHardwareCapabilities: async () => makeCapabilities(),
      });

      const neutralLm = buildSyntheticFace({
        mouthWidthRatio: 0.52,
        outerHeightRatio: 0.17,
        zProtrusion: 0.06,
      });
      const poutLm = buildSyntheticFace({
        mouthWidthRatio: 0.468,
        outerHeightRatio: 0.175,
        zProtrusion: 0.085,
      });

      let frameIndex = 0;
      let throwNextDetect = false;
      const fakeLandmarker = {
        detectForVideo() {
          frameIndex++;
          if (throwNextDetect) {
            throwNextDetect = false;
            throw new Error("Simulated native inference error");
          }
          const isPoutFrame = frameIndex >= 9;
          return {
            faceLandmarks: [isPoutFrame ? poutLm : neutralLm],
            faceBlendshapes: [
              {
                categories: isPoutFrame
                  ? [
                      { categoryName: "mouthPucker", score: 0.46 },
                      { categoryName: "mouthFunnel", score: 0.25 },
                      { categoryName: "jawOpen", score: 0.02 },
                      { categoryName: "mouthSmileLeft", score: 0.01 },
                      { categoryName: "mouthSmileRight", score: 0.01 },
                    ]
                  : [
                      { categoryName: "mouthPucker", score: 0.02 },
                      { categoryName: "jawOpen", score: 0.01 },
                    ],
              },
            ],
            facialTransformationMatrixes: [],
          };
        },
        close() {},
      };

      flm.setTestingHooks({
        runtime,
        createLandmarker: async () => fakeLandmarker as unknown as FaceLandmarker,
      });
      await flm.initialize("auto", { maxRetries: 0 });

      const fakeVideo = {
        readyState: 4,
        videoWidth: 640,
        videoHeight: 480,
        paused: false,
        ended: false,
      } as HTMLVideoElement;

      // Run under simulated ~135ms slow hand inference alongside adaptive face scheduler (2.5s real window)
      const scheduler = createInferenceSchedulerState();
      let nowMs = 100;
      let kissTriggeredViaLoop = false;
      for (let tick = 0; tick < 56; tick++) {
        nowMs += 45;
        const plan = planInferenceTick(scheduler, {
          nowMs,
          shouldRunHandsByFreshness: true,
          shouldRunFaceByFreshness: true,
          isHandModelReady: true,
          isFaceModelReady: true,
          isHandGpuActive: true,
          isFaceGpuActive: true,
        });
        if (plan.runHands) {
          recordHandInferenceDuration(scheduler, 132, nowMs);
        }
        if (plan.runFace) {
          recordDevFacePipelineEvent("scheduled");
          recordDevFacePipelineEvent("started");
          const res = flm.detectVideo(fakeVideo, nowMs);
          recordFaceInferenceDuration(scheduler, 18, nowMs);
          if (res) {
            recordDevFacePipelineEvent("completed");
            if (res.landmarks) recordDevFacePipelineEvent("landmarks-detected");
            recordDevPoutEvaluation(res.poutState.phase, res.poutState.justTriggered, res.poutState);
            if (res.poutState.justTriggered) kissTriggeredViaLoop = true;
          }
          syncDevSchedulerSnapshot(scheduler);
        }
      }

      // Record simulated LiveKit kiss/bouquet delivery outcomes
      recordDevDataPublishOutcome("kiss", "attempt");
      recordDevDataPublishOutcome("kiss", "sent");
      recordDevDataPublishOutcome("bouquet", "attempt");
      recordDevDataPublishOutcome("bouquet", "skipped-disconnected");

      const diagFn = (dom.win as {
        __miAmorRuntimeDiagnostics?: () => Record<string, unknown>;
        __miAmorPoutTrace?: () => Array<Record<string, unknown>>;
      }).__miAmorRuntimeDiagnostics;
      const traceFn = (dom.win as {
        __miAmorPoutTrace?: () => Array<Record<string, unknown>>;
      }).__miAmorPoutTrace;
      const diag = diagFn?.() as {
        facePipeline: {
          faceStartedCount: number;
          faceCompletedCount: number;
          faceExceptionCount: number;
          firstDetectForVideoCompleted: boolean;
          xnnpackBlendshapeInitNote: string;
          faceLandmarksDetectedCount: number;
          faceBlendshapesPresentCount: number;
          calibration: { calibrated: boolean; sampleCount: number; baselineWidthNorm: number | null };
          poutLive: {
            mouthPucker: number | null;
            mouthPuckerDelta: number | null;
            mouthFunnel: number | null;
            mouthWidthNorm: number | null;
            aspectRatio: number | null;
            zProtrusionNorm: number | null;
            zProtrusionDelta: number | null;
            headOrientation: string | null;
            headYawProxy: number | null;
            headPitchProxy: number | null;
            headRollDeg: number | null;
            selectedBaseOri: string | null;
            hasMatchedBase: boolean;
            pitchAligned: boolean;
            paths: {
              geom: boolean;
              hybrid: boolean;
              front: boolean;
              prot: boolean;
              cross: boolean;
            };
            poutConfidence: number;
            phase: string | null;
            timerAdv: boolean;
            emitted: boolean;
          };
          flyingKissEmittedCount: number;
          lastFaceException: { message: string } | null;
        };
        liveKitSync: {
          kissPublishAttemptCount: number;
          kissPublishSuccessCount: number;
          bouquetPublishAttemptCount: number;
          bouquetPublishSkippedDisconnectedCount: number;
        };
      };
      const poutTrace = traceFn?.() ?? [];

      assert(
        Boolean(diag) &&
          kissTriggeredViaLoop &&
          diag.facePipeline.faceStartedCount >= 12 &&
          diag.facePipeline.faceCompletedCount >= 12 &&
          diag.facePipeline.firstDetectForVideoCompleted === true &&
          diag.facePipeline.faceExceptionCount === 0 &&
          diag.facePipeline.xnnpackBlendshapeInitNote.includes("XNNPACK"),
        "Normal face pipeline with slow hand inference completes face ticks, triggers kiss, and distinguishes XNNPACK info from JS exceptions",
        `kiss=${kissTriggeredViaLoop}, started=${diag?.facePipeline.faceStartedCount}, completed=${diag?.facePipeline.faceCompletedCount}, exc=${diag?.facePipeline.faceExceptionCount}`,
      );
      assert(
        diag.facePipeline.calibration.calibrated &&
          diag.facePipeline.faceLandmarksDetectedCount >= 12 &&
          diag.facePipeline.faceBlendshapesPresentCount >= 12 &&
          diag.facePipeline.flyingKissEmittedCount === 1 &&
          diag.liveKitSync.kissPublishSuccessCount === 1 &&
          diag.liveKitSync.bouquetPublishSkippedDisconnectedCount === 1,
        "window.__miAmorRuntimeDiagnostics() reports complete numeric calibration, blendshapes, poutLive, kiss & LiveKit sync counters",
        `cal=${diag?.facePipeline.calibration.calibrated}, lms=${diag?.facePipeline.faceLandmarksDetectedCount}, bs=${diag?.facePipeline.faceBlendshapesPresentCount}, emitted=${diag?.facePipeline.flyingKissEmittedCount}`,
      );
      assert(
        typeof diag.facePipeline.poutLive.headPitchProxy === "number" &&
          diag.facePipeline.poutLive.paths &&
          typeof diag.facePipeline.poutLive.paths.geom === "boolean" &&
          typeof diag.facePipeline.poutLive.hasMatchedBase === "boolean" &&
          poutTrace.length >= 2 &&
          poutTrace.some((e) => e.emitted === true),
        "poutLive & window.__miAmorPoutTrace() expose complete per-path, pose, delta, and trigger telemetry cleanly",
        `traceLen=${poutTrace.length}, hasEmitted=${poutTrace.some((e) => e.emitted === true)}`,
      );

      // Verify serialized diagnostics contain zero raw landmark arrays / pixels / PII
      const json = JSON.stringify(diag);
      const leakedLandmarkPoints =
        json.includes('"x":') ||
        json.includes('"y":') ||
        json.includes('"faceLandmarks":') ||
        json.includes('"landmarks":') ||
        json.includes('"pixels"') ||
        json.includes("user_tok");
      assert(
        !leakedLandmarkPoints && json.length < 3000,
        "Serialized runtime diagnostics remain strictly privacy-safe (numeric aggregates only)",
        `len=${json.length}, hasX=${json.includes('"x":')}, hasUserTok=${json.includes("user_tok")}`,
      );

      // Actual thrown JS exception MUST increment faceExceptionCount and capture message while staying resilient
      throwNextDetect = true;
      const errRes = flm.detectVideo(fakeVideo, nowMs + 60);
      const afterErrDiag = diagFn?.() as typeof diag;
      assert(
        errRes === null &&
          afterErrDiag.facePipeline.faceExceptionCount === 1 &&
          afterErrDiag.facePipeline.lastFaceException?.message === "Simulated native inference error",
        "Genuine detectForVideo JS exception is caught safely and recorded distinctly in faceExceptionCount",
      );
    } finally {
      flm.setTestingHooks(null);
      resetDevDiagnosticsForTests();
      dom.restore();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 4: ISSUE 4 — Real-Camera Calibration Stall Regression & Safeguards
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 4: Issue 4 — Calibration Stall Fix & False-Positive Safeguards ──");
  {
    // 4A. Exact reproduction of real-camera diagnostics:
    // First 3 samples at mouthWidthNorm=0.532, aspectRatio=0.427, followed by ordinary resting
    // webcam frames carrying resting mouthPucker=0.144, aspectGainRatio=1.572 (aspect~0.671),
    // innerAperture=0.034, jawOpen=0.012, mouthSmile=0, mouthFunnel=0.001, plus pitched corners.
    const realCamDetector = new PoutGestureDetector();
    const initialNeutral = buildSyntheticFace({
      mouthWidthRatio: 0.532,
      outerHeightRatio: 0.532 * 0.427, // 0.227
      innerApertureRatio: 0.025,
      cornerLiftRatio: 0.012,
      zProtrusion: 0.176,
    });
    for (let i = 0; i < 3; i++) {
      const s = realCamDetector.update(
        initialNeutral,
        { mouthPucker: 0.08, mouthFunnel: 0.001, jawOpen: 0.01, mouthSmileLeft: 0, mouthSmileRight: 0 },
        i * 110,
      );
      assert(
        s.phase === "CALIBRATING" && (s.baseline?.sampleCount ?? 0) === i + 1,
        `Sample ${i + 1}/3 collected cleanly before webcam pose/noise shift`,
      );
    }

    // Subsequent settled resting webcam frames matching the exact logged runtime diagnostic metrics
    const settledWebcamRest = buildSyntheticFace({
      mouthWidthRatio: 0.533, // widthContractionRatio ~ 1.002
      outerHeightRatio: 0.533 * 0.671, // aspectGainRatio ~ 1.572 when compared against 0.427 seed
      innerApertureRatio: 0.034,
      cornerLiftRatio: 0.038, // laptop webcam pitch below eye level while mouthSmile=0
      zProtrusion: 0.162, // zProtrusionDelta = -0.014
    });
    const restingBs: FaceBlendshapeScores = {
      mouthPucker: 0.144,
      mouthFunnel: 0.001,
      mouthSmileLeft: 0,
      mouthSmileRight: 0,
      jawOpen: 0.012,
    };

    // Interleave a null face-drop frame (like 790 - 671 = 119 no-landmark frames) and continue
    realCamDetector.update(null, null, 330);
    let postSettleState = realCamDetector.update(settledWebcamRest, restingBs, 440);
    for (let t = 550; t <= 1650; t += 110) {
      postSettleState = realCamDetector.update(settledWebcamRest, restingBs, t);
    }

    assert(
      Boolean(postSettleState.baseline?.isCalibrated) && postSettleState.phase === "IDLE",
      `Calibration completes cleanly past sampleCount=3 on ordinary resting webcam face (calibrated=${postSettleState.baseline?.isCalibrated}, samples=${postSettleState.baseline?.sampleCount}, phase=${postSettleState.phase})`,
    );

    // After calibration finishes on those resting webcam proportions, neutral frames stay IDLE without triggering
    let falseCalmTriggers = 0;
    for (let t = 1760; t <= 2600; t += 110) {
      const s = realCamDetector.update(settledWebcamRest, restingBs, t);
      if (s.justTriggered || s.phase === "CANDIDATE") falseCalmTriggers++;
    }
    assert(
      falseCalmTriggers === 0,
      "Settled resting webcam face with mouthPucker=0.144 and pitched corners produces 0 false pout candidates",
    );

    // Genuine kiss pout performed right afterward transitions cleanly to CANDIDATE -> TRIGGERED
    const realKissPout = buildSyntheticFace({
      mouthWidthRatio: 0.47, // ~0.88x contraction relative to 0.533 resting width
      outerHeightRatio: 0.533 * 0.72,
      innerApertureRatio: 0.02,
      cornerLiftRatio: 0.038,
      zProtrusion: 0.195,
    });
    let realCamKissTriggered = false;
    for (let t = 2700; t <= 3350; t += 110) {
      const s = realCamDetector.update(
        realKissPout,
        { mouthPucker: 0.48, mouthFunnel: 0.22, jawOpen: 0.02, mouthSmileLeft: 0, mouthSmileRight: 0 },
        t,
      );
      if (s.justTriggered) realCamKissTriggered = true;
    }
    assert(
      realCamKissTriggered,
      "Real webcam kiss pout triggers reliably once calibration completes",
    );

    // 4B. Single-frame outlier & moderate pause (650ms) after sampleCount=3 must NOT wipe partial calibration
    const resilienceDetector = new PoutGestureDetector();
    const calmBase = buildSyntheticFace({ mouthWidthRatio: 0.52, outerHeightRatio: 0.17 });
    for (let i = 0; i < 3; i++) {
      resilienceDetector.update(calmBase, { mouthPucker: 0.06, jawOpen: 0.01 }, i * 100);
    }
    // Inject a 650ms tracking stall (>450ms) and one transient aspect outlier frame
    resilienceDetector.update(
      buildSyntheticFace({ mouthWidthRatio: 0.52, outerHeightRatio: 0.30 }), // 1-frame outlier
      { mouthPucker: 0.08, jawOpen: 0.02 },
      850,
    );
    const afterSpike = resilienceDetector.update(calmBase, { mouthPucker: 0.06, jawOpen: 0.01 }, 960);
    assert(
      (afterSpike.baseline?.sampleCount ?? 0) === 4 &&
        (afterSpike.calibrationDiagnostics?.resetCount ?? 0) === 0,
      `Moderate gap (650ms) and single-frame outlier preserve partial calibration progress cleanly (samples=${afterSpike.baseline?.sampleCount}, resets=${afterSpike.calibrationDiagnostics?.resetCount})`,
    );

    // Finish calibration cleanly
    let finalResilientState = afterSpike;
    for (let t = 1070; t <= 1850; t += 110) {
      finalResilientState = resilienceDetector.update(calmBase, { mouthPucker: 0.06, jawOpen: 0.01 }, t);
    }
    assert(
      Boolean(finalResilientState.baseline?.isCalibrated),
      "Calibration completes accurately after surviving moderate gap and isolated outlier",
    );

    // 4C. Calibration false-positive guards must stay intact (active pout, open mouth, high funnel, smile never calibrate)
    const guardedDetector = new PoutGestureDetector();
    for (let i = 0; i < 12; i++) {
      const t = i * 100;
      // Rotate through active pout, talking open mouth, funnel, and smile frames
      const mode = i % 4;
      if (mode === 0) {
        guardedDetector.update(
          buildSyntheticFace({ mouthWidthRatio: 0.39, outerHeightRatio: 0.22 }),
          { mouthPucker: 0.55, jawOpen: 0.02 },
          t,
        );
      } else if (mode === 1) {
        guardedDetector.update(
          buildSyntheticFace({ mouthWidthRatio: 0.51, outerHeightRatio: 0.30, innerApertureRatio: 0.16 }),
          { jawOpen: 0.45, mouthPucker: 0.05 },
          t,
        );
      } else if (mode === 2) {
        guardedDetector.update(
          buildSyntheticFace({ mouthWidthRatio: 0.49, outerHeightRatio: 0.21 }),
          { mouthFunnel: 0.35, mouthPucker: 0.12 },
          t,
        );
      } else {
        guardedDetector.update(
          buildSyntheticFace({ mouthWidthRatio: 0.57, outerHeightRatio: 0.15, cornerLiftRatio: 0.05 }),
          { mouthSmileLeft: 0.45, mouthSmileRight: 0.45 },
          t,
        );
      }
    }
    const guardDiag = guardedDetector.update(null, null, 1300);
    assert(
      !guardedDetector.getBaseline()?.isCalibrated &&
        (guardDiag.calibrationDiagnostics?.rejectedFrames ?? 0) >= 12 &&
        guardDiag.phase === "CALIBRATING",
      `Active pouts, open mouths, high funnel, and smiles remain strictly excluded from calibration (rejected=${guardDiag.calibrationDiagnostics?.rejectedFrames})`,
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 5: Orientation-Independent Calibration & Front-Facing Flying Kiss
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 5: Front, Right & Left Orientation Calibration & Detection ──");
  {
    // 5A. Front-facing calibration where un-foreshortened calm mouth width & vertical aspect are higher (~0.62, ~0.72)
    // and relaxed lips sit slightly parted (innerAperture=0.084, jawOpen=0.02, mouthPucker=0.12)
    const frontDetector = new PoutGestureDetector();
    const frontRestFace = buildSyntheticFace({
      yawDeg: 0,
      mouthWidthRatio: 0.615,
      outerHeightRatio: 0.615 * 0.72,
      innerApertureRatio: 0.084,
      cornerLiftRatio: 0.025,
      zProtrusion: 0.168,
    });
    const frontRestBs: FaceBlendshapeScores = {
      mouthPucker: 0.12,
      mouthFunnel: 0.01,
      jawOpen: 0.02,
      mouthSmileLeft: 0,
      mouthSmileRight: 0,
    };

    let frontCalState = frontDetector.update(frontRestFace, frontRestBs, 0);
    for (let i = 1; i < 10; i++) {
      frontCalState = frontDetector.update(frontRestFace, frontRestBs, i * 100);
    }
    assert(
      Boolean(frontCalState.baseline?.isCalibrated) &&
        frontCalState.baseline?.calibratedOrientation === "front" &&
        frontCalState.phase === "IDLE",
      `Front-facing calm face calibrates reliably instead of stalling at 0 samples (samples=${frontCalState.baseline?.sampleCount}, orientation=${frontCalState.baseline?.calibratedOrientation})`,
    );

    // 5B. Front-facing flying kiss where horizontal corners stay near baseline (wRatio ~ 0.98)
    // while vertical rounding & blendshape pucker increase cleanly
    const frontPoutFace = buildSyntheticFace({
      yawDeg: 0,
      mouthWidthRatio: 0.60, // 0.60 / 0.615 = 0.976 (minimal horizontal contraction!)
      outerHeightRatio: 0.60 * 0.98, // aspectGainRatio ~ 1.36
      innerApertureRatio: 0.086,
      cornerLiftRatio: 0.024,
      zProtrusion: 0.175,
    });
    const frontPoutBs: FaceBlendshapeScores = {
      mouthPucker: 0.34,
      mouthFunnel: 0.16,
      jawOpen: 0.04,
      mouthSmileLeft: 0,
      mouthSmileRight: 0,
    };
    let frontKissTriggered = false;
    let maxFrontConf = 0;
    for (let t = 1100; t <= 1750; t += 110) {
      const s = frontDetector.update(frontPoutFace, frontPoutBs, t);
      if ((s.metrics?.poutConfidence ?? 0) > maxFrontConf) {
        maxFrontConf = s.metrics?.poutConfidence ?? 0;
      }
      if (s.justTriggered) frontKissTriggered = true;
    }
    assert(
      frontKissTriggered && maxFrontConf >= 0.55,
      `Front-facing pout with minimal horizontal contraction (wRatio~0.98) triggers flying kiss (conf=${Math.round(maxFrontConf * 100)}%)`,
    );

    // Clear cooldown / release back to neutral front rest
    for (let t = 1900; t <= 3800; t += 150) {
      frontDetector.update(frontRestFace, frontRestBs, t);
    }
    const baselineBeforeTurns = frontDetector.getBaseline()?.mouthWidthNorm ?? 0;

    // 5C. Orientation sweep (Front -> Right -> Left -> Front) with neutral expression must NEVER trigger
    // a kiss and must NOT corrupt front-facing baseline
    const yawAngles = [0, 14, 26, 26, 10, 0, -14, -26, -26, -10, 0];
    let turnFalseCandidates = 0;
    let turnFalseTriggers = 0;
    let sawRightOrient = false;
    let sawLeftOrient = false;
    for (let i = 0; i < yawAngles.length; i++) {
      const s = frontDetector.update(
        buildSyntheticFace({
          yawDeg: yawAngles[i],
          mouthWidthRatio: yawAngles[i] === 0 ? 0.615 : 0.57,
          outerHeightRatio: yawAngles[i] === 0 ? 0.615 * 0.72 : 0.57 * 0.632,
          innerApertureRatio: 0.05,
        }),
        frontRestBs,
        4000 + i * 120,
      );
      if (s.metrics?.headOrientation === "right") sawRightOrient = true;
      if (s.metrics?.headOrientation === "left") sawLeftOrient = true;
      if (s.phase === "CANDIDATE") turnFalseCandidates++;
      if (s.justTriggered) turnFalseTriggers++;
    }
    const baselineAfterTurns = frontDetector.getBaseline()?.mouthWidthNorm ?? 0;
    assert(
      sawRightOrient &&
        sawLeftOrient &&
        turnFalseCandidates === 0 &&
        turnFalseTriggers === 0 &&
        Math.abs(baselineAfterTurns - baselineBeforeTurns) < 0.005,
      `Neutral head orientation shifts (Front<->Right<->Left) trigger 0 kisses and keep front baseline intact (${baselineBeforeTurns.toFixed(3)} -> ${baselineAfterTurns.toFixed(3)})`,
    );

    // 5D. Talking & smiling while front-facing remain strictly rejected even with generous calibration bounds
    let frontTalkOrSmileTriggers = 0;
    for (let i = 0; i < 10; i++) {
      const sTalk = frontDetector.update(
        buildSyntheticFace({
          yawDeg: 0,
          mouthWidthRatio: 0.60,
          outerHeightRatio: 0.60 * 0.95,
          innerApertureRatio: 0.16,
        }),
        { jawOpen: 0.45, mouthPucker: 0.10 },
        5600 + i * 100,
      );
      const sSmile = frontDetector.update(
        buildSyntheticFace({
          yawDeg: 0,
          mouthWidthRatio: 0.70,
          outerHeightRatio: 0.60 * 0.75,
          cornerLiftRatio: 0.05,
        }),
        { mouthSmileLeft: 0.55, mouthSmileRight: 0.55 },
        6700 + i * 100,
      );
      if (sTalk.justTriggered || sSmile.justTriggered) frontTalkOrSmileTriggers++;
    }
    assert(
      frontTalkOrSmileTriggers === 0,
      "Front-facing talking (jawOpen) and smiling remain strictly rejected",
    );

    // 5E. Dedicated Right-facing and Left-facing calibration & pout preservation
    for (const side of [
      { label: "Right", yawDeg: 25, wPout: 0.482, expectOrient: "right" },
      { label: "Left", yawDeg: -25, wPout: 0.526, expectOrient: "left" },
    ] as const) {
      const sideDetector = new PoutGestureDetector();
      const sideRest = buildSyntheticFace({
        yawDeg: side.yawDeg,
        mouthWidthRatio: 0.57,
        outerHeightRatio: 0.57 * 0.632,
        innerApertureRatio: 0.04,
      });
      for (let i = 0; i < 10; i++) {
        sideDetector.update(sideRest, { mouthPucker: 0.08, jawOpen: 0.01 }, i * 100);
      }
      const sidePout = buildSyntheticFace({
        yawDeg: side.yawDeg,
        mouthWidthRatio: side.wPout,
        outerHeightRatio: side.wPout * 1.05,
        innerApertureRatio: 0.04,
      });
      let sideTriggered = false;
      let sideOrientOk = false;
      for (let t = 1100; t <= 1700; t += 110) {
        const s = sideDetector.update(sidePout, { mouthPucker: 0.44, mouthFunnel: 0.18 }, t);
        if (s.metrics?.headOrientation === side.expectOrient) sideOrientOk = true;
        if (s.justTriggered) sideTriggered = true;
      }
      assert(
        Boolean(sideDetector.getBaseline()?.isCalibrated) && sideOrientOk && sideTriggered,
        `${side.label}-facing orientation calibrates and triggers flying kiss cleanly`,
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 6: 200ms Instant Pout Hold Timing & Anti-Spam Verification
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 6: 200ms Pout Hold Duration Timing & Guards ──");
  {
    const timingDetector = new PoutGestureDetector();
    const restLm = buildSyntheticFace({
      yawDeg: 0,
      mouthWidthRatio: 0.54,
      outerHeightRatio: 0.54 * 0.45,
      innerApertureRatio: 0.02,
    });
    const restBs: FaceBlendshapeScores = { mouthPucker: 0.04, jawOpen: 0.01 };
    for (let i = 0; i < 8; i++) {
      timingDetector.update(restLm, restBs, i * 100);
    }

    const poutLm = buildSyntheticFace({
      yawDeg: 0,
      mouthWidthRatio: 0.51,
      outerHeightRatio: 0.51 * 0.85,
      innerApertureRatio: 0.03,
      zProtrusion: 0.09,
    });
    const poutBs: FaceBlendshapeScores = { mouthPucker: 0.44, mouthFunnel: 0.16 };

    // 1. Triggers right at 200ms and NOT before 200ms (e.g. 120ms, 190ms)
    const startState = timingDetector.update(poutLm, poutBs, 1000); // hold=0
    const at120 = timingDetector.update(poutLm, poutBs, 1120); // hold=120
    const at190 = timingDetector.update(poutLm, poutBs, 1190); // hold=190 (< 200)
    const at200 = timingDetector.update(poutLm, poutBs, 1200); // hold=200 (>= 200)

    assert(
      startState.requiredHoldMs === 200 &&
        startState.phase === "CANDIDATE" &&
        at120.phase === "CANDIDATE" &&
        !at190.justTriggered &&
        at190.phase === "CANDIDATE" &&
        at190.holdElapsedMs === 190,
      "Default hold threshold is 200ms and stays CANDIDATE at 190ms without premature trigger",
    );
    assert(
      at200.justTriggered === true && at200.phase === "TRIGGERED" && at200.holdProgress === 1,
      "Valid continuous pout triggers cleanly at exact 200ms threshold",
    );

    // 2. Holding continuously past 200ms emits only ONE kiss per gesture
    let extraEmissions = 0;
    for (let t = 1300; t <= 4000; t += 100) {
      const s = timingDetector.update(poutLm, poutBs, t);
      if (s.justTriggered) extraEmissions++;
    }
    assert(
      extraEmissions === 0,
      "Single sustained hold across >2.7s past trigger emits only ONE kiss",
    );

    // Relax & wait out cooldown cleanly
    for (let t = 4100; t <= 4400; t += 100) {
      timingDetector.update(restLm, restBs, t);
    }

    // 3. Brief accidental pout (< 200ms, e.g. 140ms) must NOT trigger and resets once grace (110ms) expires
    timingDetector.update(poutLm, poutBs, 4800); // hold=0
    const briefPeak = timingDetector.update(poutLm, poutBs, 4940); // hold=140 < 200
    const afterRelease = timingDetector.update(restLm, restBs, 5070); // 130ms relax > 110ms grace
    assert(
      !briefPeak.justTriggered &&
        briefPeak.holdElapsedMs === 140 &&
        !afterRelease.justTriggered &&
        afterRelease.phase === "IDLE",
      "Brief 140ms accidental facial movement does not trigger and resets cleanly on relaxation",
    );

    // 4. Sustained talking and smiling (>= 400ms > 200ms threshold) remain strictly rejected
    let smileTalkTriggers = 0;
    for (let i = 0; i < 6; i++) {
      const talk = timingDetector.update(
        buildSyntheticFace({ yawDeg: 0, mouthWidthRatio: 0.52, outerHeightRatio: 0.28, innerApertureRatio: 0.16 }),
        { jawOpen: 0.42, mouthPucker: 0.1 },
        5200 + i * 90,
      );
      if (talk.justTriggered) smileTalkTriggers++;
    }
    for (let i = 0; i < 6; i++) {
      const smile = timingDetector.update(
        buildSyntheticFace({ yawDeg: 0, mouthWidthRatio: 0.65, outerHeightRatio: 0.18, cornerLiftRatio: 0.05 }),
        { mouthSmileLeft: 0.52, mouthSmileRight: 0.52 },
        5800 + i * 90,
      );
      if (smile.justTriggered) smileTalkTriggers++;
    }
    assert(
      smileTalkTriggers === 0,
      "Sustained talking and smiling remain strictly rejected at 200ms threshold",
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 7: Head Pose False-Positive Rejection & Multi-Orientation Kiss Integrity
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 7: Sideways + Head Tilt False-Positive Protection ──");
  {
    const poseDetector = new PoutGestureDetector();
    const frontNeutral = buildSyntheticFace({
      yawDeg: 0,
      pitchDeg: 0,
      mouthWidthRatio: 0.532,
      outerHeightRatio: 0.532 * 0.427,
      innerApertureRatio: 0.025,
      zProtrusion: 0.165,
    });
    const frontNeutralBs: FaceBlendshapeScores = {
      mouthPucker: 0.10,
      mouthFunnel: 0.01,
      mouthSmileLeft: 0.0,
      mouthSmileRight: 0.0,
      jawOpen: 0.01,
    };
    for (let i = 0; i < 10; i++) {
      poseDetector.update(frontNeutral, frontNeutralBs, i * 100);
    }
    const baseAfterFrontCal = poseDetector.getBaseline();
    assert(
      Boolean(baseAfterFrontCal?.isCalibrated) &&
        baseAfterFrontCal?.calibratedOrientation === "front",
      "Pose detector calibrates cleanly front-facing before orientation stress checks",
    );

    let ts = 1100;
    const checkNoTrigger = (
      label: string,
      frames: Array<{ lm: FaceLandmarkPoint[]; bs: FaceBlendshapeScores | null }>,
    ) => {
      let triggers = 0;
      let candidates = 0;
      for (const frame of frames) {
        ts += 100;
        const s = poseDetector.update(frame.lm, frame.bs, ts);
        if (s.justTriggered) triggers++;
        if (s.phase === "CANDIDATE") candidates++;
      }
      assert(
        triggers === 0 && candidates === 0,
        `${label} (candidates=${candidates}, triggers=${triggers})`,
      );
    };

    // 7A. Sideways face + slight upward head tilt WITHOUT pout (both right/left, noisy funnel, & null blendshapes)
    checkNoTrigger("Sideways right + upward tilt without pout (noisy rest bs)", Array.from({ length: 8 }, () => ({
      lm: buildSyntheticFace({
        yawDeg: 34,
        pitchDeg: 18,
        cheekCompress: 0.25,
        mouthWidthRatio: 0.532,
        outerHeightRatio: 0.532 * 0.56,
        innerApertureRatio: 0.032,
        zProtrusion: 0.175,
      }),
      bs: { mouthPucker: 0.14, mouthFunnel: 0.22, mouthSmileLeft: 0, mouthSmileRight: 0, jawOpen: 0.02 },
    })));

    checkNoTrigger("Sideways left + upward tilt without pout (null blendshapes)", Array.from({ length: 8 }, () => ({
      lm: buildSyntheticFace({
        yawDeg: -36,
        pitchDeg: 20,
        cheekCompress: 0.28,
        mouthWidthRatio: 0.532,
        outerHeightRatio: 0.532 * 0.58,
        innerApertureRatio: 0.03,
        zProtrusion: 0.175,
      }),
      bs: null,
    })));

    // 7B. Sideways face + downward head tilt without pout
    checkNoTrigger("Sideways face + downward head tilt without pout", Array.from({ length: 8 }, () => ({
      lm: buildSyntheticFace({
        yawDeg: 32,
        pitchDeg: -20,
        cheekCompress: 0.25,
        mouthWidthRatio: 0.532,
        outerHeightRatio: 0.532 * 0.54,
        innerApertureRatio: 0.025,
        zProtrusion: 0.17,
      }),
      bs: { mouthPucker: 0.12, mouthFunnel: 0.18, jawOpen: 0.02 },
    })));

    // 7C. Front-facing upward tilt & downward tilt without pout (including elevated aspect + funnel)
    checkNoTrigger("Front-facing upward head tilt without pout", Array.from({ length: 8 }, () => ({
      lm: buildSyntheticFace({
        yawDeg: 0,
        pitchDeg: 22,
        mouthWidthRatio: 0.515,
        outerHeightRatio: 0.515 * 0.62,
        innerApertureRatio: 0.03,
        zProtrusion: 0.175,
      }),
      bs: { mouthPucker: 0.12, mouthFunnel: 0.22, jawOpen: 0.02 },
    })));

    checkNoTrigger("Front-facing downward head tilt without pout", Array.from({ length: 8 }, () => ({
      lm: buildSyntheticFace({
        yawDeg: 0,
        pitchDeg: -22,
        mouthWidthRatio: 0.525,
        outerHeightRatio: 0.525 * 0.58,
        innerApertureRatio: 0.025,
        zProtrusion: 0.17,
      }),
      bs: { mouthPucker: 0.11, mouthFunnel: 0.18, jawOpen: 0.01 },
    })));

    // 7D. Head rotation sweep (yaw + pitch + roll) without pout
    const sweepPoses = [
      { yaw: 0, pitch: 0, roll: 0 },
      { yaw: 18, pitch: 10, roll: 0.08 },
      { yaw: 34, pitch: 18, roll: 0.12 },
      { yaw: 20, pitch: -12, roll: 0.04 },
      { yaw: 0, pitch: 15, roll: 0 },
      { yaw: -22, pitch: 18, roll: -0.1 },
      { yaw: -38, pitch: 14, roll: -0.12 },
      { yaw: -16, pitch: -14, roll: -0.05 },
      { yaw: 0, pitch: 0, roll: 0 },
    ];
    checkNoTrigger("Continuous head rotation & tilt sweep without pout", sweepPoses.map((p) => ({
      lm: buildSyntheticFace({
        yawDeg: p.yaw,
        pitchDeg: p.pitch,
        rollRad: p.roll,
        cheekCompress: 0.22,
        mouthWidthRatio: 0.532,
        outerHeightRatio: 0.532 * 0.52,
        innerApertureRatio: 0.028,
        zProtrusion: 0.17,
      }),
      bs: { mouthPucker: 0.14, mouthFunnel: 0.16, jawOpen: 0.02 },
    })));

    // 7E. Talking while turning the head -> no trigger
    checkNoTrigger("Talking while turning the head", [0, 14, 28, 32, 16, 0, -18, -30].map((yaw, i) => ({
      lm: buildSyntheticFace({
        yawDeg: yaw,
        pitchDeg: 10,
        mouthWidthRatio: i % 2 === 0 ? 0.50 : 0.44,
        outerHeightRatio: 0.28,
        innerApertureRatio: i % 2 === 0 ? 0.15 : 0.08,
      }),
      bs: { jawOpen: i % 2 === 0 ? 0.42 : 0.18, mouthPucker: i % 2 === 1 ? 0.42 : 0.06, mouthFunnel: 0.28 },
    })));

    // 7F. Smiling while turning the head -> no trigger
    checkNoTrigger("Smiling while turning the head", [0, 18, 32, 34, 22, -20, -34, -26].map((yaw) => ({
      lm: buildSyntheticFace({
        yawDeg: yaw,
        pitchDeg: 8,
        mouthWidthRatio: 0.61,
        outerHeightRatio: 0.21,
        cornerLiftRatio: 0.048,
      }),
      bs: { mouthSmileLeft: 0.48, mouthSmileRight: 0.46, mouthPucker: 0.06 },
    })));

    // 7G. Intentional front-facing, left-facing, and right-facing kisses STILL trigger cleanly!
    ts += 100;
    poseDetector.update(frontNeutral, frontNeutralBs, ts);
    const frontKissFace = buildSyntheticFace({
      yawDeg: 0,
      mouthWidthRatio: 0.47,
      outerHeightRatio: 0.47 * 0.86,
      innerApertureRatio: 0.024,
      zProtrusion: 0.195,
    });
    const kissBs: FaceBlendshapeScores = { mouthPucker: 0.52, mouthFunnel: 0.20, jawOpen: 0.02 };

    // Front kiss (verifies 200ms hold & single emission)
    ts += 200;
    const f0 = poseDetector.update(frontKissFace, kissBs, ts);
    const f190 = poseDetector.update(frontKissFace, kissBs, ts + 190);
    const f200 = poseDetector.update(frontKissFace, kissBs, ts + 200);
    const fHold = poseDetector.update(frontKissFace, kissBs, ts + 320);
    assert(
      f0.phase === "CANDIDATE" &&
        !f190.justTriggered &&
        f200.justTriggered &&
        !fHold.justTriggered,
      "Genuine front-facing pout triggers once at exact 200ms after head movement checks",
    );

    // Relax & expire cooldown cleanly before cross-orientation kisses
    ts += 2300;
    for (let i = 0; i < 4; i++) {
      ts += 100;
      poseDetector.update(frontNeutral, frontNeutralBs, ts);
    }

    // Left-facing intentional kiss even when detector calibrated front-facing
    const leftKissFace = buildSyntheticFace({
      yawDeg: -28,
      pitchDeg: 8,
      mouthWidthRatio: 0.48,
      outerHeightRatio: 0.48 * 0.92,
      innerApertureRatio: 0.03,
      zProtrusion: 0.18,
    });
    let leftEmitted = 0;
    for (let i = 0; i < 6; i++) {
      ts += 100;
      if (poseDetector.update(leftKissFace, kissBs, ts).justTriggered) leftEmitted++;
    }
    assert(
      leftEmitted === 1,
      `Genuine left-facing intentional pout triggers once even after front calibration (emitted=${leftEmitted})`,
    );

    // Relax & expire cooldown cleanly before right-facing kiss
    ts += 2300;
    for (let i = 0; i < 4; i++) {
      ts += 100;
      poseDetector.update(frontNeutral, frontNeutralBs, ts);
    }

    // Right-facing intentional kiss even when detector calibrated front-facing
    const rightKissFace = buildSyntheticFace({
      yawDeg: 28,
      pitchDeg: 8,
      mouthWidthRatio: 0.48,
      outerHeightRatio: 0.48 * 0.92,
      innerApertureRatio: 0.03,
      zProtrusion: 0.18,
    });
    let rightEmitted = 0;
    for (let i = 0; i < 6; i++) {
      ts += 100;
      if (poseDetector.update(rightKissFace, kissBs, ts).justTriggered) rightEmitted++;
    }
    assert(
      rightEmitted === 1,
      `Genuine right-facing intentional pout triggers once even after front calibration (emitted=${rightEmitted})`,
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP 8: Real-Webcam Orbital Depth Yaw Cancellation, Matrix Pose & Path Isolation
  // ═══════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 8: Real-Webcam Orbital Yaw, Matrix Pose & Individual Path Guards ──");
  {
    const buildRealisticSkull = (opts: {
      yawDeg?: number;
      pitchDeg?: number;
      rollDeg?: number;
      eyeRimDepth?: number;
      zScale?: number;
      cheekCompress?: number;
      mouthWidthRatio?: number;
      outerHeightRatio?: number;
      innerApertureRatio?: number;
      zProtrusion?: number;
    }): FaceLandmarkPoint[] => {
      const cx = 0.5;
      const cy = 0.48;
      const scale = 0.25;
      const yaw = ((opts.yawDeg ?? 0) * Math.PI) / 180;
      const pitch = ((opts.pitchDeg ?? 0) * Math.PI) / 180;
      const roll = ((opts.rollDeg ?? 0) * Math.PI) / 180;
      const zScale = opts.zScale ?? 0.56;
      const eyeDepth = opts.eyeRimDepth ?? 0.24;
      const cosR = Math.cos(roll);
      const sinR = Math.sin(roll);
      const t = (lx: number, ly: number, lz = 0): FaceLandmarkPoint => {
        const py = ly * Math.cos(pitch) + lz * Math.sin(pitch);
        const pz = (-ly * Math.sin(pitch) + lz * Math.cos(pitch)) * zScale;
        const yx = lx * Math.cos(yaw) - pz * Math.sin(yaw);
        const yz = lx * Math.sin(yaw) + pz * Math.cos(yaw);
        return {
          x: cx + (yx * cosR - py * sinR) * scale,
          y: cy + (yx * sinR + py * cosR) * scale,
          z: yz * scale,
        };
      };
      const lms = Array.from({ length: 468 }, () => t(0, 0, 0));
      lms[FACE_LM.FOREHEAD_CENTER] = t(0, -0.75, 0.04);
      lms[FACE_LM.CHIN_BOTTOM] = t(0, 0.75, 0.05);
      lms[FACE_LM.NOSE_BRIDGE] = t(0, -0.22, -0.08);
      lms[FACE_LM.NOSE_TIP] = t(0, 0.04, -0.34);
      lms[FACE_LM.RIGHT_EYE_OUTER] = t(-0.5, -0.25, eyeDepth);
      lms[FACE_LM.RIGHT_EYE_INNER] = t(-0.18, -0.25, 0);
      lms[FACE_LM.LEFT_EYE_INNER] = t(0.18, -0.25, 0);
      lms[FACE_LM.LEFT_EYE_OUTER] = t(0.5, -0.25, eyeDepth);
      const halfW = (opts.mouthWidthRatio ?? 0.54) * 0.5;
      const halfH = (opts.outerHeightRatio ?? 0.54 * 0.45) * 0.5;
      const halfIn = (opts.innerApertureRatio ?? 0.03) * 0.5;
      const zProt = opts.zProtrusion ?? 0.16;
      const shrink = 1 - Math.abs(Math.sin(yaw)) * (opts.cheekCompress ?? 0.26);
      lms[FACE_LM.MOUTH_RIGHT_CORNER] = t(-halfW * (yaw < 0 ? shrink : 1), 0.25, 0.02);
      lms[FACE_LM.MOUTH_LEFT_CORNER] = t(halfW * (yaw >= 0 ? shrink : 1), 0.25, 0.02);
      lms[FACE_LM.UPPER_LIP_OUTER_CENTER] = t(0, 0.25 - halfH, 0.02 - zProt);
      lms[FACE_LM.LOWER_LIP_OUTER_CENTER] = t(0, 0.25 + halfH, 0.02 - zProt);
      lms[FACE_LM.UPPER_LIP_INNER_CENTER] = t(0, 0.25 - halfIn, 0.02 - zProt);
      lms[FACE_LM.LOWER_LIP_INNER_CENTER] = t(0, 0.25 + halfIn, 0.02 - zProt);
      return lms;
    };

    // 8A. Verify MediaPipe matrix Euler extraction for column-major and row-major transforms
    const yRad = (28 * Math.PI) / 180;
    const pRad = (11 * Math.PI) / 180;
    const zx = Math.sin(yRad) * Math.cos(pRad);
    const zy = Math.sin(pRad);
    const zz = Math.cos(yRad) * Math.cos(pRad);
    const colMajorMat = {
      rows: 4,
      columns: 4,
      data: [
        Math.cos(yRad), 0, -Math.sin(yRad), 0,
        Math.sin(yRad) * Math.sin(pRad), Math.cos(pRad), Math.cos(yRad) * Math.sin(pRad), 0,
        zx, zy, zz, 0,
        0, 0, -42, 1,
      ],
    };
    const rowMajorMat = {
      rows: 4,
      columns: 4,
      data: [
        Math.cos(yRad), Math.sin(yRad) * Math.sin(pRad), zx, 0,
        0, Math.cos(pRad), zy, 0,
        -Math.sin(yRad), Math.cos(yRad) * Math.sin(pRad), zz, -42,
        0, 0, 0, 1,
      ],
    };
    const colPose = extractHeadPoseFromMatrix(colMajorMat);
    const rowPose = extractHeadPoseFromMatrix(rowMajorMat);
    assert(
      Boolean(colPose) &&
        Boolean(rowPose) &&
        Math.abs((colPose?.yawDeg ?? 0) - 28) < 0.2 &&
        Math.abs((colPose?.pitchDeg ?? 0) - 11) < 0.2 &&
        Math.abs((rowPose?.yawDeg ?? 0) - 28) < 0.2 &&
        Math.abs((rowPose?.pitchDeg ?? 0) - 11) < 0.2,
      `extractHeadPoseFromMatrix accurately decodes column-major & row-major head poses (col=${colPose?.yawDeg.toFixed(1)}/${colPose?.pitchDeg.toFixed(1)})`,
    );

    // 8B. Real curved orbital skull WITHOUT matrix: yaw must NOT cancel to "front"
    const skullDet = new PoutGestureDetector();
    const skullFront = buildRealisticSkull({ yawDeg: 0, pitchDeg: 0 });
    const restMat = { yawDeg: 0, pitchDeg: 0, rollDeg: 0, source: "matrix" as const };
    for (let i = 0; i < 10; i++) {
      skullDet.update(
        skullFront,
        { mouthPucker: 0.12, mouthFunnel: 0.02, jawOpen: 0.01 },
        i * 100,
        restMat,
      );
    }

    const skullRightTurn = buildRealisticSkull({
      yawDeg: 30,
      pitchDeg: 9,
      mouthWidthRatio: 0.54,
      outerHeightRatio: 0.54 * 0.62,
    });
    skullDet.update(
      skullRightTurn,
      { mouthPucker: 0.42, mouthFunnel: 0.20, jawOpen: 0.02 },
      1100,
    );
    const skullNoMatStable = skullDet.update(
      skullRightTurn,
      { mouthPucker: 0.42, mouthFunnel: 0.20, jawOpen: 0.02 },
      1250,
    );
    const pdNoMat = skullNoMatStable.metrics?.pathDiagnostics;
    assert(
      skullNoMatStable.metrics?.headOrientation === "right" &&
        (skullNoMatStable.metrics?.headYawProxy ?? 0) > 0.45 &&
        pdNoMat?.hasMatchingBaseline === false &&
        !pdNoMat?.meetsGeometricPout &&
        !pdNoMat?.meetsHybridPout &&
        !pdNoMat?.meetsFrontPout &&
        !pdNoMat?.meetsProtrusionPout &&
        !pdNoMat?.meetsCrossOrientationPout &&
        !skullNoMatStable.timerAdvanced &&
        skullNoMatStable.phase === "IDLE",
      "Curved webcam skull at 30deg yaw + noisy bs avoids eyeYawZ/eyeAsym cancellation & keeps all 5 paths false",
      `ori=${skullNoMatStable.metrics?.headOrientation}, yaw=${skullNoMatStable.metrics?.headYawProxy?.toFixed(3)}, phase=${skullNoMatStable.phase}`,
    );

    // 8C. Turning sideways + slight upward tilt (10.5deg) with matrix pose + high noisy blendshapes -> 0 kisses
    let falseTiltedTurnTriggers = 0;
    let falseTiltedTurnCandidates = 0;
    let falseTimerAdvances = 0;
    for (let i = 0; i < 10; i++) {
      const s = skullDet.update(
        buildRealisticSkull({
          yawDeg: 28,
          pitchDeg: 10.5,
          mouthWidthRatio: 0.54,
          outerHeightRatio: 0.54 * 0.64,
        }),
        { mouthPucker: 0.44, mouthFunnel: 0.22, jawOpen: 0.02 },
        1500 + i * 100,
        { yawDeg: 28, pitchDeg: 10.5, rollDeg: 0, source: "matrix" },
      );
      if (s.justTriggered) falseTiltedTurnTriggers++;
      if (s.phase === "CANDIDATE") falseTiltedTurnCandidates++;
      if (s.timerAdvanced) falseTimerAdvances++;
    }
    assert(
      falseTiltedTurnTriggers === 0 &&
        falseTiltedTurnCandidates === 0 &&
        falseTimerAdvances === 0,
      `Sideways + subtle 10.5deg upward tilt with noisy blendshapes never enters CANDIDATE or advances timer`,
      `cand=${falseTiltedTurnCandidates}, adv=${falseTimerAdvances}, trig=${falseTiltedTurnTriggers}`,
    );

    // 8D. Secondary orientation dwell at +7deg then tilting further UP to +13deg must NOT ratchet pitch
    for (let i = 0; i < 10; i++) {
      skullDet.update(
        buildRealisticSkull({
          yawDeg: 26,
          pitchDeg: 7,
          mouthWidthRatio: 0.53,
          outerHeightRatio: 0.53 * 0.54,
        }),
        { mouthPucker: 0.12, mouthFunnel: 0.03, jawOpen: 0.01 },
        2800 + i * 100,
        { yawDeg: 26, pitchDeg: 7, rollDeg: 0, source: "matrix" },
      );
    }
    let ratchetTriggers = 0;
    let ratchetPitchAligned = false;
    for (let i = 0; i < 8; i++) {
      const s = skullDet.update(
        buildRealisticSkull({
          yawDeg: 26,
          pitchDeg: 13,
          mouthWidthRatio: 0.52,
          outerHeightRatio: 0.52 * 0.60,
        }),
        { mouthPucker: 0.38, mouthFunnel: 0.16, jawOpen: 0.02 },
        4000 + i * 100,
        { yawDeg: 26, pitchDeg: 13, rollDeg: 0, source: "matrix" },
      );
      if (s.justTriggered) ratchetTriggers++;
      if (s.metrics?.pathDiagnostics?.isPitchAligned) ratchetPitchAligned = true;
    }
    assert(
      ratchetTriggers === 0 && !ratchetPitchAligned,
      "Primary baseline pitch anchor blocks pitch ratcheting after calm sideways dwell",
    );

    // 8E. Ambiguous/elevated resting noise with mouthStretch must remain rejected
    skullDet.update(skullFront, { mouthPucker: 0.12, jawOpen: 0.01 }, 5000, restMat);
    const stretchedRest = skullDet.update(
      skullFront,
      { mouthPucker: 0.38, mouthStretchLeft: 0.28, mouthStretchRight: 0.28, jawOpen: 0.02 },
      5100,
      restMat,
    );
    assert(
      stretchedRest.phase === "IDLE" &&
        !stretchedRest.metrics?.isPoutCandidate &&
        stretchedRest.metrics?.pathDiagnostics?.poseRejectionReason === "mouth-stretched",
      "Stretched mouth with noisy pucker blendshape is rejected explicitly by mouth-stretched guard",
    );

    // 8F. Genuine front & sideways kisses still fire cleanly on realistic curved skulls with matrix pose
    let realFrontTriggers = 0;
    const realFrontPout = buildRealisticSkull({
      yawDeg: 0,
      pitchDeg: 0,
      mouthWidthRatio: 0.43,
      outerHeightRatio: 0.43 * 0.90,
      innerApertureRatio: 0.025,
      zProtrusion: 0.20,
    });
    for (let i = 0; i < 5; i++) {
      const s = skullDet.update(
        realFrontPout,
        { mouthPucker: 0.56, mouthFunnel: 0.20, jawOpen: 0.02 },
        5400 + i * 100,
        restMat,
      );
      if (s.justTriggered) realFrontTriggers++;
    }
    for (let i = 0; i < 4; i++) {
      skullDet.update(skullFront, { mouthPucker: 0.10, jawOpen: 0.01 }, 7400 + i * 100, restMat);
    }
    let realRightTriggers = 0;
    let sideHybridOrCrossMet = false;
    const realSidePout = buildRealisticSkull({
      yawDeg: 26,
      pitchDeg: 4,
      mouthWidthRatio: 0.42,
      outerHeightRatio: 0.42 * 0.96,
      innerApertureRatio: 0.024,
      zProtrusion: 0.20,
    });
    for (let i = 0; i < 6; i++) {
      const s = skullDet.update(
        realSidePout,
        { mouthPucker: 0.56, mouthFunnel: 0.22, jawOpen: 0.02 },
        8000 + i * 100,
        { yawDeg: 26, pitchDeg: 4, rollDeg: 0, source: "matrix" },
      );
      const pd = s.metrics?.pathDiagnostics;
      if (pd && (pd.meetsHybridPout || pd.meetsCrossOrientationPout || pd.meetsGeometricPout)) {
        sideHybridOrCrossMet = true;
      }
      if (s.justTriggered) realRightTriggers++;
    }
    assert(
      realFrontTriggers === 1 && realRightTriggers === 1 && sideHybridOrCrossMet,
      `Genuine front & right curved-skull intentional kisses with matrix pose trigger once cleanly (front=${realFrontTriggers}, right=${realRightTriggers})`,
    );
  }

  console.log("\n======================================================");
  console.log(`Phase 4.7.4 Runtime Fixes Regression Tests: ${passed} passed, ${failed} failed`);
  console.log("======================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
  process.exit(0);
}

runTests().catch((err) => {
  console.error("Fatal error running Phase 4.7.4 runtime fixes regression suite:", err);
  process.exit(1);
});
