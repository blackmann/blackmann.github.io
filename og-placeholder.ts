// Placeholder share images: a post with no `image:` in its front-matter gets
// one drawn for it, the hello dot beside its title in Allo Black. The design
// is the HTML below, rendered with headless Chrome like the OG studio's.
//
//   node og-placeholder.ts            make missing and changed images
//   node og-placeholder.ts --check    list each post's state; exit 1 if any is behind
//   node og-placeholder.ts --force    make them all again
//
// Output, committed with the site: public/og/auto/<slug>.<key>.jpg. The key
// is a hash of the design with the title in it, so a new title (or a change
// to the design) gets a new URL and unfurlers fetch it afresh. content.ts
// hands the image to a post that has none of its own. Images of posts that
// have since got one from the studio, or are gone, are removed.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AUTO_OG_DIR, readChapters } from "./content.ts";
import { publishJpeg, renderPng } from "./og-studio.ts";

const ROOT = import.meta.dirname;
const ALLO = resolve(ROOT, "node_modules/allo-font/fonts/webfonts/AlloVariable.woff2");

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * The card. The title takes the largest size it fits at: 120px on one line,
 * 92px or 72px on two, 60px on three (the script at the end picks).
 */
function design(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
@font-face { font-family: "Allo"; src: url("${pathToFileURL(ALLO).href}") format("woff2"); font-weight: 100 900; }
* { box-sizing: border-box; }
html, body { width: 1200px; height: 630px; margin: 0; overflow: hidden; }
body { position: relative; background: #fcfcfb; color: #1c1c1a; font-family: "Allo", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
.lockup { position: absolute; inset: 0 96px; display: flex; align-items: center; gap: 72px; }
.dot { flex: none; width: 160px; height: 160px; border-radius: 50%; background: linear-gradient(to bottom, #22c55e, #e0e7ff); }
h1 { flex: 1; min-width: 0; margin: 0; font-size: 120px; font-weight: 900; line-height: 1.04; letter-spacing: -0.02em; word-spacing: 0.12em; text-wrap: balance; }
.site { position: absolute; left: 96px; bottom: 64px; color: #6f6f6a; font-size: 15px; letter-spacing: 2px; text-transform: uppercase; }
</style>
</head>
<body>
<div class="lockup"><div class="dot"></div><h1>${escape(title)}</h1></div>
<div class="site">degreat.co.uk</div>
<script>
const h1 = document.querySelector("h1");
for (const [size, lines] of [[120, 1], [92, 2], [72, 2], [60, 3], [48, 4]]) {
  h1.style.fontSize = size + "px";
  if (h1.scrollWidth <= h1.clientWidth && h1.offsetHeight <= size * 1.04 * lines + 2) break;
}
</script>
</body>
</html>
`;
}

const keyOf = (html: string) => createHash("sha256").update(html).digest("hex").slice(0, 12);

async function main() {
  const flags = new Set(process.argv.slice(2));
  const check = flags.has("--check");
  mkdirSync(AUTO_OG_DIR, { recursive: true });

  const wanted = new Map<string, string>(); // file name -> html
  for (const post of readChapters({ ownImagesOnly: true })) {
    if (post.image) continue;
    const html = design(post.title);
    wanted.set(`${post.slug}.${keyOf(html)}.jpg`, html);
  }

  const have = readdirSync(AUTO_OG_DIR).filter((f) => f.endsWith(".jpg"));
  const stale = have.filter((f) => !wanted.has(f));
  const missing = [...wanted.keys()].filter((f) => flags.has("--force") || !have.includes(f));

  if (check) {
    for (const f of wanted.keys()) console.log(`${have.includes(f) ? "ok     " : "missing"}  ${f}`);
    for (const f of stale) console.log(`stale    ${f}`);
    process.exit(missing.length || stale.length ? 1 : 0);
  }

  for (const f of stale) rmSync(join(AUTO_OG_DIR, f));
  if (missing.length) {
    const tmp = mkdtempSync(join(tmpdir(), "og-placeholder-"));
    try {
      for (const f of missing) {
        const html = join(tmp, "card.html");
        const png = join(tmp, "card.png");
        writeFileSync(html, wanted.get(f)!);
        rmSync(png, { force: true });
        await renderPng(html, png);
        const bytes = await publishJpeg(png, join(AUTO_OG_DIR, f));
        console.log(`og: ${f} (${Math.round(bytes / 1000)} kB)`);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (stale.length) console.log(`og: removed ${stale.length} stale`);
}

await main();
