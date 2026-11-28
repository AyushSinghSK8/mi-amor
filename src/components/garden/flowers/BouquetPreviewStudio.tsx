"use client";

/**
 * Interactive 3D Bouquet Editor & Studio Component
 *
 * Full florist-grade 3D arrangement studio for all 10 canonical bouquet combinations.
 *
 * Key Capabilities:
 * 1. Independent Flower Selection for all 6 slots (click in 3D viewport or select from slot list).
 * 2. 3D TransformControls (Translate, Rotate, Scale in World or Local space with snapping).
 * 3. Live Full-Bouquet Preview (in-place transform updates; stems stay firmly gathered at ribbon).
 * 4. 10 Independent Configurations (editing one pair never affects another).
 * 5. Flower Visibility Modes (ALL, SELECTED ONLY, SELECTED + NEIGHBOURS, shortcut: H).
 * 6. Undo / Redo & Multi-level Reset (Flower, Combination, All with confirmation).
 * 7. Multi-tier Persistence (Local project JSON via API, localStorage backup, Export/Import JSON).
 * 8. Live Collision Clearance Warnings (real-time clearance calculation and wireframe highlighting).
 * 9. Shared Single Source of Truth (syncs to ACTIVE_BOUQUET_COMPOSITIONS for video-call parity).
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import {
  applySinglePointerPan,
  applyTwoFingerPan,
  resolveBouquetWorldPosition,
} from "@/lib/bouquet/panCoordinateMath";
import {
  BOUQUET_COMPOSITIONS,
  BouquetCompositionId,
  BouquetCompositionConfig,
  ALL_COMPOSITION_IDS,
  verifyCompositionClearance,
  SPECIES_BOUNDING_PROFILES,
  serializeCatalog,
  deserializeCatalog,
  deserializeComposition,
  serializeComposition,
  SerializedCompositionConfig,
  registerCustomCompositions,
  resetToDefaultCompositions,
  SerializedBouquetCatalog,
  LiveKitBouquetMode,
  getStoredLiveKitActivation,
  setStoredLiveKitActivation,
  BOUQUET_CATALOG_STORAGE_KEY,
  BOUQUET_DIRTY_STORAGE_KEY,
} from "./bouquetCompositions";
import {
  getOfficialCatalog,
  validateBouquetCatalog,
  importOfficialCatalog,
  saveOfficialCatalogToProject,
  hasPersonalOverride,
  setPersonalOverride,
  resetPersonalOverride,
  resetAllPersonalOverrides,
  resolveActiveCatalog,
  resolveBouquetComposition,
} from "@/lib/bouquet/bouquetCatalogManager";
import { FlowerType } from "./types";
import { SharedBouquetComposer } from "./Bouquet";
import Link from "next/link";
import { useRouter } from "next/navigation";

const FLOWER_EMOJIS: Record<string, string> = {
  lily: "🌸",
  rose: "🌹",
  daisy: "🌼",
  tulip: "🌷",
};

const LOCAL_STORAGE_KEY = BOUQUET_CATALOG_STORAGE_KEY;
const LOCAL_STORAGE_DIRTY_KEY = BOUQUET_DIRTY_STORAGE_KEY;

type TransformMode = "translate" | "rotate" | "scale";
type TransformSpace = "world" | "local";
export type FlowerVisibilityMode = "all" | "selected" | "selected_and_neighbors";

/**
 * Deep clones a composition configuration for pristine undo/redo snapshots.
 */
function cloneComposition(comp: BouquetCompositionConfig): BouquetCompositionConfig {
  return {
    ...comp,
    slots: comp.slots.map((s) => ({
      ...s,
      position: s.position.clone(),
      rotation: s.rotation.clone(),
      stemBase: s.stemBase.clone(),
    })),
  };
}

/**
 * Compares two composition configurations for exact geometric equivalence,
 * eliminating duplicate history entries.
 */
function areCompositionsEqual(a: BouquetCompositionConfig, b: BouquetCompositionConfig): boolean {
  if (a.id !== b.id) return false;
  if (a.slots.length !== b.slots.length) return false;
  for (let i = 0; i < a.slots.length; i++) {
    const sA = a.slots[i];
    const sB = b.slots[i];
    if (sA.index !== sB.index) return false;
    if (sA.species !== sB.species) return false;
    if (sA.position.distanceToSquared(sB.position) > 0.0001) return false;
    if (
      Math.abs(sA.rotation.x - sB.rotation.x) > 0.0001 ||
      Math.abs(sA.rotation.y - sB.rotation.y) > 0.0001 ||
      Math.abs(sA.rotation.z - sB.rotation.z) > 0.0001
    ) {
      return false;
    }
    if (Math.abs(sA.relativeScale - sB.relativeScale) > 0.0001) return false;
    if (Math.abs(sA.stemLengthFactor - sB.stemLengthFactor) > 0.0001) return false;
  }
  return true;
}

