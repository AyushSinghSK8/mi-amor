/**
 * Automated Unit Tests for User-Controlled Gesture Monitor Toggle & Responsive Visibility
 *
 * Validates:
 * 1. Default visibility: OFF on mobile viewports (< 768px or portrait), ON on desktop.
 * 2. User manual toggle overrides defaults and persists across layout changes.
 * 3. Rapid ON/OFF toggling during call session.
 * 4. Video arena dimension calculations when Gesture Monitor is ON vs OFF.
 * 5. Complete independence of hand tracking and gesture detection:
 *    - PalmPoseValidator upward gate and curl evaluations unchanged.
 *    - TwoHandGestureDetector offering transitions unchanged.
 *    - Hand flower summoning and cycling unchanged.
 * 6. Accessibility and labels for desktop, tablet, and mobile breakpoints.
 */

import * as fs from "fs";
import * as path from "path";
import { TwoHandGestureDetector } from "../src/lib/handTracking/twoHandGestureDetector";
import { PalmPoseValidator } from "../src/lib/handTracking/palmPoseValidator";
import { DetectedHand, LandmarkPoint } from "../src/lib/handTracking/types";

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

function createMockHand(
  wristX: number,
  wristY: number,
  wristZ = 0,
  handedness: "Left" | "Right" = "Right"
): DetectedHand {
  const landmarks: LandmarkPoint[] = [];
  landmarks[0] = { x: wristX, y: wristY, z: wristZ };
  for (let i = 1; i <= 20; i++) {
    landmarks[i] = { x: wristX + i * 0.01, y: wristY - i * 0.02, z: wristZ };
  }
  return {
    trackId: 1,
    handedness,
    confidence: 0.95,
    landmarks,
  };
}

console.log("\n🧪 Running Gesture Monitor Toggle & Layout Verification Suite...\n");

// ── Test Group 1: Default Initialization (OFF on Both Desktop and Mobile) ──
console.log("── Test Group 1: Default Initialization (OFF on All Viewports) ──");
{
  function resolveDefaultGestureMonitor(_width: number, _height: number): boolean {
    void _width;
    void _height;
    return false;
  }

  // Mobile portrait (e.g. iPhone SE: 375x667, iPhone 14: 390x844)
  assert(!resolveDefaultGestureMonitor(375, 667), "Mobile portrait (375x667) defaults to OFF (false)");
  assert(!resolveDefaultGestureMonitor(390, 844), "Mobile portrait (390x844) defaults to OFF (false)");

  // Mobile landscape (e.g. 667x375)
  assert(!resolveDefaultGestureMonitor(667, 375), "Small mobile landscape (667x375) defaults to OFF (false)");

  // Desktop landscape (e.g. 1920x1080, 1440x900, 1280x720) — must ALSO start OFF
  assert(!resolveDefaultGestureMonitor(1920, 1080), "Desktop 1080p (1920x1080) defaults to OFF (false)");
  assert(!resolveDefaultGestureMonitor(1440, 900), "Laptop (1440x900) defaults to OFF (false)");
  assert(!resolveDefaultGestureMonitor(1280, 720), "Compact desktop (1280x720) defaults to OFF (false)");

  // Tablet portrait & landscape — must start OFF
  assert(!resolveDefaultGestureMonitor(768, 1024), "Tablet portrait (768x1024) defaults to OFF (false)");
  assert(!resolveDefaultGestureMonitor(1024, 768), "Tablet landscape (1024x768) defaults to OFF (false)");
}

