import { chapters, indexOfSlug, type Chapter } from "~/lib/chapters";
import { SITE_ORIGIN, SITE_TITLE } from "~/lib/site";
import type { Route } from "./+types/chapter";

export function chapterMeta(chapter: Chapter | undefined) {
  if (!chapter) return [{ title: "Not found" }];
  return [
    { title: `${chapter.title} — ${SITE_TITLE}` },
    { name: "description", content: chapter.description },
    { property: "og:title", content: chapter.title },
    { property: "og:description", content: chapter.description },
    { property: "og:type", content: "article" },
    ...(chapter.image
      ? [
          { property: "og:image", content: new URL(chapter.image, SITE_ORIGIN).href },
          { property: "og:image:width", content: "1200" },
          { property: "og:image:height", content: "630" },
          { name: "twitter:card", content: "summary_large_image" },
        ]
      : []),
  ];
}

export const meta = ({ params }: Route.MetaArgs) =>
  chapterMeta(chapters[indexOfSlug(params.slug)]);

export default function ChapterRoute() {
  return null;
}
