import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Every page depends on the signed-in person, so none can be prerendered; only check pages that opt in.
  experimental: {
    instantInsights: { validationLevel: "manual-warning" },
    // Photos are capped at 2 MB in the database; leave room for the form's own bytes.
    serverActions: { bodySizeLimit: "2200kb" },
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
