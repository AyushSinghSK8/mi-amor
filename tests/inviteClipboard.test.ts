/**
 * inviteClipboard.test.ts
 *
 * Regression tests for the Copy Link / Invite Partner clipboard behavior:
 * - Never triggers navigator.share() in place of copying to clipboard
 * - Awaits navigator.clipboard.writeText() cleanly for exact invitation URLs (HTTPS / Cloudflare tunnel)
 * - Handles permission failures honestly without showing false success
 * - Uses synchronous <textarea> + document.execCommand("copy") fallback when needed
 * - Prevents rapid multiple clicks from racing or showing stale confirmation state
 * - Verifies manual-copy selectable fallback UI in VideoCallRoom
 */

import * as fs from "fs";
import * as path from "path";
import {
  copyTextToClipboard,
  createInviteCopyController,
  type InviteCopyUiState,
} from "@/lib/call/clipboardInvite";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

interface MockTextarea {
  value: string;
  readOnly: boolean;
  attributes: Record<string, string>;
  style: Record<string, string>;
  parentNode: MockParent | null;
  focused: boolean;
  selected: boolean;
  selectionRange: [number, number] | null;
  setAttribute: (k: string, v: string) => void;
  focus: () => void;
  select: () => void;
  setSelectionRange: (start: number, end: number) => void;
}

interface MockParent {
  children: MockTextarea[];
  appendChild: (node: MockTextarea) => void;
  removeChild: (node: MockTextarea) => void;
}

function createMockDocument(execResult: boolean | Error = true) {
  const createdElements: MockTextarea[] = [];
  const body: MockParent = {
    children: [],
    appendChild(node) {
      node.parentNode = body;
      this.children.push(node);
    },
    removeChild(node) {
      node.parentNode = null;
      this.children = this.children.filter((c) => c !== node);
    },
  };

  let execCommandCalls = 0;
  let valueAtCopyTime: string | null = null;
  let selectionAtCopyTime: [number, number] | null = null;

  const doc = {
    body,
    activeElement: null,
    getSelection: () => null,
    createElement(tag: string) {
      assert(tag === "textarea", "Fallback creates a <textarea> element");
      const el: MockTextarea = {
        value: "",
        readOnly: false,
        attributes: {},
        style: {},
        parentNode: null,
        focused: false,
        selected: false,
        selectionRange: null,
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
        focus() {
          this.focused = true;
        },
        select() {
          this.selected = true;
        },
        setSelectionRange(start, end) {
          this.selectionRange = [start, end];
        },
      };
      createdElements.push(el);
      return el;
    },
    execCommand(command: string) {
      execCommandCalls += 1;
      assert(command === "copy", "Fallback executes execCommand('copy')");
      const latest = createdElements[createdElements.length - 1];
      valueAtCopyTime = latest ? latest.value : null;
      selectionAtCopyTime = latest ? latest.selectionRange : null;
      if (execResult instanceof Error) {
        throw execResult;
      }
      return execResult;
    },
  };

  return {
    doc: doc as unknown as Document,
    body,
    createdElements,
    getExecCalls: () => execCommandCalls,
    getValueAtCopyTime: () => valueAtCopyTime,
    getSelectionAtCopyTime: () => selectionAtCopyTime,
  };
}

