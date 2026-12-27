import type { MetadataRoute } from "next";

/** Serves /robots.txt */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: "https://thebookingkit.dev/sitemap.xml",
  };
}
