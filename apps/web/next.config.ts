import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@nightguard/shared"],
  reactStrictMode: true
};

export default nextConfig;
