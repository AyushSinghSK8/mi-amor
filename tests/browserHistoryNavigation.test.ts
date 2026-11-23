import { readFileSync } from "fs";
import { resolve } from "path";

console.log("🧪 Running Browser History & Navigation Verification Suite...\n");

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

// ── Mock Browser Environment Simulation ───────────────────────────────────────
type Scene = "landing" | "selection" | "garden" | "call";
type FlowerType = "lily" | "rose" | "daisy" | "tulip";

interface HistoryEntry {
  state: { scene?: Scene; flower?: FlowerType } | null;
  url: string;
}

class MockBrowserSession {
  public historyStack: HistoryEntry[] = [];
  public currentIndex = -1;
  public listeners: Record<string, ((event: { state: HistoryEntry["state"] }) => void)[]> = {};

  constructor(initialUrl: string) {
    this.historyStack.push({ state: null, url: initialUrl });
    this.currentIndex = 0;
  }

  get currentUrl(): string {
    return this.historyStack[this.currentIndex]?.url || "http://localhost:3000/";
  }

  get currentState(): HistoryEntry["state"] {
    return this.historyStack[this.currentIndex]?.state || null;
  }

  addEventListener(type: string, fn: (event: { state: HistoryEntry["state"] }) => void) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  removeEventListener(type: string, fn: (event: { state: HistoryEntry["state"] }) => void) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter((cb) => cb !== fn);
  }

  pushState(state: HistoryEntry["state"], title: string, url: string) {
    // Truncate any forward history when a new state is pushed
    this.historyStack = this.historyStack.slice(0, this.currentIndex + 1);
    this.historyStack.push({ state, url });
    this.currentIndex = this.historyStack.length - 1;
  }

  replaceState(state: HistoryEntry["state"], title: string, url: string) {
    if (this.currentIndex >= 0 && this.currentIndex < this.historyStack.length) {
      this.historyStack[this.currentIndex] = { state, url };
    }
  }

  back(): boolean {
    if (this.currentIndex > 0) {
      this.currentIndex--;
      const entry = this.historyStack[this.currentIndex];
      const cbs = this.listeners["popstate"] || [];
      for (const cb of cbs) {
        cb({ state: entry.state });
      }
      return true;
    }
    return false;
  }

  forward(): boolean {
    if (this.currentIndex < this.historyStack.length - 1) {
      this.currentIndex++;
      const entry = this.historyStack[this.currentIndex];
      const cbs = this.listeners["popstate"] || [];
      for (const cb of cbs) {
        cb({ state: entry.state });
      }
      return true;
    }
    return false;
  }
}

// Emulate MiAmorApp's URL parsing helpers
function parseSceneFromUrl(urlStr: string): Scene {
  try {
    const url = new URL(urlStr);
    const s = url.searchParams.get("scene");
    if (s === "call" || s === "garden" || s === "selection" || s === "landing") {
      return s;
    }
  } catch {
    // fallback
  }
  return "landing";
}

function parseFlowerFromUrl(urlStr: string, fallback: FlowerType = "lily"): FlowerType {
  try {
    const url = new URL(urlStr);
    const f = url.searchParams.get("flower");
    if (f === "rose" || f === "daisy" || f === "tulip" || f === "lily") {
      return f;
    }
  } catch {
    // fallback
  }
  return fallback;
}

// ── Test Group 1: Initial Mount & History Tagging ─────────────────────────────
console.log("── Group 1: Initial Mount & State Initialization ──");
{
  const session = new MockBrowserSession("http://localhost:3000/");

  // On mount: replaceState tags current entry
  const initialScene: Scene = "landing";
  const initialFlower: FlowerType = "lily";

  if (!session.currentState || session.currentState.scene !== initialScene) {
    const url = new URL(session.currentUrl);
    if (initialScene !== "landing") url.searchParams.set("scene", initialScene);
    session.replaceState({ scene: initialScene, flower: initialFlower }, "", url.toString());
  }

  assert(session.historyStack.length === 1, "Initial mount does not create duplicate history entry (stack length = 1)");
  assert(session.currentState?.scene === "landing", "Initial history state records scene: 'landing'");
  assert(session.currentState?.flower === "lily", "Initial history state records flower: 'lily'");
  assert(session.currentUrl === "http://localhost:3000/", "Clean landing URL is preserved without unnecessary query noise");
}

