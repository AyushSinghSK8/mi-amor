/**
 * bouquetCatalogManager.ts
 *
 * Foundational bouquet data architecture separating:
 * 1. Official Finalized Designs (bundled application-owned source of truth in src/data/bouquetCompositions.json).
 * 2. Personal Customisations (recipient's device-local overrides in mi_amor_personal_overrides_v1).
 *
 * Guarantees:
 * - Bundled official catalog (src/data/bouquetCompositions.json) remains pristine.
 * - Personal customizations live in isolated storage key: `mi_amor_personal_overrides_v1`.
 * - Personal changes never overwrite or corrupt official designs.
 * - Individual Reset deletes only the target bouquet's personal override.
 * - Reset All deletes all personal overrides, restoring all official designs.
 * - Rigorous import validation engine for the 10-bouquet catalog authoring step.
 * - Clear separation between browser preview import and project-file disk persistence.
 * - Non-destructive, idempotent legacy migration with separate raw backups for both catalog and editor keys.
 * - Preserves editor drafts in a dedicated store without contaminating personal overrides.
 */

import defaultCatalogJson from "@/data/bouquetCompositions.json";
import {
  ALL_COMPOSITION_IDS,
  BOUQUET_COMPOSITIONS,
  BouquetCompositionConfig,
  BouquetCompositionId,
  deserializeComposition,
  SerializedBouquetCatalog,
  SerializedCompositionConfig,
  verifyCompositionClearance,
} from "@/components/garden/flowers/bouquetCompositions";
import { FlowerType } from "@/components/garden/flowers/types";

// ── Storage Keys ─────────────────────────────────────────────────────────────

export const PERSONAL_OVERRIDES_STORAGE_KEY = "mi_amor_personal_overrides_v1";
export const OFFICIAL_CATALOG_STORAGE_KEY = "mi_amor_official_catalog_v2";
export const OFFICIAL_CATALOG_IMPORT_BACKUP_KEY = "mi_amor_official_catalog_import_backup_v1";

export const LEGACY_CATALOG_STORAGE_KEY = "mi_amor_bouquet_catalog_v1";
export const LEGACY_CATALOG_BACKUP_KEY = "mi_amor_bouquet_editor_catalog_v1";
export const LEGACY_DIRTY_STORAGE_KEY = "mi_amor_bouquet_catalog_dirty_v1";

// Raw backups for 100% legacy recoverability
export const LEGACY_CATALOG_RAW_BACKUP_KEY = "mi_amor_legacy_catalog_backup_v1";
export const LEGACY_EDITOR_RAW_BACKUP_KEY = "mi_amor_legacy_editor_backup_v1";
export const LEGACY_DIRTY_RAW_BACKUP_KEY = "mi_amor_legacy_dirty_backup_v1";

// Dedicated store for legacy editor drafts (completely isolated from personal overrides)
export const LEGACY_EDITOR_PRESERVED_KEY = "mi_amor_legacy_editor_preserved_v1";

// Dedicated store for ambiguous legacy catalog drafts (completely isolated from personal overrides)
export const LEGACY_AMBIGUOUS_DRAFT_KEY = "mi_amor_legacy_ambiguous_draft_v1";

// Migration idempotence and status tracking
export const MIGRATION_STATUS_KEY = "mi_amor_migration_status_v2";

// ── Types ───────────────────────────────────────────────────────────────────

export interface PersonalOverridesStore {
  version: "1.0.0";
  lastModified: string;
  overrides: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>>;
}

export interface CatalogValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  catalog?: SerializedBouquetCatalog;
}

export interface MigrationResult {
  migrated: boolean;
  alreadyMigrated?: boolean;
  overridesExtracted: number;
  ambiguousDraftsPreserved?: number;
  editorDraftsPreserved: boolean;
  error?: string;
}

// ── Canonical Constants ──────────────────────────────────────────────────────

const CANONICAL_SPECIES: FlowerType[] = ["rose", "tulip", "daisy", "lily"];
const CANONICAL_ROLES = ["focal", "crown", "mid_right", "mid_left", "accent", "rear_depth"];

