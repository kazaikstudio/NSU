import type { MetadataRoute } from "next";

const BASE_URL = "https://nollstudios.org";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/about",
        "/artist",
        "/Audio",
        "/Comedy",
        "/Feature",
        "/search",
        "/dashboard",
        "/uploads",
        "/downloads",
        "/video",
        "/api",
      ],
    },
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}
