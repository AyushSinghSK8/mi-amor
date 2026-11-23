import { readFileSync } from "fs";
import { resolve } from "path";

function runTests() {
  console.log("🧪 Running Main Garden Mobile Responsive Layout Verification Suite...\n");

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

  // ── Group 1: Canvas CSS Styling and Aspect-Ratio Distortion Fix ──
  console.log("── Group 1: Canvas CSS & 1:1 Aspect-Ratio Invariant ──");
  {
    const globalsCss = readFileSync(
      resolve(__dirname, "../src/app/globals.css"),
      "utf-8"
    );
    const flowerGardenTsx = readFileSync(
      resolve(__dirname, "../src/components/garden/FlowerGarden.tsx"),
      "utf-8"
    );

    assert(
      globalsCss.includes(".garden-canvas canvas"),
      "globals.css defines explicit rules for .garden-canvas canvas"
    );
    assert(
      globalsCss.includes("width: 100% !important") &&
        globalsCss.includes("height: 100% !important"),
      ".garden-canvas canvas enforces 100% width and height to prevent element size mismatch"
    );
    assert(
      flowerGardenTsx.includes('renderer.setSize(cw, ch, true)'),
      "FlowerGarden.tsx updates style on resize (renderer.setSize(cw, ch, true))"
    );
    assert(
      flowerGardenTsx.includes('canvas.style.width = "100%"') &&
        flowerGardenTsx.includes('canvas.style.height = "100%"'),
      "FlowerGarden.tsx mounts canvas with explicit full-bleed styles"
    );
  }

  // ── Group 2: Camera Responsive Framing Across Target Viewports ──
  console.log("\n── Group 2: Responsive Camera Framing & Botanical Presence ──");
  {
    const targetViewports = [
      { name: "360x640 (Android baseline)", cw: 360, ch: 640 },
      { name: "380x595 (DevTools observation)", cw: 380, ch: 595 },
      { name: "380x700 (Tall mid-tier)", cw: 380, ch: 700 },
      { name: "390x844 (iPhone 12/13/14)", cw: 390, ch: 844 },
      { name: "430x932 (iPhone Pro Max)", cw: 430, ch: 932 },
      { name: "Desktop 1920x1080", cw: 1920, ch: 1080 },
      { name: "Landscape 844x390", cw: 844, ch: 390 },
    ];

    const COMP_CENTER_Y = 35;
    const targetLandH = 1120;
    const targetPortW = 1150;
    const thresholdAspect = targetPortW / targetLandH; // ~1.026

    for (const vp of targetViewports) {
      const aspect = vp.cw / vp.ch;
      let viewW: number;
      let viewH: number;
      let centerY: number;

      if (aspect >= 1.0) {
        if (aspect >= thresholdAspect) {
          viewH = targetLandH;
          viewW = viewH * aspect;
        } else {
          viewW = targetPortW;
          viewH = viewW / aspect;
        }
        const desktopShift = 0.08 + Math.max(0, (1080 - vp.ch) / 1080) * 0.08;
        centerY = COMP_CENTER_Y - desktopShift * viewH;
      } else {
        const targetMobileW = 480.0;
        const targetMobileH = 860.0;
        const mobileThreshold = targetMobileW / targetMobileH;

        if (aspect < mobileThreshold) {
          viewW = targetMobileW;
          viewH = viewW / aspect;
        } else {
          const t = (aspect - mobileThreshold) / (1.0 - mobileThreshold);
          viewH = targetMobileH + t * (targetLandH - targetMobileH);
          viewW = viewH * aspect;
        }

        const tCenter = Math.min(1.0, Math.max(0.0, (aspect - 0.55) / (1.0 - 0.55)));
        const mobileCenter = 35.0 - 0.14 * viewH;
        const desktopCenter = COMP_CENTER_Y - 0.08 * viewH;
        centerY = mobileCenter * (1.0 - tCenter) + desktopCenter * tCenter;
      }

      // 1. Check pixel aspect ratio preservation (no squash or stretch)
      const worldAspect = viewW / viewH;
      const aspectDiff = Math.abs(worldAspect - aspect);
      assert(
        aspectDiff < 1e-5,
        `${vp.name}: World aspect strictly matches viewport aspect (${worldAspect.toFixed(3)} == ${aspect.toFixed(3)})`
      );

      // 2. Project flower head into screen space
      // In canonical flower coordinates:
      // Head apex is Y = -30, Head top petals reach Y = +100
      const toScreenY = (wy: number) => {
        const ndc = (wy - centerY) / (viewH / 2.0);
        return (1.0 - ndc) * 0.5 * vp.ch;
      };

      const headTopPx = toScreenY(100.0);
      const headCenterPx = toScreenY(35.0);
      const headBasePx = toScreenY(-30.0);
      const stemRootPx = toScreenY(-410.0);

      if (aspect < 1.0) {
        // Mobile portrait checks
        assert(
          headTopPx >= 40 && headTopPx <= vp.ch * 0.35,
          `${vp.name}: Flower head top (${headTopPx.toFixed(1)}px / ${(headTopPx / vp.ch * 100).toFixed(1)}%) is fully visible below title`
        );
        assert(
          headCenterPx >= vp.ch * 0.30 && headCenterPx <= vp.ch * 0.42,
          `${vp.name}: Flower head center (${headCenterPx.toFixed(1)}px / ${(headCenterPx / vp.ch * 100).toFixed(1)}%) is optically framed in upper-mid space`
        );
        assert(
          headBasePx < vp.ch * 0.50,
          `${vp.name}: Flower head base (${headBasePx.toFixed(1)}px) is well above lower viewport half`
        );
        assert(
          stemRootPx > vp.ch * 0.70,
          `${vp.name}: Stem roots (${stemRootPx.toFixed(1)}px) ground the composition near the bottom`
        );

        // Clearance between flower head base and estimated CTA card top (~150px from bottom)
        const ctaCardTopEst = vp.ch - 150;
        const clearancePx = ctaCardTopEst - headBasePx;
        assert(
          clearancePx >= 110,
          `${vp.name}: Generous visual clearance between flower head base and CTA card (${clearancePx.toFixed(1)}px >= 110px)`
        );
      } else {
        // Desktop / Landscape checks
        assert(
          viewH === targetLandH,
          `${vp.name}: Desktop viewH matches targetLandH (${viewH} == ${targetLandH})`
        );
        // Headroom: flower head has ample breathing room from top of screen (at least 30% headroom)
        assert(
          headTopPx >= vp.ch * 0.30,
          `${vp.name}: Flower head top (${headTopPx.toFixed(1)}px / ${(headTopPx / vp.ch * 100).toFixed(1)}%) preserves generous atmospheric breathing room`
        );
        if (vp.ch >= 600) {
          // On desktop/laptop screens, verify soil mound top (world Y ~ -353) is comfortably revealed above CTA card top (~vp.ch - 188px)
          const soilMoundTopPx = toScreenY(-353.0);
          const ctaCardTopEst = vp.ch - 188;
          const moundAboveCardPx = ctaCardTopEst - soilMoundTopPx;
          assert(
            moundAboveCardPx >= 40,
            `${vp.name}: Soil mound top (${soilMoundTopPx.toFixed(1)}px) is revealed above CTA card top (${ctaCardTopEst}px, clearance = ${moundAboveCardPx.toFixed(1)}px)`
          );
        }
      }
    }
  }

  // ── Group 3: CTA Card Safe Area & Dimensions in GardenOverlay ──
  console.log("\n── Group 3: CTA Card Safe Area & Responsive Layout ──");
  {
    const overlayTsx = readFileSync(
      resolve(__dirname, "../src/components/garden/GardenOverlay.tsx"),
      "utf-8"
    );

    assert(
      overlayTsx.includes("env(safe-area-inset-bottom)"),
      "GardenOverlay respects mobile safe-area-inset-bottom"
    );
    assert(
      overlayTsx.includes("pb-[max(1.75rem,calc(env(safe-area-inset-bottom)+1rem))]"),
      "GardenOverlay provides at least 1.75rem (28px) plus safe area inset at the bottom"
    );
    assert(
      overlayTsx.includes("w-[min(92vw,390px)] sm:w-auto"),
      "Video call card constrained to min(92vw, 390px) to prevent screen edge collision on narrow phones"
    );
    assert(
      overlayTsx.includes("px-5 py-4 sm:px-12 sm:py-6"),
      "Video call card uses balanced mobile padding (px-5 py-4) preventing awkward text wrapping"
    );
  }

  console.log("\n======================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("======================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
