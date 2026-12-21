import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "@react-router/dev/config";
import { readChapters, type ChapterMeta } from "./content.ts";

// Keep in step with app/lib/site.ts and the home page in app/lib/chapters.ts.
const SITE_ORIGIN = "https://degreat.co.uk";
const SITE_TITLE = "GR";
const SITE_DESCRIPTION = "Essays and notes.";

// GitHub Pages can't send HTTP redirects, so old URLs get a static page that
// redirects instantly. The canonical link makes search engines treat it as a
// permanent move.
function redirectPage(to: string) {
  const url = SITE_ORIGIN + to;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Moved</title>
<link rel="canonical" href="${url}">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${to}">
<script>location.replace(${JSON.stringify(to)} + location.hash)</script>
</head>
<body><a href="${to}">This page has moved.</a></body>
</html>
`;
}

const xml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

// GitHub Pages serves each page at /<slug>/ (and redirects /<slug> to it).
const pageUrl = (slug: string) => `${SITE_ORIGIN}/${slug}/`;

function sitemap(posts: ChapterMeta[]) {
  const urls = [
    `  <url><loc>${SITE_ORIGIN}/</loc></url>`,
    ...posts.map(
      (c) =>
        `  <url><loc>${xml(pageUrl(c.slug))}</loc><lastmod>${c.date.slice(0, 10)}</lastmod></url>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
}

// Titles and descriptions only; the posts are MDX and are read on the site.
function rss(posts: ChapterMeta[]) {
  const items = posts.map(
    (c) => `    <item>
      <title>${xml(c.title)}</title>
      <link>${xml(pageUrl(c.slug))}</link>
      <guid isPermaLink="true">${xml(pageUrl(c.slug))}</guid>
      <pubDate>${new Date(c.date).toUTCString()}</pubDate>
      <description>${xml(c.description)}</description>
    </item>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${SITE_TITLE}</title>
    <link>${SITE_ORIGIN}/</link>
    <description>${SITE_DESCRIPTION}</description>
    <language>en</language>
    <atom:link href="${SITE_ORIGIN}/rss.xml" rel="self" type="application/rss+xml"/>
${items.join("\n")}
  </channel>
</rss>
`;
}

const robots = `User-agent: *
Allow: /

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;

export default {
  // Fully static: every page is prerendered to its own HTML file.
  ssr: false,
  prerender: () => ["/", ...readChapters().map((c) => `/${c.slug}`)],
  buildEnd({ reactRouterConfig }) {
    const client = join(reactRouterConfig.buildDirectory, "client");
    // The previous site served writings at /blog and /blog/<slug>.
    const redirects: Array<[string, string]> = [
      ["blog", "/"],
      ...readChapters().map((c): [string, string] => [
        `blog/${c.slug}`,
        `/${c.slug}`,
      ]),
    ];
    for (const [from, to] of redirects) {
      const dir = join(client, from);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.html"), redirectPage(to));
    }
    const posts = readChapters();
    writeFileSync(join(client, "sitemap.xml"), sitemap(posts));
    writeFileSync(join(client, "rss.xml"), rss(posts));
    writeFileSync(join(client, "robots.txt"), robots);
  },
} satisfies Config;
