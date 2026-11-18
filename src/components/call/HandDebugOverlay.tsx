"use client";

import React, { useEffect, useRef, useCallback } from "react";
import { HandTrackingResult, LandmarkPoint } from "@/lib/handTracking/types";
import { handLandmarkerManager } from "@/lib/handTracking/handLandmarkerManager";
import { landmarkPredictor } from "@/lib/handTracking/landmarkPredictor";

interface HandDebugOverlayProps {
  latestResultRef: React.RefObject<HandTrackingResult | null>;
  className?: string;
  enablePrediction?: boolean;
}

// MediaPipe 21 Hand Landmark Topology Bones
const HAND_CONNECTIONS: [number, number][] = [
  // Palm base
  [0, 1],
  [0, 5],
  [5, 9],
  [9, 13],
  [13, 17],
  [0, 17],
  // Thumb
  [1, 2],
  [2, 3],
  [3, 4],
  // Index
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky
  [17, 18],
  [18, 19],
  [19, 20],
];

interface PoseSnapshot {
  label: string;
  timestamp: string;
  score: number;
  thumb: number;
  minCurl: number;
  idx: { c: number; a: number; p: number };
  mid: { c: number; a: number; p: number };
  rng: { c: number; a: number; p: number };
  pnk: { c: number; a: number; p: number };
}

