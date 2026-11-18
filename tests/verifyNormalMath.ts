function crossProduct(
  u: { x: number; y: number; z: number },
  v: { x: number; y: number; z: number }
): { x: number; y: number; z: number } {
  return {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x,
  };
}

function normalize3D(v: { x: number; y: number; z: number }): {
  x: number;
  y: number;
  z: number;
} {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function computePalmarNormal(
  wrist: { x: number; y: number; z: number },
  indexMcp: { x: number; y: number; z: number },
  middleMcp: { x: number; y: number; z: number },
  pinkyMcp: { x: number; y: number; z: number },
  handedness: "Left" | "Right"
) {
  const vFwd = {
    x: middleMcp.x - wrist.x,
    y: middleMcp.y - wrist.y,
    z: (middleMcp.z || 0) - (wrist.z || 0),
  };

  const vAcross =
    handedness === "Left"
      ? {
          x: pinkyMcp.x - indexMcp.x,
          y: pinkyMcp.y - indexMcp.y,
          z: (pinkyMcp.z || 0) - (indexMcp.z || 0),
        }
      : {
          x: indexMcp.x - pinkyMcp.x,
          y: indexMcp.y - pinkyMcp.y,
          z: (indexMcp.z || 0) - (pinkyMcp.z || 0),
        };

  return normalize3D(crossProduct(vAcross, vFwd));
}

console.log("=== COMPREHENSIVE NORMAL TESTS FOR BOTH HANDS ===");

// 1. Right Hand Upward Palm (Natural Presentation: tilted 20 deg to camera)
{
  const wrist = { x: 0.5, y: 0.70, z: 0.0 };
  const middleMcp = { x: 0.5, y: 0.58, z: -0.10 };
  const indexMcp = { x: 0.44, y: 0.58, z: -0.09 };
  const pinkyMcp = { x: 0.56, y: 0.58, z: -0.09 };
  const n = computePalmarNormal(wrist, indexMcp, middleMcp, pinkyMcp, "Right");
  console.log("1. Right Hand Upward Palm (20 deg):", n);
  if (n.y >= -0.18) throw new Error("Right Hand upward palm should have ny <= -0.18");
}

// 2. Left Hand Upward Palm (Natural Presentation: tilted 20 deg to camera)
{
  const wrist = { x: 0.5, y: 0.70, z: 0.0 };
  const middleMcp = { x: 0.5, y: 0.58, z: -0.10 };
  const indexMcp = { x: 0.56, y: 0.58, z: -0.09 };
  const pinkyMcp = { x: 0.44, y: 0.58, z: -0.09 };
  const n = computePalmarNormal(wrist, indexMcp, middleMcp, pinkyMcp, "Left");
  console.log("2. Left Hand Upward Palm (20 deg):", n);
  if (n.y >= -0.18) throw new Error("Left Hand upward palm should have ny <= -0.18");
}

// 3. Right Hand Palm Flat Horizontal (facing straight up to ceiling)
{
  const wrist = { x: 0.5, y: 0.65, z: 0.0 };
  const middleMcp = { x: 0.5, y: 0.65, z: -0.15 };
  const indexMcp = { x: 0.44, y: 0.65, z: -0.15 };
  const pinkyMcp = { x: 0.56, y: 0.65, z: -0.15 };
  const n = computePalmarNormal(wrist, indexMcp, middleMcp, pinkyMcp, "Right");
  console.log("3. Right Hand Flat Horizontal:", n);
  if (n.y >= -0.80) throw new Error("Flat horizontal palm should have ny <= -0.80");
}

// 4. Right Hand Palm Facing Floor (Desk typing pose)
{
  const wrist = { x: 0.5, y: 0.65, z: 0.0 };
  const middleMcp = { x: 0.5, y: 0.65, z: -0.15 };
  // When palm faces down, thumb is on left, so index is on right (0.56) and pinky on left (0.44)
  const indexMcp = { x: 0.56, y: 0.65, z: -0.15 };
  const pinkyMcp = { x: 0.44, y: 0.65, z: -0.15 };
  const n = computePalmarNormal(wrist, indexMcp, middleMcp, pinkyMcp, "Right");
  console.log("4. Right Hand Palm Facing Floor:", n);
  if (n.y <= 0.80) throw new Error("Palm facing floor should have ny >= 0.80");
}

// 5. Vertical Stop Sign Hand (facing camera)
{
  const wrist = { x: 0.5, y: 0.70, z: 0.0 };
  const middleMcp = { x: 0.5, y: 0.45, z: 0.0 };
  const indexMcp = { x: 0.44, y: 0.45, z: 0.0 };
  const pinkyMcp = { x: 0.56, y: 0.45, z: 0.0 };
  const n = computePalmarNormal(wrist, indexMcp, middleMcp, pinkyMcp, "Right");
  console.log("5. Vertical Stop Sign Hand:", n);
  if (n.y <= -0.18) throw new Error("Vertical stop sign hand should NOT have ny <= -0.18");
}

// 6. Back of Hand Facing Camera (Vertical)
{
  const wrist = { x: 0.5, y: 0.70, z: 0.0 };
  const middleMcp = { x: 0.5, y: 0.45, z: 0.0 };
  // Back of hand to camera: index is on right (0.56), pinky on left (0.44)
  const indexMcp = { x: 0.56, y: 0.45, z: 0.0 };
  const pinkyMcp = { x: 0.44, y: 0.45, z: 0.0 };
  const n = computePalmarNormal(wrist, indexMcp, middleMcp, pinkyMcp, "Right");
  console.log("6. Back of Hand Facing Camera (Vertical):", n);
  if (n.y <= -0.18) throw new Error("Back of hand facing camera should NOT have ny <= -0.18");
}

console.log("=== ALL MATHEMATICAL CHECKS PASSED PERFECTLY ===");
