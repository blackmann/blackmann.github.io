import type { Config } from "@react-router/dev/config";
import { readChapters } from "./content.ts";

export default {
  // Fully static: every page is prerendered to its own HTML file.
  ssr: false,
  prerender: () => ["/", ...readChapters().map((c) => `/${c.slug}`)],
} satisfies Config;
