/**
 * panCoordinateMath.ts
 *
 * Shared pointer-to-world pan coordinate mapping for BouquetPreviewStudio and BouquetViewer.
 *
 * Convention:
 * - `panX` increases with rightward pointer movement (`dx > 0`), moving `position.x = panX` right (+X).
 * - `panY` stores downward vertical screen offset so `position.y = baseYOffset - panY`:
 *   dragging downward (`dy > 0`) increases `panY` and lowers Three.js `position.y` (-Y = down),
 *   matching screen pointer motion while keeping initial/preset `panY` values unchanged
 *   (e.g. Preview Studio initial `panY=80` -> `y=-80`; Viewer Ribbon preset `panY=-45` -> `y=-40`).
 */

export interface PanCoordinates {
  panX: number;
  panY: number;
}

export function applySinglePointerPan(
  current: PanCoordinates,
  dx: number,
  dy: number,
  sensitivity: number,
): PanCoordinates {
  return {
    panX: current.panX + dx * sensitivity,
    panY: current.panY + dy * sensitivity,
  };
}

export function applyTwoFingerPan(
  initialPan: PanCoordinates,
  initialMid: { x: number; y: number },
  currentMid: { x: number; y: number },
  sensitivity: number,
): PanCoordinates {
  const dmx = currentMid.x - initialMid.x;
  const dmy = currentMid.y - initialMid.y;
  return {
    panX: initialPan.panX + dmx * sensitivity,
    panY: initialPan.panY + dmy * sensitivity,
  };
}

export function resolveBouquetWorldPosition(
  panX: number,
  panY: number,
  baseYOffset = 0,
): { x: number; y: number } {
  return {
    x: panX,
    y: baseYOffset - panY,
  };
}
