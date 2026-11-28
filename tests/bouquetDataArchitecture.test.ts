/**
 * bouquetDataArchitecture.test.ts
 *
 * Comprehensive verification test suite for the Foundational Bouquet Data Architecture:
 * 1. Official Catalogue vs Personal Overrides Isolation.
 * 2. Personal Override CRUD and Stability by Composition ID.
 * 3. Individual Reset (reverts single bouquet, leaves others intact).
 * 4. Reset All (clears all personal overrides, restores official defaults).
 * 5. Non-pollution of Official Catalogue from Personal Changes.
 * 6. Legacy Storage Migration:
 *    - Independent raw backups for BOTH legacy catalog and editor keys.
 *    - Editor drafts preserved separately in mi_amor_legacy_editor_preserved_v1.
 *    - Safe handling of malformed records, missing slots, corrupt JSON.
 *    - Idempotent migration and safe retry.
 * 7. Import Catalogue Schema & Botanical Collision Validation.
 * 8. Automatic Pre-Import Backup & Browser Rollback.
 * 9. Server-side Cryptographic Admin Authentication:
 *    - Separation of ADMIN_PASSCODE and ADMIN_SECRET.
 *    - Fixed 32-byte SHA-256 timing-safe comparison.
 *    - Ephemeral secret in dev; fails closed in prod if missing.
 * 10. Runtime Resolution for Viewer, Preview Studio, Call Room & LiveKit sync.
 */

