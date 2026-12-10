import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Uploads pass through src/proxy.ts, which only buffers 10 MB of a request body by default.
    // Without blob storage (local dev) videos and story audio go up as one request, up to 200 MB.
    proxyClientMaxBodySize: "210mb",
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

// Workflow DevKit: compiles "use workflow" / "use step" functions (durable publishing).
export default withWorkflow(nextConfig);