// ── Official Catalogue Access ────────────────────────────────────────────────

/**
 * Returns the bundled official catalog from application assets.
 * This is the ultimate immutable baseline for the application.
 */
export function getBundledOfficialCatalog(): SerializedBouquetCatalog {
  return defaultCatalogJson as unknown as SerializedBouquetCatalog;
}

/**
 * Retrieves the official catalog for runtime usage.
 * In browser environments, checks the cached official key first,
 * falling back to the bundled project JSON.
 */
export function getOfficialCatalog(): SerializedBouquetCatalog {
  if (typeof window === "undefined") {
    return getBundledOfficialCatalog();
  }

  try {
    const raw = localStorage.getItem(OFFICIAL_CATALOG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SerializedBouquetCatalog;
      if (parsed?.compositions && Object.keys(parsed.compositions).length > 0) {
        return parsed;
      }
    }
  } catch {
    // Ignore parse error and fall back to bundled asset
  }

  return getBundledOfficialCatalog();
}

/**
 * Sets the cached official catalog in localStorage (Admin preview).
 */
export function setCachedOfficialCatalog(catalog: SerializedBouquetCatalog): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(OFFICIAL_CATALOG_STORAGE_KEY, JSON.stringify(catalog));
  } catch (err) {
    console.warn("bouquetCatalogManager: Failed to cache official catalog:", err);
  }
}

// ── Personal Overrides Management ────────────────────────────────────────────

/**
 * Retrieves the recipient's personal overrides from localStorage.
 */
export function getPersonalOverrides(): PersonalOverridesStore {
  const emptyStore: PersonalOverridesStore = {
    version: "1.0.0",
    lastModified: new Date().toISOString(),
    overrides: {},
  };

  if (typeof window === "undefined") {
    return emptyStore;
  }

  try {
    const raw = localStorage.getItem(PERSONAL_OVERRIDES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersonalOverridesStore;
      if (parsed && typeof parsed.overrides === "object") {
        return parsed;
      }
    }
  } catch {
    // Return empty store on corrupted JSON
  }

  return emptyStore;
}

/**
 * Persists the personal overrides store to localStorage.
 */
function savePersonalOverrides(store: PersonalOverridesStore): void {
  if (typeof window === "undefined") return;
  try {
    store.lastModified = new Date().toISOString();
    localStorage.setItem(PERSONAL_OVERRIDES_STORAGE_KEY, JSON.stringify(store));
  } catch (err) {
    console.warn("bouquetCatalogManager: Failed to save personal overrides:", err);
  }
}

/**
 * Checks whether a specific bouquet composition has an active personal override.
 */
export function hasPersonalOverride(id: BouquetCompositionId): boolean {
  const store = getPersonalOverrides();
  return Boolean(store.overrides[id]);
}

/**
 * Saves a personal customization for a specific bouquet without touching the official catalog.
 */
export function setPersonalOverride(
  id: BouquetCompositionId,
  config: SerializedCompositionConfig,
): void {
  const store = getPersonalOverrides();
  store.overrides[id] = {
    ...config,
    id, // Ensure ID invariants
  };
  savePersonalOverrides(store);
}

/**
 * Resets a single bouquet's personal customization, immediately restoring the official design.
 * Returns true if an override was removed, false if no override existed.
 */
export function resetPersonalOverride(id: BouquetCompositionId): boolean {
  const store = getPersonalOverrides();
  if (store.overrides[id]) {
    delete store.overrides[id];
    savePersonalOverrides(store);
    return true;
  }
  return false;
}

/**
 * Resets ALL personal customizations across all bouquets, restoring the official catalog defaults.
 */
export function resetAllPersonalOverrides(): void {
  const store: PersonalOverridesStore = {
    version: "1.0.0",
    lastModified: new Date().toISOString(),
    overrides: {},
  };
  savePersonalOverrides(store);
}

// ── Composition Resolvers (Official + Personal Merge) ────────────────────────

export type BouquetResolutionMode = "personal" | "admin" | "official_only";

