import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "@react-router/dev/config";
import { readChapters } from "./content.ts";

const SITE_ORIGIN = "https://degreat.co.uk";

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
  },
} satisfies Config;