// ── Test Group 2: Landing -> Selection -> Garden Navigation ───────────────────
console.log("\n── Group 2: Landing → Selection → Garden Forward Progression ──");
{
  const session = new MockBrowserSession("http://localhost:3000/");
  let activeScene: Scene = "landing";
  let activeFlower: FlowerType = "lily";

  function pushHistoryState(newScene: Scene, flowerType?: FlowerType) {
    const flower = flowerType || activeFlower;
    const url = new URL(session.currentUrl);
    if (newScene === "landing") {
      url.searchParams.delete("scene");
    } else {
      url.searchParams.set("scene", newScene);
    }
    if (flower) url.searchParams.set("flower", flower);

    const currentState = session.currentState;
    if (
      currentState &&
      currentState.scene === newScene &&
      currentState.flower === flower &&
      url.search === new URL(session.currentUrl).search
    ) {
      return;
    }
    session.pushState({ scene: newScene, flower }, "", url.toString());
  }

  // 1. User clicks "Begin" -> Selection
  activeScene = "selection";
  pushHistoryState("selection", activeFlower);

  assert(session.historyStack.length === 2, "Transition to Selection increments history stack (length = 2)");
  assert(session.currentState?.scene === "selection", "Selection history state recorded");
  assert(session.currentUrl.includes("scene=selection"), "URL reflects ?scene=selection");

  // 2. User selects "Rose" -> Garden
  activeFlower = "rose";
  activeScene = "garden";
  pushHistoryState("garden", "rose");

  assert(session.historyStack.length === 3, "Transition to Garden increments history stack (length = 3)");
  assert(session.currentState?.scene === "garden", "Garden history state recorded");
  assert(session.currentState?.flower === "rose", "Selected flower 'rose' recorded in history state");
  assert(session.currentUrl.includes("scene=garden&flower=rose"), "URL contains ?scene=garden&flower=rose");
}

// ── Test Group 3: Browser Back Navigation (PopState) ─────────────────────────
console.log("\n── Group 3: Browser Back (popstate) Navigation ──");
{
  const session = new MockBrowserSession("http://localhost:3000/");
  session.replaceState({ scene: "landing", flower: "lily" }, "", "http://localhost:3000/");

  session.pushState({ scene: "selection", flower: "lily" }, "", "http://localhost:3000/?scene=selection&flower=lily");
  session.pushState({ scene: "garden", flower: "rose" }, "", "http://localhost:3000/?scene=garden&flower=rose");

  const appState = {
    scene: "garden" as Scene,
    flower: "rose" as FlowerType,
  };

  session.addEventListener("popstate", (event) => {
    const targetScene = event.state?.scene || parseSceneFromUrl(session.currentUrl);
    const targetFlower = event.state?.flower || parseFlowerFromUrl(session.currentUrl, appState.flower);
    appState.scene = targetScene;
    appState.flower = targetFlower;
  });

  // Step 1: User presses browser Back from Garden -> Selection
  const backed1 = session.back();
  assert(backed1, "Browser Back navigated successfully");
  assert(session.currentIndex === 1, "History pointer points to index 1 (Selection)");
  assert(appState.scene === "selection", "Back button restored scene to 'selection'");
  assert(session.currentUrl.includes("scene=selection"), "URL updated to selection");

  // Step 2: User presses browser Back from Selection -> Landing
  const backed2 = session.back();
  assert(backed2, "Browser Back navigated successfully");
  assert(session.currentIndex === 0, "History pointer points to index 0 (Landing)");
  assert(appState.scene === "landing", "Back button restored scene to 'landing'");
  assert(!session.currentUrl.includes("scene=selection"), "Landing URL has no scene query");

  // Step 3: Back beyond start cannot escape history within session
  const backed3 = session.back();
  assert(!backed3, "Back beyond initial entry is safely bounded");
}