/**
 * Resolves a single bouquet composition for display:
 * - "personal" mode: uses recipient's personal override if one exists, otherwise official design.
 * - "admin" mode: returns pure official design for editing without personal customization contamination.
 * - "official_only": guarantees pure official design.
 */
export function resolveBouquetComposition(
  id: BouquetCompositionId,
  mode: BouquetResolutionMode = "personal",
): BouquetCompositionConfig {
  const officialCatalog = getOfficialCatalog();
  const officialCompSerialized = officialCatalog.compositions[id];
  const templateFallback = BOUQUET_COMPOSITIONS[id] || BOUQUET_COMPOSITIONS.rose_rose;

  const baseOfficialConfig = officialCompSerialized
    ? deserializeComposition(officialCompSerialized, templateFallback)
    : templateFallback;

  if (mode === "official_only" || mode === "admin") {
    return baseOfficialConfig;
  }

  // Personal mode: check for user override on this device
  const personalStore = getPersonalOverrides();
  const overrideSerialized = personalStore.overrides[id];

  if (overrideSerialized) {
    return deserializeComposition(overrideSerialized, baseOfficialConfig);
  }

  return baseOfficialConfig;
}

/**
 * Resolves the full 10-arrangement catalog for display:
 * In personal mode, any bouquet with a personal override replaces the official design.
 */
export function resolveActiveCatalog(
  mode: BouquetResolutionMode = "personal",
): Record<BouquetCompositionId, BouquetCompositionConfig> {
  const result = {} as Record<BouquetCompositionId, BouquetCompositionConfig>;
  for (const id of ALL_COMPOSITION_IDS) {
    result[id] = resolveBouquetComposition(id, mode);
  }
  return result;
}

// ── Schema Validation ────────────────────────────────────────────────────────

/**
 * Strictly validates an individual composition config to ensure structural integrity.
 */
export function isValidCompositionConfig(comp: unknown): comp is SerializedCompositionConfig {
  if (!comp || typeof comp !== "object") return false;
  const c = comp as Record<string, unknown>;

  if (!ALL_COMPOSITION_IDS.includes(c.id as BouquetCompositionId)) return false;
  if (!CANONICAL_SPECIES.includes(c.primarySpecies as FlowerType)) return false;
  if (!CANONICAL_SPECIES.includes(c.secondarySpecies as FlowerType)) return false;
  if (typeof c.title !== "string" || c.title.trim().length === 0) return false;
  if (!Array.isArray(c.slots) || c.slots.length !== 6) return false;

  const usedIndices = new Set<number>();
  for (const slot of c.slots) {
    if (!slot || typeof slot !== "object") return false;
    const s = slot as Record<string, unknown>;

    if (typeof s.index !== "number" || s.index < 0 || s.index > 5 || usedIndices.has(s.index)) {
      return false;
    }
    usedIndices.add(s.index);

    if (!CANONICAL_ROLES.includes(s.role as string)) return false;
    if (!CANONICAL_SPECIES.includes(s.species as FlowerType)) return false;

    const pos = s.position as Record<string, unknown>;
    if (!pos || typeof pos.x !== "number" || typeof pos.y !== "number" || typeof pos.z !== "number") {
      return false;
    }

    const rot = s.rotation as Record<string, unknown>;
    if (!rot || typeof rot.x !== "number" || typeof rot.y !== "number" || typeof rot.z !== "number") {
      return false;
    }

    if (typeof s.relativeScale !== "number" || s.relativeScale <= 0) {
      return false;
    }
  }

  return true;
}

/**
 * Validates an imported bouquet catalog payload against strict schema requirements.
 * Ensures the payload has:
 * 1. Valid version & compositions dictionary
 * 2. Stable canonical IDs
 * 3. Exact 6 slots per arrangement with botanical species & numeric coordinates
 * 4. Physical clearance verification (warns on extreme intersections)
 */
