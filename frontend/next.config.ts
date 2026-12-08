import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  transpilePackages: ["@ax/bridge"],
  images: { unoptimized: true },
  poweredByHeader: false,
  experimental: {
    turbopackPluginRuntimeStrategy: "workerThreads",
    useTypeScriptCli: false,
  },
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
