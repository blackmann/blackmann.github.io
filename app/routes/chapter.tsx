import { chapters, indexOfSlug, type Chapter } from "~/lib/chapters";
import { SITE_ORIGIN, SITE_TITLE } from "~/lib/site";
import type { Route } from "./+types/chapter";

export function chapterMeta(chapter: Chapter | undefined) {
  if (!chapter) return [{ title: "Not found" }];
  const image = chapter.image && new URL(chapter.image, SITE_ORIGIN).href;
  return [
    { title: `${chapter.title} — ${SITE_TITLE}` },
    { name: "description", content: chapter.description },
    { property: "og:title", content: chapter.title },
    { property: "og:description", content: chapter.description },
    { property: "og:type", content: "article" },
    { property: "og:url", content: `${SITE_ORIGIN}/${chapter.slug}/` },
    { property: "og:site_name", content: SITE_TITLE },
    { name: "twitter:card", content: image ? "summary_large_image" : "summary" },
    { name: "twitter:title", content: chapter.title },
    { name: "twitter:description", content: chapter.description },
    ...(image
      ? [
          { property: "og:image", content: image },
          { property: "og:image:width", content: "1200" },
          { property: "og:image:height", content: "630" },
          { property: "og:image:alt", content: chapter.title },
          { name: "twitter:image", content: image },
          { name: "twitter:image:alt", content: chapter.title },
        ]
      : []),
  ];
}

export const meta = ({ params }: Route.MetaArgs) =>
  chapterMeta(chapters[indexOfSlug(params.slug)]);

export default function ChapterRoute() {
  return null;
}
