import {
  memo,
  Suspense,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useSearchParams } from "react-router";
import { mdxComponents } from "~/components/mdx";
import { chapters, preload } from "~/lib/chapters";
import {
  collectWords,
  formatTime,
  spanRanges,
  VOICES,
  wordAtPoint,
  wordsInRange,
  type Word,
} from "~/lib/narration";
import { loadNarration, useNarrationPlayer, type Track } from "~/lib/narration-player";

/**
 * Voice studio (dev only, /_voice): posts on the left, the post in the
 * middle (highlighted word by word as Kokoro reads it), the voice on the
 * right. Talks to narrate.ts through /__narration on the dev server.
 */

export const meta = () => [{ title: "Voice studio" }];

type Settings = { voice: string; speed: number };
type Prefs = { follow: boolean; sentence: boolean };
type PostState = {
  key: string;
  state: "current" | "stale" | "missing";
  words: number;
  file: string | null;
};
type Status = { settings: Settings; model: string; posts: Record<string, PostState> };

const PREFS_KEY = "voice-studio";
const API = "/__narration";

const posts = chapters.flatMap((c, index) =>
  c.kind === "home" ? [] : [{ chapter: c, index }],
);

const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

const STATE_LABEL = {
  current: "Generated",
  stale: "Changed since generated",
  missing: "Not generated",
  busy: "Generating",
};

