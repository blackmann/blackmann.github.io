// OG image studio, the dev server half (the page is app/routes/og.tsx, /_og).
//
// Each post gets a folder, og/<slug>/:
//   v1.html, v1.png, …   every design an agent made; the HTML is the source,
//                        the PNG is rendered from it with headless Chrome
//   refs/                images attached to chat messages
//   threads/<id>.json    conversations with Claude Code or Codex
//
// A thread is one agent session: each message runs the CLI again with
// --resume, so the agent remembers the thread. "Use" publishes a version as an
// optimized JPEG, public/og/<slug>.jpg, and sets `image:` in the post's
// frontmatter. The PNG renders stay here as the lossless working copies.

import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import sharp from "sharp";
import type { Plugin } from "vite";
import { readChapters, type ChapterMeta } from "./content.ts";

const ROOT = import.meta.dirname;
const OG_DIR = resolve(ROOT, "og");
const PUBLIC_OG = resolve(ROOT, "public/og");
const WIDTH = 1200;
const HEIGHT = 630;
/** Published images stay under this; some unfurlers give up on large ones. */
const MAX_BYTES = 300_000;

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

export type Agent = "claude" | "codex";

export type Step = { tool: string; detail: string };

export type Message =
  | { role: "user"; text: string; images: string[]; at: string }
  | {
      role: "agent";
      text: string;
      steps: Step[];
      versions: number[];
      at: string;
      seconds?: number;
      error?: string;
    };

export type Thread = {
  id: string;
  agent: Agent;
  title: string;
  session?: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
};

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
};

// ---------- files ----------

const postDir = (slug: string) => join(OG_DIR, slug);
const threadFile = (slug: string, id: string) => join(postDir(slug), "threads", `${id}.json`);

function readThread(slug: string, id: string): Thread | null {
  const file = threadFile(slug, id);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

function writeThread(slug: string, thread: Thread) {
  thread.updatedAt = new Date().toISOString();
  mkdirSync(join(postDir(slug), "threads"), { recursive: true });
  writeFileSync(threadFile(slug, thread.id), JSON.stringify(thread, null, 2) + "\n");
}

function listThreads(slug: string) {
  const dir = join(postDir(slug), "threads");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Thread)
    .map(({ messages, ...t }) => ({ ...t, messages: messages.length }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Version numbers with an HTML source, in order. */
function versions(slug: string): number[] {
  const dir = postDir(slug);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => /^v(\d+)\.html$/.exec(f))
    .filter((m) => m !== null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
}

const mtime = (file: string) => (existsSync(file) ? statSync(file).mtimeMs : 0);

/** The post's frontmatter `image:`, if any. */
function frontmatterImage(post: ChapterMeta): string | null {
  const raw = readFileSync(post.file, "utf8");
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  const line = fm && /^image:\s*["']?([^"'\n]+)["']?\s*$/m.exec(fm[1]);
  return line ? line[1].trim() : null;
}

/** Set (or replace) `image:` in the post's frontmatter, leaving the rest as written. */
function setFrontmatterImage(post: ChapterMeta, url: string) {
  const raw = readFileSync(post.file, "utf8");
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!fm) throw new Error(`${post.file} has no frontmatter`);
  const body = /^image:.*$/m.test(fm[1])
    ? fm[1].replace(/^image:.*$/m, `image: ${url}`)
    : `${fm[1]}\nimage: ${url}`;
  writeFileSync(post.file, raw.replace(fm[1], body));
}

// ---------- rendering ----------

function chrome(): string {
  const found = CHROME_PATHS.find((p) => p && existsSync(p));
  if (!found) throw new Error("No Chrome found to render with. Set CHROME_PATH.");
  return found;
}

export function renderPng(html: string, png: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(chrome(), [
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--force-device-scale-factor=1",
      `--window-size=${WIDTH},${HEIGHT}`,
      // Gives web fonts and images time to load before the shot.
      "--virtual-time-budget=4000",
      `--screenshot=${png}`,
      `file://${html}`,
    ]);
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0 && existsSync(png) ? done() : fail(new Error(`render failed: ${err.slice(-400)}`)),
    );
  });
}

/** Render every version whose HTML is newer than its PNG. Returns what changed. */
async function renderStale(slug: string): Promise<number[]> {
  const changed: number[] = [];
  for (const v of versions(slug)) {
    const html = join(postDir(slug), `v${v}.html`);
    const png = join(postDir(slug), `v${v}.png`);
    if (mtime(png) >= mtime(html)) continue;
    await renderPng(html, png);
    changed.push(v);
  }
  return changed;
}

/**
 * The published image: a JPEG (mozjpeg, progressive) at the highest quality
 * that fits MAX_BYTES. Colour is kept at full resolution (4:4:4) so text edges
 * stay clean.
 */
