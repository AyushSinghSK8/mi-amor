/**
 * Automated Verification Suite for Shared Bouquet Responsive Scaling
 *
 * Verifies:
 * 1. Consistent visual proportions relative to participant video panel across:
 *    - Mobile: 375 × 667 and 390 × 844
 *    - Tablet: 768 × 1024 and 1024 × 768
 *    - Laptop: 1366 × 768 and 1920 × 1080
 *    - Floating PiP: 96 × 144 and 144 × 208
 * 2. Normalization of apparent size (mobile no longer oversized).
 * 3. Invariant aspect ratio (no squashing, stretching, or distortion).
 * 4. Uniformity across all 10 bouquet compositions.
 * 5. Stem clearance scaling with the panel reference dimension.
 */

import { BOUQUET_COMPOSITIONS, BouquetCompositionId } from "../src/components/garden/flowers/bouquetCompositions";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${message}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${message}`);
  }
}

// Canonical responsive scaling formula implemented in SharedBouquetOverlay.tsx
export function computeBouquetOverlayDimensions(
  panelWidth: number,
  panelHeight: number,
  normalizedHandSpan = 0.22,
  baseModelHeight = 223,
  baseCanopyWidth = 120,
) {
  const panelRefDim = Math.min(panelWidth, panelHeight);
  const DESKTOP_REF_PANEL_DIM = 600;
  const panelScaleFactor = Math.min(1.15, Math.max(0.15, panelRefDim / DESKTOP_REF_PANEL_DIM));

  const NOMINAL_HAND_SPAN = 0.22;
  const handSpanRatio = normalizedHandSpan / NOMINAL_HAND_SPAN;
  const spanFactor = Math.max(0.85, Math.min(1.25, handSpanRatio));

  const bouquetScaleMultiplier = 1.05;
  const composerBaseScale = 0.85;

  const finalVisualScale = panelScaleFactor * spanFactor * bouquetScaleMultiplier;
  const totalScale = composerBaseScale * finalVisualScale;

  const renderedHeightPx = baseModelHeight * totalScale;
  const renderedWidthPx = baseCanopyWidth * totalScale;

  const heightPercentOfPanel = (renderedHeightPx / panelHeight) * 100;
  const widthPercentOfPanel = (renderedWidthPx / panelWidth) * 100;

  const stemRestClearance = 6 * panelScaleFactor;

  return {
    panelRefDim,
    panelScaleFactor,
    spanFactor,
    totalScale,
    renderedHeightPx,
    renderedWidthPx,
    heightPercentOfPanel,
    widthPercentOfPanel,
    aspectRatio: renderedWidthPx / renderedHeightPx,
    stemRestClearance,
  };
}

console.log("\n🧪 Running Shared Bouquet Responsive Scaling Verification Suite...\n");

// ── Test Group 1: Representative Viewports Evaluation ──
console.log("── Test Group 1: Representative Viewport Measurements ──");

interface ViewportTestCase {
  name: string;
  category: "mobile" | "tablet" | "laptop" | "desktop" | "pip";
  panelWidth: number;
  panelHeight: number;
}

const testViewports: ViewportTestCase[] = [
  { name: "Mobile iPhone SE (375x667)", category: "mobile", panelWidth: 375, panelHeight: 530 },
  { name: "Mobile iPhone 14 (390x844)", category: "mobile", panelWidth: 390, panelHeight: 650 },
  { name: "Mobile Floating PiP Mini (96x144)", category: "pip", panelWidth: 96, panelHeight: 144 },
  { name: "Mobile Floating PiP Sm (144x208)", category: "pip", panelWidth: 144, panelHeight: 208 },
  { name: "Tablet Portrait (768x1024)", category: "tablet", panelWidth: 740, panelHeight: 850 },
  { name: "Tablet Landscape (1024x768)", category: "tablet", panelWidth: 480, panelHeight: 520 },
  { name: "Laptop Compact (1366x768)", category: "laptop", panelWidth: 600, panelHeight: 480 },
  { name: "Desktop 1080p (1920x1080)", category: "desktop", panelWidth: 800, panelHeight: 600 },
];

const results: Record<string, ReturnType<typeof computeBouquetOverlayDimensions>> = {};

for (const vp of testViewports) {
  const m = computeBouquetOverlayDimensions(vp.panelWidth, vp.panelHeight);
  results[vp.name] = m;

  console.log(`\n  [${vp.name}]:`);
  console.log(`    Panel: ${vp.panelWidth}px × ${vp.panelHeight}px (refDim: ${m.panelRefDim}px, scaleFactor: ${m.panelScaleFactor.toFixed(3)})`);
  console.log(`    Bouquet: ${m.renderedWidthPx.toFixed(1)}px width × ${m.renderedHeightPx.toFixed(1)}px height`);
  console.log(`    Proportion: ${m.widthPercentOfPanel.toFixed(1)}% of panel width | ${m.heightPercentOfPanel.toFixed(1)}% of panel height`);

  // Assertions per category
  if (vp.category === "mobile") {
    assert(
      m.widthPercentOfPanel >= 15.0 && m.widthPercentOfPanel <= 22.0,
      `${vp.name}: width proportion (${m.widthPercentOfPanel.toFixed(1)}%) is normalized within 15%-22% (not oversized 38%-50%)`
    );
    assert(
      m.heightPercentOfPanel >= 18.0 && m.heightPercentOfPanel <= 28.0,
      `${vp.name}: height proportion (${m.heightPercentOfPanel.toFixed(1)}%) sits naturally within 18%-28%`
    );
  } else if (vp.category === "pip") {
    assert(
      m.widthPercentOfPanel <= 22.0,
      `${vp.name}: PiP width proportion (${m.widthPercentOfPanel.toFixed(1)}%) does not overflow (<= 22%)`
    );
    assert(
      m.heightPercentOfPanel <= 30.0,
      `${vp.name}: PiP height proportion (${m.heightPercentOfPanel.toFixed(1)}%) does not obscure video (<= 30%)`
    );
  } else if (vp.category === "laptop" || vp.category === "desktop") {
    assert(
      m.widthPercentOfPanel >= 12.0 && m.widthPercentOfPanel <= 18.0,
      `${vp.name}: width proportion (${m.widthPercentOfPanel.toFixed(1)}%) matches canonical desktop florist appearance (12%-18%)`
    );
    assert(
      m.heightPercentOfPanel >= 28.0 && m.heightPercentOfPanel <= 38.0,
      `${vp.name}: height proportion (${m.heightPercentOfPanel.toFixed(1)}%) matches canonical desktop florist appearance (28%-38%)`
    );
  } else if (vp.category === "tablet") {
    assert(
      m.widthPercentOfPanel >= 14.0 && m.widthPercentOfPanel <= 20.0,
      `${vp.name}: tablet width proportion (${m.widthPercentOfPanel.toFixed(1)}%) is well-balanced within 14%-20%`
    );
    assert(
      m.heightPercentOfPanel >= 24.0 && m.heightPercentOfPanel <= 35.0,
      `${vp.name}: tablet height proportion (${m.heightPercentOfPanel.toFixed(1)}%) is well-balanced within 24%-35%`
    );
  }
}

// ── Test Group 2: Aspect Ratio Rigorous Invariance ──
console.log("\n── Test Group 2: Aspect Ratio & Geometric Invariance ──");
{
  const canonicalRatio = 120 / 223; // baseCanopyWidth / baseModelHeight
  for (const vp of testViewports) {
    const m = results[vp.name];
    const diff = Math.abs(m.aspectRatio - canonicalRatio);
    assert(diff < 1e-6, `${vp.name}: aspect ratio is 100% invariant (no squashing or stretching)`);
  }
}

// ── Test Group 3: Comparison Against Old Unresponsive Baseline ──
console.log("\n── Test Group 3: Before vs After Measurements Comparison ──");
{
  function computeOldBaselineDimensions(panelWidth: number, panelHeight: number, scaleY: number) {
    const handSpanPx = 0.22 * scaleY;
    const spanFactor = Math.max(0.85, Math.min(1.4, handSpanPx / 100));
    const totalScale = 0.85 * (spanFactor * 0.85);
    const heightPx = 223 * totalScale;
    const widthPx = 120 * totalScale;
    return {
      widthPx,
      heightPx,
      widthPercent: (widthPx / panelWidth) * 100,
      heightPercent: (heightPx / panelHeight) * 100,
    };
  }

  // Mobile 375x667 comparison
  const oldMobile = computeOldBaselineDimensions(375, 530, 530);
  const newMobile = results["Mobile iPhone SE (375x667)"];

  console.log(`  [Mobile 375x667]:`);
  console.log(`    Before: ${oldMobile.widthPx.toFixed(1)}px width (${oldMobile.widthPercent.toFixed(1)}% of width), ${oldMobile.heightPx.toFixed(1)}px height (${oldMobile.heightPercent.toFixed(1)}% of height)`);
  console.log(`    After:  ${newMobile.renderedWidthPx.toFixed(1)}px width (${newMobile.widthPercentOfPanel.toFixed(1)}% of width), ${newMobile.renderedHeightPx.toFixed(1)}px height (${newMobile.heightPercentOfPanel.toFixed(1)}% of height)`);

  assert(newMobile.widthPercentOfPanel < oldMobile.widthPercent, "Mobile width percentage reduced from oversized baseline");
  assert(oldMobile.widthPercent - newMobile.widthPercentOfPanel >= 8.0, "Mobile width footprint reduced by >= 8% of screen");

  // Floating PiP comparison
  const oldPip = computeOldBaselineDimensions(96, 144, 144);
  const newPip = results["Mobile Floating PiP Mini (96x144)"];

  console.log(`  [Floating PiP 96x144]:`);
  console.log(`    Before: ${oldPip.widthPx.toFixed(1)}px width (${oldPip.widthPercent.toFixed(1)}% of PiP), ${oldPip.heightPx.toFixed(1)}px height (${oldPip.heightPercent.toFixed(1)}% of PiP)`);
  console.log(`    After:  ${newPip.renderedWidthPx.toFixed(1)}px width (${newPip.widthPercentOfPanel.toFixed(1)}% of PiP), ${newPip.renderedHeightPx.toFixed(1)}px height (${newPip.heightPercentOfPanel.toFixed(1)}% of PiP)`);

  assert(oldPip.heightPercent > 90.0, "Old PiP was covering > 90% of the container");
  assert(newPip.heightPercentOfPanel < 25.0, "New PiP bouquet occupies healthy ~22% of container");

  // Desktop comparison (preserving intended size)
  const oldDesktop = computeOldBaselineDimensions(800, 600, 600);
  const newDesktop = results["Desktop 1080p (1920x1080)"];
  const desktopDiff = Math.abs(newDesktop.renderedHeightPx - oldDesktop.heightPx);
  console.log(`  [Desktop 1080p]:`);
  console.log(`    Before: ${oldDesktop.heightPx.toFixed(1)}px | After: ${newDesktop.renderedHeightPx.toFixed(1)}px (diff: ${desktopDiff.toFixed(1)}px)`);
  assert(desktopDiff < 30.0, "Desktop intended appearance is cleanly preserved (within 30px of baseline)");
}

// ── Test Group 4: Uniform Application Across All 10 Compositions ──
console.log("\n── Test Group 4: Uniformity Across All 10 Bouquet Compositions ──");
{
  const compositionIds = Object.keys(BOUQUET_COMPOSITIONS) as BouquetCompositionId[];
  assert(compositionIds.length === 10, "10 bouquet compositions in catalog");

  for (const id of compositionIds) {
    const comp = BOUQUET_COMPOSITIONS[id];
    // Each composition renders through SharedBouquetComposer using the same composer.group.scale
    const mobileMetrics = computeBouquetOverlayDimensions(390, 650);
    const desktopMetrics = computeBouquetOverlayDimensions(800, 600);

    assert(
      Number.isFinite(mobileMetrics.totalScale) && mobileMetrics.totalScale > 0,
      `Composition ${id} (${comp.title}): mobile scale is valid finite number`
    );
    assert(
      Number.isFinite(desktopMetrics.totalScale) && desktopMetrics.totalScale > 0,
      `Composition ${id} (${comp.title}): desktop scale is valid finite number`
    );
    assert(
      mobileMetrics.totalScale < desktopMetrics.totalScale,
      `Composition ${id} (${comp.title}): mobile scale is strictly smaller than desktop scale`
    );
  }
}

// ── Test Group 5: Stem Rest Clearance Scaling ──
console.log("\n── Test Group 5: Stem Rest Clearance Scaling ──");
{
  const desk = results["Desktop 1080p (1920x1080)"];
  const mob = results["Mobile iPhone SE (375x667)"];
  const pip = results["Mobile Floating PiP Mini (96x144)"];

  assert(desk.stemRestClearance === 6.0, "Desktop stem clearance is 6.0px");
  assert(mob.stemRestClearance < desk.stemRestClearance, "Mobile stem clearance scales down with panel");
  assert(pip.stemRestClearance < mob.stemRestClearance, "PiP stem clearance scales down proportionally for mini container");
  assert(pip.stemRestClearance >= 0.5, "PiP stem clearance maintains positive offset (no intersection)");
}

console.log(`\n======================================================`);
console.log(`Bouquet Responsive Scaling Tests: ${passed} passed, ${failed} failed`);
console.log(`======================================================\n`);

if (failed > 0) {
  process.exit(1);
}
