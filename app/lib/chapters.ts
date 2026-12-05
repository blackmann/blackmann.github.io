import type { MDXContent } from "mdx/types";
import { chapters as posts, type Chapter } from "virtual:chapters";

export type { Chapter };

/** The home page is the first page of the stream; posts follow, newest first. */
export const home: Chapter = {
  kind: "home",
  slug: "",
  title: "Home",
  description: "Essays and notes.",
  date: "",
  minutes: 0,
  load: () => import("~/pages/home.mdx"),
};

export const chapters: Chapter[] = [home, ...posts];

export type ChapterBody = MDXContent;

export const indexOfSlug = (slug: string | undefined) =>
  slug === undefined ? 0 : chapters.findIndex((c) => c.slug === slug);

// One promise per page, kept forever, so React's `use()` always gets the same
// promise for the same page.
const pending = new Map<number, Promise<ChapterBody>>();

export function preload(index: number): Promise<ChapterBody> {
  let promise = pending.get(index);
  if (!promise) {
    promise = chapters[index].load().then((mod) => {
      // Mark the promise the way React does once it has seen one settle, so
      // `use()` returns the page synchronously instead of suspending for a
      // tick the first time a preloaded page is rendered.
      Object.assign(promise!, { status: "fulfilled", value: mod.default });
      return mod.default;
    });
    pending.set(index, promise);
  }
  return promise;
}
