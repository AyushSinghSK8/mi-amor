import { NextRequest, NextResponse } from "next/server";
import { AccessToken } from "livekit-server-sdk";

/**
 * LiveKit Token Minting API Route
 *
 * Secure server-side endpoint that generates short-lived JWT access tokens
 * for two-person WebRTC video calling.
 *
 * Protected environment variables:
 * - LIVEKIT_URL: The WebSocket URL for LiveKit Cloud or server (e.g. wss://xxx.livekit.cloud)
 * - LIVEKIT_API_KEY: LiveKit API Key (e.g. APIn6xxxxxx)
 * - LIVEKIT_API_SECRET: LiveKit Secret Key
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const room = searchParams.get("room")?.trim();
  const identity = searchParams.get("identity")?.trim();
  const name = searchParams.get("name")?.trim();

  return handleTokenGeneration(room, identity, name);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const room = typeof body.room === "string" ? body.room.trim() : "";
    const identity = typeof body.identity === "string" ? body.identity.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";

    return handleTokenGeneration(room, identity, name);
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body", configured: false },
      { status: 400 },
    );
  }
}

async function handleTokenGeneration(
  room: string | undefined,
  identity: string | undefined,
  name: string | undefined,
) {
  const livekitUrl = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  // 1. Verify server credentials configuration
  if (!livekitUrl || !apiKey || !apiSecret) {
    return NextResponse.json(
      {
        configured: false,
        error:
          "LiveKit environment credentials are not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in .env.local to enable real multi-device peering.",
      },
      { status: 200 }, // Returning 200 with configured:false allows client to cleanly fall back to local preview mode
    );
  }

  // 2. Validate input parameters
  if (!room || room.length < 2) {
    return NextResponse.json(
      { error: "A valid room name (minimum 2 characters) is required." },
      { status: 400 },
    );
  }

  // Sanitize room name: alphanumeric, dashes, underscores only
  const sanitizedRoom = room.replace(/[^a-zA-Z0-9-_]/g, "").slice(0, 64);
  if (!sanitizedRoom) {
    return NextResponse.json(
      { error: "Room name contains invalid characters." },
      { status: 400 },
    );
  }

  // Generate identity if omitted
  const participantIdentity =
    identity && identity.length > 0
      ? identity.slice(0, 64)
      : `user_${Math.random().toString(36).substring(2, 9)}`;

  const participantName =
    name && name.length > 0 ? name.slice(0, 64) : participantIdentity;

  try {
    // 3. Create short-lived token (1 hour TTL)
    const at = new AccessToken(apiKey, apiSecret, {
      identity: participantIdentity,
      name: participantName,
      ttl: "1h",
    });

    at.addGrant({
      room: sanitizedRoom,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();

    return NextResponse.json({
      configured: true,
      token,
      url: livekitUrl,
      room: sanitizedRoom,
      identity: participantIdentity,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate token";
    return NextResponse.json(
      { error: message, configured: true },
      { status: 500 },
    );
  }
}
