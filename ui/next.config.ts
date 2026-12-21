import type { NextConfig } from "next";

const proxyTarget = process.env.API_PROXY_TARGET?.trim().replace(/\/+$/, "");

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  async rewrites() {
    if (!proxyTarget) {
      return [];
    }
    return [
      { source: "/auth/:path*", destination: `${proxyTarget}/auth/:path*` },
      { source: "/conversations", destination: `${proxyTarget}/conversations` },
      {
        source: "/conversations/:path*",
        destination: `${proxyTarget}/conversations/:path*`,
      },
      { source: "/users", destination: `${proxyTarget}/users` },
      { source: "/users/:path*", destination: `${proxyTarget}/users/:path*` },
      { source: "/uploads/:path*", destination: `${proxyTarget}/uploads/:path*` },
      { source: "/healthcheck", destination: `${proxyTarget}/healthcheck` },
    ];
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
