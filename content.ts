// Build-time view of the content folder. Used by the Vite plugin (to generate
// the chapter manifest) and by react-router.config.ts (to list prerender paths).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { parse } from "yaml";

export const CONTENT_DIR = resolve(import.meta.dirname, "content");

/** Placeholder share images, made by og-placeholder.ts: <slug>.<key>.jpg. */
export const AUTO_OG_DIR = resolve(import.meta.dirname, "public/og/auto");

/** slug -> URL of its placeholder image. */
function autoImages(): Map<string, string> {
  const found = new Map<string, string>();
  if (!existsSync(AUTO_OG_DIR)) return found;
  for (const f of readdirSync(AUTO_OG_DIR)) {
    const match = /^(.+)\.[0-9a-f]{12}\.jpg$/.exec(f);
    if (match) found.set(match[1], `/og/auto/${f}`);
  }
  return found;
}

export type ChapterMeta = {
  slug: string;
  title: string;
  description: string;
  date: string; // ISO
  minutes: number;
  /**
   * Share image: `image:` in the front-matter (made in the OG studio, /_og),
   * or else the post's placeholder from public/og/auto.
   */
  image?: string;
  file: string; // absolute path
};

// Pages with `published: false` in their front-matter are drafts: listed by the
// dev server, left out of builds. `published` defaults to true.
// `ownImagesOnly` leaves the placeholder images out (og-placeholder.ts asks
// which posts need one).
export function readChapters({ drafts = false, ownImagesOnly = false } = {}): ChapterMeta[] {
  const auto = ownImagesOnly ? new Map<string, string>() : autoImages();
  return readdirSync(CONTENT_DIR)
    .filter((f) => /\.mdx?$/.test(f))
    .flatMap((f): ChapterMeta[] => {
      const file = join(CONTENT_DIR, f);
      const raw = readFileSync(file, "utf8");
      const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
      const fm = (match ? parse(match[1]) : {}) ?? {};
      const body = match ? raw.slice(match[0].length) : raw;
      if (!drafts && fm.published === false) return [];
      const slug = fm.slug ?? basename(f, extname(f));
      const date = new Date(fm.pubDate ?? 0);
      if (Number.isNaN(date.getTime())) {
        throw new Error(`${f}: cannot parse pubDate "${fm.pubDate}"`);
      }
      return [{
        slug,
        title: String(fm.title ?? slug),
        description: String(fm.description ?? ""),
        date: date.toISOString(),
        minutes: Math.max(1, Math.round(body.split(/\s+/).length / 220)),
        ...(fm.image
          ? { image: String(fm.image) }
          : auto.has(slug)
            ? { image: auto.get(slug) }
            : {}),
        file,
      }];
    })
    .sort((a, b) => b.date.localeCompare(a.date)); // newest first
}
