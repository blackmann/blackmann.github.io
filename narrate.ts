// Narration: Kokoro reads each post aloud. For every post this renders the
// page the way the site does, collects the spoken words (app/lib/narration.ts,
// the same code the browser runs), and keys them with the model, voice and
// speed. A post is only generated again when its key changes.
//
//   node narrate.ts            generate missing and changed posts
//   node narrate.ts --check    list each post's state; exit 1 if any is behind
//   node narrate.ts --drafts   include drafts (`published: false`)
//   node narrate.ts <slug>…    only these posts (--force: even if current)
//
// Output, committed with the site: public/narration/<slug>.<key>.mp3 and a
// .json beside it with each word's start and end time.

import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  statSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import type { Plugin, ViteDevServer } from "vite";
import { readChapters, type ChapterMeta } from "./content.ts";
import { bare, chunksOf, collectWords } from "./app/lib/narration.ts";

const ROOT = import.meta.dirname;
export const NARRATION_DIR = resolve(ROOT, "public/narration");
const SETTINGS_FILE = resolve(ROOT, "narration.config.json");
const KOKORO_PY = resolve(ROOT, "kokoro-worker.py");
export const MODEL = "kokoro-82m-v1.0";
/** Silence between paragraphs, in seconds. */
const GAP = 0.6;

export type Settings = { voice: string; speed: number };
const DEFAULT_SETTINGS: Settings = { voice: "af_heart", speed: 1 };

export function readSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(SETTINGS_FILE, "utf8")) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function writeSettings(settings: Settings) {
  const clean = { voice: String(settings.voice), speed: Number(settings.speed) };
  writeFileSync(SETTINGS_FILE, JSON.stringify(clean, null, 2) + "\n");
}

/** What a narration .json holds. Times are in seconds. */
export type NarrationFile = {
  v: 1;
  slug: string;
  key: string;
  model: string;
  voice: string;
  speed: number;
  duration: number;
  audio: string;
  words: [text: string, start: number, end: number][];
};

type SpokenWord = { text: string; block: number; sentence: number };

// ---------- the words of a post ----------

type Loader = (id: string) => Promise<Record<string, any>>;

/** Renders a post (header and body) and returns its spoken words. */
export async function wordsOf(
  post: ChapterMeta,
  load: Loader,
): Promise<SpokenWord[]> {
  const [{ default: Content }, { mdxComponents }] = await Promise.all([
    load(post.file),
    load("/app/components/mdx.ts"),
  ]);
  // Mirrors the article in the reader and studio (the .chapter-meta line is
  // not spoken, so it is left out here).
  const html = renderToStaticMarkup(
    h(
      "article",
      null,
      h(
        "header",
        { className: "chapter-header" },
        h("h1", null, post.title),
        post.description &&
          h("p", { className: "chapter-description" }, post.description),
      ),
      h("div", { className: "prose" }, h(Content, { components: mdxComponents })),
    ),
  );
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const article = document.querySelector("article") as unknown as Element;
  // The parser splits text at entities ("I&#x27;m" is three nodes); the
  // browser keeps it whole.
  article.normalize();
  return collectWords(article).map(({ text, block, sentence }) => ({
    text,
    block,
    sentence,
  }));
}

export function keyOf(words: { text: string }[], settings: Settings) {
  return createHash("sha256")
    .update(
      [MODEL, settings.voice, settings.speed.toFixed(2), words.map((w) => w.text).join(" ")].join("\n"),
    )
    .digest("hex")
    .slice(0, 12);
}

// ---------- what is on disk ----------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Keys of the narration files stored for a post, newest first. */
export function storedKeys(slug: string): string[] {
  if (!existsSync(NARRATION_DIR)) return [];
  const pattern = new RegExp(`^${escape(slug)}\\.([0-9a-f]{12})\\.json$`);
  return readdirSync(NARRATION_DIR)
    .map((f) => pattern.exec(f)?.[1])
    .filter((k): k is string => !!k);
}

export type State = "current" | "stale" | "missing";

export function stateOf(slug: string, key: string): State {
  const keys = storedKeys(slug);
  if (keys.includes(key)) return "current";
  return keys.length ? "stale" : "missing";
}

