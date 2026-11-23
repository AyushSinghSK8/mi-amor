"use client";

import { useState, useEffect, useCallback } from "react";
import { CallLayout } from "@/components/call/types";

export interface UseCallLayoutReturn {
  layout: CallLayout;
  setLayout: (layout: CallLayout) => void;
  toggleLayout: () => void;
  isAutoDetected: boolean;
}

export function useCallLayout(): UseCallLayoutReturn {
  const [layout, setLayoutState] = useState<CallLayout>("desktop");
  const [manualLayout, setManualLayout] = useState<CallLayout | null>(null);

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const isTouch =
        typeof window !== "undefined" &&
        ("ontouchstart" in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0));
      // Mobile floating PiP is for touch smartphones in portrait mode (w < 640 or w < 768 and tall).
      // Desktops, laptops, and split-screen desktop windows use side-by-side equal importance.
      const isNarrowMobile = Boolean(isTouch && (w < 640 || (w < 768 && h > w)));
      const detected: CallLayout = isNarrowMobile ? "mobile" : "desktop";
      setLayoutState(detected);
    };

    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const activeLayout = manualLayout ?? layout;
  const isAutoDetected = manualLayout === null;

  const setLayout = useCallback((newLayout: CallLayout) => {
    setManualLayout(newLayout);
  }, []);

  const toggleLayout = useCallback(() => {
    setManualLayout((prev) => {
      const current = prev ?? layout;
      return current === "desktop" ? "mobile" : "desktop";
    });
  }, [layout]);

  return {
    layout: activeLayout,
    setLayout,
    toggleLayout,
    isAutoDetected,
  };
}
