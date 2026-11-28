/**
 * clipboardInvite.ts
 *
 * Reliable, cross-browser invitation link copying utilities for desktop & mobile browsers
 * (HTTPS deployments, Cloudflare tunnels, and non-secure local LAN HTTP contexts).
 *
 * Guarantees:
 * - Never calls `navigator.share()` in place of copying to the clipboard.
 * - Awaits `navigator.clipboard.writeText()` and reports failure accurately if rejected.
 * - Falls back to synchronous `<textarea>` selection + `document.execCommand("copy")` when needed.
 * - Only reports `ok: true` when an actual clipboard write or `execCommand("copy")` returns `true`.
 * - Coordinates single-flight execution and timeout cleanup across rapid repeat clicks.
 */

export type CopyMethod = "clipboard-api" | "exec-command";

export interface CopyInviteResult {
  ok: boolean;
  copiedText: string | null;
  method: CopyMethod | null;
  error: string | null;
}

export interface ClipboardLike {
  writeText: (text: string) => Promise<void>;
}

export interface ClipboardDependencies {
  clipboard?: ClipboardLike | null;
  doc?: Document | null;
}

export interface InviteCopyUiState {
  status: "idle" | "copying" | "copied" | "error";
  errorMessage: string | null;
  showManualCopy: boolean;
}

function formatClipboardFailureReason(err: unknown): string {
  if (err && typeof err === "object") {
    const maybeErr = err as { name?: unknown; message?: unknown };
    if (maybeErr.name === "NotAllowedError" || maybeErr.name === "SecurityError") {
      return "Clipboard access was blocked by the browser. Please copy the link below manually.";
    }
    if (typeof maybeErr.message === "string" && maybeErr.message.trim().length > 0) {
      return `Could not copy automatically (${maybeErr.message.trim()}). Please copy the link below manually.`;
    }
  }
  return "Could not copy automatically on this browser. Please copy the link below manually.";
}

function tryExecCommandCopy(text: string, doc: Document): { ok: boolean; error: unknown } {
  if (!doc || typeof doc.createElement !== "function" || !doc.body) {
    return { ok: false, error: new Error("Document body is unavailable for clipboard fallback.") };
  }

  const prevActive =
    typeof doc.activeElement === "object" && doc.activeElement !== null
      ? (doc.activeElement as HTMLElement)
      : null;

  const selection = typeof doc.getSelection === "function" ? doc.getSelection() : null;
  const savedRanges: Range[] = [];
  if (selection && selection.rangeCount > 0) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      savedRanges.push(selection.getRangeAt(i));
    }
  }

  const textarea = doc.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");

  // Keep visible to browser copy selection while invisible to the user and preventing iOS Safari focus zoom.
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.width = "1px";
  textarea.style.height = "1px";
  textarea.style.padding = "0";
  textarea.style.border = "0";
  textarea.style.outline = "none";
  textarea.style.boxShadow = "none";
  textarea.style.background = "transparent";
  textarea.style.opacity = "0";
  textarea.style.fontSize = "16px";

  doc.body.appendChild(textarea);

  let copied = false;
  let caughtError: unknown = null;

  try {
    if (typeof textarea.focus === "function") {
      textarea.focus({ preventScroll: true });
    }
    if (typeof textarea.select === "function") {
      textarea.select();
    }
    if (typeof textarea.setSelectionRange === "function") {
      textarea.setSelectionRange(0, text.length);
    }

    if (typeof doc.execCommand === "function") {
      copied = doc.execCommand("copy") === true;
    } else {
      caughtError = new Error("document.execCommand is unavailable.");
    }
  } catch (err) {
    caughtError = err;
    copied = false;
  } finally {
    if (textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
    if (selection && typeof selection.removeAllRanges === "function") {
      selection.removeAllRanges();
      for (const range of savedRanges) {
        try {
          selection.addRange(range);
        } catch {
          // Ignore invalid range restoration across DOM mutations
        }
      }
    }
    if (prevActive && typeof prevActive.focus === "function") {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration error
      }
    }
  }

  return { ok: copied, error: caughtError };
}

/**
 * Copies `text` to the system clipboard and only resolves `ok: true` when the copy succeeds.
 */