function removeStored(slug: string, keep?: string) {
  for (const key of storedKeys(slug)) {
    if (key === keep) continue;
    for (const ext of ["json", "mp3"])
      rmSync(join(NARRATION_DIR, `${slug}.${key}.${ext}`), { force: true });
  }
}

// ---------- Kokoro ----------

type Job = {
  voice: string;
  speed: number;
  gap: number;
  chunks: string[];
  out: string;
};
type JobResult = {
  duration: number;
  chunks: [text: string, start: number, end: number][][];
};

/** One long-lived kokoro-worker.py process; jobs run one at a time. */
export class Kokoro {
  private proc: ChildProcess | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = new Map<
    number,
    { resolve: (r: JobResult) => void; reject: (e: Error) => void; progress?: (p: number) => void }
  >();
  private nextId = 1;
  private log = "";

  private start() {
    if (this.proc) return this.proc;
    const proc = spawn("uv", ["run", "--quiet", KOKORO_PY], {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });
    proc.stderr!.on("data", (d) => {
      this.log = (this.log + d).slice(-4000);
    });
    createInterface({ input: proc.stdout! }).on("line", (line) => {
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const job = this.waiting.get(msg.id);
      if (!job) return;
      if ("progress" in msg) return job.progress?.(msg.progress);
      this.waiting.delete(msg.id);
      if (msg.ok) job.resolve(msg);
      else job.reject(new Error(`kokoro: ${msg.error}`));
    });
    proc.on("error", (e) => this.fail(e));
    proc.on("exit", (code) =>
      this.fail(new Error(`kokoro-worker.py exited (${code}):\n${this.log.trim()}`)),
    );
    this.proc = proc;
    return proc;
  }

  private fail(error: Error) {
    this.proc = null;
    for (const job of this.waiting.values()) job.reject(error);
    this.waiting.clear();
  }

  run(job: Job, progress?: (p: number) => void): Promise<JobResult> {
    const result = this.queue.then(
      () =>
        new Promise<JobResult>((resolve, reject) => {
          const id = this.nextId++;
          this.waiting.set(id, { resolve, reject, progress });
          this.start().stdin!.write(JSON.stringify({ id, ...job }) + "\n");
        }),
    );
    this.queue = result.catch(() => {});
    return result;
  }

  close() {
    this.proc?.stdin?.end();
    this.proc = null;
  }
}

// ---------- matching Kokoro's tokens to our words ----------

/**
 * Start and end of each word. Kokoro tokenises its own way ("didn't" is
 * "did" + "n't", punctuation stands alone), so tokens are matched to words
 * letter by letter, one chunk (paragraph) at a time. Words no token landed
 * on share the time between their neighbours.
 */