export function validateBouquetCatalog(data: unknown): CatalogValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!data || typeof data !== "object") {
    return { isValid: false, errors: ["Payload must be a non-null JSON object."], warnings };
  }

  const raw = data as Record<string, unknown>;

  if (typeof raw.version !== "string") {
    errors.push("Missing or invalid 'version' field (expected string).");
  }

  if (!raw.compositions || typeof raw.compositions !== "object") {
    return {
      isValid: false,
      errors: [...errors, "Missing or invalid 'compositions' dictionary."],
      warnings,
    };
  }

  const rawComps = raw.compositions as Record<string, unknown>;
  const compKeys = Object.keys(rawComps);

  if (compKeys.length === 0) {
    errors.push("Catalogue contains zero compositions.");
  }

  const validatedComps = {} as Record<BouquetCompositionId, SerializedCompositionConfig>;

  for (const key of compKeys) {
    if (!ALL_COMPOSITION_IDS.includes(key as BouquetCompositionId)) {
      warnings.push(`Unrecognized composition ID '${key}'; skipped.`);
      continue;
    }

    const id = key as BouquetCompositionId;
    const c = rawComps[key];

    if (!isValidCompositionConfig(c)) {
      errors.push(`Composition '${id}' failed structural schema validation.`);
      continue;
    }

    validatedComps[id] = c;

    // Test clearance
    try {
      const runtimeConfig = deserializeComposition(c);
      const clearance = verifyCompositionClearance(runtimeConfig);
      if (!clearance.isCollisionFree) {
        warnings.push(
          `Composition '${id}' has tight clearance (${clearance.minClearance.toFixed(1)}mm) between bloom ${clearance.worstPair.i} and ${clearance.worstPair.j}.`,
        );
      }
    } catch {
      // Non-fatal clearance evaluation failure
    }
  }

  const isValid = errors.length === 0 && Object.keys(validatedComps).length > 0;

  return {
    isValid,
    errors,
    warnings,
    catalog: isValid
      ? {
        version: typeof raw.version === "string" ? raw.version : "2.0.0",
        lastModified: new Date().toISOString(),
        compositions: validatedComps,
      }
      : undefined,
  };
}

// ── Official Catalogue Import & Persistence ──────────────────────────────────

/**
 * Imports a validated catalogue into browser localStorage for immediate preview.
 * NOTE: This creates a browser-storage backup for temporary session rollback.
 * It does NOT modify src/data/bouquetCompositions.json on disk.
 * To save to the project file, call saveOfficialCatalogToProject().
 */
export function importOfficialCatalog(catalog: SerializedBouquetCatalog): {
  success: boolean;
  error?: string;
  backupCreated: boolean;
} {
  if (typeof window === "undefined") {
    return { success: false, error: "Imports must run in browser context.", backupCreated: false };
  }

  try {
    const currentCatalog = getOfficialCatalog();
    // 1. Create immediate browser-storage pre-import snapshot
    localStorage.setItem(OFFICIAL_CATALOG_IMPORT_BACKUP_KEY, JSON.stringify(currentCatalog));

    // 2. Apply new official catalog to browser storage cache
    setCachedOfficialCatalog(catalog);

    return { success: true, backupCreated: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to import catalog",
      backupCreated: false,
    };
  }
}

/**
 * Rolls back the last imported official catalog in browser storage to the pre-import snapshot.
 * NOTE: This restores browser localStorage only. Disk file rollbacks are handled via Git or on-disk backup.
 */
export function rollbackOfficialCatalogImport(): boolean {
  if (typeof window === "undefined") return false;

  try {
    const backupRaw = localStorage.getItem(OFFICIAL_CATALOG_IMPORT_BACKUP_KEY);
    if (!backupRaw) return false;

    const backup = JSON.parse(backupRaw) as SerializedBouquetCatalog;
    if (backup?.compositions) {
      setCachedOfficialCatalog(backup);
      localStorage.removeItem(OFFICIAL_CATALOG_IMPORT_BACKUP_KEY);
      return true;
    }
  } catch {
    // Ignore rollback failure
  }

  return false;
}

/**
 * Saves the validated official catalogue to the local project file (src/data/bouquetCompositions.json)
 * via POST /api/bouquet-compositions.
 * In development, writes to disk and creates on-disk backup.
 */
