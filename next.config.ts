import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only: lets phones and laptops on the same Wi-Fi open the dev server by its network
  // address (e.g. a judge scanning an invite QR code). Ignored by production builds.
  allowedDevOrigins: ["127.0.0.1", "192.168.*.*", "10.*.*.*", "172.*.*.*", "*.local"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
