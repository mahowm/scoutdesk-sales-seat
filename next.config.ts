import type { NextConfig } from "next";
import { LEGACY_REDIRECTS } from "./lib/routing/legacy-redirects";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async redirects() {
    return LEGACY_REDIRECTS.map((item) => ({ ...item }));
  },
};

export default nextConfig;
