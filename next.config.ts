import type { NextConfig } from "next";

// GitHub Actions builds a static export for Pages. Local builds keep the full
// Next.js server so API routes and dashboard features continue to work.
const isStaticExport = process.env.STATIC_EXPORT === "1";
const basePath = process.env.PAGES_BASE_PATH || undefined;

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_STATIC_EXPORT: process.env.STATIC_EXPORT || '',
    NEXT_PUBLIC_BASE_PATH: process.env.PAGES_BASE_PATH || '',
  },
  reactCompiler: false,
  output: isStaticExport ? "export" : undefined,
  trailingSlash: isStaticExport,
  basePath,
  headers: isStaticExport
    ? undefined
    : async () => [
        {
          source: "/(about|artist|Audio|Comedy|Feature|search|dashboard|uploads|downloads|video)(/:path*)?",
          headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
        },
        {
          source: "/api/:path*",
          headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
        },
      ],
  images: {
    // The default image optimizer needs a Node server, which Pages does not provide.
    unoptimized: isStaticExport,
    remotePatterns: [
      {
        protocol: "https",
        hostname: 'images.unsplash.com',
      },
      // YouTube returns thumbnails from different image subdomains.
      {
        protocol: "https",
        hostname: "i.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "i1.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "i2.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "i3.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "i4.ytimg.com",
      },
      {
        protocol: "https",
        hostname: 'yt3.ggpht.com',
      },
      {
        protocol: "https",
        hostname: 'drive.google.com',
      },
      {
        protocol: "http",
        hostname: 'localhost',
      },
      {
        protocol: "http",
        hostname: '127.0.0.1',
      },
    ],
  },
};

export default nextConfig;
