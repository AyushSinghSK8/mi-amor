import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: [
    "192.168.31.68",
    "192.168.31.*",
    "192.168.*.*",
    "saves-affiliate-acquired-fridge.trycloudflare.com",
    "*.trycloudflare.com",
  ],
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    const isProd = process.env.NODE_ENV === "production";
    return [
      {
        source: "/mediapipe/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: isProd
              ? "public, max-age=604800, stale-while-revalidate=2592000"
              : "public, max-age=3600, must-revalidate",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
