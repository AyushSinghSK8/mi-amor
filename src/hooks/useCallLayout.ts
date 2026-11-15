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
  const [layout, setLayoutState] = useState<CallLayout>("mobile");
  const [manualLayout, setManualLayout] = useState<CallLayout | null>(null);

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const detected: CallLayout = w >= 768 && w >= h ? "desktop" : "mobile";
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
