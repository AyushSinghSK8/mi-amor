import { NextResponse } from "next/server";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import defaultCatalogJson from "@/data/bouquetCompositions.json";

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
    const body = await request.json();

    if (!body || typeof body !== "object" || !body.compositions) {
      return NextResponse.json(
        { success: false, error: "Invalid payload: missing compositions object" },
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
        await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf-8");
        return NextResponse.json({
          success: true,
          savedToDisk: true,
          lastModified: payload.lastModified,
          message: "Arrangements saved successfully to local project file.",
        });
      } catch (writeError) {
        return NextResponse.json(
          {
            success: true,
            savedToDisk: false,
            lastModified: payload.lastModified,
            message: `Could not write to disk: ${writeError instanceof Error ? writeError.message : "Unknown error"}. Persistence active via browser storage.`,
          },
          { status: 200 }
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