export async function copyTextToClipboard(
  text: string,
  deps?: ClipboardDependencies,
): Promise<CopyInviteResult> {
  if (typeof text !== "string" || text.trim().length === 0) {
    return {
      ok: false,
      copiedText: null,
      method: null,
      error: "Invitation link is not ready yet. Please try again in a moment.",
    };
  }

  const clipboard =
    deps && "clipboard" in deps
      ? deps.clipboard
      : typeof navigator !== "undefined"
        ? navigator.clipboard
        : null;

  const doc =
    deps && "doc" in deps
      ? deps.doc
      : typeof document !== "undefined"
        ? document
        : null;

  let clipboardApiError: unknown = null;

  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return {
        ok: true,
        copiedText: text,
        method: "clipboard-api",
        error: null,
      };
    } catch (err) {
      clipboardApiError = err;
    }
  }

  if (doc) {
    const fallbackResult = tryExecCommandCopy(text, doc);
    if (fallbackResult.ok) {
      return {
        ok: true,
        copiedText: text,
        method: "exec-command",
        error: null,
      };
    }
    return {
      ok: false,
      copiedText: null,
      method: null,
      error: formatClipboardFailureReason(clipboardApiError ?? fallbackResult.error),
    };
  }

  return {
    ok: false,
    copiedText: null,
    method: null,
    error: formatClipboardFailureReason(clipboardApiError),
  };
}

/**
 * Coordinates single-flight copy attempts and success badge timeout cleanup so rapid
 * repeated clicks cannot trigger overlapping writes or corrupted feedback states.
 */
export function createInviteCopyController(options: {
  getText: () => string;
  onStateChange: (nextState: InviteCopyUiState) => void;
  copyFn?: (text: string) => Promise<CopyInviteResult>;
  resetDelayMs?: number;
}) {
  const copyFn = options.copyFn ?? ((text: string) => copyTextToClipboard(text));
  const resetDelayMs = options.resetDelayMs ?? 2500;

  let inFlight = false;
  let disposed = false;
  let resetTimer: ReturnType<typeof setTimeout> | null = null;

  const clearResetTimer = () => {
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  };

  const triggerCopy = async (): Promise<CopyInviteResult | null> => {
    if (disposed || inFlight) {
      return null;
    }

    const link = options.getText();
    if (typeof link !== "string" || link.trim().length === 0) {
      clearResetTimer();
      options.onStateChange({
        status: "error",
        errorMessage: "Invitation link is not ready yet. Please try again in a moment.",
        showManualCopy: false,
      });
      return {
        ok: false,
        copiedText: null,
        method: null,
        error: "Invitation link is not ready yet. Please try again in a moment.",
      };
    }

    inFlight = true;
    clearResetTimer();
    options.onStateChange({
      status: "copying",
      errorMessage: null,
      showManualCopy: false,
    });

    try {
      const result = await copyFn(link);
      if (disposed) {
        return result;
      }

      if (result.ok) {
        options.onStateChange({
          status: "copied",
          errorMessage: null,
          showManualCopy: false,
        });
        resetTimer = setTimeout(() => {
          resetTimer = null;
          if (!disposed) {
            options.onStateChange({
              status: "idle",
              errorMessage: null,
              showManualCopy: false,
            });
          }
        }, resetDelayMs);
      } else {
        options.onStateChange({
          status: "error",
          errorMessage: result.error ?? "Unable to copy invitation link automatically.",
          showManualCopy: true,
        });
      }

      return result;
    } catch (err) {
      if (!disposed) {
        options.onStateChange({
          status: "error",
          errorMessage: formatClipboardFailureReason(err),
          showManualCopy: true,
        });
      }
      return {
        ok: false,
        copiedText: null,
        method: null,
        error: formatClipboardFailureReason(err),
      };
    } finally {
      inFlight = false;
    }
  };

  const dismissManualCopy = () => {
    if (disposed) return;
    clearResetTimer();
    options.onStateChange({
      status: "idle",
      errorMessage: null,
      showManualCopy: false,
    });
  };

  const dispose = () => {
    disposed = true;
    clearResetTimer();
  };

  return {
    triggerCopy,
    dismissManualCopy,
    dispose,
  };
}
