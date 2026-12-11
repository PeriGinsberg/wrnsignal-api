import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  experimental: {},
  // Read from disk at runtime by lib/networking-delivery/deliver.ts.
  outputFileTracingIncludes: {
    "/api/network/deliver": ["./docs/networking-guide.pdf"],
  },
};
export default nextConfig;