export async function saveOfficialCatalogToProject(
  catalog: SerializedBouquetCatalog,
): Promise<{ success: boolean; savedToDisk: boolean; message: string }> {
  try {
    const res = await fetch("/api/bouquet-compositions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(catalog),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      return {
        success: false,
        savedToDisk: false,
        message: data.error || "Failed to save catalogue to project.",
      };
    }

    // Refresh browser cached official catalog
    setCachedOfficialCatalog(catalog);

    return {
      success: true,
      savedToDisk: Boolean(data.savedToDisk),
      message: data.message || "Catalog saved successfully.",
    };
  } catch (err) {
    return {
      success: false,
      savedToDisk: false,
      message: err instanceof Error ? err.message : "Network error while saving catalogue.",
    };
  }
}

// ── Safe Legacy Storage Migration ────────────────────────────────────────────

/**
 * Migrates existing legacy storage into the new separated architecture:
 * 1. Strictly backs up the complete raw contents of BOTH legacy keys separately:
 *    - `mi_amor_bouquet_catalog_v1` -> `mi_amor_legacy_catalog_backup_v1`
 *    - `mi_amor_bouquet_editor_catalog_v1` -> `mi_amor_legacy_editor_backup_v1`
 *    - `mi_amor_bouquet_catalog_dirty_v1` -> `mi_amor_legacy_dirty_backup_v1`
 * 2. Preserves legacy editor drafts into `mi_amor_legacy_editor_preserved_v1` without
 *    ever contaminating the recipient's personal overrides.
 * 3. Never assumes every difference from bundled is an override; validates every composition strictly.
 * 4. Idempotent and safe to retry without bricking or data loss.
 * 5. Does NOT delete legacy keys during this phase to preserve complete recoverability.
 */
