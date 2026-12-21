declare module "virtual:chapters" {
  import type { MDXContent } from "mdx/types";

  export type Chapter = {
    /** Set on pages that are not posts (no date or reading time). */
    kind?: "home";
    slug: string;
    title: string;
    description: string;
    date: string;
    minutes: number;
    /** Share image path, e.g. /og/<slug>.png (front-matter `image:`). */
    image?: string;
    /** URL of the post's narration .json (narrate.ts), if it has one. */
    narration?: string;
    load: () => Promise<{ default: MDXContent }>;
  };

  export const chapters: Chapter[];
}
