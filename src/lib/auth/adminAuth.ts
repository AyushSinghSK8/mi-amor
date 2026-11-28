/**
 * adminAuth.ts
 *
 * Secure server-side authentication utility for project owner / Admin access.
 *
 * Guarantees:
 * - Clear separation of human passcode (MI_AMOR_ADMIN_PASSCODE) from HMAC token signing secret (MI_AMOR_ADMIN_SECRET).
 * - Never uses the human passcode as the session-signing secret.
 * - Cryptographically signed session tokens via HMAC-SHA256.
 * - Constant-time comparison using fixed 32-byte SHA-256 hashes before crypto.timingSafeEqual
 *   to eliminate any password length timing leaks.
 * - HttpOnly, Secure (in production), SameSite=Lax cookie flags.
 * - Requires explicit MI_AMOR_ADMIN_SECRET (or ADMIN_SECRET) in BOTH development and production; fails closed if missing.
 * - No predictable, derived, or hardcoded fallback secret.
 * - Never exposes secret or passcode to client code or API responses.
 */

import crypto from "crypto";
import fsSync from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

export const ADMIN_COOKIE_NAME = "mi_amor_admin_session";
const SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60; // 14 days

/**
 * Strips whitespace and optional surrounding quotes (" or ') from environment string.
 */
function cleanEnvString(val: string | undefined): string | undefined {
  if (!val) return undefined;
  let s = val.trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s || undefined;
}

/**
 * Resolves an environment variable value from process.env or falls back to reading .env.local on disk.
 */
function resolveConfiguredVariable(keys: string[]): string | undefined {
  // 1. Check process.env first
  for (const k of keys) {
    const v = cleanEnvString(process.env[k]);
    if (v) return v;
  }

  // 2. Safe fallback: check .env.local file in development if process.env wasn't hydrated by Next.js in current thread
  if (process.env.NODE_ENV === "production" || process.env.__AUTH_DISABLE_DISK_FALLBACK === "true") {
    return undefined;
  }

  const candidates = [
    path.join(process.cwd(), ".env.local"),
    path.join(process.cwd(), "mi-amor", ".env.local"),
  ];

  for (const candidate of candidates) {
    try {
      if (fsSync.existsSync(/*turbopackIgnore: true*/ candidate)) {
        const fileContent = fsSync.readFileSync(/*turbopackIgnore: true*/ candidate, "utf-8");
        const lines = fileContent.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          for (const k of keys) {
            const prefix = `${k}=`;
            if (trimmed.startsWith(prefix)) {
              const raw = trimmed.substring(prefix.length);
              const cleaned = cleanEnvString(raw);
              if (cleaned) {
                // Cache into process.env for subsequent fast lookups
                process.env[k] = cleaned;
                return cleaned;
              }
            }
          }
        }
      }
    } catch {
      // Non-fatal if filesystem access is restricted
    }
  }

  return undefined;
}

/**
 * Resolves the server-side HMAC signing secret.
 * Strictly requires explicitly configured MI_AMOR_ADMIN_SECRET or ADMIN_SECRET.
 * Fails closed with a non-sensitive diagnostic Error if unset in either development or production.
 * Never falls back to the human passcode, predictable, or derived secret.
 */
export function getAdminSecret(): string {
  const envSecret = resolveConfiguredVariable(["MI_AMOR_ADMIN_SECRET", "ADMIN_SECRET"]);
  if (envSecret && envSecret.length > 0) {
    return envSecret;
  }

  throw new Error("Admin HMAC secret is not configured on server (set MI_AMOR_ADMIN_SECRET in .env.local).");
}

/**
 * Checks whether an admin HMAC signing secret is configured in environment variables or .env.local.
 * Supports both MI_AMOR_ADMIN_SECRET (primary) and ADMIN_SECRET (backward compatibility).
 */
export function isSecretConfigured(): boolean {
  const secret = resolveConfiguredVariable(["MI_AMOR_ADMIN_SECRET", "ADMIN_SECRET"]);
  return Boolean(secret && secret.length > 0);
}

/**
 * Checks whether an admin passcode is configured in environment variables or .env.local.
 * Supports both MI_AMOR_ADMIN_PASSCODE (primary) and ADMIN_PASSCODE (backward compatibility).
 */