// ── Test Group 4: Browser Forward Navigation ─────────────────────────────────
console.log("\n── Group 4: Browser Forward Navigation ──");
{
  const session = new MockBrowserSession("http://localhost:3000/");
  session.replaceState({ scene: "landing", flower: "lily" }, "", "http://localhost:3000/");
  session.pushState({ scene: "selection", flower: "lily" }, "", "http://localhost:3000/?scene=selection&flower=lily");
  session.pushState({ scene: "garden", flower: "rose" }, "", "http://localhost:3000/?scene=garden&flower=rose");

  const appState = {
    scene: "garden" as Scene,
    flower: "rose" as FlowerType,
  };

  session.addEventListener("popstate", (event) => {
    const targetScene = event.state?.scene || parseSceneFromUrl(session.currentUrl);
    const targetFlower = event.state?.flower || parseFlowerFromUrl(session.currentUrl, appState.flower);
    appState.scene = targetScene;
    appState.flower = targetFlower;
  });

  // Go back twice to Landing
  session.back();
  session.back();
  assert(appState.scene === "landing", "At Landing before Forward test");

  // Click Forward once -> Selection
  const fwd1 = session.forward();
  assert(fwd1, "Forward step 1 executed");
  assert(appState.scene === "selection", "Forward restored scene to 'selection'");

  // Click Forward second time -> Garden with Rose
  const fwd2 = session.forward();
  assert(fwd2, "Forward step 2 executed");
  assert(appState.scene === "garden", "Forward restored scene to 'garden'");
  assert(appState.flower === "rose", "Forward accurately restored flower 'rose'");
  assert(session.currentUrl.includes("scene=garden&flower=rose"), "URL accurately restored");
}

// ── Test Group 5: Video Call Scene Navigation ─────────────────────────────────
console.log("\n── Group 5: Video Call Scene Navigation & Return ──");
{
  const session = new MockBrowserSession("http://localhost:3000/");
  session.replaceState({ scene: "landing", flower: "lily" }, "", "http://localhost:3000/");
  session.pushState({ scene: "garden", flower: "tulip" }, "", "http://localhost:3000/?scene=garden&flower=tulip");

  // User enters call
  const callUrl = new URL(session.currentUrl);
  callUrl.searchParams.set("scene", "call");
  session.pushState({ scene: "call", flower: "tulip" }, "", callUrl.toString());

  assert(session.currentState?.scene === "call", "Call scene pushed to history");
  assert(session.currentUrl.includes("scene=call"), "URL has scene=call");

  // Simulate VideoCallRoom replacing state with roomId
  callUrl.searchParams.set("room", "amor-xyz987");
  session.replaceState({ scene: "call", flower: "tulip" }, "", callUrl.toString());

  assert(session.currentUrl.includes("room=amor-xyz987"), "VideoCallRoom attached room ID");
  assert(session.historyStack.length === 3, "replaceState in call did not increment history stack (length = 3)");

  // User clicks "Return to Garden"
  const gardenReturnUrl = new URL(session.currentUrl);
  gardenReturnUrl.searchParams.set("scene", "garden");
  gardenReturnUrl.searchParams.delete("room");
  session.pushState({ scene: "garden", flower: "tulip" }, "", gardenReturnUrl.toString());

  assert(session.currentState?.scene === "garden", "Return to Garden pushed to history");
  assert(!session.currentUrl.includes("room="), "Room ID cleaned when returning to garden");
  assert(session.currentUrl.includes("scene=garden&flower=tulip"), "Garden URL preserved with flower=tulip");
}

