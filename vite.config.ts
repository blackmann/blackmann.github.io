import { fileURLToPath } from "node:url";
import mdx from "@mdx-js/rollup";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { CONTENT_DIR, readChapters } from "./content.ts";
import { mdxOptions } from "./mdx.config.ts";
import { NARRATION_DIR, narrationDevServer, storedKeys } from "./narrate.ts";
import { ogStudioDevServer } from "./og-studio.ts";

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
        // The post's narration (narrate.ts), if it has one.
        const key = storedKeys(meta.slug)[0];
        const narration = key ? `/narration/${meta.slug}.${key}.json` : undefined;
        return `{ ...${JSON.stringify({ ...meta, narration })}, load: () => import(${JSON.stringify(file)}) }`;
      });
      return `export const chapters = [\n${items.join(",\n")}\n];`;
    },
    configureServer(server) {
      // Adding, removing or editing a page regenerates the manifest. New
      // narration does too, without a reload (the studio is open then).
      const refresh = (file: string) => {
        const page = file.startsWith(CONTENT_DIR);
        if (!page && !file.startsWith(NARRATION_DIR)) return;
        const mod = server.moduleGraph.getModuleById(resolved);
        if (mod) server.moduleGraph.invalidateModule(mod);
        if (page) server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", refresh).on("unlink", refresh);
    },
  };
}

export default defineConfig({
  plugins: [
    chapters(),
    narrationDevServer(),
    ogStudioDevServer(),
    mdx(mdxOptions),
    tailwindcss(),
    reactRouter(),
  ],
  server: {
    // The Python venv, the chat's canvases and the OG studio's working files
    // (og/, see og-studio.ts) are not part of the site.
    watch: { ignored: ["**/.venv/**", "**/.chat/**", "**/og/**"] },
  },
  resolve: {
    tsconfigPaths: true,
    // tsconfig paths only cover TS files; MDX imports need the alias too.
    alias: { "~": fileURLToPath(new URL("./app", import.meta.url)) },
  },
});
