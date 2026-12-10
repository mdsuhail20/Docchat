import type { NextConfig } from "next";

// The browser only ever talks to this Next.js app. Requests to /api/* are
// forwarded to the Express backend, so the session cookie stays same-origin.
const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  // Produces a self-contained server in .next/standalone for the Docker image.
  output: "standalone",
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
  experimental: {
    // Next.js buffers a forwarded request body and cuts it off at 10 MB by
    // default, which breaks larger uploads. The API accepts files up to 25 MB;
    // the extra megabyte covers the multipart framing around the file.
    proxyClientMaxBodySize: "26mb",
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