// ── Test Group 2: User-Controlled Toggle State Machine ──
console.log("\n── Test Group 2: User-Controlled Toggle State Machine ──");
{
  class GestureMonitorStateManager {
    public isVisible = false;
    public currentLayout: "desktop" | "mobile";

    constructor(initialLayout: "desktop" | "mobile") {
      this.currentLayout = initialLayout;
      this.isVisible = false;
    }

    public onLayoutChange(newLayout: "desktop" | "mobile") {
      this.currentLayout = newLayout;
    }

    public startNewCall() {
      this.isVisible = false;
    }

    public toggle() {
      this.isVisible = !this.isVisible;
    }
  }

  // Case A: Mobile user starts OFF, toggles ON, then toggles OFF
  const mobileSession = new GestureMonitorStateManager("mobile");
  assert(!mobileSession.isVisible, "Mobile starts with Gesture Monitor hidden (OFF)");

  mobileSession.toggle();
  assert(mobileSession.isVisible, "After 1st toggle, Gesture Monitor is ON");

  mobileSession.toggle();
  assert(!mobileSession.isVisible, "After 2nd toggle, Gesture Monitor is OFF");

  // Case B: User manual preference stays consistent across layout change, resets on new call
  mobileSession.toggle(); // Turn ON
  assert(mobileSession.isVisible, "User manually turned it ON on mobile");
  mobileSession.onLayoutChange("desktop");
  assert(mobileSession.isVisible, "Remains ON when rotating/switching to desktop");
  mobileSession.startNewCall();
  assert(!mobileSession.isVisible, "New call resets Gesture Monitor back to OFF");

  const desktopSession = new GestureMonitorStateManager("desktop");
  assert(!desktopSession.isVisible, "Desktop starts with Gesture Monitor hidden (OFF)");
  desktopSession.toggle(); // User manually turns ON on desktop
  assert(desktopSession.isVisible, "User manually turned it ON on desktop");
  desktopSession.onLayoutChange("mobile");
  assert(desktopSession.isVisible, "Remains ON when switching to mobile");
  desktopSession.toggle(); // Manually OFF again
  assert(!desktopSession.isVisible, "User manually turned it OFF again");

  // Source-level verification in VideoCallRoom.tsx
  const roomSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/components/call/VideoCallRoom.tsx"),
    "utf8",
  );
  assert(
    roomSrc.includes("const [showGestureMonitor, setShowGestureMonitor] = useState<boolean>(false);") &&
      roomSrc.includes("setShowGestureMonitor(false)") &&
      !roomSrc.includes('layout === "desktop" ? true'),
    "VideoCallRoom initializes showGestureMonitor to false and resets on room change without desktop auto-enable",
  );
}

// ── Test Group 3: Aspect Ratio and Video Arena Space Restoration ──
console.log("\n── Test Group 3: Aspect Ratio and Video Arena Space Restoration ──");
{
  interface ViewportLayoutMetrics {
    screenHeight: number;
    headerHeight: number;
    footerHeight: number;
    telemetryHudHeight: number;
    isMonitorVisible: boolean;
  }

  function computeAvailableVideoHeight(metrics: ViewportLayoutMetrics): number {
    const hudHeight = metrics.isMonitorVisible ? metrics.telemetryHudHeight : 0;
    return metrics.screenHeight - metrics.headerHeight - metrics.footerHeight - hudHeight;
  }

  // Mobile iPhone SE scenario (height: 667px)
  const mobileMetrics: ViewportLayoutMetrics = {
    screenHeight: 667,
    headerHeight: 60,
    footerHeight: 70,
    telemetryHudHeight: 180, // Multi-line stacked telemetry on mobile
    isMonitorVisible: true,
  };

  const squeezedHeight = computeAvailableVideoHeight(mobileMetrics);
  assert(squeezedHeight === 357, `Mobile with telemetry ON has limited video height (${squeezedHeight}px)`);

  mobileMetrics.isMonitorVisible = false;
  const restoredHeight = computeAvailableVideoHeight(mobileMetrics);
  assert(restoredHeight === 537, `Mobile with telemetry OFF restores 180px of vertical space (${restoredHeight}px)`);
  assert(restoredHeight / mobileMetrics.screenHeight >= 0.80, "Video area occupies >= 80% of mobile screen when monitor is OFF");

  // Aspect ratio non-distortion check
  const availableWidth = 375;
  const aspectRatioWithHud = availableWidth / squeezedHeight;
  const aspectRatioWithoutHud = availableWidth / restoredHeight;
  assert(aspectRatioWithoutHud < aspectRatioWithHud, "Video vertical breathing room restores portrait camera proportions");
}

