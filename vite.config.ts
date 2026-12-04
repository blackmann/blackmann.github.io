import mdx from "@mdx-js/rollup";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import remarkFrontmatter from "remark-frontmatter";
import { defineConfig, type Plugin } from "vite";
import { CONTENT_DIR, readChapters } from "./content.ts";

// `virtual:chapters` is the ordered manifest: metadata for every page up
// front, plus a lazy import for each page's compiled MDX (one chunk per page).
function chapters(): Plugin {
  const id = "virtual:chapters";
  const resolved = "\0" + id;
  return {
    name: "chapters",
    resolveId: (source) => (source === id ? resolved : undefined),
    load(source) {
      if (source !== resolved) return;
      const items = readChapters().map(({ file, ...meta }) => {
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

export default defineConfig({
  plugins: [
    chapters(),
    mdx({ remarkPlugins: [remarkFrontmatter] }),
    tailwindcss(),
    reactRouter(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
});