async function runTests() {
  console.log("Running Invite Clipboard tests...\n");

  const tunnelUrl = "https://silver-maple-test.trycloudflare.com/?scene=call&room=amor-abc123";
  const prodUrl = "https://mi-amor.vercel.app/?scene=call&room=amor-room99";

  // 1. Success via navigator.clipboard.writeText (HTTPS & Cloudflare tunnel)
  {
    const written: string[] = [];
    const result = await copyTextToClipboard(tunnelUrl, {
      clipboard: {
        writeText: async (text) => {
          written.push(text);
        },
      },
      doc: null,
    });
    assert(result.ok === true, "Cloudflare tunnel invite URL succeeds via Clipboard API");
    assert(result.method === "clipboard-api", "Reports method='clipboard-api'");
    assert(written.length === 1 && written[0] === tunnelUrl, "Copies exact tunnel URL verbatim");
  }

  // 2. Permission denial + no working execCommand fallback -> honest failure (never false success)
  {
    const err = Object.assign(new Error("Write permission denied"), { name: "NotAllowedError" });
    const mockDoc = createMockDocument(false);
    const result = await copyTextToClipboard(prodUrl, {
      clipboard: {
        writeText: async () => {
          throw err;
        },
      },
      doc: mockDoc.doc,
    });
    assert(result.ok === false, "Permission failure returns ok=false when fallback fails");
    assert(result.copiedText === null, "Failure leaves copiedText=null");
    assert(
      typeof result.error === "string" && result.error.toLowerCase().includes("blocked"),
      "Permission denial produces clear user-facing error",
    );
  }

  // 3. Fallback when Clipboard API is unavailable (e.g., plain HTTP or restricted browser)
  {
    const mockDoc = createMockDocument(true);
    const result = await copyTextToClipboard(prodUrl, {
      clipboard: null,
      doc: mockDoc.doc,
    });
    assert(result.ok === true, "Falls back cleanly to document.execCommand('copy') when Clipboard API missing");
    assert(result.method === "exec-command", "Reports method='exec-command'");
    assert(mockDoc.getExecCalls() === 1, "Invokes execCommand('copy') once");
    assert(mockDoc.getValueAtCopyTime() === prodUrl, "Copies exact invitation URL via fallback textarea");
    assert(
      mockDoc.getSelectionAtCopyTime()?.[0] === 0 &&
        mockDoc.getSelectionAtCopyTime()?.[1] === prodUrl.length,
      "Selects full URL range for iOS Safari / Android compatibility",
    );
    assert(mockDoc.createdElements[0].style.fontSize === "16px", "Sets fontSize=16px to prevent mobile iOS zoom");
    assert(mockDoc.body.children.length === 0, "Removes temporary fallback textarea from DOM");
  }

  // 4. Fallback when execCommand throws or returns false -> must report failure
  {
    const mockDocFalse = createMockDocument(false);
    const resFalse = await copyTextToClipboard(prodUrl, { clipboard: null, doc: mockDocFalse.doc });
    assert(resFalse.ok === false, "execCommand returning false must report ok=false");
    assert(mockDocFalse.body.children.length === 0, "Cleans up textarea after failed execCommand");

    const mockDocThrow = createMockDocument(new Error("Copy blocked"));
    const resThrow = await copyTextToClipboard(prodUrl, { clipboard: null, doc: mockDocThrow.doc });
    assert(resThrow.ok === false, "execCommand throwing must report ok=false");
    assert(mockDocThrow.body.children.length === 0, "Cleans up textarea after throwing execCommand");
  }

  // 5. Fallback succeeds even if Clipboard API rejects synchronously/asynchronously when fallback works
  {
    const mockDoc = createMockDocument(true);
    const res = await copyTextToClipboard(prodUrl, {
      clipboard: {
        writeText: async () => {
          throw new Error("Async clipboard unsupported in WebView");
        },
      },
      doc: mockDoc.doc,
    });
    assert(res.ok === true && res.method === "exec-command", "Recovers via execCommand when writeText fails");
  }

  // 6. Empty URL rejected before attempting clipboard operations
  {
    let calls = 0;
    const res = await copyTextToClipboard("", {
      clipboard: {
        writeText: async () => {
          calls += 1;
        },
      },
    });
    assert(res.ok === false && calls === 0, "Empty invitation link does not copy or report success");
  }

  // 7. Coordinator prevents overlapping rapid clicks and never shows copied on failure
  {
    const transitions: InviteCopyUiState[] = [];
    let resolvePending!: () => void;
    let writeCount = 0;

    const controller = createInviteCopyController({
      getText: () => tunnelUrl,
      onStateChange: (s) => transitions.push(s),
      copyFn: () =>
        new Promise((resolve) => {
          writeCount += 1;
          resolvePending = () =>
            resolve({ ok: true, copiedText: tunnelUrl, method: "clipboard-api", error: null });
        }),
      resetDelayMs: 40,
    });

    const p1 = controller.triggerCopy();
    const p2 = controller.triggerCopy(); // Rapid second click while in-flight
    assert(writeCount === 1, "Rapid duplicate click while copy in-flight is ignored");
    assert((await p2) === null, "In-flight duplicate trigger resolves null without starting second copy");
    resolvePending();
    const r1 = await p1;
    assert(r1?.ok === true, "First click completes successfully");
    assert(
      transitions.some((s) => s.status === "copying") &&
        transitions[transitions.length - 1]?.status === "copied",
      "Transitions copying -> copied cleanly",
    );

    await new Promise((r) => setTimeout(r, 70));
    assert(
      transitions[transitions.length - 1]?.status === "idle",
      "Resets copied feedback cleanly back to idle after timeout",
    );
    controller.dispose();
  }

  // 8. Coordinator exposes manual-copy state on failure and clears on dismiss
  {
    const transitions: InviteCopyUiState[] = [];
    const controller = createInviteCopyController({
      getText: () => prodUrl,
      onStateChange: (s) => transitions.push(s),
      copyFn: async () => ({
        ok: false,
        copiedText: null,
        method: null,
        error: "Clipboard blocked by browser",
      }),
    });

    const res = await controller.triggerCopy();
    assert(res?.ok === false, "Failed controller trigger resolves ok=false");
    const last = transitions[transitions.length - 1];
    assert(
      last.status === "error" && last.showManualCopy === true && !transitions.some((s) => s.status === "copied"),
      "Failure shows manual-copy state and never falsely flashes copied",
    );

    controller.dismissManualCopy();
    assert(transitions[transitions.length - 1]?.status === "idle", "Dismiss resets fallback banner cleanly");
    controller.dispose();
  }

  // 9. Source verification: no navigator.share interception, manual copy input exists, video settings preserved
  const rootDir = path.resolve(__dirname, "..");
  const roomSrc = fs.readFileSync(path.join(rootDir, "src/components/call/VideoCallRoom.tsx"), "utf8");
  const hookSrc = fs.readFileSync(path.join(rootDir, "src/hooks/useLiveKitRoom.ts"), "utf8");
  const controlsSrc = fs.readFileSync(path.join(rootDir, "src/components/call/CallControls.tsx"), "utf8");
  const panelSrc = fs.readFileSync(path.join(rootDir, "src/components/call/VideoParticipantPanel.tsx"), "utf8");

  assert(!roomSrc.includes("navigator.share"), "VideoCallRoom no longer intercepts Copy Link with navigator.share");
  assert(
    roomSrc.includes("createInviteCopyController") &&
      roomSrc.includes('aria-label="Manual invitation URL"') &&
      roomSrc.includes("select-text"),
    "VideoCallRoom uses single-flight copy controller and renders selectable manual-copy input on failure",
  );
  assert(
    controlsSrc.includes("isInviteCopying") && controlsSrc.includes("isInviteCopyError"),
    "CallControls reflects copying and failure states without fake checkmarks",
  );
  assert(
    panelSrc.includes("isInviteCopying") && panelSrc.includes("isInviteCopyError"),
    "VideoParticipantPanel reflects copying and failure states cleanly",
  );
  assert(
    hookSrc.includes("typeof window !== \"undefined\" && roomId") &&
      hookSrc.includes("adaptiveStream: true") &&
      hookSrc.includes("dynacast: true") &&
      hookSrc.includes("simulcast: true"),
    "useLiveKitRoom guards empty roomId inviteLink and preserves LiveKit flags unchanged",
  );

  console.log("\n✅ All Invite Clipboard tests passed!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
