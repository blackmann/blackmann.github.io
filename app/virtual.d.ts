declare module "virtual:chapters" {
  import type { ComponentType } from "react";

  export type Chapter = {
    slug: string;
    title: string;
    description: string;
    date: string;
    minutes: number;
    load: () => Promise<{ default: ComponentType<{ components?: object }> }>;
  };

  export const chapters: Chapter[];
}
