import { NextRequest, NextResponse } from "next/server";
import {
  validateAdminPasscode,
  verifyAdminSession,
  setAdminSessionCookie,
  clearAdminSessionCookie,
  isPasscodeConfigured,
  isSecretConfigured,
} from "@/lib/auth/adminAuth";

export async function GET(req: NextRequest) {
  const isAdmin = verifyAdminSession(req);
  const passcodeOk = isPasscodeConfigured();
  const secretOk = isSecretConfigured();
  return NextResponse.json({
    success: true,
    isAdmin,
    isConfigured: passcodeOk && secretOk,
    hasPasscode: passcodeOk,
    hasSecret: secretOk,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const passcode = typeof body?.passcode === "string" ? body.passcode.trim() : "";

    if (!passcode) {
      return NextResponse.json(
        { success: false, error: "Passcode is required.", stage: "missing_input" },
        { status: 400 }
      );
    }

    if (!isPasscodeConfigured()) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin passcode is not configured on server (set MI_AMOR_ADMIN_PASSCODE in .env.local).",
          stage: "missing_configuration",
        },
        { status: 500 }
      );
    }

    if (!isSecretConfigured()) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin HMAC secret is not configured on server (set MI_AMOR_ADMIN_SECRET in .env.local).",
          stage: "missing_configuration",
        },
        { status: 500 }
      );
    }

    const isValid = validateAdminPasscode(passcode);
    if (!isValid) {
      return NextResponse.json(
        { success: false, error: "Invalid admin passcode.", stage: "invalid_credentials" },
        { status: 401 }
      );
    }

    const res = NextResponse.json({
      success: true,
      isAdmin: true,
      message: "Admin authentication successful.",
    });

    setAdminSessionCookie(res);
    return res;
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Authentication failed.",
        stage: "server_error",
      },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({
    success: true,
    isAdmin: false,
    message: "Admin session terminated.",
  });
  clearAdminSessionCookie(res);
  return res;
}
