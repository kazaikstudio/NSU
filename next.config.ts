import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: false,
  async headers() {
    return [
      {
        source: "/(about|artist|Audio|Comedy|Feature|search|dashboard|uploads|downloads|video)(/:path*)?",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  images: {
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