export function isPasscodeConfigured(): boolean {
  const passcode = resolveConfiguredVariable(["MI_AMOR_ADMIN_PASSCODE", "ADMIN_PASSCODE"]);
  return Boolean(passcode && passcode.length > 0);
}

/**
 * Checks whether full admin authentication (both passcode and HMAC secret) is configured.
 */
export function isAdminConfigured(): boolean {
  return isPasscodeConfigured() && isSecretConfigured();
}

interface AdminSessionPayload {
  role: "admin";
  issuedAt: number;
  expiresAt: number;
}

/**
 * Creates a cryptographically signed session token using ADMIN_SECRET.
 */
export function createAdminToken(): string {
  const secret = getAdminSecret();
  const now = Date.now();
  const payload: AdminSessionPayload = {
    role: "admin",
    issuedAt: now,
    expiresAt: now + SESSION_MAX_AGE_SECONDS * 1000,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  return `${payloadB64}.${signature}`;
}

/**
 * Verifies a cryptographically signed session token.
 * Validates HMAC-SHA256 signature, role, and expiration.
 */
export function verifyAdminToken(token: string | undefined | null): boolean {
  if (!token || typeof token !== "string") return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payloadB64, providedSig] = parts;

  try {
    const secret = getAdminSecret();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(payloadB64)
      .digest("base64url");

    // Fixed-length SHA-256 digest comparison for timing-safe signature check
    const providedHash = crypto.createHash("sha256").update(providedSig).digest();
    const expectedHash = crypto.createHash("sha256").update(expectedSig).digest();

    if (!crypto.timingSafeEqual(providedHash, expectedHash)) {
      return false;
    }

    const payload: AdminSessionPayload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf-8")
    );

    if (payload.role !== "admin") return false;
    if (Date.now() > payload.expiresAt) return false;

    return true;
  } catch {
    return false;
  }
}

/**
 * Checks whether a NextRequest or standard Request has a valid Admin session cookie.
 */
export function verifyAdminSession(req: NextRequest | Request): boolean {
  let cookieHeader = "";
  if ("cookies" in req && typeof (req as NextRequest).cookies?.get === "function") {
    const sessionCookie = (req as NextRequest).cookies.get(ADMIN_COOKIE_NAME);
    if (sessionCookie?.value) {
      return verifyAdminToken(sessionCookie.value);
    }
  }

  // Fallback to reading raw Cookie header
  const headers = "headers" in req ? req.headers : null;
  if (headers) {
    cookieHeader = headers.get("cookie") || "";
  }

  if (!cookieHeader) return false;

  const match = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${ADMIN_COOKIE_NAME}=`));

  if (!match) return false;

  const token = match.substring(ADMIN_COOKIE_NAME.length + 1);
  return verifyAdminToken(token);
}

/**
 * Validates provided human passcode against MI_AMOR_ADMIN_PASSCODE or ADMIN_PASSCODE.
 * Uses SHA-256 hashes of both values before calling crypto.timingSafeEqual
 * to guarantee constant 32-byte buffers without leaking passcode length.
 * Fails closed if neither is configured.
 */
export function validateAdminPasscode(passcode: string): boolean {
  if (!passcode || typeof passcode !== "string") return false;

  const configuredPasscode = resolveConfiguredVariable([
    "MI_AMOR_ADMIN_PASSCODE",
    "ADMIN_PASSCODE",
  ]);
  if (!configuredPasscode) {
    // Missing configuration fails closed
    return false;
  }

  try {
    const providedHash = crypto.createHash("sha256").update(passcode.trim()).digest();
    const expectedHash = crypto.createHash("sha256").update(configuredPasscode).digest();

    return crypto.timingSafeEqual(providedHash, expectedHash);
  } catch {
    return false;
  }
}

/**
 * Sets the HttpOnly admin session cookie on a NextResponse.
 */
export function setAdminSessionCookie(res: NextResponse): void {
  const token = createAdminToken();
  res.cookies.set({
    name: ADMIN_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/**
 * Clears the admin session cookie on a NextResponse.
 */
export function clearAdminSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: ADMIN_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
