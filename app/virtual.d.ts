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
    load: () => Promise<{ default: MDXContent }>;
  };

  export const chapters: Chapter[];
}
