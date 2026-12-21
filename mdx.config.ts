// How posts are compiled: shared by vite.config.ts and narrate.ts.
import rehypeShiki from "@shikijs/rehype";
import rehypeRaw from "rehype-raw";
import {
  transformerNotationDiff,
  transformerNotationHighlight,
} from "@shikijs/transformers";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import type { ShikiTransformer } from "shiki";
import type { Options as MdxOptions } from "@mdx-js/rollup";
import rehypeSidenotes from "./rehype-sidenotes.ts";
import rehypeHeadingIds from "./rehype-heading-ids.ts";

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

// Also used by narrate.ts, which renders posts outside the app.
export const mdxOptions: MdxOptions = {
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
};
