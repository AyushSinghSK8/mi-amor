/**
 * atomicCatalogPersistence.ts
 *
 * Provides atomic file replacement semantics for the official bouquet catalogue.
 * In development / local authoring workflows:
 * 1. Backs up existing catalogue file to .backup.json
 * 2. Writes new catalogue payload to a temporary file in the same directory (guaranteeing same filesystem)
 * 3. Atomically renames temporary file over target file
 * 4. Cleans up temporary file if write or rename fails, preserving existing catalogue intact
 */

import fs from "fs/promises";
import fsSync from "fs";
import path from "path";

export interface AtomicSaveResult {
  filePath: string;
  backupPath: string | null;
  savedToDisk: boolean;
}

export interface AtomicSaveOptions {
  /** Optional testing hooks to deterministically verify error-recovery branches */
  _simulateWriteFailure?: boolean;
  _simulateRenameFailure?: boolean;
}

/**
 * Atomically writes a JSON payload to a target file using write-to-temp + rename.
 *
 * Guarantees:
 * - Temporary file is created in the exact same directory as the target, ensuring same filesystem rename.
 * - On-disk backup of existing catalogue (.backup.json) is created prior to replacement.
 * - If writing to temp or renaming fails, existing file is preserved and temp file is cleaned up.
 */
export async function atomicSaveCatalogFile(
  targetPath: string,
  data: unknown,
  options?: AtomicSaveOptions
): Promise<AtomicSaveResult> {
  const dir = path.dirname(targetPath);
  const tempPath = path.join(
    dir,
    `.bouquetCompositions.${Date.now()}.${Math.random().toString(36).substring(2, 8)}.tmp`
  );

  let backupPath: string | null = null;

  // 1. Create on-disk backup of existing file before any modification
  try {
    if (fsSync.existsSync(targetPath)) {
      const currentContent = await fs.readFile(targetPath, "utf-8");
      backupPath = targetPath.replace(/\.json$/, ".backup.json");
      await fs.writeFile(backupPath, currentContent, "utf-8");
    }
  } catch (backupErr) {
    console.warn("atomicSaveCatalogFile: Backup creation encountered error:", backupErr);
  }

  // 2. Write to temporary file in the same directory
  const content = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  let tempFileCreated = false;

  try {
    if (options?._simulateWriteFailure) {
      throw new Error("Simulated disk write failure");
    }

    await fs.writeFile(tempPath, content, "utf-8");
    tempFileCreated = true;

    // 3. Atomically rename temporary file over target
    if (options?._simulateRenameFailure) {
      throw new Error("Simulated atomic rename failure");
    }

    await fs.rename(tempPath, targetPath);
  } catch (writeOrRenameErr) {
    // 4. Preserve existing file and clean up temporary file
    if (tempFileCreated || fsSync.existsSync(tempPath)) {
      try {
        await fs.unlink(tempPath);
      } catch {
        // Non-fatal if unlink fails
      }
    }
    throw writeOrRenameErr;
  }

  return {
    filePath: targetPath,
    backupPath,
    savedToDisk: true,
  };
}