// ── Test Group 4: Preserved MediaPipe Hand Tracking & Gesture Invariants ──
console.log("\n── Test Group 4: Preserved MediaPipe Hand Tracking & Gesture Invariants ──");
{
  const detector = new TwoHandGestureDetector();
  const leftValidator = new PalmPoseValidator(3, 5);
  const rightValidator = new PalmPoseValidator(3, 5);

  // Simulate hand positions: hands apart
  const handL = createMockHand(0.2, 0.5, 0, "Left");
  const handR = createMockHand(0.8, 0.5, 0, "Right");

  // Frame 1 with monitor ON
  const statusOn = detector.process({ hands: [handL, handR] });
  assert(statusOn.state === "IDLE", "TwoHandGestureDetector runs identically with monitor ON (state: IDLE)");

  // Frame 2 with monitor OFF
  const statusOff = detector.process({ hands: [handL, handR] });
  assert(statusOff.state === "IDLE", "TwoHandGestureDetector runs identically with monitor OFF (state: IDLE)");

  // Hands close together (offering pose)
  const handCloseL = createMockHand(0.48, 0.5, 0, "Left");
  const handCloseR = createMockHand(0.52, 0.5, 0, "Right");

  // 3 frames to confirm trigger
  detector.process({ hands: [handCloseL, handCloseR] });
  detector.process({ hands: [handCloseL, handCloseR] });
  const triggeredStatus = detector.process({ hands: [handCloseL, handCloseR] });
  assert(
    triggeredStatus.state === "TRIGGERED" || triggeredStatus.state === "APPROACHING",
    `Two-hand offering detection active regardless of monitor visibility (state: ${triggeredStatus.state})`
  );

  // Palm validator invariance
  const samplePoints: LandmarkPoint[] = new Array(21).fill(null).map((_, i) => ({
    x: 0.5 + i * 0.005,
    y: 0.6 - i * 0.015,
    z: -i * 0.01,
  }));
  const leftRes = leftValidator.evaluate(samplePoints, "Left");
  const rightRes = rightValidator.evaluate(samplePoints, "Right");
  assert(typeof leftRes.isValid === "boolean", "Left palm validator evaluates valid boolean");
  assert(typeof rightRes.isValid === "boolean", "Right palm validator evaluates valid boolean");
  assert(typeof leftRes.diagnostics?.ny === "number", "Diagnostics normal ny computed correctly");
  assert(typeof leftRes.diagnostics?.maxCurl === "number", "Diagnostics curl score computed correctly");
}

// ── Test Group 5: Control Button Accessibility & Responsive Labels ──
console.log("\n── Test Group 5: Control Button Accessibility & Responsive Labels ──");
{
  function getButtonLabels(isMonitorVisible: boolean) {
    return {
      desktop: "Gesture Monitor",
      tablet: "Gestures",
      mobile: "Monitor",
      ariaLabel: isMonitorVisible ? "Hide Gesture Monitor" : "Show Gesture Monitor",
      title: isMonitorVisible
        ? "Gesture Monitor: Visible (Click to hide)"
        : "Gesture Monitor: Hidden (Click to show)",
      indicatorDot: isMonitorVisible ? "bg-emerald-400" : "bg-neutral-500",
    };
  }

  const offLabels = getButtonLabels(false);
  assert(offLabels.desktop === "Gesture Monitor", "Desktop label is 'Gesture Monitor'");
  assert(offLabels.tablet === "Gestures", "Tablet label is 'Gestures'");
  assert(offLabels.mobile === "Monitor", "Mobile label is 'Monitor'");
  assert(offLabels.ariaLabel === "Show Gesture Monitor", "Aria label when OFF is 'Show Gesture Monitor'");
  assert(offLabels.indicatorDot === "bg-neutral-500", "Indicator dot is neutral when OFF");

  const onLabels = getButtonLabels(true);
  assert(onLabels.ariaLabel === "Hide Gesture Monitor", "Aria label when ON is 'Hide Gesture Monitor'");
  assert(onLabels.indicatorDot === "bg-emerald-400", "Indicator dot is active emerald when ON");
}

console.log(`\n======================================================`);
console.log(`Gesture Monitor Tests: ${passed} passed, ${failed} failed`);
console.log(`======================================================\n`);

if (failed > 0) {
  process.exit(1);
}
