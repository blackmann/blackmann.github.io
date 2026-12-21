import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router";
import type { Message, Thread } from "../../og-studio";

/**
 * OG image studio (dev only, /_og): posts on the left, the image being made
 * in the middle, and a chat with Claude Code or Codex on the right. Talks to
 * og-studio.ts through /__og on the dev server.
 */

export const meta = () => [{ title: "OG studio" }];

const API = "/__og";
const SITE_HOST = "degreat.co.uk";

type Post = {
  slug: string;
  title: string;
  description: string;
  date: string;
  file: string;
  image: string | null;
  versions: number;
};
type ThreadSummary = Omit<Thread, "messages"> & { messages: number };
type Version = { v: number; png: boolean; at: number };
type Attachment = { image: string; preview: string };
type Preview = "og" | "x" | "slack";

const AGENTS = { claude: "Claude Code", codex: "Codex" } as const;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(API + path, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

const fileUrl = (slug: string, name: string, bust?: number) =>
  `${API}/file/${slug}/${name}${bust ? `?t=${Math.round(bust)}` : ""}`;

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function ago(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export default function OgStudio() {
  const [params, setParams] = useSearchParams();
  const [posts, setPosts] = useState<Post[]>([]);
  const [query, setQuery] = useState("");
  const slug = params.get("post") ?? posts[0]?.slug ?? "";
  const post = posts.find((p) => p.slug === slug);

  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const threadId = params.get("thread") ?? "";
  const [thread, setThread] = useState<Thread | null>(null);
  const [running, setRunning] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview>("og");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const select = useCallback(
    (next: { post?: string; thread?: string | null }) => {
      setParams(
        (p) => {
          const out = new URLSearchParams(p);
          if (next.post !== undefined) {
            out.set("post", next.post);
            out.delete("thread");
          }
          if (next.thread === null) out.delete("thread");
          else if (next.thread) out.set("thread", next.thread);
          return out;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const loadPosts = useCallback(() => api<{ posts: Post[] }>("/posts").then((r) => setPosts(r.posts)), []);
  useEffect(() => {
    loadPosts().catch((e) => setError(String(e.message)));
  }, [loadPosts]);

  const loadVersions = useCallback(async () => {
    if (!slug) return;
    const r = await api<{ versions: Version[] }>(`/versions?slug=${slug}`);
    setVersions(r.versions);
  }, [slug]);

  const loadThreads = useCallback(async () => {
    if (!slug) return;
    const r = await api<{ threads: ThreadSummary[] }>(`/threads?slug=${slug}`);
    setThreads(r.threads);
  }, [slug]);

  // A new post: its threads, its versions, and back to the newest thread.
  useEffect(() => {
    setFocus(null);
    setThread(null);
    loadVersions().catch(() => {});
    loadThreads().catch(() => {});
  }, [slug, loadVersions, loadThreads]);

  const loadThread = useCallback(async () => {
    if (!slug || !threadId) return;
    const r = await api<{ thread: Thread; running: boolean }>(`/thread?slug=${slug}&id=${threadId}`);
    setThread(r.thread);
    setRunning(r.running);
    return r;
  }, [slug, threadId]);

  useEffect(() => {
    setThread(null);
    setRunning(false);
    loadThread().catch((e) => setError(String(e.message)));
  }, [loadThread]);

  // While the agent works, follow the thread file and the renders.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      try {
        const r = await loadThread();
        await loadVersions();
        if (r && !r.running) {
          loadThreads();
          loadPosts();
        }
      } catch {}
    }, 1000);
    return () => clearInterval(timer);
  }, [running, loadThread, loadVersions, loadThreads, loadPosts]);

  // Follow the newest image while the agent is making them.
  const threadVersions = useMemo(
    () => thread?.messages.flatMap((m) => (m.role === "agent" ? m.versions : [])) ?? [],
    [thread],
  );
  const lastMade = threadVersions.at(-1);
  useEffect(() => {
    if (lastMade !== undefined) setFocus(lastMade);
  }, [lastMade]);

  const shown = focus ?? threadVersions.at(-1) ?? versions.at(-1)?.v ?? null;
  const shownVersion = versions.find((v) => v.v === shown);
  const stageImage =
    shownVersion?.png ? fileUrl(slug, `v${shownVersion.v}.png`, shownVersion.at) : post?.image ?? null;

  const filtered = posts.filter((p) => p.title.toLowerCase().includes(query.trim().toLowerCase()));

  async function use(v: number, frontmatter: boolean) {
    try {
      const { bytes } = await api<{ bytes: number }>(`/use?slug=${slug}`, {
        method: "POST",
        body: JSON.stringify({ v, frontmatter }),
      });
      setToast(`Saved v${v} to public/og/${slug}.jpg · ${Math.round(bytes / 1000)} KB`);
      setTimeout(() => setToast(""), 3500);
      loadPosts();
    } catch (e) {
      setError(String((e as Error).message));
    }
  }

  return (
    <div className="og-studio">
      <aside className="og-panel og-posts">
        <div className="og-head">
          <h2>OG studio</h2>
          <span className="og-badge">dev</span>
        </div>
        <input
          className="og-search"
          placeholder="Search posts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <ul>
          {filtered.map((p) => (
            <li key={p.slug}>
              <button
                className="og-post"
                aria-current={p.slug === slug || undefined}
                onClick={() => select({ post: p.slug })}
              >
                <span className="og-dot" data-has={p.image ? "" : undefined} />
                <span>
                  <span className="og-post-title">{p.title}</span>
                  <span className="og-post-meta">
                    {shortDate(p.date)}
                    {p.versions ? ` · ${p.versions} version${p.versions === 1 ? "" : "s"}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <main className="og-stage">
        <div className="og-stage-bar">
          <div className="og-grow">
            <h1>{post?.title ?? "…"}</h1>
            <div className="og-muted og-ellipsis">{post?.file}</div>
          </div>
          {post && (post.image ? (
            <span className="og-pill" data-tone="ok">og:image ✓</span>
          ) : (
            <span className="og-pill" data-tone="warn">No og:image</span>
          ))}
          {shownVersion?.png && <UseButton key={`${slug}-${shown}`} v={shownVersion.v} onUse={use} />}
          <div className="og-segmented">
            {(["og", "x", "slack"] as const).map((m) => (
              <button key={m} aria-pressed={preview === m} onClick={() => setPreview(m)}>
                {{ og: "OG · 1200×630", x: "X card", slack: "Slack unfurl" }[m]}
              </button>
            ))}
          </div>
        </div>

        <div className="og-stage-main">
          {post && (
            <StagePreview
              mode={preview}
              image={stageImage}
              post={post}
              caption={
                shownVersion
                  ? [`v${shownVersion.v} · og/${slug}/v${shownVersion.v}.html`, shownVersion.png ? "1200 × 630" : "rendering…"]
                  : post.image
                    ? [`public${post.image}`, "in use"]
                    : [`public/og/${slug}.jpg`, "—"]
              }
            />
          )}
        </div>

        <div className="og-strip">
          {versions.length === 0 && (
            <span className="og-muted">Every image the agents make for this post lands here.</span>
          )}
          {versions.map((v) => (
            <button
              key={v.v}
              className="og-variant"
              aria-current={v.v === shown || undefined}
              onClick={() => setFocus(v.v)}
            >
              {v.png ? <img src={fileUrl(slug, `v${v.v}.png`, v.at)} alt="" /> : <span className="og-skeleton" />}
              <span>
                <span>v{v.v}</span>
                <span>{v.png ? ago(v.at) : "rendering…"}</span>
              </span>
            </button>
          ))}
        </div>
      </main>

      {post && (
        <Chat
          key={slug}
          post={post}
          threads={threads}
          thread={thread}
          running={running}
          focus={shown}
          onFocus={setFocus}
          onThread={(id) => select({ thread: id })}
          onSent={async (id) => {
            select({ thread: id });
            setRunning(true);
            await loadThreads();
          }}
          onStop={() => api(`/stop?slug=${slug}&id=${threadId}`, { method: "POST" })}
          onError={setError}
        />
      )}

      {toast && <div className="og-toast">{toast}</div>}
      {error && (
        <button className="og-toast" data-tone="error" onClick={() => setError("")}>
          {error} <span className="og-muted">· dismiss</span>
        </button>
      )}
    </div>
  );
}

function UseButton({ v, onUse }: { v: number; onUse: (v: number, frontmatter: boolean) => Promise<void> }) {
  const [frontmatter, setFrontmatter] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <div className="og-use">
      <label className="og-check">
        <input type="checkbox" checked={frontmatter} onChange={(e) => setFrontmatter(e.target.checked)} />
        set <code>image:</code>
      </label>
      <button
        className="og-button"
        data-primary=""
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await onUse(v, frontmatter);
          setBusy(false);
        }}
      >
        Use v{v}
      </button>
    </div>
  );
}

function StagePreview({
  mode,
  image,
  post,
  caption,
}: {
  mode: Preview;
  image: string | null;
  post: Post;
  caption: [string, string];
}) {
  const art = image ? (
    <img className="og-art" src={image} alt="" />
  ) : (
    <div className="og-art og-empty">
      <strong>No image for this post yet</strong>
      <span>Start a thread on the right. Images show up here as the agent makes them.</span>
    </div>
  );
  if (mode === "x") {
    return (
      <div className="og-x">
        <div className="og-x-card">
          {art}
          <span className="og-x-domain">{SITE_HOST}</span>
        </div>
        <div className="og-muted">From {SITE_HOST}</div>
      </div>
    );
  }
  if (mode === "slack") {
    return (
      <div className="og-slack">
        <div className="og-slack-site">GR</div>
        <div className="og-slack-title">{post.title}</div>
        <div className="og-slack-desc">{post.description}</div>
        {art}
      </div>
    );
  }
  return (
    <div className="og-frame">
      {art}
      <div className="og-frame-meta">
        <span>{caption[0]}</span>
        <span>{caption[1]}</span>
      </div>
    </div>
  );
}

// ---------- the chat ----------

function Chat({
  post,
  threads,
  thread,
  running,
  focus,
  onFocus,
  onThread,
  onSent,
  onStop,
  onError,
}: {
  post: Post;
  threads: ThreadSummary[];
  thread: Thread | null;
  running: boolean;
  focus: number | null;
  onFocus: (v: number) => void;
  onThread: (id: string | null) => void;
  onSent: (id: string) => void;
  onStop: () => void;
  onError: (message: string) => void;
}) {
  const slug = post.slug;
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [agent, setAgent] = useState<keyof typeof AGENTS>("claude");
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  // Keep the newest message in view.
  const size = JSON.stringify(thread?.messages.at(-1) ?? "").length + (thread?.messages.length ?? 0);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [size]);

  const upload = useCallback(
    async (files: File[]) => {
      const images = files.filter((f) => f.type.startsWith("image/"));
      setUploading((n) => n + images.length);
      for (const file of images) {
        try {
          const r = await api<{ image: string }>(`/upload?slug=${slug}`, {
            method: "POST",
            headers: { "content-type": file.type },
            body: file,
          });
          setAttachments((a) =>
            a.some((x) => x.image === r.image) ? a : [...a, { image: r.image, preview: fileUrl(slug, r.image) }],
          );
        } catch (e) {
          onError(String((e as Error).message));
        } finally {
          setUploading((n) => n - 1);
        }
      }
    },
    [slug, onError],
  );

  async function send() {
    const message = text.trim();
    if ((!message && !attachments.length) || running || sending || uploading) return;
    setSending(true);
    try {
      let id = thread?.id;
      if (!id) {
        const r = await api<{ thread: Thread }>(`/threads?slug=${slug}`, {
          method: "POST",
          body: JSON.stringify({ agent }),
        });
        id = r.thread.id;
      }
      await api(`/send?slug=${slug}&id=${id}`, {
        method: "POST",
        body: JSON.stringify({ text: message, images: attachments.map((a) => a.image) }),
      });
      setText("");
      setAttachments([]);
      onSent(id);
    } catch (e) {
      onError(String((e as Error).message));
    } finally {
      setSending(false);
    }
  }

  const activeAgent = thread?.agent ?? agent;
  const turns = thread ? thread.messages.filter((m) => m.role === "user").length : 0;

  return (
    <aside
      className="og-panel og-chat"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes("Files")) setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        upload([...e.dataTransfer.files]);
      }}
    >
      <div className="og-thread-head">
        <div className="og-grow">
          <div className="og-ellipsis og-strong">{thread?.title ?? "New thread"}</div>
          <div className="og-muted">
            {AGENTS[activeAgent]} ·{" "}
            {running ? "working…" : thread ? `${turns} turn${turns === 1 ? "" : "s"}` : "not started"}
          </div>
        </div>
        {threads.length > 0 && (
          <select
            className="og-select"
            value={thread?.id ?? ""}
            onChange={(e) => onThread(e.target.value || null)}
          >
            <option value="">{thread ? "Threads" : `${threads.length} earlier thread${threads.length === 1 ? "" : "s"}`}</option>
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} · {AGENTS[t.agent]}
              </option>
            ))}
          </select>
        )}
        <button className="og-icon" title="New thread" onClick={() => onThread(null)} disabled={!thread}>
          +
        </button>
      </div>

      <div className="og-thread" ref={scroller}>
        {!thread?.messages.length && (
          <div className="og-thread-empty">
            <strong>What should this one feel like?</strong>
            <span>
              The agent reads the post and the site's styles. Drop or paste images for inspiration, then keep
              talking until it's right.
            </span>
          </div>
        )}
        {thread?.messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="og-msg-user">
              {m.images.length > 0 && (
                <div className="og-attached">
                  {m.images.map((img) => (
                    <img key={img} src={fileUrl(slug, img)} alt="" />
                  ))}
                </div>
              )}
              {m.text && <div className="og-bubble">{m.text}</div>}
            </div>
          ) : (
            <AgentMessage
              key={i}
              message={m}
              agent={thread.agent}
              slug={slug}
              live={running && i === thread.messages.length - 1}
              focus={focus}
              onFocus={onFocus}
            />
          ),
        )}
      </div>

      {!thread && (
        <div className="og-suggest">
          {["Match the site: Fraunces title, lots of whitespace", "Bold, one big word", "Something playful"].map(
            (s) => (
              <button key={s} onClick={() => setText(s)}>
                {s}
              </button>
            ),
          )}
        </div>
      )}

      <div className="og-composer">
        {(attachments.length > 0 || uploading > 0) && (
          <div className="og-attached" data-editable="">
            {attachments.map((a) => (
              <span key={a.image}>
                <img src={a.preview} alt="" />
                <button
                  title="Remove"
                  onClick={() => setAttachments((list) => list.filter((x) => x.image !== a.image))}
                >
                  ×
                </button>
              </span>
            ))}
            {Array.from({ length: uploading }, (_, i) => (
              <span key={`u${i}`} className="og-skeleton" />
            ))}
          </div>
        )}
        <textarea
          ref={textarea}
          value={text}
          placeholder={
            running
              ? "The agent is working…"
              : thread
                ? focus
                  ? `Reply… (e.g. "v${focus}, but…")`
                  : "Reply…"
                : "Describe the image, or drop some inspiration…"
          }
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) {
              e.preventDefault();
              upload(files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="og-composer-bar">
          <button className="og-tool" onClick={() => fileInput.current?.click()}>
            Attach
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              upload([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          {thread ? (
            <span className="og-tool" data-static="">
              {AGENTS[thread.agent]}
            </span>
          ) : (
            <select className="og-tool" value={agent} onChange={(e) => setAgent(e.target.value as typeof agent)}>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
            </select>
          )}
          {focus && thread && !running && (
            <button
              className="og-tool"
              onClick={() => {
                setText((t) => (t.includes(`v${focus}`) ? t : `v${focus}: ${t}`));
                textarea.current?.focus();
              }}
            >
              About v{focus}
            </button>
          )}
          <span className="og-grow" />
          <span className="og-muted">⌘↵</span>
          {running ? (
            <button className="og-send" data-stop="" title="Stop" onClick={onStop}>
              ■
            </button>
          ) : (
            <button
              className="og-send"
              title="Send (⌘↵)"
              disabled={sending || uploading > 0 || (!text.trim() && !attachments.length)}
              onClick={send}
            >
              ↑
            </button>
          )}
        </div>
      </div>

      {dragging && (
        <div className="og-dropzone">
          <strong>Drop to attach</strong>
          <span>PNG, JPG or WebP. You can also paste screenshots with ⌘V.</span>
        </div>
      )}
    </aside>
  );
}

function AgentMessage({
  message,
  agent,
  slug,
  live,
  focus,
  onFocus,
}: {
  message: Extract<Message, { role: "agent" }>;
  agent: Thread["agent"];
  slug: string;
  live: boolean;
  focus: number | null;
  onFocus: (v: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const steps = message.steps;
  return (
    <div className="og-msg-agent">
      <div className="og-who">
        <span className="og-mark" data-agent={agent}>
          {agent === "claude" ? "✳" : "◎"}
        </span>
        {AGENTS[agent]}
        <span>·</span>
        <span>{live ? "working…" : message.seconds !== undefined ? `${message.seconds}s` : ""}</span>
      </div>
      {steps.length > 0 && (
        <div className="og-steps">
          <button onClick={() => setOpen(!open)}>
            {live && !open
              ? `${steps.at(-1)!.tool} ${steps.at(-1)!.detail}`
              : `${steps.length} step${steps.length === 1 ? "" : "s"}`}
            <span className="og-muted"> {open ? "hide" : "show"}</span>
          </button>
          {open && (
            <ol>
              {steps.map((s, i) => (
                <li key={i}>
                  <span className="og-tool-name">{s.tool}</span> {s.detail}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {message.text && <Prose text={message.text} />}
      {message.versions.length > 0 && (
        <div className="og-shots" data-one={message.versions.length === 1 ? "" : undefined}>
          {message.versions.map((v) => (
            <button key={v} aria-current={v === focus || undefined} onClick={() => onFocus(v)}>
              <img src={fileUrl(slug, `v${v}.png`, Date.parse(message.at))} alt="" />
              <span>v{v}</span>
            </button>
          ))}
        </div>
      )}
      {live && (
        <span className="og-typing">
          <i />
          <i />
          <i />
        </span>
      )}
      {message.error && <div className="og-msg-error">{message.error}</div>}
    </div>
  );
}

/** Just enough markdown for agent replies: paragraphs, lists, `code`, **bold**. */
function Prose({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] =>
    s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("`") && part.endsWith("`") ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : part.startsWith("**") && part.endsWith("**") ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    );
  return (
    <div className="og-prose">
      {text.split(/\n{2,}/).map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""))}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{inline(block)}</p>;
      })}
    </div>
  );
}