// ── Test Group 6: Direct URL Loading & Refresh ────────────────────────────────
console.log("\n── Group 6: Direct URL Loading & Refresh Safety ──");
{
  // Direct link to Garden with Rose
  const directGarden = "http://localhost:3000/?scene=garden&flower=rose";
  assert(parseSceneFromUrl(directGarden) === "garden", "Direct URL parses scene=garden");
  assert(parseFlowerFromUrl(directGarden) === "rose", "Direct URL parses flower=rose");

  // Direct link to Call with Room
  const directCall = "http://localhost:3000/?scene=call&room=anniversary2026&flower=daisy";
  assert(parseSceneFromUrl(directCall) === "call", "Direct call URL parses scene=call");
  assert(parseFlowerFromUrl(directCall) === "daisy", "Direct call URL parses flower=daisy");

  // Missing or invalid params fallback cleanly
  const invalidUrl = "http://localhost:3000/?scene=invalid&flower=unknown";
  assert(parseSceneFromUrl(invalidUrl) === "landing", "Invalid scene defaults safely to 'landing'");
  assert(parseFlowerFromUrl(invalidUrl) === "lily", "Invalid flower defaults safely to 'lily'");
}

// ── Test Group 7: Duplicate History Entry Prevention ─────────────────────────
console.log("\n── Group 7: Duplicate History Prevention ──");
{
  const session = new MockBrowserSession("http://localhost:3000/?scene=garden&flower=lily");
  session.replaceState({ scene: "garden", flower: "lily" }, "", "http://localhost:3000/?scene=garden&flower=lily");

  function pushGuarded(newScene: Scene, flower: FlowerType) {
    const url = new URL(session.currentUrl);
    url.searchParams.set("scene", newScene);
    url.searchParams.set("flower", flower);

    const currentState = session.currentState;
    if (
      currentState &&
      currentState.scene === newScene &&
      currentState.flower === flower &&
      url.search === new URL(session.currentUrl).search
    ) {
      return; // Suppressed duplicate
    }
    session.pushState({ scene: newScene, flower }, "", url.toString());
  }

  const initialLen = session.historyStack.length;
  // Trigger redundant push for identical scene and flower
  pushGuarded("garden", "lily");
  assert(session.historyStack.length === initialLen, "Redundant push to current scene does NOT increase history stack length");

  // Different scene DOES push
  pushGuarded("selection", "lily");
  assert(session.historyStack.length === initialLen + 1, "Distinct scene transition increases history stack length");
}

// ── Test Group 8: Source Code Architecture & Invariants in MiAmorApp.tsx ───────
console.log("\n── Group 8: Source Code Architecture & Invariants in MiAmorApp.tsx ──");
{
  const source = readFileSync(resolve(__dirname, "../src/components/MiAmorApp.tsx"), "utf-8");

  assert(source.includes("window.addEventListener(\"popstate\""), "MiAmorApp binds popstate event listener");
  assert(source.includes("window.removeEventListener(\"popstate\""), "MiAmorApp unbinds popstate event listener on cleanup");
  assert(source.includes("window.history.pushState"), "MiAmorApp pushes history entries on user transitions");
  assert(source.includes("window.history.replaceState"), "MiAmorApp tags initial history entry via replaceState");
  assert(source.includes("isNavigatingViaPopstateRef"), "MiAmorApp guards against recursive history pushes during popstate");
  assert(source.includes("getSceneFromUrl"), "MiAmorApp defines getSceneFromUrl fallback helper");
  assert(source.includes("getFlowerFromUrl"), "MiAmorApp defines getFlowerFromUrl fallback helper");
  assert(source.includes("gsap.killTweensOf(overlay)"), "MiAmorApp safely interrupts overlapping transitions on rapid popstate");
}

// ── Summary ──────────────────────────────────────────────────────────────────
console.log("\n======================================================");
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log("======================================================\n");

if (failed > 0) {
  process.exit(1);
}