export function align(
  words: { text: string; block: number }[],
  chunks: JobResult["chunks"],
): [number, number][] {
  const times = words.map((): [number, number] => [NaN, NaN]);
  let wi = 0;
  for (const tokens of chunks) {
    const first = wi;
    const block = words[wi]?.block;
    while (wi < words.length && words[wi].block === block) wi++;
    let stream = "";
    const owner: number[] = [];
    for (let k = first; k < wi; k++) {
      const b = bare(words[k].text);
      stream += b;
      for (let c = 0; c < b.length; c++) owner.push(k);
    }
    let cursor = 0;
    for (const [text, start, end] of tokens) {
      const b = bare(text);
      if (!b) continue;
      const at = stream.indexOf(b, cursor);
      if (at < 0 || at - cursor > 40) continue;
      for (let c = at; c < at + b.length; c++) {
        const t = times[owner[c]];
        t[0] = Number.isNaN(t[0]) ? start : Math.min(t[0], start);
        t[1] = Number.isNaN(t[1]) ? end : Math.max(t[1], end);
      }
      cursor = at + b.length;
    }
  }
  // Fill words without a time, spreading them over the gap they sit in.
  for (let i = 0; i < times.length; i++) {
    if (!Number.isNaN(times[i][0])) continue;
    let j = i;
    while (j < times.length && Number.isNaN(times[j][0])) j++;
    const from = i > 0 ? times[i - 1][1] : 0;
    const to = j < times.length ? times[j][0] : from + 0.3 * (j - i);
    const step = (to - from) / (j - i);
    for (let k = i; k < j; k++) times[k] = [from + step * (k - i), from + step * (k - i + 1)];
    i = j - 1;
  }
  return times.map(([s, e]) => [round(s), round(e)]);
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function toMp3(wav: string, mp3: string) {
  return new Promise<void>((resolve, reject) => {
    const ff = spawn(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-i", wav, "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "48k", mp3],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let err = "";
    ff.stderr.on("data", (d) => (err += d));
    ff.on("error", reject);
    ff.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg: ${err}`))));
  });
}

/** Speaks words into a WAV file; returns each word's times. */
export async function speak(
  kokoro: Kokoro,
  words: SpokenWord[],
  settings: Settings,
  out: string,
  progress?: (p: number) => void,
) {
  const result = await kokoro.run(
    { voice: settings.voice, speed: settings.speed, gap: GAP, chunks: chunksOf(words), out },
    progress,
  );
  return { duration: result.duration, times: align(words, result.chunks) };
}

/** Generates a post's narration and replaces any older one. */
export async function narrate(
  kokoro: Kokoro,
  slug: string,
  words: SpokenWord[],
  settings: Settings,
  progress?: (p: number) => void,
): Promise<NarrationFile> {
  const key = keyOf(words, settings);
  mkdirSync(NARRATION_DIR, { recursive: true });
  const wav = join(tmpdir(), `narrate-${slug}-${process.pid}-${Date.now()}.wav`);
  try {
    const { duration, times } = await speak(kokoro, words, settings, wav, progress);
    const audio = `${slug}.${key}.mp3`;
    await toMp3(wav, join(NARRATION_DIR, audio));
    const file: NarrationFile = {
      v: 1,
      slug,
      key,
      model: MODEL,
      voice: settings.voice,
      speed: settings.speed,
      duration,
      audio,
      words: words.map((w, i) => [w.text, ...times[i]]),
    };
    writeFileSync(join(NARRATION_DIR, `${slug}.${key}.json`), JSON.stringify(file));
    removeStored(slug, key);
    return file;
  } finally {
    rmSync(wav, { force: true });
  }
}

// ---------- the dev server: endpoints for the studio ----------

/**
 * /__narration/* on the dev server, for the voice studio:
 *   GET  settings           PUT settings {voice, speed}
 *   GET  status             every post's key and state
 *   POST generate?slug=…    newline-delimited JSON progress, then the result
 *   POST preview            {words: [{text, block}], voice, speed} → audio + times
 *   GET  preview/<name>.wav
 */
export function narrationDevServer(): Plugin {
  let kokoro: Kokoro | null = null;
  const previews = join(tmpdir(), "narration-previews");
  return {
    name: "narration-dev",
    apply: "serve",
    configureServer(server: ViteDevServer) {
      const load: Loader = (id) => server.ssrLoadModule(id);
      const posts = () => readChapters({ drafts: true });
      const getKokoro = () => (kokoro ??= new Kokoro());
      server.httpServer?.on("close", () => kokoro?.close());

      // Narration files straight from disk: Vite's own public-file serving
      // only learns of a new file from its watcher, a moment after the
      // studio asks for it. Ranges, so Safari will play the audio.
      server.middlewares.use("/narration", (req, res, next) => {
        const name = decodeURIComponent((req.url ?? "").split("?")[0].slice(1));
        if (!/^[\w.-]+\.(json|mp3)$/.test(name)) return next();
        const file = join(NARRATION_DIR, name);
        if (!existsSync(file)) return next();
        const size = statSync(file).size;
        res.setHeader("content-type", name.endsWith(".mp3") ? "audio/mpeg" : "application/json");
        res.setHeader("accept-ranges", "bytes");
        res.setHeader("cache-control", "no-store");
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
        if (range && (range[1] || range[2])) {
          const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
          res.statusCode = 206;
          res.setHeader("content-range", `bytes ${start}-${end}/${size}`);
          res.setHeader("content-length", end - start + 1);
          createReadStream(file, { start, end }).pipe(res);
        } else {
          res.setHeader("content-length", size);
          createReadStream(file).pipe(res);
        }
      });

      server.middlewares.use("/__narration", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://x");
        const json = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(body));
        };
        const body = async () => {
          let raw = "";
          for await (const chunk of req) raw += chunk;
          return JSON.parse(raw || "{}");
        };
        try {
          const path = url.pathname.replace(/\/+$/, "");
          if (path === "/settings" && req.method === "GET") return json(200, readSettings());
          if (path === "/settings" && req.method === "PUT") {
            writeSettings({ ...readSettings(), ...(await body()) });
            return json(200, readSettings());
          }
          if (path === "/status") {
            const settings = readSettings();
            const out: Record<string, unknown> = {};
            for (const post of posts()) {
              const words = await wordsOf(post, load);
              const key = keyOf(words, settings);
              const stored = storedKeys(post.slug)[0];
              out[post.slug] = {
                key,
                state: stateOf(post.slug, key),
                words: words.length,
                file: stored ? `/narration/${post.slug}.${stored}.json` : null,
              };
            }
            return json(200, { settings, model: MODEL, posts: out });
          }
          if (path === "/generate" && req.method === "POST") {
            const post = posts().find((p) => p.slug === url.searchParams.get("slug"));
            if (!post) return json(404, { error: "no such post" });
            res.setHeader("content-type", "application/x-ndjson");
            const send = (m: unknown) => res.write(JSON.stringify(m) + "\n");
            send({ progress: 0 });
            try {
              const words = await wordsOf(post, load);
              const file = await narrate(getKokoro(), post.slug, words, readSettings(), (p) =>
                send({ progress: p }),
              );
              send({ done: true, file: `/narration/${post.slug}.${file.key}.json` });
            } catch (e) {
              send({ error: String((e as Error).message ?? e) });
            }
            return res.end();
          }
          if (path === "/preview" && req.method === "POST") {
            const { words, voice, speed } = await body();
            mkdirSync(previews, { recursive: true });
            const name = `${Date.now()}.wav`;
            const result = await speak(getKokoro(), words, { voice, speed }, join(previews, name));
            return json(200, { audio: `/__narration/preview/${name}`, ...result });
          }
          const wav = /^\/preview\/(\d+\.wav)$/.exec(path);
          if (wav) {
            const file = join(previews, wav[1]);
            if (!existsSync(file)) return json(404, { error: "gone" });
            res.setHeader("content-type", "audio/wav");
            return res.end(readFileSync(file));
          }
          json(404, { error: "unknown" });
        } catch (e) {
          json(500, { error: String((e as Error).message ?? e) });
        }
      });
    },
  };
}

// ---------- the command line ----------

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Generates each post in turn, reporting on stderr (which git shows from a
 * hook). In a terminal: one live line per post, with a bar, the time so far
 * and a guess at the time left for the whole run. Elsewhere (an editor's git,
 * CI logs): a plain line at each quarter, or every 15 s.
 */
async function generateAll(
  kokoro: Kokoro,
  todo: { post: ChapterMeta; words: SpokenWord[] }[],
  settings: Settings,
) {
  if (!todo.length) return;
  const out = process.stderr;
  const live = !!out.isTTY;
  const width = () => Math.max(40, Math.min(out.columns ?? 80, 100));
  const totalWords = todo.reduce((n, t) => n + t.words.length, 0);
  out.write(`narrating ${todo.length} post${todo.length > 1 ? "s" : ""} (${totalWords} words)\n`);

  const runStart = Date.now();
  let wordsDone = 0;
  let loaded = false;

  for (const [n, { post, words }] of todo.entries()) {
    const tag = `[${n + 1}/${todo.length}] ${post.slug}`;
    const started = Date.now();
    let progress = 0;
    let lastPlain = { at: started, quarter: -1 };

    // Words per second, once a post has been spoken (the model's start-up
    // counts against the first one only).
    const left = () => {
      const spent = Date.now() - runStart;
      if (!wordsDone && progress < 0.05) return "";
      const rate = (wordsDone + progress * words.length) / spent;
      const remaining = totalWords - wordsDone - progress * words.length;
      return rate > 0 ? ` · ~${clock(remaining / rate)} left` : "";
    };

    const draw = () => {
      const elapsed = clock(Date.now() - started);
      if (!loaded && progress === 0) {
        if (live) out.write(`\r\x1b[2K  ${tag}  loading Kokoro… ${elapsed}`);
        return;
      }
      if (live) {
        const pct = `${String(Math.floor(progress * 100)).padStart(3)}%`;
        const tail = `${pct} ${elapsed}${left()}`;
        const room = width() - tag.length - tail.length - 8;
        const size = Math.max(10, Math.min(30, room));
        const fill = Math.round(progress * size);
        const bar = "█".repeat(fill) + "░".repeat(size - fill);
        out.write(`\r\x1b[2K  ${tag}  ${bar} ${tail}`);
      } else {
        const quarter = Math.floor(progress * 4);
        if (quarter > lastPlain.quarter || Date.now() - lastPlain.at > 15_000) {
          lastPlain = { at: Date.now(), quarter };
          out.write(`  ${tag}: ${Math.floor(progress * 100)}% (${elapsed}${left()})\n`);
        }
      }
    };

    if (!live) out.write(`  ${tag}: ${words.length} words${loaded ? "" : ", loading Kokoro first"}\n`);
    draw();
    const ticker = live ? setInterval(draw, 1000) : null;
    try {
      const file = await narrate(kokoro, post.slug, words, settings, (p) => {
        loaded = true;
        progress = p;
        draw();
      });
      loaded = true;
      wordsDone += words.length;
      const line = `  ${tag}  ✓ ${clock(file.duration * 1000)} of audio in ${clock(Date.now() - started)}`;
      out.write(live ? `\r\x1b[2K${line}\n` : `${line}\n`);
    } catch (e) {
      if (live) out.write("\n");
      throw e;
    } finally {
      if (ticker) clearInterval(ticker);
    }
  }
  out.write(`narrated ${todo.length} post${todo.length > 1 ? "s" : ""} in ${clock(Date.now() - runStart)}\n`);
}

async function main(args: string[]) {
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const only = args.filter((a) => !a.startsWith("--"));
  const { createServer } = await import("vite");
  const { default: mdx } = await import("@mdx-js/rollup");
  const { mdxOptions } = await import("./mdx.config.ts");
  const vite = await createServer({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [mdx(mdxOptions)],
    resolve: { alias: { "~": resolve(ROOT, "app") } },
  });
  const kokoro = new Kokoro();
  try {
    const load: Loader = (id) => vite.ssrLoadModule(id);
    const settings = readSettings();
    const all = readChapters({ drafts: true });
    const published = new Set(readChapters().map((p) => p.slug));
    const chosen = all.filter((p) =>
      only.length ? only.includes(p.slug) : flags.has("--drafts") || published.has(p.slug),
    );
    for (const slug of only)
      if (!all.some((p) => p.slug === slug)) throw new Error(`No post "${slug}"`);

    const plan: { post: ChapterMeta; words: SpokenWord[]; state: State }[] = [];
    for (const post of chosen) {
      const words = await wordsOf(post, load);
      plan.push({ post, words, state: stateOf(post.slug, keyOf(words, settings)) });
    }

    // Narration for posts that no longer exist.
    if (!only.length && existsSync(NARRATION_DIR)) {
      const slugs = new Set(all.map((p) => p.slug));
      for (const f of readdirSync(NARRATION_DIR)) {
        const slug = /^(.+)\.[0-9a-f]{12}\.(json|mp3)$/.exec(f)?.[1];
        if (slug && !slugs.has(slug)) {
          if (flags.has("--check")) console.log(`  orphan   ${f}`);
          else rmSync(join(NARRATION_DIR, f));
        }
      }
    }

    const todo = plan.filter((p) => flags.has("--force") || p.state !== "current");
    console.log(
      `narration: ${settings.voice} at ${settings.speed}×, ` +
        `${plan.length - todo.length}/${plan.length} current`,
    );
    if (flags.has("--check")) {
      for (const p of plan) console.log(`  ${p.state.padEnd(8)} ${p.post.slug}`);
      process.exitCode = todo.length ? 1 : 0;
      return;
    }
    await generateAll(kokoro, todo, settings);
  } finally {
    kokoro.close();
    await vite.close();
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