export async function publishJpeg(png: string, jpg: string): Promise<number> {
  let data: Buffer | undefined;
  for (const quality of [88, 82, 76, 70, 62, 54]) {
    data = await sharp(png)
      .resize(WIDTH, HEIGHT, { fit: "cover" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality, mozjpeg: true, progressive: true, chromaSubsampling: "4:4:4" })
      .toBuffer();
    if (data.length <= MAX_BYTES) break;
  }
  writeFileSync(jpg, data!);
  return data!.length;
}

// ---------- the agents ----------

/** Shared @font-face rules, so designs can use the site's fonts. */
function ensureFonts() {
  const file = join(OG_DIR, "fonts.css");
  if (existsSync(file)) return;
  mkdirSync(OG_DIR, { recursive: true });
  writeFileSync(
    file,
    [
      "/* The site's fonts, for OG designs: link ../fonts.css from og/<slug>/vN.html. */",
      '@import "../node_modules/@fontsource-variable/fraunces/opsz.css";',
      '@import "../node_modules/@fontsource-variable/literata/opsz.css";',
      '@import "../node_modules/@fontsource-variable/literata/opsz-italic.css";',
      '@import "../node_modules/allo-font/allo.css";',
      '@import "../node_modules/@fontsource/maple-mono/500.css";',
      "",
    ].join("\n"),
  );
}

function brief(post: ChapterMeta, next: number): string {
  const dir = relative(ROOT, postDir(post.slug));
  return `You are designing the Open Graph (social share) image for a blog post, in a dev tool that shows your work to the author as you go. You are talking with the author over several messages; keep replies short and conversational.

The post: "${post.title}" — ${post.description || "(no description)"}
Source: ${relative(ROOT, post.file)} · URL: https://degreat.co.uk/${post.slug}

How to make a design:
- Each design is one self-contained HTML file at ${dir}/vN.html, laid out at exactly ${WIDTH}×${HEIGHT}px (set html/body to that size, margin 0, overflow hidden). The next free number is v${next}; count up from there.
- Never edit an existing vN.html. When asked to change one, write the result as the next version so the old one stays.
- The studio renders each file to ${dir}/vN.png with headless Chrome a few seconds after you write it. If you can view images, look at that PNG to check your work before you reply.
- Fonts: <link rel="stylesheet" href="../fonts.css"> gives you the site's fonts: "Fraunces Variable" (headings), "Literata Variable" (body), "Allo" (UI), "Maple Mono" (code). app/app.css has the site's colours (--bg, --fg, --accent, …).
- No external network requests. Images the author attached are in ${dir}/refs/; reference them relatively if you use them in a design.
- Only write inside ${dir}/. Don't touch other files.
- Unless asked for a number, make one design per request; make 2–3 when exploring directions at the start.
- When you reply, name the versions you made (e.g. "v3") and say in a sentence or two what each one does.`;
}

function prompt(text: string, images: string[], slug: string): string {
  if (!images.length) return text;
  const paths = images.map((i) => `- ${relative(ROOT, join(postDir(slug), i))}`).join("\n");
  return `${text}\n\nAttached images (read them):\n${paths}`;
}

type Event =
  | { kind: "session"; id: string }
  | { kind: "step"; step: Step }
  | { kind: "text"; text: string }
  | { kind: "wrote" };

const short = (p: unknown) => (typeof p === "string" ? relative(ROOT, resolve(ROOT, p)) : "");

/** Claude Code's stream-json, reduced to what the thread shows. */
function claudeEvents(line: any): Event[] {
  const out: Event[] = [];
  if (line.type === "system" && line.subtype === "init") out.push({ kind: "session", id: line.session_id });
  if (line.type === "assistant") {
    for (const block of line.message?.content ?? []) {
      if (block.type === "text" && block.text.trim()) out.push({ kind: "text", text: block.text });
      if (block.type === "tool_use") {
        const input = block.input ?? {};
        const detail = short(input.file_path) || input.pattern || input.command || "";
        out.push({ kind: "step", step: { tool: block.name, detail: String(detail).slice(0, 200) } });
      }
    }
  }
  if (line.type === "user") out.push({ kind: "wrote" });
  return out;
}

