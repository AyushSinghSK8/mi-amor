"use client";

import { useState, useSyncExternalStore, useCallback } from "react";
import { CallLayout } from "@/components/call/types";

export interface UseCallLayoutReturn {
  layout: CallLayout;
  setLayout: (layout: CallLayout) => void;
  toggleLayout: () => void;
  isAutoDetected: boolean;
}

function subscribe(callback: () => void) {
  if (typeof window === "undefined") return () => { };
  window.addEventListener("resize", callback);
  return () => window.removeEventListener("resize", callback);
}

function getSnapshot(): CallLayout {
  if (typeof window === "undefined") return "desktop";
  const w = window.innerWidth;
  const h = window.innerHeight;
  // Mobile Layout B on screens narrower than 768px or vertical portrait orientation
  return w < 768 || w < h ? "mobile" : "desktop";
}

function getServerSnapshot(): CallLayout {
  return "desktop";
}

export function useCallLayout(): UseCallLayoutReturn {
  const detectedLayout = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [manualLayout, setManualLayout] = useState<CallLayout | null>(null);

  const layout = manualLayout ?? detectedLayout;
  const isAutoDetected = manualLayout === null;

  const setLayout = useCallback((newLayout: CallLayout) => {
    setManualLayout(newLayout);
  }, []);

  const toggleLayout = useCallback(() => {
    setManualLayout((prev) => {
      const current = prev ?? detectedLayout;
      return current === "desktop" ? "mobile" : "desktop";
    });
  }, [detectedLayout]);

  return {
    layout,
    setLayout,
    toggleLayout,
    isAutoDetected,
  };
}
