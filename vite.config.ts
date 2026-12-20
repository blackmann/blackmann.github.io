import { fileURLToPath } from "node:url";
import mdx from "@mdx-js/rollup";
import rehypeShiki from "@shikijs/rehype";
import rehypeRaw from "rehype-raw";
import {
  transformerNotationDiff,
  transformerNotationHighlight,
} from "@shikijs/transformers";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import type { ShikiTransformer } from "shiki";
import { defineConfig, type Plugin } from "vite";
import { CONTENT_DIR, readChapters } from "./content.ts";
import rehypeSidenotes from "./rehype-sidenotes.ts";
import rehypeHeadingIds from "./rehype-heading-ids.ts";

// `virtual:chapters` is the ordered manifest: metadata for every page up
// front, plus a lazy import for each page's compiled MDX (one chunk per page).
function chapters(): Plugin {
  const id = "virtual:chapters";
  const resolved = "\0" + id;
  let drafts = false;
  return {
    name: "chapters",
    // Drafts (`published: false`) only show on the dev server.
    configResolved(config) {
      drafts = config.command === "serve";
    },
    resolveId: (source) => (source === id ? resolved : undefined),
    load(source) {
      if (source !== resolved) return;
      const items = readChapters({ drafts }).map(({ file, ...meta }) => {
        this.addWatchFile(file);
        return `{ ...${JSON.stringify(meta)}, load: () => import(${JSON.stringify(file)}) }`;
      });
      return `export const chapters = [\n${items.join(",\n")}\n];`;
    },
    configureServer(server) {
      // Adding, removing or editing a page regenerates the manifest.
      const refresh = (file: string) => {
        if (!file.startsWith(CONTENT_DIR)) return;
        const mod = server.moduleGraph.getModuleById(resolved);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", refresh).on("unlink", refresh);
    },
  };
}

// Node types MDX adds to the tree (same list as `nodeTypes` in @mdx-js/mdx).
const MDX_NODES = [
  "mdxFlowExpression",
  "mdxJsxFlowElement",
  "mdxJsxTextElement",
  "mdxTextExpression",
  "mdxjsEsm",
];

// Lets CSS size the line-number gutter to the widest number, and hide it for
// one-line snippets.
const lineCount: ShikiTransformer = {
  name: "line-count",
  pre(node) {
    const lines = this.lines.length;
    node.properties["data-lines"] = lines;
    node.properties.style =
      `${node.properties.style ?? ""};--ln-digits:${String(lines).length}`;
  },
};

export default defineConfig({
  plugins: [
    chapters(),
    mdx({
      remarkPlugins: [remarkFrontmatter, remarkGfm],
      rehypePlugins: [
        // Raw HTML in .md posts (<img>, <video>, <div class>) becomes real
        // elements; MDX's own nodes pass through untouched.
        [rehypeRaw, { passThrough: MDX_NODES }],
        [
          rehypeShiki,
          {
            // Same themes as blackmann.github.io.
            themes: { light: "snazzy-light", dark: "vitesse-dark" },
            // Colours go into --shiki-light / --shiki-dark; app.css picks one.
            defaultColor: false,
            defaultLanguage: "text",
            fallbackLanguage: "text",
            addLanguageClass: true,
            lazy: true,
            transformers: [
              transformerNotationDiff(),
              transformerNotationHighlight(),
              lineCount,
            ],
          },
        ],
        rehypeSidenotes,
        rehypeHeadingIds,
      ],
    }),
    tailwindcss(),
    reactRouter(),
  ],
  resolve: {
    tsconfigPaths: true,
    // tsconfig paths only cover TS files; MDX imports need the alias too.
    alias: { "~": fileURLToPath(new URL("./app", import.meta.url)) },
  },
});
