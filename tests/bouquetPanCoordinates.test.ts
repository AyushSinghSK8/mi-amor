/**
 * bouquetPanCoordinates.test.ts
 *
 * Regression tests ensuring BouquetPreviewStudio and BouquetViewer pan movement matches
 * natural pointer/touch direction consistently on both X and Y axes without vertical inversion.
 */

import * as fs from "fs";
import * as path from "path";
import {
  applySinglePointerPan,
  applyTwoFingerPan,
  resolveBouquetWorldPosition,
} from "@/lib/bouquet/panCoordinateMath";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

console.log("Running Bouquet Pan Coordinate Regression Tests...\n");

// 1. Desktop / Single-pointer pan in BouquetPreviewStudio (initial panY=80, baseYOffset=0)
{
  const startPan = { panX: 0, panY: 80 };
  const startWorld = resolveBouquetWorldPosition(startPan.panX, startPan.panY, 0);
  assert(startWorld.x === 0 && startWorld.y === -80, "Studio initial world position preserves (0, -80)");

  // Drag RIGHT (+dx) and DOWN (+dy)
  const draggedDownRight = applySinglePointerPan(startPan, 40, 30, 0.6);
  const worldDownRight = resolveBouquetWorldPosition(draggedDownRight.panX, draggedDownRight.panY, 0);
  assert(worldDownRight.x > startWorld.x, "Dragging right moves Studio bouquet right (+X)");
  assert(worldDownRight.y < startWorld.y, "Dragging down moves Studio bouquet downward (-Y)");

  // Drag LEFT (-dx) and UP (-dy)
  const draggedUpLeft = applySinglePointerPan(startPan, -40, -30, 0.6);
  const worldUpLeft = resolveBouquetWorldPosition(draggedUpLeft.panX, draggedUpLeft.panY, 0);
  assert(worldUpLeft.x < startWorld.x, "Dragging left moves Studio bouquet left (-X)");
  assert(worldUpLeft.y > startWorld.y, "Dragging up moves Studio bouquet upward (+Y)");
}

// 2. Mobile 2-finger pan in BouquetPreviewStudio
{
  const initialPan = { panX: 0, panY: 80 };
  const initialWorld = resolveBouquetWorldPosition(initialPan.panX, initialPan.panY, 0);
  const movedDown = applyTwoFingerPan(initialPan, { x: 150, y: 300 }, { x: 180, y: 350 }, 0.7);
  const worldMovedDown = resolveBouquetWorldPosition(movedDown.panX, movedDown.panY, 0);
  assert(
    Math.abs(worldMovedDown.x - 21) < 0.001 && worldMovedDown.y < initialWorld.y,
    "Studio two-finger downward-right drag moves world X right (+21) and Y downward",
  );
}

// 3. Desktop & Mobile pan in BouquetViewer (baseYOffset=-85, ribbon preset panY=-45)
{
  const frontWorld = resolveBouquetWorldPosition(0, 0, -85);
  assert(frontWorld.y === -85, "Viewer initial center keeps y=-85");

  const ribbonWorld = resolveBouquetWorldPosition(0, -45, -85);
  assert(ribbonWorld.y === -40, "Viewer Ribbon preset (panY=-45) raises bouquet to y=-40");

  // Single pointer drag UP (-dy) moves bouquet UP (+Y)
  const panUp = applySinglePointerPan({ panX: 0, panY: 0 }, 0, -40, 0.55);
  const worldUp = resolveBouquetWorldPosition(panUp.panX, panUp.panY, -85);
  assert(Math.abs(worldUp.y - (-85 + 22)) < 0.001, "Viewer dragging up moves bouquet upward (+22 world Y)");

  // Two-finger drag DOWN (+dmy) moves bouquet DOWN (-Y)
  const panDown = applyTwoFingerPan({ panX: 0, panY: 0 }, { x: 200, y: 200 }, { x: 200, y: 240 }, 0.65);
  const worldDown = resolveBouquetWorldPosition(panDown.panX, panDown.panY, -85);
  assert(Math.abs(worldDown.y - (-85 - 26)) < 0.001, "Viewer two-finger drag down moves bouquet downward (-26 world Y)");
}

// 4. Source wiring verification in both BouquetPreviewStudio.tsx & BouquetViewer.tsx
{
  const rootDir = path.resolve(__dirname, "..");
  const studioSrc = fs.readFileSync(
    path.join(rootDir, "src/components/garden/flowers/BouquetPreviewStudio.tsx"),
    "utf8",
  );
  const viewerSrc = fs.readFileSync(
    path.join(rootDir, "src/components/garden/flowers/BouquetViewer.tsx"),
    "utf8",
  );

  for (const [name, src] of [
    ["BouquetPreviewStudio.tsx", studioSrc],
    ["BouquetViewer.tsx", viewerSrc],
  ] as const) {
    assert(
      src.includes("applySinglePointerPan") &&
        src.includes("applyTwoFingerPan") &&
        src.includes("resolveBouquetWorldPosition"),
      `${name} uses shared panCoordinateMath helpers consistently`,
    );
    assert(
      !src.includes("panY -= dy") && !src.includes("targetPanY -= dy") && !src.includes("- dmy"),
      `${name} no longer subtracts dy/dmy against negated world Y`,
    );
  }
}

console.log("\n✅ All Bouquet Pan Coordinate tests passed!");