export function migrateLegacyStorageIfNeeded(options?: { force?: boolean }): MigrationResult {
  if (typeof window === "undefined") {
    return { migrated: false, overridesExtracted: 0, editorDraftsPreserved: false };
  }

  try {
    // Check if migration has already been executed successfully
    if (!options?.force) {
      const statusRaw = localStorage.getItem(MIGRATION_STATUS_KEY);
      if (statusRaw) {
        try {
          const status = JSON.parse(statusRaw);
          if (status?.status === "completed") {
            return {
              migrated: false,
              alreadyMigrated: true,
              overridesExtracted: status.overridesCount || 0,
              ambiguousDraftsPreserved: status.ambiguousDraftsCount || 0,
              editorDraftsPreserved: Boolean(status.editorDraftsPreserved),
            };
          }
        } catch {
          // If status record was corrupt, allow retry
        }
      }
    }

    // 1. Raw Backup of ALL existing legacy keys independently
    const rawCatalog = localStorage.getItem(LEGACY_CATALOG_STORAGE_KEY);
    const rawEditor = localStorage.getItem(LEGACY_CATALOG_BACKUP_KEY);
    const rawDirty = localStorage.getItem(LEGACY_DIRTY_STORAGE_KEY);

    if (rawCatalog) {
      localStorage.setItem(LEGACY_CATALOG_RAW_BACKUP_KEY, rawCatalog);
    }
    if (rawEditor) {
      localStorage.setItem(LEGACY_EDITOR_RAW_BACKUP_KEY, rawEditor);
    }
    if (rawDirty) {
      localStorage.setItem(LEGACY_DIRTY_RAW_BACKUP_KEY, rawDirty);
    }

    // If no legacy data exists at all, mark as clean initialization
    if (!rawCatalog && !rawEditor) {
      if (!localStorage.getItem(PERSONAL_OVERRIDES_STORAGE_KEY)) {
        resetAllPersonalOverrides();
      }
      localStorage.setItem(
        MIGRATION_STATUS_KEY,
        JSON.stringify({
          status: "completed",
          timestamp: new Date().toISOString(),
          overridesCount: 0,
          ambiguousDraftsCount: 0,
          editorDraftsPreserved: false,
          cleanInstall: true,
        }),
      );
      return { migrated: true, overridesExtracted: 0, ambiguousDraftsPreserved: 0, editorDraftsPreserved: false };
    }

    // 2. Preserve editor drafts in dedicated store (NEVER merge into personal overrides)
    let editorDraftsPreserved = false;
    if (rawEditor) {
      try {
        const parsedEditor = JSON.parse(rawEditor);
        if (parsedEditor?.compositions && typeof parsedEditor.compositions === "object") {
          localStorage.setItem(LEGACY_EDITOR_PRESERVED_KEY, rawEditor);
          editorDraftsPreserved = true;
        }
      } catch {
        // Corrupt editor draft preserved raw in LEGACY_EDITOR_RAW_BACKUP_KEY
      }
    }

    // 3. Preserve ambiguous legacy catalog differences in dedicated store (NEVER classify as personal overrides)
    const ambiguousDrafts: Partial<Record<BouquetCompositionId, SerializedCompositionConfig>> = {};
    let ambiguousCount = 0;

    if (rawCatalog) {
      try {
        const legacyCatalog = JSON.parse(rawCatalog) as SerializedBouquetCatalog;
        if (legacyCatalog?.compositions && typeof legacyCatalog.compositions === "object") {
          const officialBaseline = getBundledOfficialCatalog();

          for (const key of Object.keys(legacyCatalog.compositions)) {
            const id = key as BouquetCompositionId;
            const legacyComp = legacyCatalog.compositions[id];
            const officialComp = officialBaseline.compositions?.[id];

            // Strict structural validation before any record can be preserved
            if (isValidCompositionConfig(legacyComp)) {
              // Ambiguous differences are preserved in LEGACY_AMBIGUOUS_DRAFT_KEY, leaving personal overrides clean
              const isModified =
                !officialComp ||
                legacyComp.primarySpecies !== officialComp.primarySpecies ||
                legacyComp.secondarySpecies !== officialComp.secondarySpecies ||
                JSON.stringify(legacyComp.slots) !== JSON.stringify(officialComp.slots);

              if (isModified) {
                ambiguousDrafts[id] = legacyComp;
                ambiguousCount++;
              }
            }
          }
        }
      } catch {
        // Corrupt legacy catalog; raw string is safely preserved in LEGACY_CATALOG_RAW_BACKUP_KEY
      }
    }

    if (ambiguousCount > 0) {
      localStorage.setItem(
        LEGACY_AMBIGUOUS_DRAFT_KEY,
        JSON.stringify({
          version: "1.0.0",
          preservedAt: new Date().toISOString(),
          sourceKey: LEGACY_CATALOG_STORAGE_KEY,
          count: ambiguousCount,
          compositions: ambiguousDrafts,
        }),
      );
    }

    // 4. Ensure personal overrides store exists cleanly without ambiguous legacy contamination
    if (!localStorage.getItem(PERSONAL_OVERRIDES_STORAGE_KEY)) {
      const cleanPersonalStore: PersonalOverridesStore = {
        version: "1.0.0",
        lastModified: new Date().toISOString(),
        overrides: {},
      };
      localStorage.setItem(PERSONAL_OVERRIDES_STORAGE_KEY, JSON.stringify(cleanPersonalStore));
    }

    // 5. Record successful migration status for idempotence
    localStorage.setItem(
      MIGRATION_STATUS_KEY,
      JSON.stringify({
        status: "completed",
        timestamp: new Date().toISOString(),
        overridesCount: 0,
        ambiguousDraftsCount: ambiguousCount,
        editorDraftsPreserved,
      }),
    );

    // Note: Legacy keys are deliberately NOT deleted here to preserve complete recoverability.
    return {
      migrated: true,
      overridesExtracted: 0,
      ambiguousDraftsPreserved: ambiguousCount,
      editorDraftsPreserved,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Migration failed";
    console.warn("bouquetCatalogManager: Legacy migration warning:", errorMsg);

    // Record failure in status so retry is possible
    try {
      localStorage.setItem(
        MIGRATION_STATUS_KEY,
        JSON.stringify({
          status: "failed",
          timestamp: new Date().toISOString(),
          error: errorMsg,
        }),
      );
    } catch {
      // Ignore storage errors in failure handler
    }

    return { migrated: false, overridesExtracted: 0, editorDraftsPreserved: false, error: errorMsg };
  }
}