export const BouquetPreviewStudio: React.FC = () => {
  const router = useRouter();

  // ── 1. Catalog State ──
  const [catalog, setCatalog] = useState<Record<BouquetCompositionId, BouquetCompositionConfig>>(() => {
    return { ...BOUQUET_COMPOSITIONS };
  });
  const [selectedId, setSelectedId] = useState<BouquetCompositionId>("lily_rose");
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(0);

  // ── 2. Editor Modes & Settings ──
  const [transformMode, setTransformMode] = useState<TransformMode>("translate");
  const [transformSpace, setTransformSpace] = useState<TransformSpace>("world");
  const [snapEnabled, setSnapEnabled] = useState<boolean>(false);
  const [enableSway, setEnableSway] = useState<boolean>(false);
  const [showFoliage, setShowFoliage] = useState<boolean>(true);
  const [showCollisionBounds, setShowCollisionBounds] = useState<boolean>(true);
  const [visibilityMode, setVisibilityMode] = useState<FlowerVisibilityMode>("all");

  // ── 3. Undo / Redo & Persistence State ──
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: "success" | "info" | "warning" } | null>(null);
  const [showResetAllModal, setShowResetAllModal] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // ── 3B. LiveKit Activation State ──
  const [liveKitMode, setLiveKitMode] = useState<LiveKitBouquetMode>(() => {
    return getStoredLiveKitActivation().mode;
  });
  const [activeLiveKitId, setActiveLiveKitId] = useState<BouquetCompositionId>(() => {
    return getStoredLiveKitActivation().selectedId || "lily_rose";
  });
  const [isActivatingLiveKit, setIsActivatingLiveKit] = useState<boolean>(false);

  // ── 3C. Mobile / Tablet Responsive Drawer State ──
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [mobileActiveTab, setMobileActiveTab] = useState<"transforms" | "slots" | "arrangements" | "view">("transforms");

  // ── 3D. Header Dropdown / Menu States ──
  const [mobileMoreMenuOpen, setMobileMoreMenuOpen] = useState<boolean>(false);
  const [desktopResetMenuOpen, setDesktopResetMenuOpen] = useState<boolean>(false);
  const mobileMoreMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMoreButtonRef = useRef<HTMLButtonElement | null>(null);
  const desktopResetMenuRef = useRef<HTMLDivElement | null>(null);
  const desktopResetButtonRef = useRef<HTMLButtonElement | null>(null);

  // ── 3E. Admin Authentication & Authoring State ──
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [isPasscodeConfigured, setIsPasscodeConfigured] = useState<boolean>(false);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState<boolean>(false);
  const [adminPasscode, setAdminPasscode] = useState<string>("");
  const [adminError, setAdminError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState<boolean>(false);

  // History stack per arrangement session: stores snapshot of active composition
  const historyRef = useRef<Record<BouquetCompositionId, BouquetCompositionConfig[]>>({
    lily_lily: [],
    lily_rose: [],
    lily_daisy: [],
    lily_tulip: [],
    rose_rose: [],
    rose_daisy: [],
    rose_tulip: [],
    daisy_daisy: [],
    daisy_tulip: [],
    tulip_tulip: [],
  });
  const historyIndexRef = useRef<Record<BouquetCompositionId, number>>({
    lily_lily: -1,
    lily_rose: -1,
    lily_daisy: -1,
    lily_tulip: -1,
    rose_rose: -1,
    rose_daisy: -1,
    rose_tulip: -1,
    daisy_daisy: -1,
    daisy_tulip: -1,
    tulip_tulip: -1,
  });

  // Track undo/redo availability
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // WebGL Context Management
  const [webglError, setWebglError] = useState<string | null>(null);
  const [webglRetryKey, setWebglRetryKey] = useState(0);

  // ── 4. Active Refs to Avoid Stale Closures in Three.js Listeners ──
  const selectedSlotIndexRef = useRef<number | null>(selectedSlotIndex);
  const selectedIdRef = useRef<BouquetCompositionId>(selectedId);
  const catalogRef = useRef(catalog);
  const visibilityModeRef = useRef<FlowerVisibilityMode>(visibilityMode);
  const transformModeRef = useRef<TransformMode>(transformMode);
  const enableSwayRef = useRef<boolean>(enableSway);

  useEffect(() => {
    selectedSlotIndexRef.current = selectedSlotIndex;
  }, [selectedSlotIndex]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);

  useEffect(() => {
    visibilityModeRef.current = visibilityMode;
  }, [visibilityMode]);

  useEffect(() => {
    transformModeRef.current = transformMode;
  }, [transformMode]);

  useEffect(() => {
    enableSwayRef.current = enableSway;
  }, [enableSway]);

  // Close header dropdown menus on outside pointerdown / touchstart or Escape
  useEffect(() => {
    if (!mobileMoreMenuOpen && !desktopResetMenuOpen) return;

    const handlePointerDownOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        mobileMoreMenuOpen &&
        mobileMoreMenuRef.current &&
        !mobileMoreMenuRef.current.contains(target) &&
        mobileMoreButtonRef.current &&
        !mobileMoreButtonRef.current.contains(target)
      ) {
        setMobileMoreMenuOpen(false);
      }
      if (
        desktopResetMenuOpen &&
        desktopResetMenuRef.current &&
        !desktopResetMenuRef.current.contains(target) &&
        desktopResetButtonRef.current &&
        !desktopResetButtonRef.current.contains(target)
      ) {
        setDesktopResetMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMoreMenuOpen(false);
        setDesktopResetMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDownOutside);
    document.addEventListener("touchstart", handlePointerDownOutside, { passive: true });
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDownOutside);
      document.removeEventListener("touchstart", handlePointerDownOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileMoreMenuOpen, desktopResetMenuOpen]);

  // ── 5. Three.js References ──
  const containerRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<SharedBouquetComposer | null>(null);
  const collisionGroupRef = useRef<THREE.Group | null>(null);
  const selectionIndicatorRef = useRef<THREE.Mesh | null>(null);
  const transformControlsRef = useRef<TransformControls | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Orbit state
  const orbitRef = useRef({
    isDragging: false,
    dragButton: 0,
    lastMouseX: 0,
    lastMouseY: 0,
    rotX: 0.12,
    rotY: 0.0,
    panX: 0,
    panY: 80,
    zoom: 1.0,
  });

  const activeComp = catalog[selectedId] || BOUQUET_COMPOSITIONS[selectedId];
  const clearanceData = useMemo(() => verifyCompositionClearance(activeComp), [activeComp]);

  const selectedSlot = useMemo(() => {
    if (selectedSlotIndex === null) return null;
    return activeComp.slots.find((s) => s.index === selectedSlotIndex) || null;
  }, [activeComp, selectedSlotIndex]);

  // Show temporary status notification
  const showNotification = useCallback((text: string, type: "success" | "info" | "warning" = "info") => {
    setStatusMessage({ text, type });
    const timer = setTimeout(() => {
      setStatusMessage(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, []);

  // Update Undo/Redo button states
  const updateUndoRedoState = useCallback((id: BouquetCompositionId) => {
    const stack = historyRef.current[id] || [];
    const idx = historyIndexRef.current[id] ?? -1;
    setCanUndo(idx > 0);
    setCanRedo(idx < stack.length - 1);
  }, []);

  // Push state snapshot to undo stack with strict deduplication
  const pushHistorySnapshot = useCallback((id: BouquetCompositionId, comp: BouquetCompositionConfig) => {
    const stack = historyRef.current[id] || [];
    const currentIdx = historyIndexRef.current[id] ?? -1;

    // Deduplicate: If identical to current top snapshot, do not push
    if (currentIdx >= 0 && currentIdx < stack.length) {
      if (areCompositionsEqual(stack[currentIdx], comp)) {
        return;
      }
    }

    // Truncate future states if we branched after undo
    const newStack = stack.slice(0, currentIdx + 1);
    const snapshot = cloneComposition(comp);

    newStack.push(snapshot);
    // Maintain a generous 100-entry history limit so undo never runs out prematurely
    if (newStack.length > 100) {
      newStack.shift();
    }

    historyRef.current[id] = newStack;
    historyIndexRef.current[id] = newStack.length - 1;
    updateUndoRedoState(id);
  }, [updateUndoRedoState]);

  // Central slot selection function: updates state, ref, gizmo attachment, and visibility
  const selectSlot = useCallback((index: number | null) => {
    setSelectedSlotIndex(index);
    selectedSlotIndexRef.current = index;

    if (!composerRef.current) return;
    const tc = transformControlsRef.current;

    // Detach gizmo when no slot is selected or when in recipient mode (!isAdmin)
    if (index === null || !isAdmin) {
      tc?.detach();
    } else {
      const slots = composerRef.current.getSlots();
      const activeSlot = slots[index];
      if (activeSlot?.bloomHitProxy && tc) {
        activeSlot.bloomHitProxy.scale.setScalar(activeSlot.definition.relativeScale || 1.0);
        tc.attach(activeSlot.bloomHitProxy);
      }
    }

    // Automatically apply flower visibility mode for the newly selected bloom
    composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, index);
  }, [isAdmin]);

  // Ensure 3D transform gizmo is immediately detached when not in Admin mode
  useEffect(() => {
    if (!isAdmin && transformControlsRef.current) {
      transformControlsRef.current.detach();
    }
  }, [isAdmin]);

  // Set Flower Visibility Mode handler
  const handleSetVisibilityMode = useCallback((mode: FlowerVisibilityMode) => {
    setVisibilityMode(mode);
    visibilityModeRef.current = mode;
    if (composerRef.current) {
      composerRef.current.applyFlowerVisibilityMode(mode, selectedSlotIndexRef.current);
    }
  }, []);

  // Toggle Visibility Shortcut (H)
  const handleToggleVisibilityShortcut = useCallback(() => {
    const nextMode = visibilityModeRef.current === "selected" ? "all" : "selected";
    handleSetVisibilityMode(nextMode);
    showNotification(
      nextMode === "selected" ? "Visibility: Selected Flower Only (H to toggle)" : "Visibility: All Flowers Visible",
      "info"
    );
  }, [handleSetVisibilityMode, showNotification]);

  // ── 6. Persistence: Load and Save Handlers ──

  // Check Admin session on mount
  useEffect(() => {
    let isMounted = true;
    async function checkAdminSession() {
      try {
        const res = await fetch("/api/auth/admin", { credentials: "same-origin" });
        if (res.ok && isMounted) {
          const data = await res.json();
          setIsAdmin(Boolean(data.isAdmin));
          setIsPasscodeConfigured(Boolean(data.isConfigured));
        }
      } catch {
        // Fallback
      }
    }
    checkAdminSession();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleAdminLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!adminPasscode.trim()) {
      setAdminError("Passcode is required.");
      return;
    }
    setIsAuthenticating(true);
    setAdminError(null);
    try {
      const res = await fetch("/api/auth/admin", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: adminPasscode.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setIsAdmin(true);
        setIsPasscodeConfigured(true);
        setIsAdminModalOpen(false);
        setAdminPasscode("");
        // In admin mode, load official designs for authoring
        const official = resolveActiveCatalog("admin");
        setCatalog(official);
        if (composerRef.current) {
          composerRef.current.setComposition(official[selectedIdRef.current]);
          composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
        }
        showNotification("Admin mode unlocked. Official catalogue authoring active.", "success");
      } else {
        setAdminError(data.error || "Invalid passcode.");
      }
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await fetch("/api/auth/admin", { method: "DELETE", credentials: "same-origin" });
      setIsAdmin(false);
      // In recipient mode, load personal customizations
      const personal = resolveActiveCatalog("personal");
      setCatalog(personal);
      if (composerRef.current) {
        composerRef.current.setComposition(personal[selectedIdRef.current]);
        composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
      }
      showNotification("Logged out of Admin mode. Recipient mode active.", "info");
    } catch {
      // Ignore
    }
  };

  // Initial catalog load (API -> getOfficialCatalog fallback -> Bundled default)
  useEffect(() => {
    let isMounted = true;

    async function loadInitialCatalog() {
      // 0. Inspect URL search params for specified composition
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const compParam = params.get("comp") as BouquetCompositionId | null;
        if (compParam && ALL_COMPOSITION_IDS.includes(compParam)) {
          setSelectedId(compParam);
          selectedIdRef.current = compParam;
        }
      }

      let loadedCatalog: SerializedBouquetCatalog | null = null;

      // 1. Query project API for official catalogue
      try {
        const res = await fetch("/api/bouquet-compositions", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data?.catalog?.compositions) {
            loadedCatalog = data.catalog;
            if (data.activeLiveKit?.mode) {
              setStoredLiveKitActivation(data.activeLiveKit);
              setLiveKitMode(data.activeLiveKit.mode);
              if (data.activeLiveKit.selectedId) {
                setActiveLiveKitId(data.activeLiveKit.selectedId);
              }
            }
          }
        }
      } catch {
        // Fallback to official catalog
      }

      if (!loadedCatalog) {
        loadedCatalog = getOfficialCatalog();
      }

      if (loadedCatalog?.compositions && isMounted) {
        // In personal/recipient mode, resolve personal overrides on top of official baseline
        // In admin mode, load official designs for authoring
        const deserialized = resolveActiveCatalog(isAdmin ? "admin" : "personal");
        setCatalog(deserialized);
        registerCustomCompositions(deserialized);

        if (composerRef.current) {
          composerRef.current.setComposition(deserialized[selectedIdRef.current]);
          composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
        }

        for (const id of ALL_COMPOSITION_IDS) {
          if (deserialized[id]) {
            historyRef.current[id] = [cloneComposition(deserialized[id])];
            historyIndexRef.current[id] = 0;
          }
        }
        updateUndoRedoState(selectedIdRef.current);
        return;
      }

      if (isMounted) {
        for (const id of ALL_COMPOSITION_IDS) {
          historyRef.current[id] = [BOUQUET_COMPOSITIONS[id]];
          historyIndexRef.current[id] = 0;
        }
        updateUndoRedoState(selectedIdRef.current);
      }
    }

    loadInitialCatalog();
    return () => {
      isMounted = false;
    };
  }, [isAdmin, showNotification, updateUndoRedoState]);

  // Dual-mode persistence:
  // - Admin Mode: Validates and writes official catalog to project via API with on-disk backup
  // - Recipient Mode: Saves personal bouquet customization locally via setPersonalOverride()
  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      if (isAdmin) {
        const serialized = serializeCatalog(catalog);
        const validation = validateBouquetCatalog(serialized);
        if (!validation.isValid) {
          showNotification(`Validation failed: ${validation.errors[0]}`, "warning");
          setIsSaving(false);
          return;
        }

        registerCustomCompositions(catalog);

        const saveRes = await saveOfficialCatalogToProject(serialized);
        setHasUnsavedChanges(false);

        if (saveRes.savedToDisk) {
          showNotification("Official arrangements saved to project file (src/data/bouquetCompositions.json) and on-disk backup updated!", "success");
        } else {
          showNotification(saveRes.message || "Official arrangements saved successfully!", "success");
        }
      } else {
        // Recipient mode: save personal customizations locally without affecting official baseline
        const activeComp = catalog[selectedId];
        if (activeComp) {
          const serializedComp = serializeComposition(activeComp);
          setPersonalOverride(selectedId, serializedComp);
          setHasUnsavedChanges(false);
          showNotification(`Personal bouquet customization for "${activeComp.title}" saved on this device!`, "success");
        }
      }
    } catch (err) {
      showNotification(`Save error: ${err instanceof Error ? err.message : "Save failed"}`, "warning");
    } finally {
      setIsSaving(false);
    }
  }, [catalog, isAdmin, selectedId, showNotification]);
  // ── LiveKit Activation Handlers ──

  // Option A: Connect Selected Bouquet to LiveKit
  const handleConnectSelectedToLiveKit = useCallback(async () => {
    if (isActivatingLiveKit) return;
    setIsActivatingLiveKit(true);

    try {
      const activeArrangement = catalog[selectedId] || BOUQUET_COMPOSITIONS[selectedId];
      const serialized = serializeCatalog(catalog);

      // Persist to localStorage
      setStoredLiveKitActivation({
        mode: "single",
        selectedId,
        lastActivated: new Date().toISOString(),
      });
      importOfficialCatalog(serialized);

      // Update in-memory registry
      registerCustomCompositions(catalog);

      // Update API if available
      try {
        await fetch("/api/bouquet-compositions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...serialized,
            activeLiveKit: { mode: "single", selectedId },
          }),
        });
      } catch {
        // Fall back to localStorage
      }

      setLiveKitMode("single");
      setActiveLiveKitId(selectedId);
      setHasUnsavedChanges(false);

      showNotification(
        `Connected "${activeArrangement.title}" as active LiveKit bouquet! It will now be used during video calls.`,
        "success"
      );
    } catch (err) {
      showNotification(
        `Failed to connect bouquet: ${err instanceof Error ? err.message : "Unknown error"}`,
        "warning"
      );
    } finally {
      setIsActivatingLiveKit(false);
    }
  }, [catalog, isActivatingLiveKit, selectedId, showNotification]);

  // Option B: Connect All Bouquets to LiveKit
  const handleConnectAllToLiveKit = useCallback(async () => {
    if (isActivatingLiveKit) return;
    setIsActivatingLiveKit(true);

    try {
      const serialized = serializeCatalog(catalog);

      // Persist to localStorage
      setStoredLiveKitActivation({
        mode: "all",
        lastActivated: new Date().toISOString(),
      });
      importOfficialCatalog(serialized);

      // Update in-memory registry
      registerCustomCompositions(catalog);

      // Update API if available
      try {
        await fetch("/api/bouquet-compositions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...serialized,
            activeLiveKit: { mode: "all" },
          }),
        });
      } catch {
        // Fall back to localStorage
      }

      setLiveKitMode("all");
      setHasUnsavedChanges(false);

      showNotification(
        "All 10 bouquet arrangements connected to LiveKit! Calls will dynamically match each flower pairing.",
        "success"
      );
    } catch (err) {
      showNotification(
        `Failed to connect all bouquets: ${err instanceof Error ? err.message : "Unknown error"}`,
        "warning"
      );
    } finally {
      setIsActivatingLiveKit(false);
    }
  }, [catalog, isActivatingLiveKit, showNotification]);



  // Export JSON file download
  const handleExportJSON = () => {
    try {
      const serialized = serializeCatalog(catalog);
      const jsonStr = JSON.stringify(serialized, null, 2);
      const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const dateStr = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `bouquet-compositions-${dateStr}.json`;
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }, 1000);
      showNotification("Exported full bouquet catalog (10 arrangements) successfully!", "success");
    } catch (err) {
      showNotification(`Export failed: ${err instanceof Error ? err.message : "Unknown error"}`, "warning");
    }
  };

  // Import JSON file upload (supports both full catalog and single composition)
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);

        // Case A: Full Catalog Export ({ version: "...", compositions: { ... } })
        if (parsed?.compositions && typeof parsed.compositions === "object") {
          const validation = validateBouquetCatalog(parsed);
          if (!validation.isValid) {
            showNotification(`Import rejected: ${validation.errors.join("; ")}`, "warning");
            return;
          }

          const validated = validation.catalog!;
          const deserialized = deserializeCatalog(validated);
          setCatalog(deserialized);
          registerCustomCompositions(deserialized);

          if (composerRef.current) {
            composerRef.current.setComposition(deserialized[selectedId] || deserialized.lily_rose);
            composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
          }

          setHasUnsavedChanges(true);
          pushHistorySnapshot(selectedId, deserialized[selectedId] || deserialized.lily_rose);
          const count = Object.keys(deserialized).length;
          showNotification(
            `Imported all ${count} bouquet arrangements for preview! Click "Save" to commit to project file (src/data/bouquetCompositions.json).`,
            "success"
          );
          return;
        }

        // Case B: Single Composition Export ({ id: "...", slots: [...], ... })
        if (parsed?.slots && Array.isArray(parsed.slots)) {
          const importedConfig = deserializeComposition(parsed as SerializedCompositionConfig);
          const compId = importedConfig.id && ALL_COMPOSITION_IDS.includes(importedConfig.id) ? importedConfig.id : selectedId;
          const singleConfig: BouquetCompositionConfig = {
            ...importedConfig,
            id: compId,
          };

          setCatalog((prev) => {
            const updated = { ...prev, [compId]: singleConfig };
            registerCustomCompositions(updated);
            if (typeof window !== "undefined") {
              localStorage.setItem(LOCAL_STORAGE_DIRTY_KEY, JSON.stringify(serializeCatalog(updated)));
            }
            return updated;
          });

          setSelectedId(compId);
          if (composerRef.current) {
            composerRef.current.setComposition(singleConfig);
            composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
          }

          setHasUnsavedChanges(true);
          pushHistorySnapshot(compId, singleConfig);
          showNotification(`Imported arrangement "${singleConfig.title}" without altering other bouquets! Click Save to persist.`, "success");
          return;
        }

        throw new Error("Unrecognized JSON format: file must contain either 'compositions' or 'slots'.");
      } catch (err) {
        showNotification(`Import failed: ${err instanceof Error ? err.message : "Invalid JSON"}`, "warning");
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    };
    reader.readAsText(file);
  };

  // ── 7. Undo, Redo, and Reset Handlers ──

  const handleUndo = useCallback(() => {
    const stack = historyRef.current[selectedId] || [];
    const currentIdx = historyIndexRef.current[selectedId] ?? -1;
    if (currentIdx <= 0) return;

    const targetIdx = currentIdx - 1;
    const targetComp = cloneComposition(stack[targetIdx]);
    historyIndexRef.current[selectedId] = targetIdx;

    setCatalog((prev) => ({
      ...prev,
      [selectedId]: targetComp,
    }));

    if (composerRef.current) {
      composerRef.current.setComposition(targetComp);
      composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);

      // Re-attach TransformControls to the restored slot's bloomHitProxy
      const currentSlotIdx = selectedSlotIndexRef.current;
      const tc = transformControlsRef.current;
      if (currentSlotIdx !== null && tc) {
        const slots = composerRef.current.getSlots();
        const activeSlot = slots[currentSlotIdx];
        if (activeSlot?.bloomHitProxy) {
          activeSlot.bloomHitProxy.scale.setScalar(activeSlot.definition.relativeScale || 1.0);
          tc.attach(activeSlot.bloomHitProxy);
        } else {
          tc.detach();
        }
      }
    }
    setHasUnsavedChanges(true);
    updateUndoRedoState(selectedId);
    showNotification("Undo applied.", "info");
  }, [selectedId, showNotification, updateUndoRedoState]);

  const handleRedo = useCallback(() => {
    const stack = historyRef.current[selectedId] || [];
    const currentIdx = historyIndexRef.current[selectedId] ?? -1;
    if (currentIdx >= stack.length - 1) return;

    const targetIdx = currentIdx + 1;
    const targetComp = cloneComposition(stack[targetIdx]);
    historyIndexRef.current[selectedId] = targetIdx;

    setCatalog((prev) => ({
      ...prev,
      [selectedId]: targetComp,
    }));

    if (composerRef.current) {
      composerRef.current.setComposition(targetComp);
      composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);

      // Re-attach TransformControls to the restored slot's bloomHitProxy
      const currentSlotIdx = selectedSlotIndexRef.current;
      const tc = transformControlsRef.current;
      if (currentSlotIdx !== null && tc) {
        const slots = composerRef.current.getSlots();
        const activeSlot = slots[currentSlotIdx];
        if (activeSlot?.bloomHitProxy) {
          activeSlot.bloomHitProxy.scale.setScalar(activeSlot.definition.relativeScale || 1.0);
          tc.attach(activeSlot.bloomHitProxy);
        } else {
          tc.detach();
        }
      }
    }
    setHasUnsavedChanges(true);
    updateUndoRedoState(selectedId);
    showNotification("Redo applied.", "info");
  }, [selectedId, showNotification, updateUndoRedoState]);

  // Reset selected flower to official design (recipient) or default canonical template (admin)
  const handleResetFlower = () => {
    const currentSlotIdx = selectedSlotIndexRef.current;
    if (currentSlotIdx === null) return;
    const defaultComp = isAdmin ? BOUQUET_COMPOSITIONS[selectedId] : resolveBouquetComposition(selectedId, "admin");
    const defaultSlot = defaultComp?.slots.find((s) => s.index === currentSlotIdx);
    if (!defaultSlot) return;

    const updatedSlots = activeComp.slots.map((s) => {
      if (s.index !== currentSlotIdx) return s;
      return {
        ...s,
        species: defaultSlot.species,
        position: defaultSlot.position.clone(),
        rotation: defaultSlot.rotation.clone(),
        relativeScale: defaultSlot.relativeScale,
        stemLengthFactor: defaultSlot.stemLengthFactor,
      };
    });

    const updatedComp: BouquetCompositionConfig = {
      ...activeComp,
      slots: updatedSlots,
    };

    setCatalog((prev) => ({ ...prev, [selectedId]: updatedComp }));

    if (composerRef.current) {
      composerRef.current.setComposition(updatedComp);
      composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, currentSlotIdx);
    }
    selectSlot(currentSlotIdx);

    pushHistorySnapshot(selectedId, updatedComp);

    if (!isAdmin) {
      if (hasPersonalOverride(selectedId)) {
        // If an override was active on this device, update it or remove if all slots match official
        const officialComp = resolveBouquetComposition(selectedId, "admin");
        const allMatchOfficial = updatedComp.slots.every((s, i) => {
          const offSlot = officialComp.slots[i];
          return (
            s.species === offSlot.species &&
            Math.abs(s.position.x - offSlot.position.x) < 0.001 &&
            Math.abs(s.position.y - offSlot.position.y) < 0.001 &&
            Math.abs(s.position.z - offSlot.position.z) < 0.001
          );
        });

        if (allMatchOfficial) {
          resetPersonalOverride(selectedId);
        } else {
          setPersonalOverride(selectedId, serializeComposition(updatedComp));
        }
        setHasUnsavedChanges(false);
      } else {
        setHasUnsavedChanges(true);
      }
      showNotification(`Reset Flower ${currentSlotIdx + 1} to official design.`, "info");
    } else {
      setHasUnsavedChanges(true);
      showNotification(`Reset Slot ${currentSlotIdx} to florist default.`, "info");
    }
  };

  // Reset entire current arrangement to official design (recipient) or default canonical template (admin)
  const handleResetCombination = () => {
    if (!isAdmin) {
      resetPersonalOverride(selectedId);
      const officialComp = resolveBouquetComposition(selectedId, "admin");
      const restoredComp: BouquetCompositionConfig = {
        ...officialComp,
        slots: officialComp.slots.map((s) => ({
          ...s,
          position: s.position.clone(),
          rotation: s.rotation.clone(),
          stemBase: s.stemBase.clone(),
        })),
      };

      setCatalog((prev) => ({ ...prev, [selectedId]: restoredComp }));

      if (composerRef.current) {
        composerRef.current.setComposition(restoredComp);
        composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
      }
      selectSlot(selectedSlotIndexRef.current);

      pushHistorySnapshot(selectedId, restoredComp);
      setHasUnsavedChanges(false);
      showNotification(`Reset "${officialComp.title}" to its official design.`, "info");
      return;
    }

    const defaultComp = BOUQUET_COMPOSITIONS[selectedId];
    if (!defaultComp) return;

    const restoredComp: BouquetCompositionConfig = {
      ...defaultComp,
      slots: defaultComp.slots.map((s) => ({
        ...s,
        position: s.position.clone(),
        rotation: s.rotation.clone(),
        stemBase: s.stemBase.clone(),
      })),
    };

    setCatalog((prev) => ({ ...prev, [selectedId]: restoredComp }));

    if (composerRef.current) {
      composerRef.current.setComposition(restoredComp);
      composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
    }

    pushHistorySnapshot(selectedId, restoredComp);
    setHasUnsavedChanges(true);
    showNotification(`Reset ${defaultComp.title} to florist default.`, "info");
  };

  // Reset all 10 arrangements with explicit confirmation
  const handleConfirmResetAll = () => {
    if (!isAdmin) {
      resetAllPersonalOverrides();
      const official = resolveActiveCatalog("admin");
      setCatalog(official);

      if (composerRef.current) {
        composerRef.current.setComposition(official[selectedId]);
        composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
      }
      selectSlot(selectedSlotIndexRef.current);

      for (const id of ALL_COMPOSITION_IDS) {
        historyRef.current[id] = [cloneComposition(official[id])];
        historyIndexRef.current[id] = 0;
      }

      setHasUnsavedChanges(false);
      setShowResetAllModal(false);
      updateUndoRedoState(selectedId);
      showNotification("Reset all bouquets to official designs.", "info");
      return;
    }

    resetToDefaultCompositions();
    const restored = { ...BOUQUET_COMPOSITIONS };
    setCatalog(restored);

    if (composerRef.current) {
      composerRef.current.setComposition(restored[selectedId]);
      composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
    }

    for (const id of ALL_COMPOSITION_IDS) {
      historyRef.current[id] = [restored[id]];
      historyIndexRef.current[id] = 0;
    }

    if (typeof window !== "undefined") {
      localStorage.removeItem(LOCAL_STORAGE_DIRTY_KEY);
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    }

    setHasUnsavedChanges(true);
    setShowResetAllModal(false);
    updateUndoRedoState(selectedId);
    showNotification("All 10 arrangements reset to canonical florist templates.", "warning");
  };

  // ── 8. Transform & Numerical Update Handler ──

  const handleUpdateSlot = useCallback(
    (
      slotIndex: number,
      updates: {
        species?: FlowerType;
        position?: THREE.Vector3;
        rotation?: THREE.Euler;
        relativeScale?: number;
        stemLengthFactor?: number;
      },
      commitToHistory = false
    ) => {
      const activeId = selectedIdRef.current;
      const currentComp = catalogRef.current[activeId];
      if (!currentComp) return;

      const updatedSlots = currentComp.slots.map((s) => {
        if (s.index !== slotIndex) return s;
        return {
          ...s,
          species: updates.species || s.species,
          position: updates.position ? updates.position.clone() : s.position,
          rotation: updates.rotation ? updates.rotation.clone() : s.rotation,
          relativeScale: updates.relativeScale !== undefined ? updates.relativeScale : s.relativeScale,
          stemLengthFactor: updates.stemLengthFactor !== undefined ? updates.stemLengthFactor : s.stemLengthFactor,
        };
      });

      const updatedComp: BouquetCompositionConfig = {
        ...currentComp,
        slots: updatedSlots,
      };

      // Push history OUTSIDE of state updater callback so React StrictMode never creates duplicates
      if (commitToHistory) {
        pushHistorySnapshot(activeId, updatedComp);
      }

      setCatalog((prev) => ({ ...prev, [activeId]: updatedComp }));

      // Fast in-place Three.js matrix update or rebuild if flower species changed
      if (composerRef.current) {
        if (updates.species) {
          composerRef.current.setComposition(updatedComp);
          composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, slotIndex);
          selectSlot(slotIndex);
        } else {
          composerRef.current.updateSlotTransform(slotIndex, updates);
        }
      }

      setHasUnsavedChanges(true);
    },
    [pushHistorySnapshot, selectSlot]
  );

  // ── Touch Nudge Step Helpers for Mobile & Tablet ──
  const nudgePosition = useCallback(
    (axis: "x" | "y" | "z", delta: number) => {
      const currentSlotIdx = selectedSlotIndexRef.current;
      if (currentSlotIdx === null) return;
      const comp = catalogRef.current[selectedIdRef.current];
      const slot = comp?.slots.find((s) => s.index === currentSlotIdx);
      if (!slot) return;

      const newPos = slot.position.clone();
      newPos[axis] += delta;
      const stemVec = newPos.clone().sub(slot.stemBase);
      const dist = stemVec.length();
      const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
      const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
      const newRot = new THREE.Euler(pitchX, slot.rotation.y, rollZ);
      const stemLengthFactor = +(dist / 140).toFixed(3);

      handleUpdateSlot(currentSlotIdx, { position: newPos, rotation: newRot, stemLengthFactor }, true);
    },
    [handleUpdateSlot]
  );

  const nudgeRotation = useCallback(
    (axis: "x" | "y" | "z", deltaDeg: number) => {
      const currentSlotIdx = selectedSlotIndexRef.current;
      if (currentSlotIdx === null) return;
      const comp = catalogRef.current[selectedIdRef.current];
      const slot = comp?.slots.find((s) => s.index === currentSlotIdx);
      if (!slot) return;

      const radDelta = THREE.MathUtils.degToRad(deltaDeg);
      const newRot = slot.rotation.clone();
      newRot[axis] += radDelta;

      handleUpdateSlot(currentSlotIdx, { rotation: newRot }, true);
    },
    [handleUpdateSlot]
  );

  // ── Open Standalone 3D Viewer with Draft Auto-Save ──
  const handleOpenViewer = useCallback(() => {
    const serialized = serializeCatalog(catalog);
    importOfficialCatalog(serialized);
    registerCustomCompositions(catalog);

    if (hasUnsavedChanges) {
      fetch("/api/bouquet-compositions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(serialized),
      }).catch(() => { });
      setHasUnsavedChanges(false);
    }

    if (typeof window !== "undefined") {
      router.push(`/bouquet-viewer?comp=${selectedId}`);
    }
  }, [catalog, hasUnsavedChanges, router, selectedId]);

  // ── 9. Three.js Scene Setup, TransformControls & Event Listeners ──

  // Update collision wireframes when toggled or composition changes
  const updateCollisionWireframes = useCallback(() => {
    if (!collisionGroupRef.current) return;
    const group = collisionGroupRef.current;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material) child.material.dispose();
      }
    }

    if (!showCollisionBounds || !isAdmin) return;

    for (const slot of activeComp.slots) {
      const prof = SPECIES_BOUNDING_PROFILES[slot.species];
      const geom = new THREE.SphereGeometry(1, 14, 10);
      geom.scale(prof.radiusX, prof.radiusY, prof.radiusZ);

      const isSelected = slot.index === selectedSlotIndex;
      const wireframeMat = new THREE.MeshBasicMaterial({
        color: isSelected
          ? 0x00f0ff // Glowing cyan for selected bloom
          : slot.species === "lily"
            ? 0xff66cc
            : slot.species === "rose"
              ? 0xff3355
              : slot.species === "daisy"
                ? 0xffcc00
                : 0xcc44ff,
        wireframe: true,
        transparent: true,
        opacity: isSelected ? 0.95 : 0.40,
      });

      const mesh = new THREE.Mesh(geom, wireframeMat);
      mesh.position.copy(slot.position);
      mesh.position.y += prof.heightOffset;
      mesh.rotation.copy(slot.rotation);
      group.add(mesh);
    }
  }, [activeComp, showCollisionBounds, selectedSlotIndex, isAdmin]);

  useEffect(() => {
    updateCollisionWireframes();
  }, [updateCollisionWireframes]);

  // Main Three.js Lifecycle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 1. Scene & Orthographic Camera
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 3000);
    camera.position.z = 600;
    cameraRef.current = camera;

    // 2. Parity Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.92);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 0.88);
    keyLight.position.set(120, 220, 300);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xfce4ec, 0.48);
    fillLight.position.set(-150, 100, 200);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.38);
    rimLight.position.set(0, 300, -100);
    scene.add(rimLight);

    // Clean up any stale canvas elements from container
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    // 3. WebGL Renderer
    const isMobileDevice =
      typeof window !== "undefined" &&
      (window.innerWidth < 768 ||
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "") ||
        "ontouchstart" in window);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isMobileDevice,
        powerPreference: isMobileDevice ? "default" : "high-performance",
        failIfMajorPerformanceCaveat: false,
      });
    } catch (err) {
      console.error("BouquetPreviewStudio: WebGL context creation failed", err);
      queueMicrotask(() => {
        setWebglError(
          "A WebGL context could not be created. The browser or GPU has temporarily blocked WebGL or exhausted available contexts."
        );
      });
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.25 : 2));
    renderer.setClearColor(0x000000, 0);

    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);
    rendererRef.current = renderer;

    // WebGL Context Loss / Restoration Handlers
    const onContextLost = (e: Event) => {
      e.preventDefault();
      console.warn("BouquetPreviewStudio: WebGL context lost.");
      cancelAnimationFrame(animId);
      setWebglError("WebGL context was lost by the browser. Click Retry to restore the 3D scene.");
    };

    const onContextRestored = () => {
      console.info("BouquetPreviewStudio: WebGL context restored.");
      setWebglError(null);
      setWebglRetryKey((k) => k + 1);
    };

    canvas.addEventListener("webglcontextlost", onContextLost, false);
    canvas.addEventListener("webglcontextrestored", onContextRestored, false);

    // 4. Mount SharedBouquetComposer with active composition
    const composer = new SharedBouquetComposer({
      baseScale: 0.92,
      enableSway: false,
    });
    const initialComp = catalogRef.current[selectedIdRef.current] || BOUQUET_COMPOSITIONS.lily_rose;
    composer.setComposition(initialComp);
    scene.add(composer.group);
    composerRef.current = composer;

    // Collision visualizer group
    const collisionGroup = new THREE.Group();
    scene.add(collisionGroup);
    collisionGroupRef.current = collisionGroup;

    // Selection indicator ring
    const selGeom = new THREE.TorusGeometry(18, 0.8, 8, 32);
    const selMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.85 });
    const selectionIndicator = new THREE.Mesh(selGeom, selMat);
    selectionIndicator.rotation.x = Math.PI / 2;
    selectionIndicator.visible = false;
    scene.add(selectionIndicator);
    selectionIndicatorRef.current = selectionIndicator;

    // 5. Initialize Three.js TransformControls
    const tControls = new TransformControls(camera, canvas);
    tControls.size = 0.85;
    tControls.setMode(transformMode);
    tControls.setSpace(transformSpace);
    const tHelper = tControls.getHelper();
    scene.add(tHelper);
    transformControlsRef.current = tControls;

    // Attach to initial slot
    if (selectedSlotIndexRef.current !== null) {
      const slots = composer.getSlots();
      const initialSlot = slots[selectedSlotIndexRef.current];
      if (initialSlot?.bloomHitProxy) {
        tControls.attach(initialSlot.bloomHitProxy);
      }
    }

    // TransformControls event listeners: disable Orbit while gizmo is dragged
    let isTransformDragging = false;
    tControls.addEventListener("dragging-changed", (event: { value: unknown }) => {
      const isDragging = Boolean(event.value);
      isTransformDragging = isDragging;
      orbitRef.current.isDragging = !isDragging && orbitRef.current.isDragging;

      // When dragging begins, immediately zero the sway deflection on the active slot
      if (isDragging && selectedSlotIndexRef.current !== null) {
        const slots = composer.getSlots();
        const activeInst = slots[selectedSlotIndexRef.current];
        if (activeInst?.swayGroup) {
          activeInst.swayGroup.rotation.set(0, 0, 0);
        }
      }

      // On drag release, commit state to undo stack
      const currentSlotIdx = selectedSlotIndexRef.current;
      if (!isDragging && currentSlotIdx !== null) {
        const slots = composer.getSlots();
        const activeInst = slots[currentSlotIdx];
        if (activeInst && activeInst.bloomHitProxy) {
          const proxy = activeInst.bloomHitProxy;
          const prof = SPECIES_BOUNDING_PROFILES[activeInst.flowerType];
          const stemBase = activeInst.definition.stemBase;
          const mode = transformModeRef.current;

          if (mode === "translate") {
            const bloomPos = new THREE.Vector3(proxy.position.x, proxy.position.y - prof.heightOffset, proxy.position.z);
            const stemVec = bloomPos.clone().sub(stemBase);
            const dist = stemVec.length();
            const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
            const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
            const newRot = new THREE.Euler(pitchX, activeInst.definition.rotation.y, rollZ);
            const stemLengthFactor = +(dist / 140).toFixed(3);

            handleUpdateSlot(
              currentSlotIdx,
              {
                position: bloomPos,
                rotation: newRot,
                stemLengthFactor,
                relativeScale: activeInst.definition.relativeScale,
              },
              true
            );
          } else if (mode === "rotate") {
            handleUpdateSlot(
              currentSlotIdx,
              {
                rotation: proxy.rotation.clone(),
              },
              true
            );
          } else if (mode === "scale") {
            const clampedScale = Math.max(0.75, Math.min(1.35, +(proxy.scale.x).toFixed(2)));
            handleUpdateSlot(
              currentSlotIdx,
              {
                relativeScale: clampedScale,
              },
              true
            );
          }
        }
      }
    });

    tControls.addEventListener("change", () => {
      const currentSlotIdx = selectedSlotIndexRef.current;
      if (isTransformDragging && currentSlotIdx !== null) {
        const slots = composer.getSlots();
        const activeInst = slots[currentSlotIdx];
        if (activeInst && activeInst.bloomHitProxy) {
          const proxy = activeInst.bloomHitProxy;
          const prof = SPECIES_BOUNDING_PROFILES[activeInst.flowerType];
          const stemBase = activeInst.definition.stemBase;
          const mode = transformModeRef.current;

          if (mode === "translate") {
            const bloomPos = new THREE.Vector3(proxy.position.x, proxy.position.y - prof.heightOffset, proxy.position.z);
            const stemVec = bloomPos.clone().sub(stemBase);
            const dist = stemVec.length();
            const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
            const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
            const stemLengthFactor = +(dist / 140).toFixed(3);
            const newRot = new THREE.Euler(pitchX, activeInst.definition.rotation.y, rollZ);

            composer.updateSlotTransform(currentSlotIdx, {
              position: bloomPos,
              rotation: newRot,
              stemLengthFactor,
            });
          } else if (mode === "rotate") {
            composer.updateSlotTransform(currentSlotIdx, {
              rotation: proxy.rotation,
            });
          } else if (mode === "scale") {
            const clampedScale = Math.max(0.75, Math.min(1.35, +(proxy.scale.x).toFixed(2)));
            composer.updateSlotTransform(currentSlotIdx, {
              relativeScale: clampedScale,
            });
          }
        }
      }
    });

    // 6. Responsive ResizeObserver
    const updateSize = (w: number, h: number) => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      if (rw === 0 || rh === 0) return;

      const halfW = rw / 2;
      const halfH = rh / 2;
      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      camera.updateProjectionMatrix();

      renderer.setSize(rw, rh, false);
    };

    if (container.clientWidth > 0 && container.clientHeight > 0) {
      updateSize(container.clientWidth, container.clientHeight);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect) {
          updateSize(entry.contentRect.width, entry.contentRect.height);
        }
      }
    });
    observer.observe(container);

    // 7. Animation Loop
    let animId: number;
    let autoYaw = 0;
    let lastTime = 0;
    let isDisposed = false;

    const animate = (now: number) => {
      if (isDisposed) return;
      animId = requestAnimationFrame(animate);
      if (lastTime === 0) lastTime = now;
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const isSwayOn = enableSwayRef.current;
      if (isSwayOn && !orbitRef.current.isDragging && !isTransformDragging) {
        autoYaw += dt * 0.25;
      }

      const effectiveYaw = orbitRef.current.rotY + autoYaw;
      const effectivePitch = orbitRef.current.rotX;
      const currentZoom = orbitRef.current.zoom;

      const panPos = resolveBouquetWorldPosition(orbitRef.current.panX, orbitRef.current.panY, 0);
      composer.group.rotation.x = effectivePitch;
      composer.group.rotation.y = effectiveYaw;
      composer.group.position.x = panPos.x;
      composer.group.position.y = panPos.y + Math.sin(now * 0.0018) * (isSwayOn ? 2.0 : 0);
      composer.group.scale.setScalar(currentZoom);

      collisionGroup.rotation.x = effectivePitch;
      collisionGroup.rotation.y = effectiveYaw;
      collisionGroup.position.x = panPos.x;
      collisionGroup.position.y = composer.group.position.y;
      collisionGroup.scale.setScalar(currentZoom);

      // Stage 2: Individual flower cantilever sway & secondary greenery/ribbon motion
      composer.update(now * 0.001, {
        enableIndividualSway: isSwayOn,
        swayIntensity: 0.85,
        enableSecondaryMotion: true,
        pausedSlotIndex: isTransformDragging ? selectedSlotIndexRef.current : null,
      });

      // Keep selection indicator in sync with the dynamically selected bloom
      const currentSlotIdx = selectedSlotIndexRef.current;
      if (currentSlotIdx !== null && selectionIndicator) {
        const slots = composer.getSlots();
        const activeInst = slots[currentSlotIdx];
        if (activeInst && activeInst.bloomHitProxy) {
          const worldPos = new THREE.Vector3();
          activeInst.bloomHitProxy.getWorldPosition(worldPos);
          selectionIndicator.position.copy(worldPos);
          selectionIndicator.visible = true;
          selectionIndicator.scale.setScalar(currentZoom);
        }
      } else if (selectionIndicator) {
        selectionIndicator.visible = false;
      }

      try {
        renderer.render(scene, camera);
      } catch (renderErr) {
        console.warn("BouquetPreviewStudio render loop error:", renderErr);
      }
    };

    animId = requestAnimationFrame(animate);

    // 8. Multi-Touch & Pointer Handlers for Orbit, Pinch-Zoom, Pan and Bloom Click Selection
    const raycaster = new THREE.Raycaster();
    const mouseCoord = new THREE.Vector2();

    interface StudioPointer {
      id: number;
      x: number;
      y: number;
      startX: number;
      startY: number;
      startTime: number;
    }
    const activePointers = new Map<number, StudioPointer>();
    let initialPinchDist = 0;
    let initialZoom = 1.0;
    let initialMidpoint = { x: 0, y: 0 };
    let initialPan = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      if (isTransformDragging) return;

      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignored
      }

      activePointers.set(e.pointerId, {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
      });

      if (activePointers.size === 1) {
        orbitRef.current.isDragging = true;
        orbitRef.current.dragButton = e.button;
        orbitRef.current.lastMouseX = e.clientX;
        orbitRef.current.lastMouseY = e.clientY;
      } else if (activePointers.size === 2) {
        orbitRef.current.isDragging = false;
        const [p1, p2] = Array.from(activePointers.values());
        initialPinchDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        initialZoom = orbitRef.current.zoom;
        initialMidpoint = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        initialPan = { x: orbitRef.current.panX, y: orbitRef.current.panY };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activePointers.has(e.pointerId)) return;
      const ptr = activePointers.get(e.pointerId)!;
      ptr.x = e.clientX;
      ptr.y = e.clientY;

      if (isTransformDragging) return;

      if (activePointers.size === 1 && orbitRef.current.isDragging) {
        const dx = e.clientX - orbitRef.current.lastMouseX;
        const dy = e.clientY - orbitRef.current.lastMouseY;
        orbitRef.current.lastMouseX = e.clientX;
        orbitRef.current.lastMouseY = e.clientY;

        if (orbitRef.current.dragButton === 0) {
          orbitRef.current.rotY += dx * 0.008;
          orbitRef.current.rotX = Math.max(-0.6, Math.min(0.8, orbitRef.current.rotX + dy * 0.008));
        } else if (orbitRef.current.dragButton === 2) {
          const nextPan = applySinglePointerPan(
            { panX: orbitRef.current.panX, panY: orbitRef.current.panY },
            dx,
            dy,
            0.6,
          );
          orbitRef.current.panX = nextPan.panX;
          orbitRef.current.panY = nextPan.panY;
        }
      } else if (activePointers.size === 2) {
        const [p1, p2] = Array.from(activePointers.values());
        const currentDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        const currentMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

        if (initialPinchDist > 5) {
          const pinchScale = currentDist / initialPinchDist;
          orbitRef.current.zoom = Math.max(0.4, Math.min(2.5, initialZoom * pinchScale));
        }

        const nextPan = applyTwoFingerPan(
          { panX: initialPan.x, panY: initialPan.y },
          initialMidpoint,
          currentMid,
          0.7,
        );
        orbitRef.current.panX = nextPan.panX;
        orbitRef.current.panY = nextPan.panY;
      }
    };

    const handlePointerEnd = (e: PointerEvent) => {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignored
      }

      const ptr = activePointers.get(e.pointerId);
      const isTap =
        ptr &&
        Math.hypot(e.clientX - ptr.startX, e.clientY - ptr.startY) < 8 &&
        Date.now() - ptr.startTime < 350;

      activePointers.delete(e.pointerId);

      if (activePointers.size === 1) {
        const remaining = Array.from(activePointers.values())[0];
        orbitRef.current.lastMouseX = remaining.x;
        orbitRef.current.lastMouseY = remaining.y;
        orbitRef.current.isDragging = true;
      } else if (activePointers.size === 0) {
        orbitRef.current.isDragging = false;
      }

      // Handle bloom click selection if click didn't drag
      if (isTap && !isTransformDragging && e.button === 0) {
        const rect = canvas.getBoundingClientRect();
        mouseCoord.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        mouseCoord.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(mouseCoord, camera);

        const slots = composer.getSlots();
        const hitProxies = slots.map((s) => s.bloomHitProxy).filter(Boolean) as THREE.Mesh[];
        const intersects = raycaster.intersectObjects(hitProxies, true);

        if (intersects.length > 0) {
          const hit = intersects[0].object;
          const slotIdx = hit.userData?.slotIndex;
          if (slotIdx !== undefined) {
            selectSlot(slotIdx);
          }
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => handlePointerEnd(e);
    const onPointerCancel = (e: PointerEvent) => handlePointerEnd(e);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const zoomDelta = e.deltaY * -0.001;
      orbitRef.current.zoom = Math.max(0.4, Math.min(2.5, orbitRef.current.zoom + zoomDelta));
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);

    return () => {
      isDisposed = true;
      cancelAnimationFrame(animId);
      observer.disconnect();

      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);

      selGeom.dispose();
      selMat.dispose();
      tControls.dispose();
      composer.dispose();

      try {
        renderer.dispose();
      } catch (e) {
        console.warn("BouquetPreviewStudio renderer disposal error:", e);
      }
      rendererRef.current = null;
      composerRef.current = null;

      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglRetryKey]); // Run Three.js setup once on mount or upon retry

  // Sync individual bouquet sway reset when turned OFF
  useEffect(() => {
    if (!enableSway && composerRef.current) {
      composerRef.current.resetIndividualSway();
    }
  }, [enableSway]);

  // Sync TransformControls settings
  useEffect(() => {
    if (!transformControlsRef.current) return;
    const tc = transformControlsRef.current;
    tc.setMode(transformMode);
    tc.setSpace(transformSpace);

    if (snapEnabled) {
      tc.setTranslationSnap(2.0);
      tc.setRotationSnap(THREE.MathUtils.degToRad(15));
      tc.setScaleSnap(0.05);
    } else {
      tc.setTranslationSnap(null);
      tc.setRotationSnap(null);
      tc.setScaleSnap(null);
    }
  }, [transformMode, transformSpace, snapEnabled]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      } else if (e.key.toLowerCase() === "w") {
        setTransformMode("translate");
      } else if (e.key.toLowerCase() === "e") {
        setTransformMode("rotate");
      } else if (e.key.toLowerCase() === "r") {
        setTransformMode("scale");
      } else if (e.key.toLowerCase() === "q") {
        setTransformSpace((s) => (s === "world" ? "local" : "world"));
      } else if (e.key.toLowerCase() === "h") {
        e.preventDefault();
        handleToggleVisibilityShortcut();
      } else if (e.key === "Escape") {
        selectSlot(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleUndo, handleRedo, handleSave, handleToggleVisibilityShortcut, selectSlot]);

  // Switch Composition
  const handleSelectComposition = (id: BouquetCompositionId) => {
    setSelectedId(id);
    selectedIdRef.current = id;
    updateUndoRedoState(id);

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("comp", id);
      window.history.replaceState({}, "", url.toString());
    }

    if (composerRef.current) {
      composerRef.current.setComposition(catalogRef.current[id] || BOUQUET_COMPOSITIONS[id]);
      const root = composerRef.current.group.getObjectByName("BouquetRoot");
      const collar = root?.getObjectByName("RestrainedGreeneryCollar");
      if (collar) collar.visible = showFoliage;

      // Re-attach TransformControls to the selected bloom in the newly built arrangement
      const currentSlotIdx = selectedSlotIndexRef.current;
      if (currentSlotIdx !== null) {
        const slots = composerRef.current.getSlots();
        const activeSlot = slots[currentSlotIdx];
        if (activeSlot?.bloomHitProxy && transformControlsRef.current) {
          transformControlsRef.current.attach(activeSlot.bloomHitProxy);
        }
      }

      // Re-apply visibility mode to new arrangement
      composerRef.current.applyFlowerVisibilityMode(visibilityModeRef.current, selectedSlotIndexRef.current);
    }
  };

  // Toggle Foliage Visibility
  const handleToggleFoliage = () => {
    const next = !showFoliage;
    setShowFoliage(next);
    if (composerRef.current) {
      const root = composerRef.current.group.getObjectByName("BouquetRoot");
      const collar = root?.getObjectByName("RestrainedGreeneryCollar");
      if (collar) collar.visible = next;
    }
  };

  // Reset Camera View
  const handleResetCamera = () => {
    orbitRef.current.rotX = 0.12;
    orbitRef.current.rotY = 0.0;
    orbitRef.current.panX = 0;
    orbitRef.current.panY = 80;
    orbitRef.current.zoom = 1.0;
  };

  return (
    <div className="flex flex-col h-screen h-[100dvh] w-screen bg-[#0e1117] text-slate-100 overflow-hidden select-none font-sans pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]">
      {/* ── Hidden JSON File Input for Import (accessible for mobile/desktop programmatic click) ── */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImportJSON}
        accept=".json,application/json,text/plain,application/octet-stream,text/json"
        tabIndex={-1}
        aria-hidden="true"
        style={{
          position: "fixed",
          top: "-9999px",
          left: "-9999px",
          opacity: 0,
          width: "1px",
          height: "1px",
          pointerEvents: "none",
        }}
      />

      {/* ── Top Header Toolbar ── */}
      <header className={`bg-[#161b22] border-b border-slate-800 flex-shrink-0 transition-colors ${mobileMoreMenuOpen || desktopResetMenuOpen ? "z-40" : "z-20"}`}>
        {/* Desktop Toolbar (lg and above: spacious single-row layout) */}
        <div className="hidden lg:flex items-center justify-between px-3 sm:px-4 py-2">
          {/* Left: Exit, Title, Active composition name */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700/80 rounded-md transition flex-shrink-0"
            >
              <span>←</span>
              <span>Exit Studio</span>
            </Link>
            <div className="h-4 w-px bg-slate-700" />
            <h1 className="text-xs sm:text-sm font-semibold tracking-wide text-rose-300 flex items-center gap-1.5 flex-shrink-0">
              <span>💐</span>
              <span>3D Bouquet Editor</span>
              <span className="text-[9px] sm:text-[10px] font-normal px-1 py-0.2 rounded bg-rose-950/80 border border-rose-800/60 text-rose-300">
                v1.2
              </span>
            </h1>
            <span className="text-xs text-slate-400 truncate">
              — {activeComp.title} ({FLOWER_EMOJIS[activeComp.primarySpecies]} + {FLOWER_EMOJIS[activeComp.secondarySpecies]})
            </span>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {/* LiveKit Active Indicator Badge */}
            <div className="hidden 2xl:flex items-center gap-1.5 px-2.5 py-0.5 text-xs rounded-full bg-slate-900 border border-slate-700/80">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
              <span className="text-[11px] text-slate-300">
                LiveKit:{" "}
                <strong className="text-rose-300 font-medium">
                  {liveKitMode === "single"
                    ? catalog[activeLiveKitId]?.title || activeLiveKitId
                    : "All 10 Bouquets"}
                </strong>
              </span>
            </div>

            {/* Unsaved indicator */}
            <div className="flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-slate-900 border border-slate-800">
              {hasUnsavedChanges ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                  <span className="text-amber-300 font-medium text-[11px]">Unsaved</span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="text-emerald-300 text-[11px]">Saved</span>
                </>
              )}
            </div>

            {/* Open 3D Viewer Button */}
            <button
              onClick={handleOpenViewer}
              title="Open standalone 3D showcase viewer (auto-saves draft)"
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-600 hover:to-indigo-600 text-white shadow-sm transition active:scale-95 cursor-pointer"
            >
              <span>👁️</span>
              <span>3D Viewer</span>
            </button>

            {/* Undo / Redo */}
            <div className="flex items-center rounded-md bg-slate-800/80 border border-slate-700/60 overflow-hidden">
              <button
                onClick={handleUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                className="px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-transparent transition cursor-pointer"
              >
                ↶ Undo
              </button>
              <div className="h-3 w-px bg-slate-700" />
              <button
                onClick={handleRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y)"
                className="px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-transparent transition cursor-pointer"
              >
                ↷ Redo
              </button>
            </div>

            {/* Admin Authentication Status / Unlock Button */}
            {isAdmin ? (
              <div className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md bg-rose-950/80 border border-rose-700/80 text-rose-200">
                <span>🔓</span>
                <span className="font-semibold text-[11px]">Admin Active</span>
                <button
                  type="button"
                  onClick={handleAdminLogout}
                  title="Logout of Admin mode"
                  className="ml-1 text-[10px] text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Logout
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsAdminModalOpen(true)}
                title="Unlock Admin mode to author and persist official arrangements"
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/60 transition cursor-pointer"
              >
                <span>🔒</span>
                <span>Admin Unlock</span>
              </button>
            )}

            {/* Save Button */}
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-md bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-sm transition active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <span>💾</span>
              <span>{isSaving ? "Saving..." : isAdmin ? "Save Official" : "Save My Bouquet"}</span>
            </button>

            {/* Export / Import (Admin only) */}
            {isAdmin && (
              <>
                <button
                  onClick={handleExportJSON}
                  title="Download full arrangement JSON"
                  className="px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded-md border border-slate-700/60 transition cursor-pointer"
                >
                  Export JSON
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  title="Load arrangement JSON from file"
                  className="px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded-md border border-slate-700/60 transition cursor-pointer"
                >
                  Import JSON
                </button>
              </>
            )}

            {/* Reset Menu */}
            <div className="relative" ref={desktopResetMenuRef}>
              <button
                ref={desktopResetButtonRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDesktopResetMenuOpen((prev) => !prev);
                }}
                aria-expanded={desktopResetMenuOpen}
                aria-haspopup="true"
                className={`px-2 py-1 text-xs rounded-md transition cursor-pointer select-none ${desktopResetMenuOpen
                  ? "bg-slate-700 text-white"
                  : "text-slate-400 hover:text-slate-200 bg-slate-800/60 hover:bg-slate-700/60"
                  }`}
              >
                Reset ▾
              </button>
              {desktopResetMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDesktopResetMenuOpen(false);
                    }}
                  />
                  <div className="absolute right-0 top-full mt-1 flex flex-col w-56 py-1 bg-slate-900 border border-slate-700 rounded-md shadow-xl text-xs z-40">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDesktopResetMenuOpen(false);
                        handleResetFlower();
                      }}
                      disabled={selectedSlotIndex === null}
                      className="px-3 py-1.5 text-left text-slate-200 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      {isAdmin ? "Reset Selected Flower to Default" : "Reset This Flower to Official Design"}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDesktopResetMenuOpen(false);
                        handleResetCombination();
                      }}
                      className="px-3 py-1.5 text-left text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      {isAdmin ? "Reset This Arrangement to Default" : "Reset This Bouquet to Official Design"}
                    </button>
                    <div className="my-1 border-t border-slate-800" />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDesktopResetMenuOpen(false);
                        setShowResetAllModal(true);
                      }}
                      className="px-3 py-1.5 text-left text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                    >
                      {isAdmin ? "Reset All Arrangements to Default..." : "Reset All Bouquets to Official Designs..."}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Mobile & Tablet Portrait Toolbar (under lg: two clean, finger-friendly rows) */}
        <div className="flex lg:hidden flex-col">
          {/* Row 1 — Navigation, Branding & Persistence Status */}
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800/80 min-h-[44px]">
            {/* Left: Back button */}
            <Link
              href="/"
              className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium text-slate-300 hover:text-white bg-slate-800/90 active:bg-slate-700 rounded-lg border border-slate-700/60 transition flex-shrink-0"
              title="Exit Studio"
            >
              <span className="text-sm">←</span>
              <span className="font-medium">Exit</span>
            </Link>

            {/* Center: Title + Flower Icon + Version */}
            <div className="flex items-center gap-1.5 min-w-0 px-2">
              <span className="text-base flex-shrink-0">💐</span>
              <span className="text-xs sm:text-sm font-semibold tracking-wide text-rose-300 truncate">
                Bouquet Editor
              </span>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-rose-950/80 border border-rose-800/60 text-rose-300 flex-shrink-0">
                v1.2
              </span>
            </div>

            {/* Right: Saved / Unsaved Status Badge */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <div className="flex items-center gap-1.5 px-2 py-1 text-xs rounded-full bg-slate-900 border border-slate-800">
                {hasUnsavedChanges ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                    <span className="text-amber-300 font-medium text-[10px]">Unsaved</span>
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    <span className="text-emerald-300 text-[10px]">Saved</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Row 2 — Composition Selector & Action Controls */}
          <div className="flex items-center justify-between px-2.5 sm:px-3 py-1.5 gap-1.5 sm:gap-2 min-h-[44px] relative overflow-visible z-20">
            {/* Left: Composition selector with full readability */}
            <div className="flex-1 min-w-[120px] max-w-[210px] flex-shrink-0">
              <select
                value={selectedId}
                onChange={(e) => {
                  setMobileMoreMenuOpen(false);
                  handleSelectComposition(e.target.value as BouquetCompositionId);
                }}
                className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-slate-200 border border-slate-700 truncate focus:outline-none focus:ring-1 focus:ring-rose-500 cursor-pointer min-h-[38px]"
                title="Select bouquet composition"
              >
                {ALL_COMPOSITION_IDS.map((id) => {
                  const comp = catalog[id] || BOUQUET_COMPOSITIONS[id];
                  return (
                    <option key={id} value={id}>
                      {comp.title}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Right: Action Buttons */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {/* 3D Viewer Button */}
              <button
                onClick={handleOpenViewer}
                title="Open standalone 3D showcase viewer (auto-saves draft)"
                className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-600 active:scale-95 text-white shadow-sm border border-purple-500/40 transition cursor-pointer"
              >
                <span>👁️</span>
                <span className="hidden xs:inline sm:inline">3D Viewer</span>
              </button>

              {/* Undo / Redo */}
              <div className="flex items-center rounded-lg bg-slate-800/90 border border-slate-700/70 overflow-hidden min-h-[38px]">
                <button
                  onClick={handleUndo}
                  disabled={!canUndo}
                  title="Undo (Ctrl+Z)"
                  className="px-2.5 py-1.5 min-h-[38px] min-w-[36px] flex items-center justify-center text-xs text-slate-200 hover:bg-slate-700 active:bg-slate-600 disabled:opacity-30 disabled:hover:bg-transparent transition cursor-pointer"
                >
                  ↶
                </button>
                <div className="h-4 w-px bg-slate-700" />
                <button
                  onClick={handleRedo}
                  disabled={!canRedo}
                  title="Redo (Ctrl+Y)"
                  className="px-2.5 py-1.5 min-h-[38px] min-w-[36px] flex items-center justify-center text-xs text-slate-200 hover:bg-slate-700 active:bg-slate-600 disabled:opacity-30 disabled:hover:bg-transparent transition cursor-pointer"
                >
                  ↷
                </button>
              </div>

              {/* Save Button */}
              <button
                onClick={handleSave}
                disabled={isSaving}
                className="flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 active:scale-95 text-white shadow-sm border border-emerald-500/40 transition disabled:opacity-50 cursor-pointer"
              >
                <span>💾</span>
                <span>{isSaving ? "Saving..." : isAdmin ? "Save Official" : "Save"}</span>
              </button>

              {/* Compact More / Bouquet Actions Dropdown */}
              <div className="relative" ref={mobileMoreMenuRef}>
                <button
                  ref={mobileMoreButtonRef}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setMobileMoreMenuOpen((prev) => !prev);
                  }}
                  aria-expanded={mobileMoreMenuOpen}
                  aria-haspopup="true"
                  aria-label="More bouquet actions and options"
                  title="More bouquet options"
                  className={`px-2.5 py-1.5 min-h-[38px] min-w-[38px] flex items-center justify-center text-sm font-bold rounded-lg border transition cursor-pointer select-none active:scale-95 touch-manipulation ${mobileMoreMenuOpen
                    ? "bg-slate-700 text-white border-rose-500/80 ring-2 ring-rose-500/30"
                    : "bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white border-slate-700/70 active:bg-slate-600"
                    }`}
                >
                  ⋮
                </button>

                {mobileMoreMenuOpen && (
                  <>
                    {/* Fixed full-screen backdrop to handle taps outside the menu */}
                    <div
                      className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[0.5px]"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMobileMoreMenuOpen(false);
                      }}
                      onTouchStart={(e) => {
                        e.stopPropagation();
                        setMobileMoreMenuOpen(false);
                      }}
                      aria-hidden="true"
                    />

                    {/* Dropdown Menu */}
                    <div
                      className="absolute right-0 top-full mt-1.5 z-50 flex flex-col w-56 py-1.5 bg-slate-900/95 border border-slate-700/80 rounded-xl shadow-2xl backdrop-blur-md text-xs ring-1 ring-white/10"
                      role="menu"
                      aria-orientation="vertical"
                    >
                      <div className="px-3 py-1.5 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400 select-none">
                        Bouquet Actions
                      </div>

                      {/* 1. Reset Selected Flower */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMobileMoreMenuOpen(false);
                          handleResetFlower();
                        }}
                        disabled={selectedSlotIndex === null}
                        className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800 active:bg-slate-700 disabled:opacity-40 flex items-center gap-2 cursor-pointer transition touch-manipulation"
                        role="menuitem"
                      >
                        <span className="text-sm">↺</span>
                        <span>{isAdmin ? "Reset Selected Flower to Default" : "Reset This Flower to Official Design"}</span>
                      </button>

                      {/* 2. Reset Arrangement */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMobileMoreMenuOpen(false);
                          handleResetCombination();
                        }}
                        className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800 active:bg-slate-700 flex items-center gap-2 cursor-pointer transition touch-manipulation"
                        role="menuitem"
                      >
                        <span className="text-sm">↺</span>
                        <span>{isAdmin ? "Reset This Arrangement to Default" : "Reset This Bouquet to Official Design"}</span>
                      </button>

                      <div className="my-1 border-t border-slate-800" />

                      {/* 3. Reset All Arrangements */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMobileMoreMenuOpen(false);
                          setShowResetAllModal(true);
                        }}
                        className="w-full px-3 py-2 text-left text-rose-400 hover:bg-rose-950/40 active:bg-rose-900/50 flex items-center gap-2 cursor-pointer transition touch-manipulation"
                        role="menuitem"
                      >
                        <span className="text-sm">⚠️</span>
                        <span>{isAdmin ? "Reset All Arrangements to Default..." : "Reset All Bouquets to Official Designs..."}</span>
                      </button>

                      {isAdmin && (
                        <>
                          <div className="my-1 border-t border-slate-800" />

                          {/* 4. Export JSON */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMobileMoreMenuOpen(false);
                              handleExportJSON();
                            }}
                            className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800 active:bg-slate-700 flex items-center gap-2 cursor-pointer transition touch-manipulation"
                            role="menuitem"
                          >
                            <span className="text-sm">📥</span>
                            <span className="font-medium text-emerald-300">Export All 10 (JSON)</span>
                          </button>

                          {/* 5. Import JSON */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMobileMoreMenuOpen(false);
                              fileInputRef.current?.click();
                            }}
                            className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800 active:bg-slate-700 flex items-center gap-2 cursor-pointer transition touch-manipulation"
                            role="menuitem"
                          >
                            <span className="text-sm">📤</span>
                            <span className="font-medium text-sky-300">Import Bouquet JSON...</span>
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── Status Toast ── */}
      {statusMessage && (
        <div
          className={`fixed top-12 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full text-xs font-medium shadow-lg backdrop-blur-md transition-all ${statusMessage.type === "success"
            ? "bg-emerald-950/90 border border-emerald-500/60 text-emerald-200"
            : statusMessage.type === "warning"
              ? "bg-amber-950/90 border border-amber-500/60 text-amber-200"
              : "bg-slate-900/90 border border-cyan-500/60 text-cyan-200"
            }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* ── Reset All Confirmation Modal ── */}
      {showResetAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md p-5 rounded-lg bg-slate-900 border border-rose-900/80 shadow-2xl">
            <h3 className="text-sm font-semibold text-rose-300 mb-2">
              {isAdmin ? "Reset All 10 Arrangements to Default?" : "Reset All Bouquets to Official Designs?"}
            </h3>
            <p className="text-xs text-slate-300 mb-4 leading-relaxed">
              {isAdmin
                ? "This will restore all 10 bouquet combinations to their default canonical florist designs. All modifications will be overwritten."
                : "This will remove all your personal customizations and restore all bouquets to their official florist designs."}
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button
                onClick={() => setShowResetAllModal(false)}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmResetAll}
                className="px-3 py-1.5 rounded bg-rose-700 hover:bg-rose-600 text-white font-medium shadow"
              >
                Confirm Reset All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Main Layout: Desktop 3-Column / Mobile Full Viewport ── */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* ── Left Sidebar: Combinations & Flower Slots (280px) ── */}
        <aside className="w-72 bg-[#12161f] border-r border-slate-800 hidden xl:flex flex-col z-10 flex-shrink-0">
          {/* Arrangement Selector */}
          <div className="p-3 border-b border-slate-800/80">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2">
              10 Bouquet Arrangements
            </div>
            <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
              {ALL_COMPOSITION_IDS.map((id) => {
                const comp = catalog[id] || BOUQUET_COMPOSITIONS[id];
                const isSelected = id === selectedId;
                const clearance = verifyCompositionClearance(comp);

                return (
                  <button
                    key={id}
                    onClick={() => handleSelectComposition(id)}
                    className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition flex items-center justify-between ${isSelected
                      ? "bg-rose-950/70 border border-rose-700/60 text-white font-medium"
                      : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
                      }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span>
                        {FLOWER_EMOJIS[comp.primarySpecies]}
                        {FLOWER_EMOJIS[comp.secondarySpecies]}
                      </span>
                      <span className="truncate">{comp.title}</span>
                    </div>
                    {isAdmin && (
                      <span
                        title={`Min clearance: ${clearance.minClearance} units`}
                        className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${clearance.isCollisionFree
                          ? "bg-emerald-950/80 text-emerald-400 border border-emerald-800/50"
                          : "bg-rose-950/80 text-rose-300 border border-rose-800/50"
                          }`}
                      >
                        {clearance.minClearance > 0 ? `+${clearance.minClearance}` : clearance.minClearance}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Use in LiveKit Section ── */}
          <div className="p-3 border-b border-slate-800 bg-slate-900/60">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-bold text-rose-300 uppercase tracking-wider flex items-center gap-1.5">
                <span>📡</span>
                <span>Use in LiveKit</span>
              </div>
              <span
                className={`text-[9.5px] px-2 py-0.5 rounded-full font-semibold border ${liveKitMode === "single"
                  ? "bg-rose-950/80 text-rose-300 border-rose-800/60"
                  : "bg-emerald-950/80 text-emerald-300 border-emerald-800/60"
                  }`}
              >
                {liveKitMode === "single" ? "1 Connected" : "All 10 Connected"}
              </span>
            </div>

            <div className="text-[11px] text-slate-300 mb-2.5 space-y-1 bg-slate-950/60 p-2 rounded border border-slate-800/80">
              <div className="flex justify-between items-center text-[10.5px]">
                <span className="text-slate-400">Selected:</span>
                <span className="text-white font-medium truncate max-w-[140px]">{activeComp.title}</span>
              </div>
              <div className="flex justify-between items-center text-[10.5px]">
                <span className="text-slate-400">Active LiveKit:</span>
                <span className="text-cyan-300 font-semibold truncate max-w-[140px]">
                  {liveKitMode === "single"
                    ? catalog[activeLiveKitId]?.title || activeLiveKitId
                    : "All 10 Collections"}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              {/* Option A: Connect Selected to LiveKit */}
              <button
                onClick={handleConnectSelectedToLiveKit}
                disabled={isActivatingLiveKit}
                className="w-full py-1.5 px-2.5 rounded text-xs font-semibold bg-gradient-to-r from-rose-700 to-pink-700 hover:from-rose-600 hover:to-pink-600 text-white shadow transition active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
                title={`Connect "${activeComp.title}" as the exact arrangement used in video calls`}
              >
                <span>🎯</span>
                <span>{isActivatingLiveKit ? "Connecting..." : "Connect Selected to LiveKit"}</span>
              </button>

              {/* Option B: Connect All Bouquets to LiveKit */}
              <button
                onClick={handleConnectAllToLiveKit}
                disabled={isActivatingLiveKit}
                className="w-full py-1.5 px-2.5 rounded text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-600/40 shadow transition active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
                title="Connect all 10 saved bouquet arrangements so LiveKit dynamically matches each flower combination"
              >
                <span>🌸</span>
                <span>{isActivatingLiveKit ? "Connecting..." : "Connect All Bouquets to LiveKit"}</span>
              </button>
            </div>
          </div>

          {/* Slots in Active Arrangement */}
          <div className="p-3 flex-1 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2">
              <span>Flower Slots (6 Blooms)</span>
              <span className="text-[10px] text-slate-500 font-normal">Click to select</span>
            </div>
            <div className="space-y-1.5 overflow-y-auto pr-1 flex-1">
              {activeComp.slots.map((slot) => {
                const isSelected = slot.index === selectedSlotIndex;
                const emoji = FLOWER_EMOJIS[slot.species];

                return (
                  <div
                    key={slot.index}
                    onClick={() => selectSlot(slot.index)}
                    className={`p-2 rounded border cursor-pointer transition ${isSelected
                      ? "bg-cyan-950/60 border-cyan-500 text-white shadow-sm ring-1 ring-cyan-500/50"
                      : "bg-slate-900/60 border-slate-800 text-slate-300 hover:bg-slate-800/50 hover:border-slate-700"
                      }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-base">{emoji}</span>
                        <div>
                          <div className="font-semibold capitalize flex items-center gap-1.5">
                            <span>Slot {slot.index}</span>
                            <span className="text-[10px] px-1 rounded bg-slate-800 text-slate-400 font-normal">
                              {slot.role}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 capitalize">
                            {slot.species} • scale {(slot.relativeScale).toFixed(2)}x
                          </div>
                        </div>
                      </div>
                      {isAdmin && (
                        <div className="text-right text-[10px] text-slate-400 font-mono">
                          <div>Y: {slot.position.y.toFixed(0)}</div>
                          <div>Z: {slot.position.z.toFixed(0)}</div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        {/* ── Center: Interactive 3D Viewport ── */}
        <main className="flex-1 relative flex flex-col bg-radial from-slate-900 to-black w-full h-full min-w-0">
          {/* Top Floating Viewport Toolbar */}
          <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10 pointer-events-none">
            {/* Transform Controls Toolbar (Admin authoring only) */}
            {isAdmin && (
              <div className="pointer-events-auto flex items-center gap-0.5 sm:gap-1 p-1 bg-slate-900/90 backdrop-blur-md rounded-lg border border-slate-700/80 shadow-lg text-[10px] sm:text-xs">
                <button
                  onClick={() => setTransformMode("translate")}
                  className={`px-2 sm:px-2.5 py-1 rounded font-medium transition ${transformMode === "translate"
                    ? "bg-cyan-600 text-white"
                    : "text-slate-300 hover:bg-slate-800"
                    }`}
                  title="Translate Mode (W)"
                >
                  ✛ <span className="hidden sm:inline">Translate</span>
                </button>
                <button
                  onClick={() => setTransformMode("rotate")}
                  className={`px-2 sm:px-2.5 py-1 rounded font-medium transition ${transformMode === "rotate"
                    ? "bg-cyan-600 text-white"
                    : "text-slate-300 hover:bg-slate-800"
                    }`}
                  title="Rotate Mode (E)"
                >
                  ↻ <span className="hidden sm:inline">Rotate</span>
                </button>
                <button
                  onClick={() => setTransformMode("scale")}
                  className={`px-2 sm:px-2.5 py-1 rounded font-medium transition ${transformMode === "scale"
                    ? "bg-cyan-600 text-white"
                    : "text-slate-300 hover:bg-slate-800"
                    }`}
                  title="Scale Mode (R)"
                >
                  ⤢ <span className="hidden sm:inline">Scale</span>
                </button>

                <div className="h-4 w-px bg-slate-700 mx-0.5 sm:mx-1" />

                <button
                  onClick={() => setTransformSpace((s) => (s === "world" ? "local" : "world"))}
                  className="px-1.5 sm:px-2 py-1 rounded text-slate-300 hover:bg-slate-800 font-mono text-[10px] sm:text-[11px]"
                  title="Coordinate Space (Q)"
                >
                  {transformSpace.toUpperCase()}
                </button>

                <div className="h-4 w-px bg-slate-700 mx-0.5 sm:mx-1" />

                <button
                  onClick={() => setSnapEnabled((v) => !v)}
                  className={`px-1.5 sm:px-2 py-1 rounded text-[10px] sm:text-[11px] font-medium transition ${snapEnabled
                    ? "bg-amber-950 border border-amber-600 text-amber-300"
                    : "text-slate-400 hover:bg-slate-800"
                    }`}
                  title="Toggle Snap Grid"
                >
                  🧲 Snap {snapEnabled ? "On" : "Off"}
                </button>
              </div>
            )}

            {/* Visibility Mode Selector (hidden on small mobile, accessible in drawer) */}
            <div className="pointer-events-auto hidden md:flex items-center gap-1 p-1 bg-slate-900/90 backdrop-blur-md rounded-lg border border-slate-700/80 shadow-lg text-xs">
              <span className="text-[10px] text-slate-400 px-1 font-semibold uppercase">Visibility:</span>
              <button
                onClick={() => handleSetVisibilityMode("all")}
                className={`px-2 py-1 rounded text-[11px] font-medium transition ${visibilityMode === "all"
                  ? "bg-purple-600 text-white"
                  : "text-slate-300 hover:bg-slate-800"
                  }`}
                title="Show all six flower blooms"
              >
                All (6)
              </button>
              <button
                onClick={() => handleSetVisibilityMode("selected")}
                className={`px-2 py-1 rounded text-[11px] font-medium transition ${visibilityMode === "selected"
                  ? "bg-purple-600 text-white"
                  : "text-slate-300 hover:bg-slate-800"
                  }`}
                title="Show only the selected flower (Shortcut: H)"
              >
                Selected Only [H]
              </button>
              <button
                onClick={() => handleSetVisibilityMode("selected_and_neighbors")}
                className={`px-2 py-1 rounded text-[11px] font-medium transition ${visibilityMode === "selected_and_neighbors"
                  ? "bg-purple-600 text-white"
                  : "text-slate-300 hover:bg-slate-800"
                  }`}
                title="Show selected flower and 2 nearest neighbouring blooms"
              >
                + Neighbours
              </button>
            </div>

            {/* Camera Reset */}
            <div className="pointer-events-auto flex items-center gap-1.5 p-1 bg-slate-900/90 backdrop-blur-md rounded-lg border border-slate-700/80 shadow-lg text-xs">
              <button
                onClick={handleResetCamera}
                className="px-2 sm:px-2.5 py-1 rounded text-slate-300 hover:bg-slate-800 transition text-[11px] sm:text-xs"
                title="Reset Camera Angle"
              >
                ⟲ <span className="hidden sm:inline">Reset Camera</span>
              </button>
            </div>
          </div>

          {/* Three.js Canvas Container */}
          <div ref={containerRef} className="flex-1 w-full h-full cursor-grab active:cursor-grabbing relative">
            {webglError && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/95 backdrop-blur-md p-6 text-center text-slate-200 pointer-events-auto">
                <div className="w-16 h-16 rounded-full bg-rose-950/60 border border-rose-500/40 flex items-center justify-center text-2xl mb-4 shadow-lg shadow-rose-950/50">
                  ⚠️
                </div>
                <h3 className="text-lg font-bold text-rose-300 mb-2">3D Graphics Context Unavailable</h3>
                <p className="text-xs sm:text-sm text-slate-300 max-w-md mb-4 leading-relaxed">
                  A WebGL graphics context could not be created or was lost. This commonly occurs when multiple 3D tabs are open or the device GPU context limit was exceeded.
                </p>
                <div className="text-[11px] sm:text-xs text-slate-400 max-w-sm mb-6 bg-slate-900/80 p-3 rounded-lg border border-slate-800 text-left">
                  <p className="font-semibold text-slate-200 mb-1">💡 What you can do:</p>
                  <ul className="list-disc list-inside space-y-1">
                    <li>All your composition edits are saved in memory.</li>
                    <li>Close any other browser tabs with 3D or WebGL graphics.</li>
                    <li>Click <strong>Retry 3D Engine</strong> below to reinitialize.</li>
                  </ul>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => {
                      setWebglError(null);
                      setWebglRetryKey((k) => k + 1);
                    }}
                    className="px-4 py-2.5 rounded-lg bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 active:scale-95 text-white font-medium text-xs sm:text-sm shadow-lg transition cursor-pointer flex items-center gap-2"
                  >
                    <span>🔄</span> Retry 3D Engine
                  </button>
                  <button
                    onClick={() => window.location.reload()}
                    className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 text-xs sm:text-sm border border-slate-700 transition cursor-pointer"
                  >
                    Reload Page
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Floating Viewport Controls (Desktop only - mobile accesses these in the drawer) */}
          <div className="hidden xl:flex absolute bottom-3 left-3 right-3 items-center justify-between z-10 pointer-events-none">
            {/* Viewport Toggles (Admin only) */}
            {isAdmin ? (
              <div className="pointer-events-auto flex items-center gap-2 p-1 bg-slate-900/90 backdrop-blur-md rounded-lg border border-slate-700/80 shadow-lg text-xs">
                <button
                  onClick={handleToggleFoliage}
                  className={`px-2.5 py-1 rounded transition ${showFoliage
                    ? "bg-emerald-950/80 border border-emerald-600/70 text-emerald-300"
                    : "text-slate-400 hover:bg-slate-800"
                    }`}
                >
                  🌿 Foliage {showFoliage ? "On" : "Off"}
                </button>
                <button
                  onClick={() => setShowCollisionBounds((v) => !v)}
                  className={`px-2.5 py-1 rounded transition ${showCollisionBounds
                    ? "bg-rose-950/80 border border-rose-600/70 text-rose-300"
                    : "text-slate-400 hover:bg-slate-800"
                    }`}
                >
                  🎯 Clearance Bounds {showCollisionBounds ? "On" : "Off"}
                </button>
                <button
                  onClick={() => setEnableSway((v) => !v)}
                  className={`px-2.5 py-1 rounded transition ${enableSway
                    ? "bg-indigo-950/80 border border-indigo-600/70 text-indigo-300"
                    : "text-slate-400 hover:bg-slate-800"
                    }`}
                >
                  🌊 Sway {enableSway ? "On" : "Off"}
                </button>
              </div>
            ) : <div />}

            {/* Quick Helper Text */}
            <div className="text-[11px] text-slate-400 px-3 py-1 bg-slate-950/70 rounded-full border border-slate-800/80 pointer-events-auto hidden md:block">
              {isAdmin
                ? "🖱️ Left-drag: Orbit • Right-drag: Pan • Scroll: Zoom • W/E/R: Gizmo • H: Hide Others"
                : "🖱️ Left-drag to rotate • Scroll to zoom"}
            </div>
          </div>
        </main>

        {/* ── Right Sidebar: Numerical Inspector & Collision Feedback (320px) ── */}
        <aside className="w-80 bg-[#12161f] border-l border-slate-800 hidden xl:flex flex-col overflow-y-auto p-4 z-10 flex-shrink-0">
          {selectedSlot ? (
            <div className="space-y-4">
              {/* Selected Bloom Header */}
              <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-700/80">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-cyan-300 flex items-center gap-1.5">
                    <span>{FLOWER_EMOJIS[selectedSlot.species]}</span>
                    <span>Slot {selectedSlot.index} ({selectedSlot.role})</span>
                  </span>
                  <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                    {selectedSlot.species}
                  </span>
                </div>
                {isAdmin && (
                  <div className="text-[11px] text-slate-400">
                    Stem origin anchored at ribbon cuff: ({selectedSlot.stemBase.x.toFixed(1)}, {selectedSlot.stemBase.y.toFixed(1)}, {selectedSlot.stemBase.z.toFixed(1)})
                  </div>
                )}
              </div>

              {/* Flower Species Selector (accessible to both recipient and admin) */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                  Flower Type
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(["rose", "lily", "tulip", "daisy"] as FlowerType[]).map((sp) => {
                    const isCurrent = selectedSlot.species === sp;
                    return (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => {
                          handleUpdateSlot(selectedSlot.index, { species: sp }, true);
                        }}
                        className={`py-1.5 px-2 rounded text-xs font-medium flex items-center gap-1.5 border transition cursor-pointer ${isCurrent
                          ? "bg-rose-950/80 border-rose-500 text-rose-300 ring-1 ring-rose-500/50"
                          : "bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:border-slate-700"
                          }`}
                      >
                        <span>{FLOWER_EMOJIS[sp] || "🌸"}</span>
                        <span className="capitalize">{sp}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Technical 3D Transform Controls (Admin only) */}
              {isAdmin && (
                <>
                  {/* 3D Position Inputs */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                      Bloom Position (X, Y, Z)
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <span className="text-[10px] text-slate-500 font-mono">X</span>
                        <input
                          type="number"
                          step={snapEnabled ? "2" : "0.5"}
                          value={+selectedSlot.position.x.toFixed(1)}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value) || 0;
                            const newPos = new THREE.Vector3(val, selectedSlot.position.y, selectedSlot.position.z);
                            const stemVec = newPos.clone().sub(selectedSlot.stemBase);
                            const dist = stemVec.length();
                            const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
                            const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
                            const newRot = new THREE.Euler(pitchX, selectedSlot.rotation.y, rollZ);
                            const stemLengthFactor = +(dist / 140).toFixed(3);
                            handleUpdateSlot(
                              selectedSlot.index,
                              { position: newPos, rotation: newRot, stemLengthFactor },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white text-center focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 font-mono">Y</span>
                        <input
                          type="number"
                          step={snapEnabled ? "2" : "0.5"}
                          value={+selectedSlot.position.y.toFixed(1)}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value) || 0;
                            const newPos = new THREE.Vector3(selectedSlot.position.x, val, selectedSlot.position.z);
                            const stemVec = newPos.clone().sub(selectedSlot.stemBase);
                            const dist = stemVec.length();
                            const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
                            const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
                            const newRot = new THREE.Euler(pitchX, selectedSlot.rotation.y, rollZ);
                            const stemLengthFactor = +(dist / 140).toFixed(3);
                            handleUpdateSlot(
                              selectedSlot.index,
                              { position: newPos, rotation: newRot, stemLengthFactor },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white text-center focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 font-mono">Z</span>
                        <input
                          type="number"
                          step={snapEnabled ? "2" : "0.5"}
                          value={+selectedSlot.position.z.toFixed(1)}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value) || 0;
                            const newPos = new THREE.Vector3(selectedSlot.position.x, selectedSlot.position.y, val);
                            const stemVec = newPos.clone().sub(selectedSlot.stemBase);
                            const dist = stemVec.length();
                            const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
                            const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
                            const newRot = new THREE.Euler(pitchX, selectedSlot.rotation.y, rollZ);
                            const stemLengthFactor = +(dist / 140).toFixed(3);
                            handleUpdateSlot(
                              selectedSlot.index,
                              { position: newPos, rotation: newRot, stemLengthFactor },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white text-center focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 3D Rotation Inputs (in Degrees) */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                      Bloom Rotation (Pitch, Yaw, Roll °)
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <span className="text-[10px] text-slate-500 font-mono">Pitch X</span>
                        <input
                          type="number"
                          step={snapEnabled ? "15" : "1"}
                          value={Math.round(THREE.MathUtils.radToDeg(selectedSlot.rotation.x))}
                          onChange={(e) => {
                            const deg = parseFloat(e.target.value) || 0;
                            const rad = THREE.MathUtils.degToRad(deg);
                            handleUpdateSlot(
                              selectedSlot.index,
                              { rotation: new THREE.Euler(rad, selectedSlot.rotation.y, selectedSlot.rotation.z) },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white text-center focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 font-mono">Yaw Y</span>
                        <input
                          type="number"
                          step={snapEnabled ? "15" : "1"}
                          value={Math.round(THREE.MathUtils.radToDeg(selectedSlot.rotation.y))}
                          onChange={(e) => {
                            const deg = parseFloat(e.target.value) || 0;
                            const rad = THREE.MathUtils.degToRad(deg);
                            handleUpdateSlot(
                              selectedSlot.index,
                              { rotation: new THREE.Euler(selectedSlot.rotation.x, rad, selectedSlot.rotation.z) },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white text-center focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 font-mono">Roll Z</span>
                        <input
                          type="number"
                          step={snapEnabled ? "15" : "1"}
                          value={Math.round(THREE.MathUtils.radToDeg(selectedSlot.rotation.z))}
                          onChange={(e) => {
                            const deg = parseFloat(e.target.value) || 0;
                            const rad = THREE.MathUtils.degToRad(deg);
                            handleUpdateSlot(
                              selectedSlot.index,
                              { rotation: new THREE.Euler(selectedSlot.rotation.x, selectedSlot.rotation.y, rad) },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white text-center focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Stem Length Factor Slider */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        Stem Reach Factor
                      </label>
                      <span className="text-xs font-mono text-cyan-300">
                        {(selectedSlot.stemLengthFactor).toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0.55"
                      max="1.50"
                      step="0.01"
                      value={selectedSlot.stemLengthFactor}
                      onChange={(e) => {
                        const factor = parseFloat(e.target.value) || 1.0;
                        handleUpdateSlot(selectedSlot.index, { stemLengthFactor: factor }, true);
                      }}
                      className="w-full accent-cyan-500"
                    />
                  </div>
                </>
              )}

              {/* Relative Scale Slider (accessible to recipient and admin) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Bloom Scale
                  </label>
                  <span className="text-xs font-mono text-cyan-300">
                    {(selectedSlot.relativeScale).toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.75"
                  max="1.35"
                  step="0.01"
                  value={selectedSlot.relativeScale}
                  onChange={(e) => {
                    const scale = parseFloat(e.target.value) || 1.0;
                    handleUpdateSlot(selectedSlot.index, { relativeScale: scale }, true);
                  }}
                  className="w-full accent-cyan-500"
                />
              </div>

              <button
                onClick={handleResetFlower}
                className="w-full py-1.5 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded transition cursor-pointer"
              >
                {isAdmin ? "Reset Selected Flower to Default" : "Reset This Flower to Official Design"}
              </button>
            </div>
          ) : (
            <div className="p-4 text-center text-slate-500 text-xs italic">
              Click any flower in the 3D viewport or select from the slot list on the left to inspect and manipulate.
            </div>
          )}

          {/* ── Real-Time Collision Clearance Monitor (Admin authoring only) ── */}
          {isAdmin && (
            <>
              <div className="my-4 border-t border-slate-800" />
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Collision Monitor
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${clearanceData.isCollisionFree
                      ? "bg-emerald-950 text-emerald-300 border border-emerald-800"
                      : "bg-rose-950 text-rose-300 border border-rose-800 animate-pulse"
                      }`}
                  >
                    {clearanceData.isCollisionFree ? "✓ No Overlaps" : "⚠️ Collision Warning"}
                  </span>
                </div>

                {/* Clearance Card */}
                <div
                  className={`p-3 rounded-lg border text-xs ${clearanceData.minClearance >= 5.0
                    ? "bg-emerald-950/40 border-emerald-800/80 text-emerald-200"
                    : clearanceData.minClearance > 0
                      ? "bg-amber-950/40 border-amber-800/80 text-amber-200"
                      : "bg-rose-950/60 border-rose-700 text-rose-200"
                    }`}
                >
                  <div className="font-semibold flex items-center justify-between">
                    <span>Min Physical Clearance:</span>
                    <span className="font-mono text-sm">
                      {clearanceData.minClearance > 0 ? `+${clearanceData.minClearance}` : clearanceData.minClearance} units
                    </span>
                  </div>
                  <div className="text-[11px] mt-1 text-slate-300">
                    {clearanceData.minClearance >= 5.0 ? (
                      "Optimal spacing. Ample negative space between petals."
                    ) : clearanceData.minClearance > 0 ? (
                      `Caution: Closest blooms (Slot ${clearanceData.worstPair.i} & Slot ${clearanceData.worstPair.j}) are near boundary (${clearanceData.worstPair.dist} / ${clearanceData.worstPair.req} req).`
                    ) : (
                      `Overlap Warning: Slot ${clearanceData.worstPair.i} and Slot ${clearanceData.worstPair.j} overlap by ${Math.abs(
                        clearanceData.minClearance
                      )} units. Petals may visibly intersect.`
                    )}
                  </div>
                </div>

                {/* Florist Spacing Guide */}
                <div className="text-[10px] text-slate-400 space-y-1 bg-slate-900/60 p-2.5 rounded border border-slate-800">
                  <div className="font-semibold text-slate-300">Florist Spacing Tips:</div>
                  <div>• Lilies require ~54 units separation for wide reflexed petals.</div>
                  <div>• Roses nestle well in mid-flanks at ~42 units separation.</div>
                  <div>• Tilt Daisies 15°–35° forward toward the camera for radiant disks.</div>
                  <div>• Stagger blooms in depth (Z: -45 to +40) to build a lush 3D dome.</div>
                </div>
              </div>
            </>
          )}
        </aside>

        {/* ── Mobile & Tablet Collapsible Bottom Sheet (< 1280px) ── */}
        <div
          className="xl:hidden absolute bottom-0 left-0 right-0 z-30 flex flex-col bg-[#12161f]/95 backdrop-blur-xl border-t border-slate-700/80 shadow-2xl transition-all duration-300 overflow-hidden"
          style={{
            maxHeight: mobileDrawerOpen ? "58vh" : "52px",
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          {/* Peek Handle Bar (Always visible) */}
          <div
            className="flex items-center justify-between px-3 py-2 bg-slate-900/90 border-b border-slate-800/80 cursor-pointer flex-shrink-0 select-none"
            onClick={() => setMobileDrawerOpen((prev) => !prev)}
          >
            {/* Active Bloom indicator */}
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-base">{FLOWER_EMOJIS[selectedSlot?.species || "rose"]}</span>
              <div className="truncate">
                <span className="text-xs font-semibold text-cyan-300">
                  Slot {selectedSlotIndex ?? 0}
                </span>
                <span className="text-[10px] text-slate-400 ml-1 hidden sm:inline">
                  ({selectedSlot?.role || "Focal"})
                </span>
              </div>
            </div>

            {/* Quick slot picker pills */}
            <div
              className="flex items-center gap-1 mx-2"
              onClick={(e) => e.stopPropagation()}
            >
              {[0, 1, 2, 3, 4, 5].map((idx) => {
                const isSelected = selectedSlotIndex === idx;
                return (
                  <button
                    key={idx}
                    onClick={() => selectSlot(idx)}
                    className={`w-7 h-7 rounded text-[11px] font-bold transition flex items-center justify-center cursor-pointer ${isSelected
                      ? "bg-cyan-600 text-white shadow ring-1 ring-cyan-400"
                      : "bg-slate-800/90 text-slate-300 hover:bg-slate-700"
                      }`}
                    title={`Select Flower Slot ${idx}`}
                  >
                    {idx}
                  </button>
                );
              })}
            </div>

            {/* Toggle Expand/Collapse */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setMobileDrawerOpen((prev) => !prev);
              }}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition flex-shrink-0 cursor-pointer"
            >
              <span>{mobileDrawerOpen ? "▼" : "▲"}</span>
              <span className="hidden sm:inline">{mobileDrawerOpen ? "Minimize" : "Controls"}</span>
            </button>
          </div>

          {/* Tab Switcher (Visible when expanded) */}
          {mobileDrawerOpen && (
            <div className="flex items-center border-b border-slate-800 bg-[#161b22] px-2 py-1 gap-1 overflow-x-auto flex-shrink-0">
              <button
                onClick={() => setMobileActiveTab("transforms")}
                className={`px-3 py-1 text-xs font-medium rounded transition flex items-center gap-1 whitespace-nowrap cursor-pointer ${mobileActiveTab === "transforms"
                  ? "bg-cyan-950 border border-cyan-600/70 text-cyan-300 font-semibold"
                  : "text-slate-400 hover:text-slate-200"
                  }`}
              >
                <span>🌸</span>
                <span>{isAdmin ? "Transforms" : "Customize"}</span>
              </button>
              <button
                onClick={() => setMobileActiveTab("slots")}
                className={`px-3 py-1 text-xs font-medium rounded transition flex items-center gap-1 whitespace-nowrap cursor-pointer ${mobileActiveTab === "slots"
                  ? "bg-cyan-950 border border-cyan-600/70 text-cyan-300 font-semibold"
                  : "text-slate-400 hover:text-slate-200"
                  }`}
              >
                <span>🔢</span>
                <span>6 Blooms</span>
              </button>
              <button
                onClick={() => setMobileActiveTab("arrangements")}
                className={`px-3 py-1 text-xs font-medium rounded transition flex items-center gap-1 whitespace-nowrap cursor-pointer ${mobileActiveTab === "arrangements"
                  ? "bg-rose-950 border border-rose-600/70 text-rose-300 font-semibold"
                  : "text-slate-400 hover:text-slate-200"
                  }`}
              >
                <span>💐</span>
                <span>10 Bouquets</span>
              </button>
              {isAdmin && (
                <button
                  onClick={() => setMobileActiveTab("view")}
                  className={`px-3 py-1 text-xs font-medium rounded transition flex items-center gap-1 whitespace-nowrap cursor-pointer ${mobileActiveTab === "view"
                    ? "bg-indigo-950 border border-indigo-600/70 text-indigo-300 font-semibold"
                    : "text-slate-400 hover:text-slate-200"
                    }`}
                >
                  <span>⚙️</span>
                  <span>Spacing & View</span>
                </button>
              )}
            </div>
          )}

          {/* Tab Body */}
          {mobileDrawerOpen && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {/* Tab 1: Transforms / Customize */}
              {mobileActiveTab === "transforms" && (
                selectedSlot ? (
                  <div className="space-y-3">
                    {/* Flower Species Selector */}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                        Flower Type
                      </label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {(["rose", "lily", "tulip", "daisy"] as FlowerType[]).map((sp) => {
                          const isCurrent = selectedSlot.species === sp;
                          return (
                            <button
                              key={sp}
                              type="button"
                              onClick={() => {
                                handleUpdateSlot(selectedSlot.index, { species: sp }, true);
                              }}
                              className={`py-1.5 px-1 rounded text-xs font-medium flex flex-col items-center gap-0.5 border transition cursor-pointer ${isCurrent
                                ? "bg-rose-950/80 border-rose-500 text-rose-300 ring-1 ring-rose-500/50"
                                : "bg-slate-900 border-slate-800 text-slate-300 active:bg-slate-800"
                                }`}
                            >
                              <span className="text-sm">{FLOWER_EMOJIS[sp] || "🌸"}</span>
                              <span className="capitalize text-[10px]">{sp}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Technical Position & Rotation steppers (Admin authoring only) */}
                    {isAdmin && (
                      <>
                        {/* Position X, Y, Z with touch steppers */}
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                            Bloom Position (X, Y, Z)
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {(["x", "y", "z"] as const).map((axis) => (
                              <div key={axis} className="flex items-center justify-between bg-slate-900/90 p-1.5 rounded border border-slate-800">
                                <span className="text-xs font-mono font-bold text-slate-400 uppercase w-5 text-center">
                                  {axis}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => nudgePosition(axis, -1)}
                                    className="w-8 h-8 rounded bg-slate-800 active:bg-slate-700 text-slate-200 font-bold text-base flex items-center justify-center transition cursor-pointer"
                                  >
                                    -
                                  </button>
                                  <input
                                    type="number"
                                    step="0.5"
                                    value={+selectedSlot.position[axis].toFixed(1)}
                                    onChange={(e) => {
                                      const val = parseFloat(e.target.value) || 0;
                                      const newPos = selectedSlot.position.clone();
                                      newPos[axis] = val;
                                      const stemVec = newPos.clone().sub(selectedSlot.stemBase);
                                      const dist = stemVec.length();
                                      const pitchX = -Math.atan2(stemVec.z, Math.max(1, stemVec.y));
                                      const rollZ = -Math.atan2(stemVec.x, Math.max(1, stemVec.y));
                                      const newRot = new THREE.Euler(pitchX, selectedSlot.rotation.y, rollZ);
                                      const stemLengthFactor = +(dist / 140).toFixed(3);
                                      handleUpdateSlot(
                                        selectedSlot.index,
                                        { position: newPos, rotation: newRot, stemLengthFactor },
                                        true
                                      );
                                    }}
                                    className="w-16 px-1 py-1 bg-slate-950 border border-slate-700 rounded text-center text-xs font-mono text-white focus:outline-none focus:border-cyan-500"
                                  />
                                  <button
                                    onClick={() => nudgePosition(axis, 1)}
                                    className="w-8 h-8 rounded bg-slate-800 active:bg-slate-700 text-slate-200 font-bold text-base flex items-center justify-center transition cursor-pointer"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Rotation Pitch, Yaw, Roll with touch steppers */}
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                            Bloom Rotation (Pitch, Yaw, Roll °)
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {[
                              { axis: "x" as const, label: "Pitch X" },
                              { axis: "y" as const, label: "Yaw Y" },
                              { axis: "z" as const, label: "Roll Z" },
                            ].map(({ axis, label }) => (
                              <div key={axis} className="flex items-center justify-between bg-slate-900/90 p-1.5 rounded border border-slate-800">
                                <span className="text-[10px] font-mono font-medium text-slate-400 w-12 truncate">
                                  {label}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => nudgeRotation(axis, -15)}
                                    className="px-2 h-8 rounded bg-slate-800 active:bg-slate-700 text-slate-300 font-bold text-xs flex items-center justify-center transition cursor-pointer"
                                  >
                                    -15°
                                  </button>
                                  <input
                                    type="number"
                                    step="5"
                                    value={Math.round(THREE.MathUtils.radToDeg(selectedSlot.rotation[axis]))}
                                    onChange={(e) => {
                                      const deg = parseFloat(e.target.value) || 0;
                                      const rad = THREE.MathUtils.degToRad(deg);
                                      const newRot = selectedSlot.rotation.clone();
                                      newRot[axis] = rad;
                                      handleUpdateSlot(selectedSlot.index, { rotation: newRot }, true);
                                    }}
                                    className="w-14 px-1 py-1 bg-slate-950 border border-slate-700 rounded text-center text-xs font-mono text-white focus:outline-none focus:border-cyan-500"
                                  />
                                  <button
                                    onClick={() => nudgeRotation(axis, 15)}
                                    className="px-2 h-8 rounded bg-slate-800 active:bg-slate-700 text-slate-300 font-bold text-xs flex items-center justify-center transition cursor-pointer"
                                  >
                                    +15°
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {/* Scale & Stem Reach sliders */}
                    <div className={`grid ${isAdmin ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"} gap-3 pt-1`}>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[11px] font-semibold text-slate-400 uppercase">Scale</span>
                          <span className="text-xs font-mono text-cyan-300">{(selectedSlot.relativeScale).toFixed(2)}x</span>
                        </div>
                        <input
                          type="range"
                          min="0.75"
                          max="1.35"
                          step="0.01"
                          value={selectedSlot.relativeScale}
                          onChange={(e) => {
                            const scale = parseFloat(e.target.value) || 1.0;
                            handleUpdateSlot(selectedSlot.index, { relativeScale: scale }, true);
                          }}
                          className="w-full accent-cyan-500 h-2 bg-slate-800 rounded-lg cursor-pointer"
                        />
                      </div>
                      {isAdmin && (
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[11px] font-semibold text-slate-400 uppercase">Stem Reach</span>
                            <span className="text-xs font-mono text-cyan-300">{(selectedSlot.stemLengthFactor).toFixed(2)}x</span>
                          </div>
                          <input
                            type="range"
                            min="0.55"
                            max="1.50"
                            step="0.01"
                            value={selectedSlot.stemLengthFactor}
                            onChange={(e) => {
                              const factor = parseFloat(e.target.value) || 1.0;
                              handleUpdateSlot(selectedSlot.index, { stemLengthFactor: factor }, true);
                            }}
                            className="w-full accent-cyan-500 h-2 bg-slate-800 rounded-lg cursor-pointer"
                          />
                        </div>
                      )}
                    </div>

                    <button
                      onClick={handleResetFlower}
                      className="w-full py-2 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 active:bg-slate-700 border border-slate-700 rounded-lg transition cursor-pointer"
                    >
                      {isAdmin ? "Reset Selected Flower to Default" : "Reset This Flower to Official Design"}
                    </button>
                  </div>
                ) : (
                  <div className="py-6 text-center text-slate-400 text-xs italic">
                    Select a bloom from the tabs above or tap any flower in the 3D viewport.
                  </div>
                )
              )}

              {/* Tab 2: 6 Blooms */}
              {mobileActiveTab === "slots" && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activeComp.slots.map((slot) => {
                    const isSelected = slot.index === selectedSlotIndex;
                    const emoji = FLOWER_EMOJIS[slot.species];
                    return (
                      <div
                        key={slot.index}
                        onClick={() => {
                          selectSlot(slot.index);
                          setMobileActiveTab("transforms");
                        }}
                        className={`p-2.5 rounded-lg border cursor-pointer transition ${isSelected
                          ? "bg-cyan-950/70 border-cyan-500 text-white shadow ring-1 ring-cyan-500/50"
                          : "bg-slate-900/70 border-slate-800 text-slate-300 active:bg-slate-800"
                          }`}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xl">{emoji}</span>
                          <div>
                            <div className="font-semibold text-xs capitalize">Slot {slot.index}</div>
                            <div className="text-[10px] text-slate-400">{slot.role}</div>
                          </div>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono flex justify-between">
                          <span>Scale: {slot.relativeScale.toFixed(2)}x</span>
                          <span>Y: {slot.position.y.toFixed(0)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Tab 3: 10 Bouquets & LiveKit */}
              {mobileActiveTab === "arrangements" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                    {ALL_COMPOSITION_IDS.map((id) => {
                      const comp = catalog[id] || BOUQUET_COMPOSITIONS[id];
                      const isSelected = id === selectedId;
                      const clearance = verifyCompositionClearance(comp);
                      return (
                        <button
                          key={id}
                          onClick={() => handleSelectComposition(id)}
                          className={`text-left p-2 rounded-lg text-xs transition flex items-center justify-between cursor-pointer ${isSelected
                            ? "bg-rose-950/80 border border-rose-600/70 text-white font-medium"
                            : "bg-slate-900/60 border border-slate-800 text-slate-300 active:bg-slate-800"
                            }`}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <span>{FLOWER_EMOJIS[comp.primarySpecies]}{FLOWER_EMOJIS[comp.secondarySpecies]}</span>
                            <span className="truncate">{comp.title}</span>
                          </div>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${clearance.isCollisionFree
                            ? "bg-emerald-950 text-emerald-400 border border-emerald-800"
                            : "bg-rose-950 text-rose-300 border border-rose-800"
                            }`}>
                            {clearance.minClearance > 0 ? `+${clearance.minClearance}` : clearance.minClearance}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <button
                      onClick={handleConnectSelectedToLiveKit}
                      disabled={isActivatingLiveKit}
                      className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-gradient-to-r from-rose-700 to-pink-700 hover:from-rose-600 hover:to-pink-600 text-white shadow active:scale-95 disabled:opacity-50 transition flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>🎯</span>
                      <span>{isActivatingLiveKit ? "Connecting..." : "Connect Selected to LiveKit"}</span>
                    </button>
                    <button
                      onClick={handleConnectAllToLiveKit}
                      disabled={isActivatingLiveKit}
                      className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-slate-800 text-emerald-300 border border-emerald-600/40 active:scale-95 disabled:opacity-50 transition flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>🌸</span>
                      <span>{isActivatingLiveKit ? "Connecting..." : "Connect All Bouquets to LiveKit"}</span>
                    </button>
                    <button
                      onClick={handleOpenViewer}
                      className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-indigo-900/80 hover:bg-indigo-800 text-indigo-200 border border-indigo-700/60 active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>👁️</span>
                      <span>Open in Standalone 3D Viewer</span>
                    </button>
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={handleExportJSON}
                        className="py-2 px-2.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        <span>📥</span>
                        <span>Export JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="py-2 px-2.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        <span>📤</span>
                        <span>Import JSON</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 4: Spacing & View */}
              {mobileActiveTab === "view" && (
                <div className="space-y-3">
                  {/* Clearance Card */}
                  <div className={`p-2.5 rounded-lg border text-xs ${clearanceData.minClearance >= 5.0
                    ? "bg-emerald-950/40 border-emerald-800/80 text-emerald-200"
                    : clearanceData.minClearance > 0
                      ? "bg-amber-950/40 border-amber-800/80 text-amber-200"
                      : "bg-rose-950/60 border-rose-700 text-rose-200"
                    }`}>
                    <div className="font-semibold flex items-center justify-between">
                      <span>Min Physical Clearance:</span>
                      <span className="font-mono text-sm">{clearanceData.minClearance > 0 ? `+${clearanceData.minClearance}` : clearanceData.minClearance} units</span>
                    </div>
                    <div className="text-[11px] mt-1 text-slate-300">
                      {clearanceData.isCollisionFree ? "✓ No petals intersecting. Ample spacing." : "⚠️ Overlap Warning: Adjust flower positions to eliminate intersections."}
                    </div>
                  </div>

                  {/* Viewport Toggles */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={handleToggleFoliage}
                      className={`py-2 px-2.5 rounded-lg text-xs font-medium border transition cursor-pointer ${showFoliage
                        ? "bg-emerald-950/80 border-emerald-600 text-emerald-300"
                        : "bg-slate-900 border-slate-800 text-slate-400"
                        }`}
                    >
                      🌿 Foliage {showFoliage ? "On" : "Off"}
                    </button>
                    <button
                      onClick={() => setShowCollisionBounds((v) => !v)}
                      className={`py-2 px-2.5 rounded-lg text-xs font-medium border transition cursor-pointer ${showCollisionBounds
                        ? "bg-rose-950/80 border-rose-600 text-rose-300"
                        : "bg-slate-900 border-slate-800 text-slate-400"
                        }`}
                    >
                      🎯 Wireframes {showCollisionBounds ? "On" : "Off"}
                    </button>
                    <button
                      onClick={() => setEnableSway((v) => !v)}
                      className={`py-2 px-2.5 rounded-lg text-xs font-medium border transition cursor-pointer ${enableSway
                        ? "bg-indigo-950/80 border-indigo-600 text-indigo-300"
                        : "bg-slate-900 border-slate-800 text-slate-400"
                        }`}
                    >
                      🌊 Sway {enableSway ? "On" : "Off"}
                    </button>
                    <button
                      onClick={() => setSnapEnabled((v) => !v)}
                      className={`py-2 px-2.5 rounded-lg text-xs font-medium border transition cursor-pointer ${snapEnabled
                        ? "bg-amber-950/80 border-amber-600 text-amber-300"
                        : "bg-slate-900 border-slate-800 text-slate-400"
                        }`}
                    >
                      🧲 Snap {snapEnabled ? "On" : "Off"}
                    </button>
                  </div>

                  {/* Flower Visibility Mode */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                      Flower Visibility
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(["all", "selected", "selected_and_neighbors"] as const).map((mode) => (
                        <button
                          key={mode}
                          onClick={() => handleSetVisibilityMode(mode)}
                          className={`py-1.5 px-2 rounded text-[11px] font-medium transition cursor-pointer ${visibilityMode === mode
                            ? "bg-purple-600 text-white"
                            : "bg-slate-900 border border-slate-800 text-slate-300"
                            }`}
                        >
                          {mode === "all" ? "All (6)" : mode === "selected" ? "Selected" : "+ Neighbours"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Reset & Export Actions */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800">
                    <button
                      onClick={handleResetCombination}
                      className="py-1.5 px-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs border border-slate-700 cursor-pointer"
                    >
                      Reset Bouquet
                    </button>
                    <button
                      onClick={() => setShowResetAllModal(true)}
                      className="py-1.5 px-2 rounded bg-rose-950/60 hover:bg-rose-900/60 text-rose-300 text-xs border border-rose-800/60 cursor-pointer"
                    >
                      Reset All 10...
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {/* ── Admin Passcode Modal ── */}
      {isAdminModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-lg bg-[#1a202c] border border-slate-700 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-rose-300 flex items-center gap-2">
                <span>🔐</span>
                <span>Admin Passcode Unlock</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsAdminModalOpen(false);
                  setAdminError(null);
                }}
                className="text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              Enter the project admin passcode to authorize official catalogue authoring and write changes to src/data/bouquetCompositions.json.
            </p>
            <form onSubmit={handleAdminLogin} className="space-y-3">
              {!isPasscodeConfigured && (
                <div className="text-xs text-amber-400 bg-amber-950/40 border border-amber-800/60 rounded p-2">
                  Admin authentication is not configured in server environment variables (requires MI_AMOR_ADMIN_PASSCODE and MI_AMOR_ADMIN_SECRET in .env.local).
                </div>
              )}
              <div>
                <input
                  type="password"
                  value={adminPasscode}
                  onChange={(e) => setAdminPasscode(e.target.value)}
                  placeholder="Admin Passcode"
                  autoFocus
                  className="w-full px-3 py-2 text-xs rounded bg-slate-900 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>
              {adminError && (
                <div className="text-xs text-rose-400 bg-rose-950/50 border border-rose-900 rounded p-2">
                  {adminError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsAdminModalOpen(false);
                    setAdminError(null);
                  }}
                  className="px-3 py-1.5 text-xs text-slate-300 hover:text-white bg-slate-800 rounded cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAuthenticating}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded disabled:opacity-50 cursor-pointer"
                >
                  {isAuthenticating ? "Authenticating..." : "Unlock"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