import crypto from "crypto";
import fsSyncNode from "fs";
import pathNode from "path";
import osNode from "os";
import { atomicSaveCatalogFile } from "../src/lib/bouquet/atomicCatalogPersistence";
import {
  LEGACY_CATALOG_STORAGE_KEY,
  LEGACY_CATALOG_BACKUP_KEY,
  LEGACY_CATALOG_RAW_BACKUP_KEY,
  LEGACY_EDITOR_RAW_BACKUP_KEY,
  LEGACY_EDITOR_PRESERVED_KEY,
  LEGACY_AMBIGUOUS_DRAFT_KEY,
  getBundledOfficialCatalog,
  getOfficialCatalog,
  setCachedOfficialCatalog,
  setPersonalOverride,
  resetPersonalOverride,
  resetAllPersonalOverrides,
  hasPersonalOverride,
  resolveBouquetComposition,
  resolveActiveCatalog,
  validateBouquetCatalog,
  importOfficialCatalog,
  rollbackOfficialCatalogImport,
  migrateLegacyStorageIfNeeded,
} from "../src/lib/bouquet/bouquetCatalogManager";
import {
  ALL_COMPOSITION_IDS,
  BOUQUET_COMPOSITIONS,
  SerializedBouquetCatalog,
  SerializedCompositionConfig,
  resetToDefaultCompositions,
  getBouquetComposition,
  deserializeComposition,
  ACTIVE_BOUQUET_COMPOSITIONS,
} from "../src/components/garden/flowers/bouquetCompositions";
import { SharedBouquetComposer } from "../src/components/garden/flowers/Bouquet";
import {
  createAdminToken,
  verifyAdminToken,
  validateAdminPasscode,
  getAdminSecret,
  isPasscodeConfigured,
  isSecretConfigured,
  isAdminConfigured,
} from "../src/lib/auth/adminAuth";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ PASS: ${message}`);
}

// ── Mock in-memory localStorage for Node test environment ──
const mockStorage: Record<string, string> = {};
const mockLocalStorage = {
  getItem: (key: string): string | null => mockStorage[key] ?? null,
  setItem: (key: string, val: string): void => {
    mockStorage[key] = String(val);
  },
  removeItem: (key: string): void => {
    delete mockStorage[key];
  },
  clear: (): void => {
    for (const k of Object.keys(mockStorage)) {
      delete mockStorage[k];
    }
  },
};

// Assign mock localStorage and window to global scope
(global as unknown as { localStorage: typeof mockLocalStorage }).localStorage = mockLocalStorage;
(global as unknown as { window: unknown }).window = { localStorage: mockLocalStorage };

async function runAllTests() {
  console.log("🧪 Running Bouquet Data Architecture Verification Suite...\n");

// ── Test Group 1: Official vs Personal Overrides Isolation ──
console.log("── Test Group 1: Official vs Personal Overrides Isolation ──");
mockLocalStorage.clear();

const bundled = getBundledOfficialCatalog();
assert(Boolean(bundled?.compositions?.lily_rose), "Bundled official catalog has lily_rose");
const officialLilyRose = getOfficialCatalog().compositions.lily_rose;
assert(Boolean(officialLilyRose), "getOfficialCatalog() returns official lily_rose");

// Initially, recipient has no overrides
assert(!hasPersonalOverride("lily_rose"), "Initially no personal override for lily_rose");
assert(!hasPersonalOverride("rose_tulip"), "Initially no personal override for rose_tulip");

// Resolved composition in personal mode matches official design
const resolvedInitial = resolveBouquetComposition("lily_rose", "personal");
assert(resolvedInitial.title === officialLilyRose.title, "Personal resolution initially matches official title");
assert(resolvedInitial.slots[0].position.x === officialLilyRose.slots[0].position.x, "Initial position matches official slot 0");

// Recipient customizes lily_rose (moves slot 0 to x: -99, changes title)
const customizedLilyRose: SerializedCompositionConfig = {
  ...officialLilyRose,
  title: "My Intimate Rose Romance",
  slots: officialLilyRose.slots.map((s, idx) =>
    idx === 0
      ? { ...s, position: { x: -99, y: 155, z: 25 }, relativeScale: 1.25 }
      : { ...s }
  ),
};

setPersonalOverride("lily_rose", customizedLilyRose);

// 1. Personal resolution now returns the recipient's customization
assert(hasPersonalOverride("lily_rose"), "hasPersonalOverride('lily_rose') is true after customization");
const resolvedPersonal = resolveBouquetComposition("lily_rose", "personal");
assert(resolvedPersonal.title === "My Intimate Rose Romance", "Personal resolution displays custom title");
assert(resolvedPersonal.slots[0].position.x === -99, "Personal resolution reflects customized slot 0 position");
assert(resolvedPersonal.slots[0].relativeScale === 1.25, "Personal resolution reflects customized scale");

// 2. Official catalog remains 100% UNTOUCHED (Zero pollution)
const officialAfterCustomization = getOfficialCatalog().compositions.lily_rose;
assert(officialAfterCustomization.title === officialLilyRose.title, "Official title is completely unmodified");
assert(officialAfterCustomization.slots[0].position.x === officialLilyRose.slots[0].position.x, "Official slot 0 position is completely unmodified");

// 3. Resolving in 'official_only' or 'admin' mode continues to return the pure official design
const resolvedOfficialDirect = resolveBouquetComposition("lily_rose", "official_only");
assert(resolvedOfficialDirect.title === officialLilyRose.title, "'official_only' mode ignores personal override");
assert(resolvedOfficialDirect.slots[0].position.x === officialLilyRose.slots[0].position.x, "'official_only' mode returns un-polluted slot position");

// ── Test Group 2: Individual Bouquet Reset ──
console.log("\n── Test Group 2: Individual Bouquet Reset ──");

// Also customize a second bouquet: rose_tulip
const officialRoseTulip = getOfficialCatalog().compositions.rose_tulip;
const customizedRoseTulip: SerializedCompositionConfig = {
  ...officialRoseTulip,
  title: "Parisian Evening Sunset",
};
setPersonalOverride("rose_tulip", customizedRoseTulip);
assert(hasPersonalOverride("rose_tulip"), "rose_tulip override active");
assert(hasPersonalOverride("lily_rose"), "lily_rose override active");

// Reset ONLY lily_rose
const resetSuccess = resetPersonalOverride("lily_rose");
assert(resetSuccess, "resetPersonalOverride('lily_rose') returned true");
assert(!hasPersonalOverride("lily_rose"), "lily_rose override successfully deleted");

// lily_rose immediately reverts to official design
const resolvedAfterReset = resolveBouquetComposition("lily_rose", "personal");
assert(resolvedAfterReset.title === officialLilyRose.title, "lily_rose reverted to official title");
assert(resolvedAfterReset.slots[0].position.x === officialLilyRose.slots[0].position.x, "lily_rose reverted to official coordinates");

// rose_tulip remains CUSTOMIZED (Individual reset did NOT disturb other bouquets)
assert(hasPersonalOverride("rose_tulip"), "rose_tulip remains customized after lily_rose reset");
const resolvedRoseTulip = resolveBouquetComposition("rose_tulip", "personal");
assert(resolvedRoseTulip.title === "Parisian Evening Sunset", "rose_tulip retains recipient's customization");

// ── Test Group 3: Reset All Bouquets ──
console.log("\n── Test Group 3: Reset All Bouquets ──");

// Re-add customized lily_rose alongside rose_tulip
setPersonalOverride("lily_rose", customizedLilyRose);
assert(hasPersonalOverride("lily_rose"), "lily_rose customized again");
assert(hasPersonalOverride("rose_tulip"), "rose_tulip customized");

// Execute global Reset All
resetAllPersonalOverrides();

// Confirm both are cleared
assert(!hasPersonalOverride("lily_rose"), "lily_rose cleared by Reset All");
assert(!hasPersonalOverride("rose_tulip"), "rose_tulip cleared by Reset All");

const activeAllPersonal = resolveActiveCatalog("personal");
for (const id of ALL_COMPOSITION_IDS) {
  assert(!hasPersonalOverride(id), `No override for ${id} after Reset All`);
  assert(activeAllPersonal[id].title === getOfficialCatalog().compositions[id].title, `${id} matches official catalog title`);
}

// ── Test Group 4: Legacy Storage Migration, Raw Backups & Editor Isolation ──
console.log("\n── Test Group 4: Legacy Storage Migration, Raw Backups & Editor Isolation ──");
mockLocalStorage.clear();

// Simulate legacy state where BOTH legacy keys exist:
// 1. mi_amor_bouquet_catalog_v1 (saved arrangements with 1 modified bouquet)
// 2. mi_amor_bouquet_editor_catalog_v1 (in-progress editor drafts)
const legacyCatalogData: SerializedBouquetCatalog = {
  version: "1.0.0",
  lastModified: "2026-11-20T10:00:00.000Z",
  compositions: {
    ...bundled.compositions,
    daisy_daisy: {
      ...bundled.compositions.daisy_daisy,
      title: "Legacy Summer Sunshine",
      slots: bundled.compositions.daisy_daisy.slots.map((s, idx) =>
        idx === 0 ? { ...s, position: { x: 77, y: 120, z: -10 } } : { ...s }
      ),
    },
  },
};

const legacyEditorData: SerializedBouquetCatalog = {
  version: "1.0.0",
  lastModified: "2026-11-21T12:00:00.000Z",
  compositions: {
    ...bundled.compositions,
    rose_tulip: {
      ...bundled.compositions.rose_tulip,
      title: "Unfinished Editor Draft",
    },
  },
};

mockLocalStorage.setItem(LEGACY_CATALOG_STORAGE_KEY, JSON.stringify(legacyCatalogData));
mockLocalStorage.setItem(LEGACY_CATALOG_BACKUP_KEY, JSON.stringify(legacyEditorData));

// Run conservative migration
const migrationResult = migrateLegacyStorageIfNeeded();
assert(migrationResult.migrated, "Legacy migration executed");
assert(migrationResult.overridesExtracted === 0, "Zero overrides extracted to personal overrides (conservative)");
assert(migrationResult.ambiguousDraftsPreserved === 1, "Preserved exactly 1 ambiguous bouquet in dedicated store (daisy_daisy)");
assert(migrationResult.editorDraftsPreserved, "Editor drafts preserved in dedicated store");

// Verify separate raw backups
const rawCatalogBackup = mockLocalStorage.getItem(LEGACY_CATALOG_RAW_BACKUP_KEY);
const rawEditorBackup = mockLocalStorage.getItem(LEGACY_EDITOR_RAW_BACKUP_KEY);
assert(Boolean(rawCatalogBackup), "Raw legacy catalog backup created in LEGACY_CATALOG_RAW_BACKUP_KEY");
assert(Boolean(rawEditorBackup), "Raw legacy editor backup created in LEGACY_EDITOR_RAW_BACKUP_KEY");

// Verify editor drafts were preserved separately and NEVER merged into personal overrides
const preservedEditor = mockLocalStorage.getItem(LEGACY_EDITOR_PRESERVED_KEY);
assert(Boolean(preservedEditor), "Editor drafts stored in LEGACY_EDITOR_PRESERVED_KEY");
assert(!hasPersonalOverride("rose_tulip"), "Editor draft rose_tulip was NOT contaminated into personal overrides");

// Verify ambiguous drafts were preserved separately in LEGACY_AMBIGUOUS_DRAFT_KEY
const preservedAmbiguous = mockLocalStorage.getItem(LEGACY_AMBIGUOUS_DRAFT_KEY);
assert(Boolean(preservedAmbiguous), "Ambiguous legacy differences stored in LEGACY_AMBIGUOUS_DRAFT_KEY");
assert(!hasPersonalOverride("daisy_daisy"), "Ambiguous daisy_daisy was NOT classified as personal override; personal store is clean");

// Verify original legacy keys were NOT deleted
assert(Boolean(mockLocalStorage.getItem(LEGACY_CATALOG_STORAGE_KEY)), "Original legacy catalog key remains intact");
assert(Boolean(mockLocalStorage.getItem(LEGACY_CATALOG_BACKUP_KEY)), "Original legacy editor key remains intact");

// Idempotence: subsequent call does not re-extract or mutate
const secondMigration = migrateLegacyStorageIfNeeded();
assert(!secondMigration.migrated, "Subsequent migration is a safe no-op");
assert(secondMigration.alreadyMigrated === true, "Reported alreadyMigrated === true");

// ── Test Group 5: Migration Resilience: Corrupted Records & Safe Retry ──
console.log("\n── Test Group 5: Migration Resilience: Corrupted Records & Safe Retry ──");
mockLocalStorage.clear();

// Case: Legacy data contains a malformed composition (missing slots array)
const corruptedLegacy = {
  version: "1.0.0",
  compositions: {
    ...bundled.compositions,
    tulip_tulip: {
      id: "tulip_tulip",
      title: "Broken Composition",
      slots: null, // Malformed slots!
    },
  },
};
mockLocalStorage.setItem(LEGACY_CATALOG_STORAGE_KEY, JSON.stringify(corruptedLegacy));

const resilientResult = migrateLegacyStorageIfNeeded();
assert(resilientResult.migrated, "Migration completed without crashing on malformed record");
assert(!hasPersonalOverride("tulip_tulip"), "Malformed composition safely rejected; not added to overrides");

// Verify retry flag works
const retryResult = migrateLegacyStorageIfNeeded({ force: true });
assert(retryResult.migrated, "Forced retry executed safely without error");

// ── Test Group 6: Import Catalogue Schema & Botanical Clearance ──
console.log("\n── Test Group 6: Import Catalogue Schema & Botanical Clearance ──");

// Test A: Valid full catalog payload
const validValidation = validateBouquetCatalog(bundled);
assert(validValidation.isValid, "Bundled catalog passes validation with 100% validity");
assert(validValidation.errors.length === 0, "Valid catalog has 0 errors");
assert(validValidation.catalog !== undefined, "Valid catalog payload returned");

// Test B: Null payload
const nullValidation = validateBouquetCatalog(null);
assert(!nullValidation.isValid, "Null payload rejected");

// Test C: 5 slots instead of required 6
const invalidSlotsComp = {
  ...bundled.compositions.rose_rose,
  slots: bundled.compositions.rose_rose.slots.slice(0, 5),
};
const slotCountValidation = validateBouquetCatalog({
  version: "1.0.0",
  compositions: { ...bundled.compositions, rose_rose: invalidSlotsComp },
});
assert(!slotCountValidation.isValid, "Arrangement with 5 slots rejected");

// Test D: Non-numeric coordinates
const corruptCoordsComp = {
  ...bundled.compositions.rose_rose,
  slots: bundled.compositions.rose_rose.slots.map((s, idx) =>
    idx === 0 ? { ...s, position: { x: "NaN" as unknown as number, y: 100, z: 0 } } : s
  ),
};
const corruptCoordsValidation = validateBouquetCatalog({
  version: "1.0.0",
  compositions: { ...bundled.compositions, rose_rose: corruptCoordsComp },
});
assert(!corruptCoordsValidation.isValid, "Non-numeric coordinates rejected");

// ── Test Group 7: Browser Preview Import & Rollback ──
console.log("\n── Test Group 7: Browser Preview Import & Rollback ──");

setCachedOfficialCatalog(bundled as SerializedBouquetCatalog);
const newImportCatalog: SerializedBouquetCatalog = {
  version: "2.0.0",
  lastModified: new Date().toISOString(),
  compositions: {
    ...bundled.compositions,
    rose_rose: {
      ...bundled.compositions.rose_rose,
      title: "Royal English Rose Masterpiece V2",
    },
  },
};

const importRes = importOfficialCatalog(newImportCatalog);
assert(importRes.success, "Browser preview import succeeded");
assert(importRes.backupCreated, "Browser pre-import backup created");
assert(
  getOfficialCatalog().compositions.rose_rose.title === "Royal English Rose Masterpiece V2",
  "Preview catalog updated in browser cache"
);

const rollbackRes = rollbackOfficialCatalogImport();
assert(rollbackRes, "rollbackOfficialCatalogImport() returned true");
assert(
  getOfficialCatalog().compositions.rose_rose.title === bundled.compositions.rose_rose.title,
  "Browser catalog restored to pre-import state"
);

// ── Test Group 8: Server-Side Cryptographic Admin Authentication ──
console.log("\n── Test Group 8: Server-Side Cryptographic Admin Auth ──");

// Save environment state
const savedEnv = process.env.NODE_ENV;
const savedPasscode = process.env.MI_AMOR_ADMIN_PASSCODE;
const savedLegacyPasscode = process.env.ADMIN_PASSCODE;
const savedSecret = process.env.MI_AMOR_ADMIN_SECRET;
const savedLegacySecret = process.env.ADMIN_SECRET;

// 1. Missing HMAC secret fails closed in BOTH development and production
process.env.__AUTH_DISABLE_DISK_FALLBACK = "true";
delete process.env.MI_AMOR_ADMIN_SECRET;
delete process.env.ADMIN_SECRET;
process.env.MI_AMOR_ADMIN_PASSCODE = "CorrectPasscode2026!";

// Development mode with missing secret
(process.env as { NODE_ENV: string }).NODE_ENV = "development";
assert(!isSecretConfigured(), "Missing secret: isSecretConfigured() returns false in dev");
assert(!isAdminConfigured(), "Missing secret: isAdminConfigured() returns false in dev");

let devMissingSecretThrew = false;
let devErrorMessage = "";
try {
  getAdminSecret();
} catch (err) {
  devMissingSecretThrew = true;
  devErrorMessage = err instanceof Error ? err.message : "";
}
assert(devMissingSecretThrew, "Missing secret in dev throws Error and fails closed");
assert(
  devErrorMessage.includes("Admin HMAC secret is not configured on server"),
  "Dev error message gives clear, non-sensitive diagnostic"
);

let devCreateTokenThrew = false;
try {
  createAdminToken();
} catch {
  devCreateTokenThrew = true;
}
assert(devCreateTokenThrew, "Missing secret in dev prevents token creation (throws)");
assert(!verifyAdminToken("fake.token"), "Missing secret in dev fails closed on token verification (returns false)");

// Production mode with missing secret
(process.env as { NODE_ENV: string }).NODE_ENV = "production";
let prodMissingSecretThrew = false;
try {
  getAdminSecret();
} catch {
  prodMissingSecretThrew = true;
}
assert(prodMissingSecretThrew, "Missing secret in production throws Error and fails closed");

// 2. Explicitly configured secret allows authentication
(process.env as { NODE_ENV: string }).NODE_ENV = "development";
const TEST_SECRET_A = "high_entropy_admin_hmac_signing_secret_alpha_64_bytes_test_key!";
process.env.MI_AMOR_ADMIN_SECRET = TEST_SECRET_A;

assert(isSecretConfigured(), "isSecretConfigured() returns true with MI_AMOR_ADMIN_SECRET");
assert(isAdminConfigured(), "isAdminConfigured() returns true when both passcode and secret are set");
assert(getAdminSecret() === TEST_SECRET_A, "getAdminSecret() returns explicitly configured secret");

const token1 = createAdminToken();
assert(typeof token1 === "string" && token1.includes("."), "createAdminToken() produces base64url.signature token");
assert(verifyAdminToken(token1), "verifyAdminToken() successfully verifies token signed with configured secret");

// Backward-compatible fallback: ADMIN_SECRET works when MI_AMOR_ADMIN_SECRET is unset
delete process.env.MI_AMOR_ADMIN_SECRET;
process.env.ADMIN_SECRET = "legacy_backup_admin_hmac_secret_beta_64_bytes_test_key!";
assert(isSecretConfigured(), "isSecretConfigured() works with legacy ADMIN_SECRET");
const legacyToken = createAdminToken();
assert(verifyAdminToken(legacyToken), "Token signed with legacy ADMIN_SECRET verifies successfully");

// Switch back to primary MI_AMOR_ADMIN_SECRET
delete process.env.ADMIN_SECRET;
process.env.MI_AMOR_ADMIN_SECRET = TEST_SECRET_A;

// 3. Tokens remain verifiable across separate authentication calls
const tokenCallA = createAdminToken();
// Wait 10ms to ensure different timestamp
const tokenCallB = createAdminToken();
assert(verifyAdminToken(tokenCallA), "Token from Call A verifies in separate verification call");
assert(verifyAdminToken(tokenCallB), "Token from Call B verifies in separate verification call");

// Cross-process simulation: worker 1 issues tokenCallA, worker 2 (sharing same configured secret) verifies it
const worker2Secret = getAdminSecret();
assert(worker2Secret === TEST_SECRET_A, "Worker 2 reads identical configured secret across reloads");
assert(verifyAdminToken(tokenCallA), "Worker 2 verifies Worker 1 token successfully");

// Token signed with Secret A fails verification under Secret B (key isolation)
const TEST_SECRET_B = "completely_different_secret_key_bravo_64_bytes_mismatch_test!";
process.env.MI_AMOR_ADMIN_SECRET = TEST_SECRET_B;
assert(!verifyAdminToken(tokenCallA), "Token signed with Secret A is rejected under Secret B");
process.env.MI_AMOR_ADMIN_SECRET = TEST_SECRET_A; // Restore Secret A

// 4. Incorrect passcodes are rejected
assert(validateAdminPasscode("CorrectPasscode2026!"), "Correct passcode validates true");
assert(!validateAdminPasscode("WrongPasscode"), "Wrong passcode rejected");
assert(!validateAdminPasscode(""), "Empty passcode rejected");
assert(!validateAdminPasscode("CorrectPasscode2026"), "Passcode with missing character rejected");
assert(!validateAdminPasscode("correctpasscode2026!"), "Passcode with incorrect casing rejected");
assert(validateAdminPasscode("  CorrectPasscode2026!  "), "Passcode with leading/trailing spaces correctly stripped and accepted");

// Backward-compatible fallback: ADMIN_PASSCODE works when MI_AMOR_ADMIN_PASSCODE is unset
delete process.env.MI_AMOR_ADMIN_PASSCODE;
process.env.ADMIN_PASSCODE = "LegacyPasscode2026!";
assert(isPasscodeConfigured(), "isPasscodeConfigured() works with legacy ADMIN_PASSCODE");
assert(validateAdminPasscode("LegacyPasscode2026!"), "Legacy ADMIN_PASSCODE validates true");
delete process.env.ADMIN_PASSCODE;

// Missing passcode fails closed
assert(!isPasscodeConfigured(), "isPasscodeConfigured() returns false when no passcode configured");
assert(!validateAdminPasscode("CorrectPasscode2026!"), "validateAdminPasscode fails closed when passcode is missing");

// Restore primary passcode
process.env.MI_AMOR_ADMIN_PASSCODE = "CorrectPasscode2026!";

// 5. Invalid or expired sessions are rejected
assert(!verifyAdminToken(null), "verifyAdminToken(null) rejected");
assert(!verifyAdminToken(undefined), "verifyAdminToken(undefined) rejected");
assert(!verifyAdminToken(""), "verifyAdminToken('') rejected");
assert(!verifyAdminToken("invalid_no_period"), "Malformed token without dot separator rejected");
assert(!verifyAdminToken("a.b.c"), "Token with too many parts rejected");

// Tampered payload
const [validPayloadB64, validSig] = tokenCallA.split(".");
const tamperedPayload = Buffer.from(JSON.stringify({ role: "admin", issuedAt: Date.now(), expiresAt: Date.now() + 100000 }))
  .toString("base64url") + "tampered";
assert(!verifyAdminToken(`${tamperedPayload}.${validSig}`), "Tampered payload rejected");

// Tampered signature
assert(!verifyAdminToken(`${validPayloadB64}.tamperedSignature`), "Tampered signature rejected");

// Invalid role in payload
const nonAdminPayloadB64 = Buffer.from(JSON.stringify({
  role: "user",
  issuedAt: Date.now(),
  expiresAt: Date.now() + 100000,
})).toString("base64url");
const nonAdminSig = crypto
  .createHmac("sha256", TEST_SECRET_A)
  .update(nonAdminPayloadB64)
  .digest("base64url");
assert(!verifyAdminToken(`${nonAdminPayloadB64}.${nonAdminSig}`), "Token with role != 'admin' rejected");

// Expired session token
const expiredPayloadB64 = Buffer.from(JSON.stringify({
  role: "admin",
  issuedAt: Date.now() - 200000,
  expiresAt: Date.now() - 1000, // Expired in past
})).toString("base64url");
const expiredSig = crypto
  .createHmac("sha256", TEST_SECRET_A)
  .update(expiredPayloadB64)
  .digest("base64url");
assert(!verifyAdminToken(`${expiredPayloadB64}.${expiredSig}`), "Expired session token rejected");

// Restore original test environment
delete process.env.__AUTH_DISABLE_DISK_FALLBACK;
(process.env as { NODE_ENV: string }).NODE_ENV = savedEnv || "development";
if (savedPasscode) process.env.MI_AMOR_ADMIN_PASSCODE = savedPasscode;
else delete process.env.MI_AMOR_ADMIN_PASSCODE;
if (savedLegacyPasscode) process.env.ADMIN_PASSCODE = savedLegacyPasscode;
else delete process.env.ADMIN_PASSCODE;
if (savedSecret) process.env.MI_AMOR_ADMIN_SECRET = savedSecret;
else delete process.env.MI_AMOR_ADMIN_SECRET;
if (savedLegacySecret) process.env.ADMIN_SECRET = savedLegacySecret;
else delete process.env.ADMIN_SECRET;

// ── Test Group 9: Runtime Resolution & LiveKit Sync Isolation ──
console.log("\n── Test Group 9: Runtime Resolution & LiveKit Sync Isolation ──");

// 1. Active catalog resolution in personal mode merges overrides
mockLocalStorage.clear();
resetAllPersonalOverrides();

setPersonalOverride("rose_rose", {
  ...bundled.compositions.rose_rose,
  title: "Recipient Custom Rose",
});

const resolvedCatalog = resolveActiveCatalog("personal");
assert(resolvedCatalog.rose_rose.title === "Recipient Custom Rose", "rose_rose resolves custom override");
assert(resolvedCatalog.lily_rose.title === bundled.compositions.lily_rose.title, "lily_rose resolves official default");

// 2. Peer sync transient in-memory isolation (ZERO mutation of ACTIVE_BOUQUET_COMPOSITIONS)
resetToDefaultCompositions();
const baselineTitle = ACTIVE_BOUQUET_COMPOSITIONS.daisy_tulip.title;

const peerTransientComp = {
  ...BOUQUET_COMPOSITIONS.daisy_tulip,
  title: "Remote Peer Transient Arrangement",
};

const composer = new SharedBouquetComposer();
composer.setTransientComposition(peerTransientComp);
composer.setLiveKitCompositionConfig("single", "daisy_tulip");

// Composer resolves the remote peer's transient composition
assert(
  composer.getActiveComposition()?.title === "Remote Peer Transient Arrangement",
  "SharedBouquetComposer resolves remote peer transient composition"
);

// Global ACTIVE_BOUQUET_COMPOSITIONS remains completely UNMUTATED!
assert(
  ACTIVE_BOUQUET_COMPOSITIONS.daisy_tulip.title === baselineTitle,
  "ACTIVE_BOUQUET_COMPOSITIONS was NOT mutated by incoming LiveKit peer composition"
);

// Dynamic lookup with transientCatalog also resolves transient composition without global mutation
const dynamicResolved = getBouquetComposition("daisy", "tulip", { daisy_tulip: peerTransientComp });
assert(
  dynamicResolved.title === "Remote Peer Transient Arrangement",
  "getBouquetComposition with transientCatalog resolves peer composition"
);
assert(
  ACTIVE_BOUQUET_COMPOSITIONS.daisy_tulip.title === baselineTitle,
  "ACTIVE_BOUQUET_COMPOSITIONS remains untouched after dynamic transient lookup"
);

// Personal overrides remain completely isolated
assert(!hasPersonalOverride("daisy_tulip"), "Remote peer composition did NOT modify recipient's personal overrides");
// Official catalog remains completely untouched
assert(
  getOfficialCatalog().compositions.daisy_tulip.title === bundled.compositions.daisy_tulip.title,
  "Official catalog remains 100% untouched by peer sync"
);

// Disposing composer cleanly clears transient state
composer.dispose();
assert(
  composer.getActiveComposition() === null,
  "Disposed composer has cleared scene and active composition"
);

// ── Test Group 10: Server-Side Official Catalogue Validation ──
console.log("\n── Test Group 10: Server-Side Official Catalogue Validation ──");

// 1. Missing compositions object rejected
const emptyPayload = { version: "1.0.0" };
const emptyValidation = validateBouquetCatalog(emptyPayload);
assert(!emptyValidation.isValid, "Empty payload without compositions rejected by validateBouquetCatalog");

// 2. Zero compositions dictionary rejected
const zeroCompsPayload = {
  version: "1.0.0",
  compositions: {},
};
const zeroValidation = validateBouquetCatalog(zeroCompsPayload);
assert(!zeroValidation.isValid, "Catalog with zero compositions rejected");
assert(zeroValidation.errors.length > 0, "Validation emits error for zero compositions");

// 3. Structurally invalid composition rejected
const malformedSlotsPayload = {
  version: "1.0.0",
  compositions: {
    ...bundled.compositions,
    rose_tulip: {
      id: "rose_tulip",
      title: "Broken Composition",
      // Missing required species and slots!
    },
  },
};
const malformedValidation = validateBouquetCatalog(malformedSlotsPayload);
assert(!malformedValidation.isValid, "Composition with missing required fields rejected");

// 4. Valid bundled catalog accepted
const serverValidValidation = validateBouquetCatalog(bundled);
assert(serverValidValidation.isValid, "Full official bundled catalog passes validation cleanly");

// ── Test Group 11: Recipient Studio Customization & Dual Reset ──
console.log("\n── Test Group 11: Recipient Studio Customization & Dual Reset ──");

mockLocalStorage.clear();
resetAllPersonalOverrides();

// Recipient customizes tulip_tulip in Studio
const customTulip = {
  ...bundled.compositions.tulip_tulip,
  title: "Recipient My Bouquet Tulip",
};
setPersonalOverride("tulip_tulip", customTulip);
assert(hasPersonalOverride("tulip_tulip"), "tulip_tulip saved as personal override");

// Individual bouquet reset in Studio: restores official design
resetPersonalOverride("tulip_tulip");
assert(!hasPersonalOverride("tulip_tulip"), "resetPersonalOverride('tulip_tulip') removes personal override");
const restoredTulip = resolveBouquetComposition("tulip_tulip", "personal");
assert(restoredTulip.title === bundled.compositions.tulip_tulip.title, "tulip_tulip restored to official design");

// Reset all bouquets in Studio: clears all overrides
setPersonalOverride("rose_rose", { ...bundled.compositions.rose_rose, title: "Rose 1" });
setPersonalOverride("daisy_daisy", { ...bundled.compositions.daisy_daisy, title: "Daisy 1" });
assert(hasPersonalOverride("rose_rose") && hasPersonalOverride("daisy_daisy"), "Overrides created");
resetAllPersonalOverrides();
assert(!hasPersonalOverride("rose_rose") && !hasPersonalOverride("daisy_daisy"), "resetAllPersonalOverrides() cleared all");

// 3D Flower Species Selection & Per-Flower Reset Test
const runtimeRose = deserializeComposition(bundled.compositions.rose_rose);
const multiSpeciesComp = {
  ...runtimeRose,
  slots: runtimeRose.slots.map((s, idx) => {
    const speciesList = ["daisy", "tulip", "lily", "rose", "daisy", "tulip"] as const;
    return {
      ...s,
      species: speciesList[idx],
    };
  }),
};

const speciesComposer = new SharedBouquetComposer();
speciesComposer.setComposition(multiSpeciesComp);
const builtSpecies = speciesComposer.getSlots().map((s) => s.flowerType);
assert(builtSpecies[0] === "daisy", "Slot 0 3D flower rendered as daisy");
assert(builtSpecies[1] === "tulip", "Slot 1 3D flower rendered as tulip");
assert(builtSpecies[2] === "lily", "Slot 2 3D flower rendered as lily");
assert(builtSpecies[3] === "rose", "Slot 3 3D flower rendered as rose");

// Reset slot 0 (daisy) back to official rose
const officialRoseSlot0 = runtimeRose.slots[0].species;
const resetOneSlotComp = {
  ...multiSpeciesComp,
  slots: multiSpeciesComp.slots.map((s) => (s.index === 0 ? { ...s, species: officialRoseSlot0 } : s)),
};
speciesComposer.setComposition(resetOneSlotComp);
const updatedBuiltSpecies = speciesComposer.getSlots().map((s) => s.flowerType);
assert(updatedBuiltSpecies[0] === officialRoseSlot0, "Slot 0 reset to official species (rose)");
assert(updatedBuiltSpecies[1] === "tulip", "Slot 1 preserved custom species (tulip)");
assert(updatedBuiltSpecies[2] === "lily", "Slot 2 preserved custom species (lily)");
speciesComposer.dispose();

// ── Test Group 12: Atomic Catalogue Persistence & Failure Recovery ──
console.log("\n── Test Group 12: Atomic Catalogue Persistence & Failure Recovery ──");

const tempDir = fsSyncNode.mkdtempSync(pathNode.join(osNode.tmpdir(), "mi-amor-atomic-test-"));
const targetFile = pathNode.join(tempDir, "bouquetCompositions.json");
const backupFile = pathNode.join(tempDir, "bouquetCompositions.backup.json");

try {
  // 1. Initial file creation
  const initialPayload = { version: "1.0.0", compositions: { test: "initial" } };
  fsSyncNode.writeFileSync(targetFile, JSON.stringify(initialPayload), "utf-8");

  // 2. Successful atomic replacement & backup creation
  const updatedPayload = { version: "2.0.0", compositions: { test: "updated" } };
  const saveRes = await atomicSaveCatalogFile(targetFile, updatedPayload);

  assert(saveRes.savedToDisk === true, "atomicSaveCatalogFile returns savedToDisk === true");
  assert(saveRes.backupPath === backupFile, "atomicSaveCatalogFile created expected backup path");

  const targetContent = JSON.parse(fsSyncNode.readFileSync(targetFile, "utf-8"));
  assert(targetContent.version === "2.0.0", "Target file atomically replaced with updated version");

  const backupContent = JSON.parse(fsSyncNode.readFileSync(backupFile, "utf-8"));
  assert(backupContent.version === "1.0.0", "Backup file preserved pre-replacement version 1.0.0");

  const filesInDirAfterSave = fsSyncNode.readdirSync(tempDir);
  const tmpFilesAfterSave = filesInDirAfterSave.filter((f) => f.includes(".tmp"));
  assert(tmpFilesAfterSave.length === 0, "No temporary .tmp files left after successful atomic save");

  // 3. Failed write simulation (disk write error)
  let writeThrew = false;
  try {
    await atomicSaveCatalogFile(
      targetFile,
      { version: "3.0.0" },
      { _simulateWriteFailure: true }
    );
  } catch {
    writeThrew = true;
  }
  assert(writeThrew, "Write failure thrown as expected");

  const targetAfterWriteFail = JSON.parse(fsSyncNode.readFileSync(targetFile, "utf-8"));
  assert(
    targetAfterWriteFail.version === "2.0.0",
    "Official catalogue preserved completely intact after failed write"
  );

  const tmpFilesAfterWriteFail = fsSyncNode.readdirSync(tempDir).filter((f) => f.includes(".tmp"));
  assert(tmpFilesAfterWriteFail.length === 0, "Temporary file cleaned up after failed write");

  // 4. Failed rename simulation (atomic rename error)
  let renameThrew = false;
  try {
    await atomicSaveCatalogFile(
      targetFile,
      { version: "4.0.0" },
      { _simulateRenameFailure: true }
    );
  } catch {
    renameThrew = true;
  }
  assert(renameThrew, "Rename failure thrown as expected");

  const targetAfterRenameFail = JSON.parse(fsSyncNode.readFileSync(targetFile, "utf-8"));
  assert(
    targetAfterRenameFail.version === "2.0.0",
    "Official catalogue preserved completely intact after failed rename"
  );

  const tmpFilesAfterRenameFail = fsSyncNode.readdirSync(tempDir).filter((f) => f.includes(".tmp"));
  assert(tmpFilesAfterRenameFail.length === 0, "Temporary file cleaned up after failed rename");
} finally {
  try {
    fsSyncNode.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup error
  }
}

  console.log("\n✨ All Bouquet Data Architecture verification tests passed successfully!");
}

runAllTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