export default function HandDebugOverlay({
  latestResultRef,
  className = "",
  enablePrediction = false,
}: HandDebugOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cachedVideoRef = useRef<HTMLVideoElement | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const snapshotsRef = useRef<{ fist?: PoseSnapshot; relaxed?: PoseSnapshot }>({});

  // 1. Zero-reflow dimension caching using ResizeObserver
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const updateSize = (w: number, h: number) => {
      const width = Math.round(w);
      const height = Math.round(h);
      if (width === 0 || height === 0) return;
      sizeRef.current = { width, height };
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };

    // Initial measurement via clientWidth/clientHeight (avoid getBoundingClientRect reflow)
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      updateSize(canvas.clientWidth, canvas.clientHeight);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect) {
          updateSize(entry.contentRect.width, entry.contentRect.height);
        }
      }
    });

    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, []);

  // 2. High-performance frame renderer (callable immediately upon inference completion or on rAF)
  const renderFrame = useCallback(
    (trackingResult: HandTrackingResult | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const { width, height } = sizeRef.current;
      if (width === 0 || height === 0) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, width, height);

      if (!trackingResult || trackingResult.hands.length === 0) {
        if (trackingResult?.isReacquiring) {
          const dt = Math.round(trackingResult.trackingLossDurationMs || 0);
          const bannerText = `⚡ Fast Motion · Reacquiring hand (${dt}ms)`;
          ctx.font = "11px monospace";
          const tw = ctx.measureText(bannerText).width;
          const bx = Math.round((width - tw - 20) / 2);
          ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
          ctx.beginPath();
          ctx.roundRect(bx, 12, tw + 20, 24, 6);
          ctx.fill();
          ctx.strokeStyle = "#f59e0b";
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = "#fbbf24";
          ctx.fillText(bannerText, bx + 10, 28);
        }
        return;
      }

      // Efficiently retrieve video element (cached to avoid repeated DOM queries)
      if (!cachedVideoRef.current || !cachedVideoRef.current.isConnected) {
        cachedVideoRef.current =
          canvas.parentElement?.parentElement?.querySelector("video") ||
          canvas.parentElement?.querySelector("video") ||
          null;
      }
      const videoElement = cachedVideoRef.current;

      // Calculate object-cover transform to map normalized coordinates precisely
      let scaleX = width;
      let scaleY = height;
      let offsetX = 0;
      let offsetY = 0;

      if (
        videoElement &&
        videoElement.videoWidth > 0 &&
        videoElement.videoHeight > 0
      ) {
        const videoRatio = videoElement.videoWidth / videoElement.videoHeight;
        const containerRatio = width / height;

        if (videoRatio > containerRatio) {
          // Video is cropped on left/right
          scaleY = height;
          scaleX = height * videoRatio;
          offsetX = (scaleX - width) / 2;
        } else {
          // Video is cropped on top/bottom
          scaleX = width;
          scaleY = width / videoRatio;
          offsetY = (scaleY - height) / 2;
        }
      }

      // Convert normalized point to screen pixel (mirrored to match scale-x-[-1] local camera)
      const projectPoint = (pt: LandmarkPoint) => {
        const unmirroredX = pt.x * scaleX - offsetX;
        const screenX = width - unmirroredX;
        const screenY = pt.y * scaleY - offsetY;
        return { x: screenX, y: screenY };
      };

      // 1. Prepare landmarks (optionally applying latency-compensated prediction)
      const measuredLatency = (trackingResult.inferenceDurationMs ?? 45) + 15;
      const displayHands = enablePrediction
        ? landmarkPredictor.predict(
            trackingResult.hands,
            trackingResult.timestampMs,
            measuredLatency,
            true
          )
        : trackingResult.hands;

      // Draw each detected hand
      displayHands.forEach((hand) => {
        const isLeft = hand.handedness === "Left";
        const boneColor = isLeft ? "rgba(0, 206, 201, 0.75)" : "rgba(253, 203, 110, 0.85)";
        const jointGlowColor = isLeft ? "#81ecec" : "#e84393";
        const labelBg = isLeft ? "rgba(0, 206, 201, 0.25)" : "rgba(232, 67, 147, 0.25)";
        const labelBorder = isLeft ? "#00cec9" : "#e84393";

        // 1. Draw Skeleton Bones
        ctx.strokeStyle = boneColor;
        ctx.lineWidth = 2.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
          const startPt = hand.landmarks[startIdx];
          const endPt = hand.landmarks[endIdx];
          if (!startPt || !endPt) continue;

          const p1 = projectPoint(startPt);
          const p2 = projectPoint(endPt);

          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }

        // 2. Draw Landmark Joints (21 points)
        hand.landmarks.forEach((pt, idx) => {
          const { x, y } = projectPoint(pt);

          // Fingertips (4, 8, 12, 16, 20) are slightly larger
          const isFingertip = idx % 4 === 0 && idx > 0;
          const radius = isFingertip ? 4.5 : 3;

          // Outer glow
          ctx.fillStyle = jointGlowColor;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();

          // Inner bright core
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(x, y, isFingertip ? 2 : 1.5, 0, Math.PI * 2);
          ctx.fill();
        });

        // 2B. Palm Anchor & Flower Attachment Geometry Diagnostics (Phase 4 Milestone 2)
        const anchorWrist = hand.landmarks[0];
        const mcp5 = hand.landmarks[5];
        const mcp9 = hand.landmarks[9];
        const mcp13 = hand.landmarks[13];
        const mcp17 = hand.landmarks[17];

        if (anchorWrist && mcp5 && mcp9 && mcp13 && mcp17) {
          const { x: wx, y: wy } = projectPoint(anchorWrist);

          // 1. Four-knuckle midpoint
          const knuckleMid = {
            x: (mcp5.x + mcp9.x + mcp13.x + mcp17.x) * 0.25,
            y: (mcp5.y + mcp9.y + mcp13.y + mcp17.y) * 0.25,
            z: 0,
          };
          const { x: kx, y: ky } = projectPoint(knuckleMid);

          // 2. Calculated Palm Center (Anatomical dish hollow: 50/50 wrist to knuckles)
          const palmCenterPt = {
            x: anchorWrist.x * 0.50 + knuckleMid.x * 0.50,
            y: anchorWrist.y * 0.50 + knuckleMid.y * 0.50,
            z: 0,
          };
          const { x: pcx, y: pcy } = projectPoint(palmCenterPt);

          // 3. Final Projected Hover Screen Target
          const palmNormal = hand.gesture?.diagnosticsInfo?.palmNormal || { x: 0, y: -1, z: 0 };
          const handSpanPx = Math.hypot(kx - wx, ky - wy) * 1.5;
          const hoverDistancePx = Math.max(16, Math.min(32, handSpanPx * 0.20));
          const hoverOffsetX = -palmNormal.x * hoverDistancePx * 0.35;
          const hoverOffsetY = -palmNormal.y * hoverDistancePx;
          const projX = pcx + hoverOffsetX;
          const projY = pcy - hoverOffsetY;

          ctx.save();
          // Draw Dashed line from Palm Center to Hover Target
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = "rgba(253, 203, 110, 0.85)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(pcx, pcy);
          ctx.lineTo(projX, projY);
          ctx.stroke();

          // Draw Palm Center Bullseye (Cyan)
          ctx.setLineDash([]);
          ctx.strokeStyle = "#00cec9";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pcx, pcy, 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "#00cec9";
          ctx.beginPath();
          ctx.arc(pcx, pcy, 2.5, 0, Math.PI * 2);
          ctx.fill();

          // Crosshair lines
          ctx.beginPath();
          ctx.moveTo(pcx - 10, pcy);
          ctx.lineTo(pcx + 10, pcy);
          ctx.moveTo(pcx, pcy - 10);
          ctx.lineTo(pcx, pcy + 10);
          ctx.stroke();

          // Draw 4-MCP Midpoint Diamond (Purple)
          ctx.strokeStyle = "#a29bfe";
          ctx.fillStyle = "#6c5ce7";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(kx, ky - 5);
          ctx.lineTo(kx + 5, ky);
          ctx.lineTo(kx, ky + 5);
          ctx.lineTo(kx - 5, ky);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Draw Final Projected Hover Target (Gold Glowing Ring)
          ctx.strokeStyle = "#ffeaa7";
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(projX, projY, 9, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "#fdcb6e";
          ctx.beginPath();
          ctx.arc(projX, projY, 3, 0, Math.PI * 2);
          ctx.fill();

          // Labels
          ctx.font = "bold 8.5px monospace";
          ctx.fillStyle = "#00cec9";
          ctx.fillText(`PalmCtr: (${pcx.toFixed(0)}, ${pcy.toFixed(0)})`, pcx + 12, pcy + 3);
          ctx.fillStyle = "#fdcb6e";
          ctx.fillText(`StemTarget: (${projX.toFixed(0)}, ${projY.toFixed(0)})`, projX + 12, projY - 4);
          ctx.fillStyle = "#a29bfe";
          ctx.fillText(`4-MCP: (${kx.toFixed(0)}, ${ky.toFixed(0)})`, kx + 8, ky + 3);
          ctx.fillStyle = "#ff7675";
          ctx.fillText(`Wrist: (${wx.toFixed(0)}, ${wy.toFixed(0)})`, wx + 8, wy + 3);
          ctx.restore();
        }

        // 3. Draw Handedness & Gesture Diagnostic Card near the wrist
        const wristPt = hand.landmarks[0];
        if (wristPt) {
          const { x: wx, y: wy } = projectPoint(wristPt);
          const gesture = hand.gesture;
          const gestureName = gesture?.name ?? "NONE";
          const gestureConf = gesture
            ? Math.round(gesture.confidence * 100)
            : Math.round(hand.confidence * 100);
          const statusMsg = gesture?.statusMessage ?? "NONE";
          const isEligible = gesture?.isTriggerEligible ?? false;

          let gestureLabel: string = hand.trackId !== undefined
            ? `#${hand.trackId} [${hand.trackState || "active"}] · ${hand.handedness}`
            : hand.handedness;
          if (gestureName === "OPEN_PALM") {
            gestureLabel += ` · ✋ PALM (${gestureConf}%)`;
          } else if (gestureName === "CLOSED_FIST") {
            gestureLabel += ` · ✊ FIST (${gestureConf}%)`;
          } else {
            gestureLabel += ` · ${gestureConf}%`;
          }

          const rawHandText = `Raw: ${hand.rawHandedness || hand.handedness} (${Math.round((hand.rawConfidence ?? hand.confidence) * 100)}%) · [${statusMsg}]${isEligible ? " · READY" : ""}`;

          // Dynamic colors based on gesture and trigger state
          let cardBg = labelBg;
          let cardBorder = labelBorder;

          if (gestureName === "OPEN_PALM") {
            cardBg = gesture?.justTriggered
              ? "rgba(0, 206, 201, 0.75)"
              : "rgba(0, 206, 201, 0.35)";
            cardBorder = "#00cec9";
          } else if (gestureName === "CLOSED_FIST") {
            cardBg = gesture?.justTriggered
              ? "rgba(253, 203, 110, 0.75)"
              : "rgba(253, 203, 110, 0.35)";
            cardBorder = "#fdcb6e";
          }

          const diagText = gesture?.diagnostics || "";
          const info = gesture?.diagnosticsInfo;
          const candidateLine = info
            ? `Cand: ${info.candidateGesture || "NONE"} · Conf: ${info.confirmedGesture || gestureName}`
            : "";
          const normalLine = info?.palmNormal
            ? `Norm: (${info.palmNormal.x.toFixed(2)}, ${info.palmNormal.y.toFixed(2)}, ${info.palmNormal.z.toFixed(2)}) | ext=${(info.fingerExtensionScore ?? 0).toFixed(2)}`
            : "";
          let scoreLine = "";
          if (info) {
            if (gestureName === "OPEN_PALM" || (info.fingerExtensionScore !== undefined && info.fingerExtensionScore > 0.60)) {
              const ny = info.palmNormal?.y ?? 0;
              const ext = info.fingerExtensionScore ?? 1;
              const th = info.thumbContributionScore ?? 1;
              scoreLine = `Palm: ny=${ny.toFixed(2)} | ext=${ext.toFixed(2)} | thumb=${th.toFixed(2)}`;
            } else {
              scoreLine = `Fist: score=${info.weightedFistScore.toFixed(2)} | thumb=${info.thumbScore.toFixed(2)} | min=${info.minFingerCurl.toFixed(2)}`;
            }
          }
          const fingerLine1 = info
            ? `Idx: c=${info.fingers.index.curl.toFixed(2)} a=${info.fingers.index.angleDeg}° | Mid: c=${info.fingers.middle.curl.toFixed(2)} a=${info.fingers.middle.angleDeg}°`
            : "";
          const fingerLine2 = info
            ? `Rng: c=${info.fingers.ring.curl.toFixed(2)} a=${info.fingers.ring.angleDeg}° | Pnk: c=${info.fingers.pinky.curl.toFixed(2)} a=${info.fingers.pinky.angleDeg}°`
            : "";
          const reasonLine = info?.palmRejectionReason
            ? `Fail: ${info.palmRejectionReason}`
            : info?.rejectionReason
              ? `Fail: ${info.rejectionReason}`
              : "";

          ctx.font = "bold 10px sans-serif";
          const m1 = ctx.measureText(gestureLabel);
          ctx.font = "8px monospace";
          const m2 = ctx.measureText(rawHandText);
          const m3 = candidateLine ? ctx.measureText(candidateLine) : { width: 0 };
          const m4 = normalLine ? ctx.measureText(normalLine) : { width: 0 };
          const m5 = scoreLine ? ctx.measureText(scoreLine) : diagText ? ctx.measureText(diagText) : { width: 0 };
          const m6 = fingerLine1 ? ctx.measureText(fingerLine1) : { width: 0 };
          const m7 = fingerLine2 ? ctx.measureText(fingerLine2) : { width: 0 };
          const m8 = reasonLine ? ctx.measureText(reasonLine) : { width: 0 };

          const badgeWidth = Math.max(m1.width, m2.width, m3.width, m4.width, m5.width, m6.width, m7.width, m8.width) + 16;
          const badgeHeight = info ? (reasonLine ? 96 : 84) : diagText ? 40 : 28;
          const badgeX = Math.max(8, Math.min(width - badgeWidth - 8, wx - badgeWidth / 2));
          const badgeY = Math.max(22, Math.min(height - badgeHeight - 4, wy + 18));

          // Card pill rounded rectangle with high opacity background
          ctx.fillStyle = info ? "rgba(15, 23, 42, 0.92)" : cardBg;
          ctx.beginPath();
          ctx.roundRect(badgeX, badgeY - 14, badgeWidth, badgeHeight, 6);
          ctx.fill();

          ctx.strokeStyle = cardBorder;
          ctx.lineWidth = gesture?.justTriggered ? 2.5 : 1;
          ctx.stroke();

          // Text Line 1: Track & Stabilized Handedness
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 10px sans-serif";
          ctx.fillText(gestureLabel, badgeX + 8, badgeY - 2);

          // Text Line 2: Raw MediaPipe Handedness & Trigger Eligibility
          ctx.font = "8px monospace";
          ctx.fillStyle = isEligible ? "#55efc4" : "rgba(255, 255, 255, 0.80)";
          ctx.fillText(rawHandText, badgeX + 8, badgeY + 9);

          if (info) {
            // Text Line 3: Candidate vs Confirmed Gesture
            ctx.fillStyle = gestureName !== "NONE" ? "#55efc4" : "rgba(255, 255, 255, 0.70)";
            ctx.fillText(candidateLine, badgeX + 8, badgeY + 20);

            // Text Line 4: 3D Palm Normal & Extension Score
            ctx.fillStyle = "rgba(223, 230, 233, 0.90)";
            ctx.fillText(normalLine, badgeX + 8, badgeY + 31);

            // Text Line 5: Fist / Palm Detailed Scores
            ctx.fillStyle = gestureName === "CLOSED_FIST" ? "#ffeaa7" : "rgba(255, 234, 167, 0.90)";
            ctx.fillText(scoreLine, badgeX + 8, badgeY + 42);

            // Text Line 6: Index & Middle telemetry
            ctx.fillStyle = "rgba(223, 230, 233, 0.95)";
            ctx.fillText(fingerLine1, badgeX + 8, badgeY + 53);

            // Text Line 7: Ring & Pinky telemetry
            ctx.fillText(fingerLine2, badgeX + 8, badgeY + 64);

            // Text Line 8: Rejection Reason (if any)
            if (reasonLine) {
              ctx.fillStyle = "#ff7675";
              ctx.fillText(reasonLine, badgeX + 8, badgeY + 75);
            }
          } else if (diagText) {
            // Fallback Text Line 3
            ctx.font = "8px monospace";
            ctx.fillStyle =
              gestureName === "CLOSED_FIST"
                ? "rgba(255, 234, 167, 0.95)"
                : diagText.startsWith("Fail")
                  ? "rgba(255, 118, 117, 0.95)"
                  : "rgba(255, 255, 255, 0.65)";
            ctx.fillText(diagText, badgeX + 8, badgeY + 20);
          }
        }
      });

      // 4. Discreet corner status watermark
      ctx.font = "9px monospace";
      ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
      const gestureSummary = trackingResult.hands
        .map(
          (h) =>
            `${h.handedness[0]}:${
              h.gesture?.name === "OPEN_PALM"
                ? "✋"
                : h.gesture?.name === "CLOSED_FIST"
                  ? "✊"
                  : "·"
            }`
        )
        .join(" ");

      const infoText = `MP Vision · 21 LMs · ${displayHands.length} Hand${
        displayHands.length > 1 ? "s" : ""
      }${gestureSummary ? ` · ${gestureSummary}` : ""}${
        trackingResult.inferenceDurationMs
          ? ` · ${Math.round(trackingResult.inferenceDurationMs)}ms`
          : ""
      }${enablePrediction ? " · Pred" : ""} · Keys: [T]elemetry [F]ist [R]elax [C]lear`;
      ctx.fillText(infoText, 10, height - 10);

      // 5. Draw Captured Comparison Banner (if snapshots exist)
      const { fist: snapFist, relaxed: snapRel } = snapshotsRef.current;
      if (snapFist || snapRel) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.94)";
        const bannerW = Math.min(width - 20, 520);
        const bannerH = snapFist && snapRel ? 56 : 38;
        const bannerX = (width - bannerW) / 2;
        const bannerY = 8;

        ctx.beginPath();
        ctx.roundRect(bannerX, bannerY, bannerW, bannerH, 6);
        ctx.fill();
        ctx.strokeStyle = "rgba(253, 203, 110, 0.6)";
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.font = "8px monospace";
        let curY = bannerY + 12;
        if (snapFist) {
          ctx.fillStyle = "#fdcb6e";
          ctx.fillText(
            `FIST: score=${snapFist.score.toFixed(2)} thumb=${snapFist.thumb.toFixed(2)} | I(c=${snapFist.idx.c.toFixed(2)} a=${snapFist.idx.a}° p=${snapFist.idx.p.toFixed(2)}) M(c=${snapFist.mid.c.toFixed(2)} a=${snapFist.mid.a}° p=${snapFist.mid.p.toFixed(2)})`,
            bannerX + 8,
            curY
          );
          curY += 13;
        }
        if (snapRel) {
          ctx.fillStyle = "#81ecec";
          ctx.fillText(
            `RELAX: score=${snapRel.score.toFixed(2)} thumb=${snapRel.thumb.toFixed(2)} | I(c=${snapRel.idx.c.toFixed(2)} a=${snapRel.idx.a}° p=${snapRel.idx.p.toFixed(2)}) M(c=${snapRel.mid.c.toFixed(2)} a=${snapRel.mid.a}° p=${snapRel.mid.p.toFixed(2)})`,
            bannerX + 8,
            curY
          );
          curY += 13;
        }
        ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
        ctx.fillText("Keys: [F]=Save Fist  [R]=Save Relaxed  [C]=Clear", bannerX + 8, curY);
      }
    },
    [enablePrediction]
  );

  // 6. Temporary Pose Snapshot & Telemetry Capture (Keys: T = Telemetry, F = Fist, R = Relaxed, C = Clear)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key !== "t" && key !== "f" && key !== "r" && key !== "c") return;

      if (key === "c") {
        snapshotsRef.current = {};
        console.log("[POSE SNAPSHOT] Cleared saved metrics.");
        return;
      }

      const result = latestResultRef.current;

      if (key === "t") {
        if (!result || result.hands.length === 0) {
          console.log("[TELEMETRY SNAPSHOT] No hands currently tracked.");
          return;
        }
        const telemetryPayload = {
          timestamp: new Date().toISOString(),
          fps: result.fps,
          inferenceDurationMs: result.inferenceDurationMs,
          activeGesture: result.activeGesture,
          hands: result.hands.map((h) => ({
            trackId: h.trackId,
            trackState: h.trackState,
            stabilizedHandedness: h.handedness,
            stabilizedConfidence: h.confidence,
            rawHandedness: h.rawHandedness,
            rawConfidence: h.rawConfidence,
            gesture: h.gesture?.name,
            isConfirmed: h.gesture?.isConfirmed,
            holdFrames: h.gesture?.holdFrames,
            statusMessage: h.gesture?.statusMessage,
            candidateGesture: h.gesture?.diagnosticsInfo?.candidateGesture,
            confirmedGesture: h.gesture?.diagnosticsInfo?.confirmedGesture,
            palmNormal: h.gesture?.diagnosticsInfo?.palmNormal,
            isFacingUpward: h.gesture?.diagnosticsInfo?.isFacingUpward,
            fingerExtensionScore: h.gesture?.diagnosticsInfo?.fingerExtensionScore,
            thumbContributionScore: h.gesture?.diagnosticsInfo?.thumbContributionScore,
            weightedFistScore: h.gesture?.diagnosticsInfo?.weightedFistScore,
            palmRejectionReason: h.gesture?.diagnosticsInfo?.palmRejectionReason,
            rejectionReason: h.gesture?.diagnosticsInfo?.rejectionReason,
            fingers: h.gesture?.diagnosticsInfo?.fingers,
          })),
        };
        console.log("[HAND TRACKING TELEMETRY SNAPSHOT]\n" + JSON.stringify(telemetryPayload, null, 2));
        return;
      }

      const hand = result?.hands[0];
      const info = hand?.gesture?.diagnosticsInfo;

      if (!info) {
        console.warn("[POSE SNAPSHOT] No hand telemetry currently detected to capture.");
        return;
      }

      const snap: PoseSnapshot = {
        label: key === "f" ? "FIST" : "RELAXED",
        timestamp: new Date().toLocaleTimeString(),
        score: info.weightedFistScore,
        thumb: info.thumbScore,
        minCurl: info.minFingerCurl,
        idx: { c: info.fingers.index.curl, a: info.fingers.index.angleDeg, p: info.fingers.index.palmDist },
        mid: { c: info.fingers.middle.curl, a: info.fingers.middle.angleDeg, p: info.fingers.middle.palmDist },
        rng: { c: info.fingers.ring.curl, a: info.fingers.ring.angleDeg, p: info.fingers.ring.palmDist },
        pnk: { c: info.fingers.pinky.curl, a: info.fingers.pinky.angleDeg, p: info.fingers.pinky.palmDist },
      };

      if (key === "f") {
        snapshotsRef.current.fist = snap;
        console.log("[POSE SNAPSHOT: NATURAL FIST]", snap);
      } else {
        snapshotsRef.current.relaxed = snap;
        console.log("[POSE SNAPSHOT: RELAXED HAND]", snap);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [latestResultRef]);

  // Reset predictor history on unmount
  useEffect(() => {
    return () => {
      landmarkPredictor.reset();
    };
  }, []);

  // 3. Direct Result Notification: Renders immediately when inference completes (zero rAF phase lag)
  useEffect(() => {
    const unsubscribe = handLandmarkerManager.addListener((result) => {
      renderFrame(result);
    });
    return unsubscribe;
  }, [renderFrame]);

  // 4. Fallback watchdog loop: clears canvas once when hand disappears or tracking becomes idle
  useEffect(() => {
    let animId: number;
    let wasDrawn = false;

    const watchdog = () => {
      const result = latestResultRef.current;
      if (!result || result.hands.length === 0) {
        if (wasDrawn) {
          const canvas = canvasRef.current;
          const { width, height } = sizeRef.current;
          if (canvas && width > 0 && height > 0) {
            const ctx = canvas.getContext("2d");
            ctx?.clearRect(0, 0, width, height);
          }
          wasDrawn = false;
        }
      } else {
        wasDrawn = true;
      }
      animId = requestAnimationFrame(watchdog);
    };

    animId = requestAnimationFrame(watchdog);
    return () => {
      cancelAnimationFrame(animId);
    };
  }, [latestResultRef]);

  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-none absolute inset-0 z-20 h-full w-full ${className}`}
      aria-hidden="true"
    />
  );
}
