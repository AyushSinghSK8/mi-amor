import { NextResponse } from "next/server";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import defaultCatalogJson from "@/data/bouquetCompositions.json";
import { verifyAdminSession, isPasscodeConfigured } from "@/lib/auth/adminAuth";
import { validateBouquetCatalog } from "@/lib/bouquet/bouquetCatalogManager";
import { atomicSaveCatalogFile } from "@/lib/bouquet/atomicCatalogPersistence";

function resolveDataFilePath(): string {
  const candidates = [
    path.join(process.cwd(), "src", "data", "bouquetCompositions.json"),
    path.join(process.cwd(), "mi-amor", "src", "data", "bouquetCompositions.json"),
  ];
  for (const candidate of candidates) {
    try {
      if (fsSync.existsSync(/*turbopackIgnore: true*/ candidate)) {
        return candidate;
      }
    } catch {
      // Continue
    }
  }
  return candidates[0];
}

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export async function GET() {
  try {
    if (process.env.NODE_ENV !== "production") {
      try {
        const filePath = resolveDataFilePath();
        const fileContent = await fs.readFile(filePath, "utf-8");
        const parsed = JSON.parse(fileContent);
        if (parsed?.compositions) {
          return NextResponse.json(
            {
              success: true,
              catalog: parsed,
              activeLiveKit: parsed.activeLiveKit || null,
              source: "disk",
            },
            {
              headers: NO_CACHE_HEADERS,
            }
          );
        }
      } catch {
        // Fall back to bundled JSON if file read encounters issue
      }
    }
    return NextResponse.json(
      {
        success: true,
        catalog: defaultCatalogJson,
        activeLiveKit: (defaultCatalogJson as Record<string, unknown>)?.activeLiveKit || null,
        source: "bundled",
      },
      {
        headers: NO_CACHE_HEADERS,
      }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to load catalog" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  try {
    const isAdmin = verifyAdminSession(request);
    const hasConfiguredPasscode = isPasscodeConfigured();

    // Require admin session in production or whenever an admin passcode is configured
    if (process.env.NODE_ENV === "production" || hasConfiguredPasscode) {
      if (!isAdmin) {
        return NextResponse.json(
          { success: false, error: "Unauthorized: Admin privileges required to update official catalogue." },
          { status: 401 }
        );
      }
    }

    const body = await request.json();

    // Enforce server-side schema and collision validation before disk write or backup creation
    const validation = validateBouquetCatalog(body);
    if (!validation.isValid) {
      return NextResponse.json(
        {
          success: false,
          error: `Validation failed: ${validation.errors.join("; ")}`,
          errors: validation.errors,
          warnings: validation.warnings,
        },
        { status: 400 }
      );
    }

    const payload = {
      version: body.version || "1.0.0",
      lastModified: new Date().toISOString(),
      compositions: body.compositions,
      activeLiveKit: body.activeLiveKit || null,
    };

    if (process.env.NODE_ENV !== "production") {
      try {
        const filePath = resolveDataFilePath();
        const saveResult = await atomicSaveCatalogFile(filePath, payload);

        return NextResponse.json({
          success: true,
          savedToDisk: true,
          backupCreated: Boolean(saveResult.backupPath),
          lastModified: payload.lastModified,
          message:
            "Arrangements saved successfully to local project file (src/data/bouquetCompositions.json). On-disk backup updated.",
        });
      } catch (writeError) {
        return NextResponse.json(
          {
            success: false,
            savedToDisk: false,
            lastModified: payload.lastModified,
            error: `Failed to write catalogue to disk: ${writeError instanceof Error ? writeError.message : "Unknown error"}`,
          },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      savedToDisk: false,
      lastModified: payload.lastModified,
      message: "Production environment: persistence active via localStorage and JSON export.",
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to save arrangements" },
      { status: 500 }
    );
  }
}
