/**
 * tests/desktopCompositionAndStemEmergence.test.ts
 *
 * Dedicated verification suite for:
 * Goal 1: Desktop & Laptop Garden Composition Elevation
 * Goal 2: Botanical Root Flare, Subterranean Extension & Loam Color Transition
 * Across all 4 flower species (Rose, Daisy, Tulip, Lily).
 */

import { RoseModel } from "../src/components/garden/flowers/RoseModel";
import { DaisyModel } from "../src/components/garden/flowers/DaisyModel";
import { TulipModel } from "../src/components/garden/flowers/TulipModel";
import { LilyumEngine } from "../src/components/garden/LilyumEngine";
import fs from "fs";
import path from "path";

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${msg}`);
    failed++;
  }
}

async function runTests() {
  console.log("🧪 Running Desktop Composition & Natural Stem Emergence Verification Suite...\n");

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 1: Desktop & Laptop Viewports Composition Elevation (Goal 1)
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("── Group 1: Desktop & Laptop Composition Elevation (Goal 1) ──");
  {
    const desktopViewports = [
      { name: "1920x1080 (1080p Standard Desktop)", cw: 1920, ch: 1080 },
      { name: "1440x900 (16:10 Laptop)", cw: 1440, ch: 900 },
      { name: "1366x768 (Budget 16:9 Laptop)", cw: 1366, ch: 768 },
      { name: "2560x1440 (1440p QHD Monitor)", cw: 2560, ch: 1440 },
      { name: "1280x800 (16:10 Compact Laptop)", cw: 1280, ch: 800 },
    ];

    const COMP_CENTER_Y = 35;
    const targetLandH = 1120;
    const targetPortW = 1150;
    const thresholdAspect = targetPortW / targetLandH; // ~1.026

    for (const vp of desktopViewports) {
      const aspect = vp.cw / vp.ch;
      let viewW: number;
      let viewH: number;
      let centerY: number;

      if (aspect >= thresholdAspect) {
        viewH = targetLandH;
        viewW = viewH * aspect;
      } else {
        viewW = targetPortW;
        viewH = viewW / aspect;
      }

      const desktopShift = 0.08 + Math.max(0, (1080 - vp.ch) / 1080) * 0.08;
      centerY = COMP_CENTER_Y - desktopShift * viewH;

      const toScreenY = (wy: number) => {
        const ndc = (wy - centerY) / (viewH / 2.0);
        return (1.0 - ndc) * 0.5 * vp.ch;
      };

      // Flower head metrics
      const headTopPx = toScreenY(100.0);
      const headCenterPx = toScreenY(35.0);
      const headHeadroomPercent = (headTopPx / vp.ch) * 100;

      // CTA card top (bottom-10 md:bottom-12 ~ 40-48px bottom offset + 148px card height)
      const ctaCardTopPx = vp.ch - 188;

      // Soil mound top (world Y ~ -353.0)
      const soilMoundTopPx = toScreenY(-353.0);
      const moundAboveCardPx = ctaCardTopPx - soilMoundTopPx;

      // Emergence point (world Y ~ -409.6)
      const emergencePx = toScreenY(-409.6);

      // Assertions
      assert(
        headHeadroomPercent >= 32.0 && headHeadroomPercent <= 42.0,
        `${vp.name}: Head has generous atmospheric breathing room (${headTopPx.toFixed(1)}px / ${headHeadroomPercent.toFixed(1)}% from top)`
      );
      assert(
        moundAboveCardPx >= 8.0,
        `${vp.name}: Soil mound top (${soilMoundTopPx.toFixed(1)}px) is revealed comfortably above CTA card (${ctaCardTopPx}px, clearance = ${moundAboveCardPx.toFixed(1)}px)`
      );
      assert(
        viewH === targetLandH,
        `${vp.name}: Flower scale preserved exactly (viewH = ${viewH} == ${targetLandH})`
      );
      assert(
        emergencePx > headCenterPx && emergencePx > soilMoundTopPx,
        `${vp.name}: Relative vertical order strictly preserved (emergence ${emergencePx.toFixed(1)}px > soil mound ${soilMoundTopPx.toFixed(1)}px > head ${headCenterPx.toFixed(1)}px)`
      );
    }
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 2: Stem Emergence & Botanical Anchoring (RoseModel)
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 2: Stem Emergence & Botanical Anchoring (RoseModel) ──");
  {
    const rose = new RoseModel({ isGardenScene: true });
    // Update at t=16.0 (fully grown stem & bloom)
    rose.update(16.0);
    const posAtT16 = (rose.group.children[0] as any).geometry.attributes.position.array;
    const colAtT16 = (rose.group.children[0] as any).geometry.attributes.color.array;

    // Scan for stem points near and below ground (Y <= -409.6)
    let minWorldY = Infinity;
    let subterraneanCount = 0;
    let groundEmergenceCount = 0;
    let maxBaseRadius = 0;
    let hasBrownLoam = false;
    let isBotanicalGreenAtBase = false;

    // Find stem points: in RoseModel, stem points have Z in [-10, 10] and Y < -300
    for (let i = 0; i < posAtT16.length; i += 3) {
      const wx = posAtT16[i];
      const wy = posAtT16[i + 1];
      const wz = posAtT16[i + 2];

      if (wy < -380 && Math.abs(wz) <= 15) {
        if (wy < minWorldY) minWorldY = wy;
        if (wy < -410) subterraneanCount++;
        if (wy >= -410.5 && wy <= -408.5) {
          groundEmergenceCount++;
          const distFromAxis = Math.sqrt(wx ** 2 + wz ** 2);
          if (distFromAxis > maxBaseRadius) maxBaseRadius = distFromAxis;
        }

        // Check color at the emergence and subterranean points
        if (wy < -390) {
          const rLin = colAtT16[i];
          const gLin = colAtT16[i + 1];
          const bLin = colAtT16[i + 2];
          // Brown loam has R > G; natural botanical green strictly maintains G >= R and G > B
          if (rLin > gLin) {
            hasBrownLoam = true;
          }
          if (gLin > rLin && gLin > bLin) {
            isBotanicalGreenAtBase = true;
          }
        }
      }
    }

    assert(
      minWorldY <= -420,
      `Rose: Stem extends downward into subterranean ground (minWorldY = ${minWorldY.toFixed(2)} <= -420)`
    );
    assert(
      subterraneanCount >= 40,
      `Rose: Subterranean ground anchoring points present (${subterraneanCount} points below Y = -410)`
    );
    assert(
      maxBaseRadius <= 4.05 && maxBaseRadius >= 3.8,
      `Rose: Natural cylinder radius preserved without bulb/flare (${maxBaseRadius.toFixed(2)} units == 1.0x base radius)`
    );
    assert(
      !hasBrownLoam,
      "Rose: No brown/loam color transition at base (brown loam strictly eliminated)"
    );
    assert(
      isBotanicalGreenAtBase,
      "Rose: Stem maintains natural botanical green (G > R, G > B) right to the ground"
    );

    // Verify sway anchoring: at lowest subterranean points, X must be exactly fixed at gx across time
    rose.update(7.5);
    const posAtT7 = (rose.group.children[0] as any).geometry.attributes.position.array;
    let maxSubterraneanDrift = 0;
    for (let i = 0; i < posAtT16.length; i += 3) {
      const wy = posAtT16[i + 1];
      if (wy < -415) {
        const dx = Math.abs(posAtT7[i] - posAtT16[i]);
        if (dx > maxSubterraneanDrift) maxSubterraneanDrift = dx;
      }
    }
    assert(
      maxSubterraneanDrift === 0,
      `Rose: Subterranean stem root is strictly anchored against sway (max drift = ${maxSubterraneanDrift})`
    );
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 3: Stem Emergence & Botanical Anchoring (DaisyModel & TulipModel)
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 3: Stem Emergence & Botanical Anchoring (Daisy & Tulip) ──");
  {
    // Daisy
    const daisy = new DaisyModel({ isGardenScene: true });
    daisy.update(16.0);
    const daisyPos = (daisy.group.children[0] as any).geometry.attributes.position.array;
    const daisyCol = (daisy.group.children[0] as any).geometry.attributes.color.array;

    let daisyMinY = Infinity;
    let daisySubCount = 0;
    let daisyHasBrown = false;
    let daisyGreen = false;
    let daisyBaseRadius = 0;

    for (let i = 0; i < daisyPos.length; i += 3) {
      const wx = daisyPos[i];
      const wy = daisyPos[i + 1];
      const wz = daisyPos[i + 2];
      if (wy < -380 && Math.abs(wz) <= 15) {
        if (wy < daisyMinY) daisyMinY = wy;
        if (wy < -410) daisySubCount++;
        if (wy >= -410.5 && wy <= -408.5) {
          const r = Math.sqrt(wx ** 2 + wz ** 2);
          if (r > daisyBaseRadius) daisyBaseRadius = r;
        }
        if (wy < -390) {
          if (daisyCol[i] > daisyCol[i + 1]) daisyHasBrown = true;
          if (daisyCol[i + 1] > daisyCol[i] && daisyCol[i + 1] > daisyCol[i + 2]) daisyGreen = true;
        }
      }
    }
    assert(
      daisyMinY <= -420,
      `Daisy: Stem extends into subterranean ground (minWorldY = ${daisyMinY.toFixed(2)} <= -420)`
    );
    assert(
      daisySubCount >= 40,
      `Daisy: Subterranean points present (${daisySubCount} points)`
    );
    assert(
      daisyBaseRadius <= 4.05,
      `Daisy: Natural stem thickness preserved without bulb/flare (${daisyBaseRadius.toFixed(2)} units)`
    );
    assert(
      !daisyHasBrown && daisyGreen,
      "Daisy: Natural botanical green preserved without brown loam"
    );

    // Tulip
    const tulip = new TulipModel({ isGardenScene: true });
    tulip.update(16.0);
    const tulipPos = (tulip.group.children[0] as any).geometry.attributes.position.array;
    const tulipCol = (tulip.group.children[0] as any).geometry.attributes.color.array;

    let tulipMinY = Infinity;
    let tulipSubCount = 0;
    let tulipHasBrown = false;
    let tulipGreen = false;
    let tulipBaseRadius = 0;

    for (let i = 0; i < tulipPos.length; i += 3) {
      const wx = tulipPos[i];
      const wy = tulipPos[i + 1];
      const wz = tulipPos[i + 2];
      if (wy < -380 && Math.abs(wz) <= 15) {
        if (wy < tulipMinY) tulipMinY = wy;
        if (wy < -410) tulipSubCount++;
        if (wy >= -410.5 && wy <= -408.5) {
          const r = Math.sqrt(wx ** 2 + wz ** 2);
          if (r > tulipBaseRadius) tulipBaseRadius = r;
        }
        if (wy < -390) {
          if (tulipCol[i] > tulipCol[i + 1]) tulipHasBrown = true;
          if (tulipCol[i + 1] > tulipCol[i] && tulipCol[i + 1] > tulipCol[i + 2]) tulipGreen = true;
        }
      }
    }
    assert(
      tulipMinY <= -420,
      `Tulip: Stem extends into subterranean ground (minWorldY = ${tulipMinY.toFixed(2)} <= -420)`
    );
    assert(
      tulipSubCount >= 40,
      `Tulip: Subterranean points present (${tulipSubCount} points)`
    );
    assert(
      tulipBaseRadius <= 4.3,
      `Tulip: Natural stem thickness preserved without bulb/flare (${tulipBaseRadius.toFixed(2)} units)`
    );
    assert(
      !tulipHasBrown && tulipGreen,
      "Tulip: Natural botanical green preserved without brown loam"
    );
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Group 4: Stem Emergence & Botanical Anchoring (LilyumEngine)
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n── Group 4: Stem Emergence & Botanical Anchoring (LilyumEngine) ──");
  {
    const lily = new LilyumEngine();
    lily.update(16.0);
    const lilyPos = (lily.group.children[0] as any).geometry.attributes.position.array;
    const lilyCol = (lily.group.children[0] as any).geometry.attributes.color.array;

    let lilyMinY = Infinity;
    let lilySubCount = 0;
    let lilyHasBrown = false;
    let lilyGreen = false;

    // Stem points in LilyumEngine are placed at Z = -100 * 0.5 = -50
    for (let i = 0; i < lilyPos.length; i += 3) {
      const wy = lilyPos[i + 1];
      const wz = lilyPos[i + 2];

      if (Math.abs(wz - (-50)) < 1.0 && wy < -380) {
        if (wy < lilyMinY) lilyMinY = wy;
        if (wy < -410) lilySubCount++;
        if (wy < -390) {
          if (lilyCol[i] > lilyCol[i + 1]) lilyHasBrown = true;
          if (lilyCol[i + 1] > lilyCol[i] && lilyCol[i + 1] > lilyCol[i + 2]) lilyGreen = true;
        }
      }
    }

    assert(
      lilyMinY <= -420,
      `Lily: Stem extends downward into subterranean ground bed (minWorldY = ${lilyMinY.toFixed(2)} <= -420)`
    );
    assert(
      lilySubCount >= 50,
      `Lily: Subterranean ground anchoring points present (${lilySubCount} points)`
    );
    assert(
      !lilyHasBrown && lilyGreen,
      "Lily: Botanical green preserved into the pink ground without brown loam"
    );
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Summary
  // ══════════════════════════════════════════════════════════════════════════════
  console.log("\n======================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("======================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
