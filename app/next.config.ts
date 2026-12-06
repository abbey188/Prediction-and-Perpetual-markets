import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // the landing page is a static document; the product lives under /app
  async rewrites() { return { beforeFiles: [{ source: "/", destination: "/landing.html" }], afterFiles: [], fallback: [] }; },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    // Anchor's browser bundle references Node's fs for an Anchor-CLI-only wallet helper; the browser never calls it.
    resolveAlias: { fs: { browser: "./src/lib/empty.ts" } },
  },
};

export default nextConfig;
