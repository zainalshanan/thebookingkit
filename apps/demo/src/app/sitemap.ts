import type { MetadataRoute } from "next";

/** Serves /sitemap.xml */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: "https://thebookingkit.dev/" }];
}