/** Codex's --json events, reduced the same way. */
function codexEvents(line: any): Event[] {
  const out: Event[] = [];
  if (line.type === "thread.started" && line.thread_id) out.push({ kind: "session", id: line.thread_id });
  const item = line.item;
  if (line.type === "item.completed" && item) {
    if (item.type === "agent_message" && item.text) out.push({ kind: "text", text: item.text });
    if (item.type === "command_execution") {
      // Codex wraps every command in `/bin/zsh -lc '…'`.
      const command = String(item.command ?? "").replace(/^\S+\s+-lc\s+(['"])([\s\S]*)\1$/, "$2");
      out.push({ kind: "step", step: { tool: "Run", detail: command.slice(0, 200) } });
      out.push({ kind: "wrote" });
    }
    if (item.type === "file_change") {
      for (const c of item.changes ?? []) {
        out.push({ kind: "step", step: { tool: c.kind === "add" ? "Write" : "Edit", detail: short(c.path) } });
      }
      out.push({ kind: "wrote" });
    }
  }
  return out;
}

function agentCommand(thread: Thread, post: ChapterMeta, text: string, images: string[]) {
  const first = !thread.session;
  const next = (versions(post.slug).at(-1) ?? 0) + 1;
  const message = prompt(text, images, post.slug);
  if (thread.agent === "claude") {
    const args = [
      "-p",
      first ? message : `${message}\n\n(The next free version number is v${next}.)`,
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      "--allowedTools",
      "Read,Write,Edit,Glob,Grep",
      "--disallowedTools",
      "Bash",
      "--append-system-prompt",
      brief(post, next),
    ];
    if (!first) args.push("--resume", thread.session!);
    return { bin: "claude", args, events: claudeEvents };
  }
  const attach = images.flatMap((i) => ["-i", join(postDir(post.slug), i)]);
  const body = first
    ? `${brief(post, next)}\n\n---\n\nThe author says:\n${message}`
    : `${message}\n\n(The next free version number is v${next}.)`;
  // `--` ends the options: -i takes several files and would swallow the prompt.
  const args = first
    ? ["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", "-C", ROOT, ...attach, "--", body]
    : ["exec", "resume", thread.session!, "--json", "--skip-git-repo-check",
       "-c", 'sandbox_mode="workspace-write"', ...attach, "--", body];
  return { bin: "codex", args, events: codexEvents };
}

const running = new Map<string, ChildProcess>();
const runKey = (slug: string, id: string) => `${slug}/${id}`;

function run(post: ChapterMeta, thread: Thread, text: string, images: string[]) {
  const slug = post.slug;
  ensureFonts();
  mkdirSync(postDir(slug), { recursive: true });
  const before = new Set(versions(slug));
  const started = Date.now();
  const { bin, args, events } = agentCommand(thread, post, text, images);

  thread.messages.push({ role: "user", text, images, at: new Date().toISOString() });
  const reply: Extract<Message, { role: "agent" }> = {
    role: "agent",
    text: "",
    steps: [],
    versions: [],
    at: new Date().toISOString(),
  };
  thread.messages.push(reply);
  if (thread.messages.length === 2) thread.title = text.split("\n")[0].slice(0, 60) || "Untitled";
  writeThread(slug, thread);

  const child = spawn(bin, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  running.set(runKey(slug, thread.id), child);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-2000)));

  // Renders run one at a time; new files are picked up on the next pass.
  let rendering = Promise.resolve();
  const render = () => {
    rendering = rendering.then(async () => {
      try {
        await renderStale(slug);
      } catch (e) {
        reply.steps.push({ tool: "Render", detail: String((e as Error).message) });
      }
      const made = versions(slug).filter((v) => !before.has(v) && existsSync(join(postDir(slug), `v${v}.png`)));
      reply.versions = made;
      writeThread(slug, thread);
    });
    return rendering;
  };

  createInterface({ input: child.stdout }).on("line", (raw) => {
    let line: unknown;
    try {
      line = JSON.parse(raw);
    } catch {
      return;
    }
    for (const e of events(line)) {
      if (e.kind === "session") thread.session = e.id;
      if (e.kind === "step") reply.steps.push(e.step);
      if (e.kind === "text") reply.text = reply.text ? `${reply.text}\n\n${e.text}` : e.text;
      if (e.kind === "wrote") void render();
    }
    writeThread(slug, thread);
  });

  child.on("error", (e) => {
    reply.error = `Could not start ${bin}: ${e.message}`;
  });
  child.on("close", async (code, signal) => {
    await render();
    running.delete(runKey(slug, thread.id));
    reply.seconds = Math.round((Date.now() - started) / 1000);
    if (signal) reply.error ??= "Stopped.";
    else if (code !== 0) reply.error ??= stderr.trim().split("\n").slice(-4).join("\n") || `${bin} exited with ${code}`;
    writeThread(slug, thread);
  });
}

// ---------- the dev server ----------

export function ogStudioDevServer(): Plugin {
  return {
    name: "og-studio-dev",
    apply: "serve",
    configureServer(server) {
      const posts = () => readChapters({ drafts: true });
      server.httpServer?.on("close", () => running.forEach((c) => c.kill()));

      server.middlewares.use("/__og", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://x");
        const path = url.pathname.replace(/\/+$/, "");
        const json = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(body));
        };
        const raw = async () => {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          return Buffer.concat(chunks);
        };
        const body = async () => JSON.parse((await raw()).toString("utf8") || "{}");
        const post = () => {
          const found = posts().find((p) => p.slug === url.searchParams.get("slug"));
          if (!found) throw Object.assign(new Error("no such post"), { status: 404 });
          return found;
        };

        try {
          if (path === "/posts") {
            return json(200, {
              posts: posts().map((p) => ({
                slug: p.slug,
                title: p.title,
                description: p.description,
                date: p.date,
                file: relative(ROOT, p.file),
                image: frontmatterImage(p),
                versions: versions(p.slug).length,
              })),
            });
          }

          if (path === "/threads" && req.method === "GET") return json(200, { threads: listThreads(post().slug) });

          if (path === "/threads" && req.method === "POST") {
            const { agent } = await body();
            const now = new Date().toISOString();
            const thread: Thread = {
              id: randomUUID().slice(0, 8),
              agent: agent === "codex" ? "codex" : "claude",
              title: "New thread",
              createdAt: now,
              updatedAt: now,
              messages: [],
            };
            writeThread(post().slug, thread);
            return json(200, { thread });
          }

          if (path === "/thread") {
            const slug = post().slug;
            const id = url.searchParams.get("id") ?? "";
            const thread = readThread(slug, id);
            if (!thread) return json(404, { error: "no such thread" });
            return json(200, { thread, running: running.has(runKey(slug, id)) });
          }

          if (path === "/versions") {
            const slug = post().slug;
            return json(200, {
              versions: versions(slug).map((v) => ({
                v,
                png: existsSync(join(postDir(slug), `v${v}.png`)),
                at: mtime(join(postDir(slug), `v${v}.html`)),
              })),
            });
          }

          if (path === "/send" && req.method === "POST") {
            const p = post();
            const id = url.searchParams.get("id") ?? "";
            const thread = readThread(p.slug, id);
            if (!thread) return json(404, { error: "no such thread" });
            if (running.has(runKey(p.slug, id))) return json(409, { error: "the agent is still working" });
            const { text, images } = await body();
            const refs = (Array.isArray(images) ? images : []).filter(
              (i): i is string => typeof i === "string" && /^refs\/[\w.-]+$/.test(i),
            );
            if (!String(text ?? "").trim() && !refs.length) return json(400, { error: "empty message" });
            run(p, thread, String(text ?? "").trim(), refs);
            return json(200, { ok: true });
          }

          if (path === "/stop" && req.method === "POST") {
            running.get(runKey(post().slug, url.searchParams.get("id") ?? ""))?.kill("SIGTERM");
            return json(200, { ok: true });
          }

          if (path === "/upload" && req.method === "POST") {
            const slug = post().slug;
            const type = String(req.headers["content-type"] ?? "");
            const ext = Object.entries(MIME).find(([, m]) => m === type)?.[0];
            if (!ext || !type.startsWith("image/")) return json(415, { error: `not an image: ${type}` });
            const data = await raw();
            const name = `${createHash("sha256").update(data).digest("hex").slice(0, 12)}${ext}`;
            mkdirSync(join(postDir(slug), "refs"), { recursive: true });
            writeFileSync(join(postDir(slug), "refs", name), data);
            return json(200, { image: `refs/${name}` });
          }

          if (path === "/use" && req.method === "POST") {
            const p = post();
            const { v, frontmatter } = await body();
            const png = join(postDir(p.slug), `v${Number(v)}.png`);
            if (!existsSync(png)) return json(404, { error: `v${v} has no render` });
            mkdirSync(PUBLIC_OG, { recursive: true });
            const bytes = await publishJpeg(png, join(PUBLIC_OG, `${p.slug}.jpg`));
            // An image published before the studio wrote JPEGs.
            rmSync(join(PUBLIC_OG, `${p.slug}.png`), { force: true });
            if (frontmatter) setFrontmatterImage(p, `/og/${p.slug}.jpg`);
            return json(200, { image: `/og/${p.slug}.jpg`, bytes });
          }

          // Files under og/<slug>/: renders, sources, attachments.
          const file = /^\/file\/([\w-]+)\/((?:refs\/)?[\w.-]+)$/.exec(path);
          if (file) {
            const target = join(postDir(file[1]), file[2]);
            if (!target.startsWith(OG_DIR) || !existsSync(target)) return json(404, { error: "not found" });
            res.setHeader("content-type", MIME[extname(target)] ?? "application/octet-stream");
            res.setHeader("cache-control", "no-cache");
            return res.end(readFileSync(target));
          }

          json(404, { error: "unknown" });
        } catch (e) {
          json((e as { status?: number }).status ?? 500, { error: String((e as Error).message ?? e) });
        }
      });
    },
  };
}