export default function VoiceStudio() {
  const [params, setParams] = useSearchParams();
  const current =
    posts.find((p) => p.chapter.slug === params.get("post")) ?? posts[0];
  const slug = current.chapter.slug;

  // ---- settings: voice and speed live in narration.config.json ----
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`${API}/status`);
      if (!r.ok) throw new Error((await r.json()).error);
      setStatus(await r.json());
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  const settings = status?.settings;
  const saveSettings = async (patch: Partial<Settings>) => {
    if (!settings) return;
    setStatus({ ...status!, settings: { ...settings, ...patch } });
    await fetch(`${API}/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    await refresh();
  };

  // ---- view preferences, in this browser only ----
  const [prefs, setPrefs] = useState<Prefs>({ follow: true, sentence: true });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) setPrefs((p) => ({ ...p, ...JSON.parse(raw) }));
    } catch {}
  }, []);
  const updatePrefs = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });

  // ---- the words of the page, once its body has rendered ----
  const article = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<string | null>(null);
  const [words, setWords] = useState<Word[]>([]);
  useEffect(() => {
    if (ready !== slug || !article.current) return setWords([]);
    setWords(collectWords(article.current));
  }, [ready, slug]);

  // ---- playback ----
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const [previewing, setPreviewing] = useState<"preview" | "test run" | null>(null);
  const postTrack = useRef<Track | null>(null);
  const player = useNarrationPlayer({
    words,
    scroller: pane,
    follow: prefs.follow,
    sentence: prefs.sentence,
    onEnded: () => {
      if (!previewingRef.current) return;
      setPreviewing(null);
      player.load(postTrack.current);
    },
  });
  const previewingRef = useRef(previewing);
  previewingRef.current = previewing;

  const info = status?.posts[slug];
  const file = info?.file ?? null;
  const [stored, setStored] = useState<{ voice: string; speed: number } | null>(null);
  useEffect(() => {
    let live = true;
    postTrack.current = null;
    setStored(null);
    setPreviewing(null);
    player.load(null);
    if (!file || !words.length) return;
    loadNarration(file, words).then(
      ({ track, file: f }) => {
        if (!live) return;
        postTrack.current = track;
        setStored({ voice: f.voice, speed: f.speed });
        player.load(track);
      },
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, words]);

  useEffect(() => setSelection(null), [words]);

  const toggle = useCallback(() => {
    if (!player.track) return;
    if (player.playing) player.pause();
    else player.play();
  }, [player]);

  const backToPost = () => {
    if (!previewing) return;
    setPreviewing(null);
    player.load(postTrack.current);
  };

  const seekWord = (i: number) => {
    backToPost();
    player.seekWord(i);
  };

  const playSelection = () => {
    if (!selection || !postTrack.current) return;
    backToPost();
    const from = player.cueFrom(selection[0]);
    const to = player.cueFrom(selection[1]);
    if (from) player.play(from.start, to?.end);
  };

  // Speaks part of the page with a voice and speed, without saving: the
  // selection, or the first paragraph as a test run of the voice.
  const [speaking, setSpeaking] = useState<"selection" | "test" | null>(null);
  const speak = async (
    kind: "selection" | "test",
    [from, to]: [number, number],
    voice: Settings = settings!,
  ) => {
    if (!voice || speaking) return;
    player.prime(); // still inside the click: lets the audio start later
    setSpeaking(kind);
    try {
      const slice = words.slice(from, to + 1);
      const r = await fetch(`${API}/preview`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...voice,
          words: slice.map(({ text, block, sentence }) => ({ text, block, sentence })),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error);
      const times: [number, number][] = result.times;
      setPreviewing(kind === "test" ? "test run" : "preview");
      player.load({
        src: result.audio,
        duration: result.duration,
        cues: times.map(([start, end], k) => ({ i: from + k, start, end })),
      });
      player.play(0);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setSpeaking(null);
    }
  };

  const preview = () => selection && speak("selection", selection);

  /** The post's first paragraph (two, if the first is short). */
  const firstParagraph = (): [number, number] | null => {
    const start = words.findIndex((w) => w.node.parentElement?.closest(".prose"));
    if (start < 0) return null;
    let end = start;
    let blocks = 1;
    while (end + 1 < words.length) {
      const next = words[end + 1];
      if (next.block !== words[end].block) {
        if (end - start >= 25 || blocks === 2) break;
        blocks++;
      }
      end++;
    }
    return [start, Math.min(end, start + 90)];
  };

  const testRun = (voice?: Settings) => {
    const range = firstParagraph();
    if (range) void speak("test", range, voice);
  };

  // ---- generating ----
  const [busy, setBusy] = useState<{ slug: string; progress: number } | null>(null);
  const generate = async () => {
    if (busy) return;
    setBusy({ slug, progress: 0 });
    setError(null);
    try {
      const r = await fetch(`${API}/generate?slug=${encodeURIComponent(slug)}`, {
        method: "POST",
      });
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line) continue;
          const m = JSON.parse(line);
          if (m.error) throw new Error(m.error);
          if ("progress" in m) setBusy({ slug, progress: m.progress });
        }
      }
      await refresh();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(null);
    }
  };

  // ---- clicking and selecting in the page ----
  const onClick = (e: React.MouseEvent) => {
    if ((e.target as Element).closest("a")) e.preventDefault();
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const i = wordAtPoint(words, e.clientX, e.clientY);
    if (i >= 0) seekWord(i);
  };
  const onMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !article.current?.contains(sel.anchorNode)) return;
    const found = wordsInRange(words, sel.getRangeAt(0));
    if (found && found[1] > found[0]) setSelection(found);
  };

  useEffect(() => {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    if (!registry || !selection || !words[selection[1]]) return;
    // Cleared before it's dropped: Safari doesn't repaint a Highlight that's
    // just deleted from the registry (see narration-player).
    const mark = new Highlight(...spanRanges(words, selection[0], selection[1]));
    registry.set("tts-selection", mark);
    return () => {
      mark.clear();
      registry.delete("tts-selection");
    };
  }, [selection, words]);

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea, button")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        player.step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        player.step(1);
      } else if (e.key === "Escape") {
        setSelection(null);
        window.getSelection()?.removeAllRanges();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, player]);

  const onReady = useCallback((s: string) => setReady(s), []);

  const stateOf = (s: string) =>
    busy?.slug === s ? "busy" : (status?.posts[s]?.state ?? "missing");
  const state = stateOf(slug);
  const total = player.duration;
  const counts = status
    ? Object.values(status.posts).filter((p) => p.state === "current").length
    : 0;

  return (
    <div className="studio">
      <PostList
        slug={slug}
        stateOf={status ? stateOf : null}
        summary={status ? `${counts} / ${Object.keys(status.posts).length} voiced` : "…"}
        onPick={(s) => {
          setReady(null);
          setParams({ post: s }, { replace: true });
          pane.current?.scrollTo({ top: 0 });
        }}
      />

      <div className="studio-page" ref={pane} tabIndex={-1}>
        <div onClick={onClick} onMouseUp={onMouseUp}>
          <ArticleView
            key={slug}
            index={current.index}
            articleRef={article}
            onReady={onReady}
          />
        </div>
        {!player.following && player.playing && (
          <button className="studio-refollow" ref={player.refollowButton} onClick={player.refollow}>
            <span aria-hidden>{player.away === "up" ? "↑" : "↓"}</span> Follow
          </button>
        )}
      </div>

      <aside className="studio-panel studio-controls">
        <header className="studio-head">
          <h2>Kokoro</h2>
          <span className="studio-badge">
            {previewing ?? status?.model ?? "…"}
          </span>
        </header>

        {error && (
          <section className="studio-section studio-error">
            <p>{error}</p>
            <button className="studio-button studio-button--quiet" onClick={() => setError(null)}>
              Dismiss
            </button>
          </section>
        )}

        <section className="studio-section">
          <div className="studio-transport">
            <button
              className="studio-icon"
              onClick={() => player.step(-1)}
              title="Previous sentence (←)"
              disabled={!player.track}
            >
              <PrevIcon />
            </button>
            <button
              className="studio-play"
              onClick={toggle}
              title="Play / pause (space)"
              disabled={!player.track}
            >
              {player.playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button
              className="studio-icon"
              onClick={() => player.step(1)}
              title="Next sentence (→)"
              disabled={!player.track}
            >
              <NextIcon />
            </button>
          </div>
          <input
            className="studio-progress"
            type="range"
            min={0}
            max={total || 1}
            step={0.01}
            value={player.time}
            disabled={!player.track}
            onChange={(e) => player.seekTime(Number(e.target.value))}
            style={{ "--p": total ? player.time / total : 0 } as React.CSSProperties}
          />
          <div className="studio-times">
            <span>{formatTime(player.time)}</span>
            <span>
              {player.active
                ? `word ${player.index + 1} / ${words.length}`
                : `${words.length} words`}
            </span>
            <span>{formatTime(total)}</span>
          </div>
          {!player.track && !previewing && (
            <p className="studio-hint">
              {state === "busy"
                ? "Generating…"
                : "No audio for this post yet. Generate it below, or select some text to preview the voice."}
            </p>
          )}
        </section>

        {selection && (
          <section className="studio-section studio-selection">
            <p>
              <strong>{selection[1] - selection[0] + 1} words</strong> selected
              <span className="studio-quote">
                “{words
                  .slice(selection[0], Math.min(selection[1] + 1, selection[0] + 8))
                  .map((w) => w.text)
                  .join(" ")}
                {selection[1] - selection[0] >= 8 ? " …" : ""}”
              </span>
            </p>
            <div className="studio-row">
              {postTrack.current && (
                <button className="studio-button" onClick={playSelection}>
                  Play
                </button>
              )}
              <button
                className={postTrack.current ? "studio-button studio-button--quiet" : "studio-button"}
                onClick={preview}
                disabled={!!speaking || !settings}
                title="Speak it now with the voice and speed below, without saving"
              >
                {speaking === "selection" ? "Speaking…" : "Preview voice"}
              </button>
              <button
                className="studio-button studio-button--quiet"
                onClick={() => setSelection(null)}
              >
                Clear
              </button>
            </div>
          </section>
        )}

        <section className="studio-section">
          <label className="studio-label" htmlFor="studio-voice">
            Voice
          </label>
          <select
            id="studio-voice"
            className="studio-select"
            value={settings?.voice ?? ""}
            disabled={!settings}
            onChange={(e) => {
              const voice = { ...settings!, voice: e.target.value };
              void saveSettings({ voice: voice.voice });
              testRun(voice);
            }}
          >
            {VOICES.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.voices.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name} · {id[1] === "f" ? "female" : "male"}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          <label className="studio-label" htmlFor="studio-speed">
            Speed <span>{(settings?.speed ?? 1).toFixed(2)}×</span>
          </label>
          <SpeedSlider
            value={settings?.speed ?? 1}
            disabled={!settings}
            onCommit={(speed) => {
              void saveSettings({ speed });
              testRun({ ...settings!, speed });
            }}
          />
          <button
            className="studio-button studio-button--quiet"
            onClick={() => testRun()}
            disabled={!!speaking || !settings || !words.length}
            title="Speak the first paragraph with this voice and speed"
          >
            {speaking === "test" ? "Speaking…" : "Test run"}
          </button>
          <p className="studio-hint">
            Changing either plays a test run of the first paragraph. Saved
            to <code>narration.config.json</code> for every post: a change
            makes all posts stale, and the commit hook regenerates them.
          </p>
        </section>

        <section className="studio-section">
          <Toggle
            label="Follow along"
            hint="Scroll to keep the spoken word in view"
            on={prefs.follow}
            set={(follow) => updatePrefs({ follow })}
          />
          <Toggle
            label="Highlight sentence"
            hint="Tint the whole sentence, not just the word"
            on={prefs.sentence}
            set={(sentence) => updatePrefs({ sentence })}
          />
        </section>

        <section className="studio-section">
          <h3 className="studio-label">This post</h3>
          <dl className="studio-facts">
            <dt>Status</dt>
            <dd>
              <span className={`studio-dot studio-dot--${state}`} />
              {state === "busy"
                ? `Generating · ${Math.round((busy?.progress ?? 0) * 100)}%`
                : STATE_LABEL[state]}
            </dd>
            <dt>Key</dt>
            <dd>
              <code>{info?.key ?? "…"}</code>
            </dd>
            {stored && (
              <>
                <dt>Audio</dt>
                <dd>
                  {stored.voice} · {stored.speed.toFixed(2)}× · {formatTime(total)}
                </dd>
              </>
            )}
            <dt>Words</dt>
            <dd>{info?.words ?? "…"}</dd>
          </dl>
          {state === "busy" && (
            <div className="studio-meter">
              <i style={{ width: `${(busy?.progress ?? 0) * 100}%` }} />
            </div>
          )}
          <button
            className="studio-button"
            onClick={generate}
            disabled={!!busy || !status}
          >
            {state === "current" ? "Regenerate" : "Generate"}
          </button>
          <p className="studio-hint">
            The key covers model, voice, speed and the spoken text: a post is
            only regenerated when one of them changes.
          </p>
        </section>

        <footer className="studio-keys">
          <span><kbd>space</kbd> play</span>
          <span><kbd>←</kbd><kbd>→</kbd> sentence</span>
          <span>click a word to jump</span>
          <span>select text to play a part</span>
        </footer>
      </aside>
    </div>
  );
}

/** Commits on release, so dragging doesn't save (and re-key) every step. */
function SpeedSlider({
  value,
  disabled,
  onCommit,
}: {
  value: number;
  disabled: boolean;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  return (
    <input
      id="studio-speed"
      className="studio-progress"
      type="range"
      min={0.5}
      max={2}
      step={0.05}
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(Number(e.target.value))}
      onPointerUp={commit}
      onKeyUp={commit}
      onDoubleClick={() => onCommit(1)}
      style={{ "--p": (draft - 0.5) / 1.5 } as React.CSSProperties}
    />
  );
}

function PostList({
  slug,
  stateOf,
  summary,
  onPick,
}: {
  slug: string;
  stateOf: ((slug: string) => keyof typeof STATE_LABEL) | null;
  summary: string;
  onPick: (slug: string) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = posts.filter(({ chapter }) =>
    chapter.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <nav className="studio-panel studio-posts">
      <header className="studio-head">
        <h2>Posts</h2>
        <span className="studio-count">{summary}</span>
      </header>
      <input
        className="studio-search"
        type="search"
        placeholder="Filter"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul>
        {shown.map(({ chapter }) => {
          const state = stateOf?.(chapter.slug);
          return (
            <li key={chapter.slug}>
              <button
                className="studio-post"
                aria-current={chapter.slug === slug || undefined}
                onClick={() => onPick(chapter.slug)}
              >
                <span className="studio-post-title">{chapter.title}</span>
                <span className="studio-post-meta">
                  <span
                    className={`studio-dot studio-dot--${state ?? "missing"}`}
                    title={state ? STATE_LABEL[state] : undefined}
                  />
                  {dateFormat.format(new Date(chapter.date))} · {chapter.minutes} min
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const ArticleView = memo(function ArticleView({
  index,
  articleRef,
  onReady,
}: {
  index: number;
  articleRef: RefObject<HTMLElement | null>;
  onReady: (slug: string) => void;
}) {
  const c = chapters[index];
  return (
    <article ref={articleRef} className="chapter column" data-slug={c.slug}>
      <header className="chapter-header">
        <p className="chapter-meta">
          <time dateTime={c.date}>{dateFormat.format(new Date(c.date))}</time>
          <span aria-hidden> · </span>
          {c.minutes} min read
        </p>
        <h1>{c.title}</h1>
        {c.description && <p className="chapter-description">{c.description}</p>}
      </header>
      <Suspense fallback={<p className="chapter-meta">Loading…</p>}>
        <Body index={index} onReady={onReady} />
      </Suspense>
    </article>
  );
});

function Body({ index, onReady }: { index: number; onReady: (slug: string) => void }) {
  const Content = use(preload(index));
  useEffect(() => onReady(chapters[index].slug), [index, onReady]);
  return (
    <div className="prose">
      <Content components={mdxComponents} />
    </div>
  );
}

function Toggle({
  label,
  hint,
  on,
  set,
}: {
  label: string;
  hint: string;
  on: boolean;
  set: (on: boolean) => void;
}) {
  return (
    <label className="studio-toggle">
      <span>
        <span className="studio-toggle-label">{label}</span>
        <span className="studio-hint">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={on}
        onChange={(e) => set(e.target.checked)}
      />
    </label>
  );
}

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
    <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
  </svg>
);
const PrevIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
    <path d="M6 5h2v14H6zM19 5v14L9 12z" fill="currentColor" />
  </svg>
);
const NextIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
    <path d="M16 5h2v14h-2zM5 5v14l10-7z" fill="currentColor" />
  </svg>
);
