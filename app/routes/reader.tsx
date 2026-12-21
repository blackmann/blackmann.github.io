import {
  Suspense,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import {
  useLocation,
  useNavigate,
  useNavigationType,
  useParams,
} from "react-router";
import { chapters, indexOfSlug, preload } from "~/lib/chapters";
import { IntroContext } from "~/lib/intro";
import { createPull, type Dir } from "~/lib/pull";
import { GlassCard } from "~/components/glass-card";
import type { GlassOptics } from "~/components/glass-layer";
import { mdxComponents } from "~/components/mdx";
import { collectWords, formatTime, type Word } from "~/lib/narration";
import { loadNarration, useNarrationPlayer } from "~/lib/narration-player";
import { PagesDial } from "~/components/pages-dial";
import { PagesMenu } from "~/components/pages-menu";
import { PageToc } from "~/components/page-toc";
import { scrollingBox, scrollView } from "~/lib/page-scroll";

// Marks a navigation that came from pulling a card in, so the new page does
// not play its own entrance on top of the card animation.
const VIA_PULL = "pull";
const POSITIONS_KEY = "reader-scroll";

// Puts the page at a spot at once: the document scrolls smoothly, for
// #links (app.css), but the reader's own moves must not.
function jump(top: number) {
  window.scrollTo({ top, behavior: "instant" });
}

// Where the URL's #fragment is in the page, if it names something there.
function fragmentTop(): number | null {
  const id = decodeURIComponent(window.location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (!target?.closest(".sheet")) return null;
  return (
    target.getBoundingClientRect().top +
    window.scrollY -
    (parseFloat(getComputedStyle(target).scrollMarginTop) || 0)
  );
}

// The page being read takes focus, so the keys scroll the document from it.
const focusPage = (reader: HTMLElement | null) =>
  reader?.querySelector<HTMLElement>(".sheet")?.focus({ preventScroll: true });

const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export default function ReaderLayout() {
  const { slug } = useParams();
  const index = indexOfSlug(slug);

  if (index === -1) {
    return (
      <main className="column py-32">
        <h1 className="text-2xl font-semibold">Page not found</h1>
        <p className="mt-4">
          <a className="underline" href="/">
            Go to the latest page
          </a>
        </p>
      </main>
    );
  }

  return <Reader routeIndex={index} />;
}

/**
 * One page at a time. It scrolls the document itself, so mobile browsers can
 * tuck their bars away and run it under the status bar; overscroll is off,
 * so the document never rubber-bands. A card of the next page peeks below
 * the end, one of the previous page waits above the top, and `createPull`
 * turns pushing past either edge into a page turn.
 */
function Reader({ routeIndex }: { routeIndex: number }) {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const root = useRef<HTMLDivElement>(null);
  const pull = useRef<ReturnType<typeof createPull> | null>(null);
  const firstKey = useRef(location.key);
  const positions = useRef<Record<string, number>>({});
  const go = useRef(navigate);
  go.current = navigate;

  // Places are remembered per history entry key, but entries the browser
  // makes itself (the first one in a tab, an address with a new #fragment
  // typed over this page) have none: the router calls them all "default".
  // Give such an entry a key of its own, in place.
  const rekeying = useRef(false);
  const rekey = () => {
    rekeying.current = true;
    const { pathname, search, hash } = window.location;
    go.current(
      { pathname, search, hash },
      { replace: true, state: window.history.state?.usr ?? null },
    );
  };

  // Neighbours whose content has arrived, so their cards can show it. Kept in
  // state (not read from the cache) so the server and first client render
  // agree: cards start with the header only.
  const [ready, setReady] = useState<ReadonlySet<number>>(new Set());

  const current = useRef(routeIndex);
  current.current = routeIndex;
  const key = useRef(location.key);
  key.current = location.key;

  // How the current page was arrived at. A #link within it is a navigation
  // too, but must not replay the page's entrance.
  const viaPull = location.state === VIA_PULL;
  const entry = useRef({ index: routeIndex, key: location.key, pulled: false });
  if (entry.current.index !== routeIndex) {
    entry.current = {
      index: routeIndex,
      key: location.key,
      pulled: viaPull && navigationType !== "POP",
    };
  }

  const prev = routeIndex > 0 ? routeIndex - 1 : null;
  const next = routeIndex < chapters.length - 1 ? routeIndex + 1 : null;

  useEffect(() => {
    let live = true;
    for (const index of [prev, next]) {
      if (index === null) continue;
      void preload(index).then(() => {
        if (live) setReady((set) => new Set(set).add(index));
      });
    }
    return () => {
      live = false;
    };
  }, [prev, next]);

  useEffect(() => {
    const target = (dir: Dir) => current.current + (dir === "next" ? 1 : -1);
    const controller = createPull(root.current!, {
      can: (dir) => chapters[target(dir)] !== undefined,
      prepare: (dir) => preload(target(dir)),
      commit: (dir) =>
        navigate(`/${chapters[target(dir)].slug}`, { state: VIA_PULL }),
    });
    pull.current = controller;
    return () => controller.destroy();
  }, [navigate]);

  // How far through the page the reader is, 0 to 1, as --read on the reader
  // (the pages menu fills with it). Measured to the end of the page itself,
  // not the next page's card below it.
  useEffect(() => {
    let frame = 0;
    let jumpTimer = 0;
    const measure = () => {
      frame = 0;
      const sheet = root.current!.querySelector<HTMLElement>(".sheet");
      if (!sheet) return;
      const end =
        sheet.getBoundingClientRect().bottom +
        window.scrollY -
        scrollView().height;
      const read =
        end <= 0 ? 1 : Math.min(1, Math.max(0, window.scrollY / end));
      const node = root.current!;
      const before = parseFloat(node.style.getPropertyValue("--read"));
      // A jump: let the fill glide there (see [data-read-jump] in the CSS).
      // Set before the value changes, so the transition applies to it.
      if (!Number.isNaN(before) && Math.abs(read - before) > 0.1) {
        node.setAttribute("data-read-jump", "");
        window.clearTimeout(jumpTimer);
        jumpTimer = window.setTimeout(
          () => node.removeAttribute("data-read-jump"),
          500,
        );
      }
      node.style.setProperty("--read", read.toFixed(4));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(jumpTimer);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [routeIndex]);

  // The reader places the page itself (the router's and the browser's own
  // restoration would fight it), so remember where each history entry was
  // and put it back on Back, Forward and reload.
  useEffect(() => {
    const el = scrollingBox();
    window.history.scrollRestoration = "manual";
    try {
      positions.current = JSON.parse(
        sessionStorage.getItem(POSITIONS_KEY) ?? "{}",
      );
    } catch {}
    // A saved spot (reload, Back, Forward), else the #fragment in the
    // address, else the top. A fresh visit ignores saved spots: the first
    // entry in a tab always has the same key, so one could be another
    // page's (an address typed over a post read earlier in this tab).
    const [visit] = performance.getEntriesByType(
      "navigation",
    ) as PerformanceNavigationTiming[];
    const returning =
      visit?.type === "reload" || visit?.type === "back_forward";
    const saved = returning ? positions.current[key.current] : undefined;
    jump(saved ?? fragmentTop() ?? 0);
    if (!window.history.state?.key) rekey();
    focusPage(root.current);
    // The page can still change height as fonts and images come in, and
    // Safari may briefly swap the page's body out while hydrating (cutting
    // the scroll short): hold the spot until the reader takes over (or a few
    // seconds pass).
    let release = () => {};
    const sheet = root.current!.querySelector(".sheet");
    if (sheet && (saved !== undefined || fragmentTop() !== null)) {
      const pin = () => {
        const top = saved ?? fragmentTop();
        if (top !== null && Math.abs(el.scrollTop - top) >= 1) jump(top);
      };
      const watch = new ResizeObserver(pin);
      watch.observe(sheet);
      const inputs = ["wheel", "touchstart", "pointerdown", "keydown"];
      const timer = window.setTimeout(() => release(), 3000);
      release = () => {
        watch.disconnect();
        window.clearTimeout(timer);
        for (const type of inputs) window.removeEventListener(type, release);
      };
      for (const type of inputs)
        window.addEventListener(type, release, { passive: true });
    }

    // Links to a spot on this page (#…: the contents, footnotes) go through
    // the router, so each gets its own history entry and remembered place;
    // the reader then glides there (below).
    const follow = (event: globalThis.MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = (event.target as Element).closest?.("a[href^='#']");
      if (!link || link.closest(".peek, .peek-top")) return;
      event.preventDefault();
      const hash = link.getAttribute("href")!;
      if (hash === window.location.hash) {
        const top = fragmentTop();
        if (top !== null) window.scrollTo({ top });
        return;
      }
      go.current({ hash });
    };
    const reader = root.current!;
    reader.addEventListener("click", follow);

    const remember = () => {
      positions.current[key.current] = el.scrollTop;
    };
    const persist = () => {
      try {
        sessionStorage.setItem(
          POSITIONS_KEY,
          JSON.stringify(positions.current),
        );
      } catch {}
    };
    window.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      window.removeEventListener("scroll", remember);
      window.removeEventListener("pagehide", persist);
      reader.removeEventListener("click", follow);
      release();
    };
  }, []);

  // A new page is in. Before the browser paints: place the scroll, and send
  // the cards home. After a pull the card was covering the view showing this
  // page's top, so starting there makes the swap invisible.
  const shown = useRef(routeIndex);
  useLayoutEffect(() => {
    const samePage = shown.current === routeIndex;
    shown.current = routeIndex;
    if (location.key === firstKey.current && navigationType !== "POP") return;
    const el = scrollingBox();
    const saved = positions.current[location.key];
    if (samePage) {
      // Only the #fragment changed. Back and Forward return to where that
      // entry was; following a link glides to its spot (the document
      // scrolls smoothly, app.css).
      if (rekeying.current) {
        // The same entry under its new key: stay put.
        rekeying.current = false;
        positions.current[location.key] = el.scrollTop;
        return;
      }
      if (navigationType === "POP" && !window.history.state?.key) {
        // A new entry the browser made: a #fragment typed into the address.
        window.scrollTo({ top: fragmentTop() ?? el.scrollTop });
        rekey();
        return;
      }
      if (navigationType === "POP") jump(saved ?? fragmentTop() ?? 0);
      else window.scrollTo({ top: fragmentTop() ?? 0 });
      return;
    }
    jump(navigationType === "POP" ? (saved ?? 0) : 0);
    pull.current?.arrive(viaPull && navigationType !== "POP");
    focusPage(root.current);
  }, [location.key, navigationType, viaPull, routeIndex]);

  // ---- listening: the page read aloud (narrate.ts made the audio) ----
  const [words, setWords] = useState<Word[]>([]);
  const [listening, setListening] = useState(false);
  // The controls are on their way out (stopped): still shown while they go.
  const [leaving, setLeaving] = useState(false);
  const player = useNarrationPlayer({ words });
  const compact = useMedia(COMPACT);
  const dark = useMedia("(prefers-color-scheme: dark)");
  const narration = chapters[routeIndex].narration;

  useEffect(() => {
    player.load(null);
    setListening(false);
    setLeaving(false);
    setWords([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeIndex]);

  const listen = () => {
    if (listening && !leaving)
      return player.playing ? player.pause() : player.play();
    const article =
      root.current?.querySelector<HTMLElement>(".sheet > article");
    if (!article || !narration) return;
    // Start the audio inside the click (Safari only allows it there); the
    // word timings follow when their file arrives.
    const src = narration.replace(/\.json$/, ".mp3");
    player.load({ src, cues: [], duration: 0 });
    player.play();
    setListening(true);
    setLeaving(false);
    const found = collectWords(article);
    setWords(found);
    loadNarration(narration, found).then(
      ({ track }) => player.attach(track),
      () => {},
    );
  };

  // The audio stops at once; the controls animate out (app.css), then go.
  const stopListening = () => {
    player.load(null);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches)
      setListening(false);
    else setLeaving(true);
  };

  const turn = (dir: Dir) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button)
      return;
    event.preventDefault();
    pull.current?.go(dir);
  };

  // The controls: on a band of glass across the foot of the page, or a
  // capsule floating there on small screens (app.css says why).
  const bar = (
    <div className="listen-bar">
      <button
        className="listen-play"
        onClick={listen}
        aria-label={player.playing ? "Pause" : "Play"}
      >
        {player.playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <span className="listen-time">{formatTime(player.time)}</span>
      <input
        className="listen-scrub"
        type="range"
        min={0}
        max={player.duration || 1}
        step={0.1}
        value={player.time}
        onChange={(e) => player.seekTime(Number(e.target.value))}
        aria-label="Position"
        style={
          {
            "--p": player.duration ? player.time / player.duration : 0,
          } as React.CSSProperties
        }
      />
      <span className="listen-time">{formatTime(player.duration)}</span>
      <button
        className="listen-rate"
        onClick={() =>
          player.setRate(RATES[(RATES.indexOf(player.rate) + 1) % RATES.length])
        }
        aria-label="Listening speed"
      >
        {player.rate}×
      </button>
      <button
        className="listen-icon"
        onClick={stopListening}
        aria-label="Stop listening"
      >
        <CloseIcon />
      </button>
    </div>
  );

  const animateIn =
    entry.current.key !== firstKey.current && !entry.current.pulled;

  return (
    <div ref={root} className="reader">
      <PagesMenu currentIndex={routeIndex} />
      <PagesDial currentIndex={routeIndex} />
      <PageToc routeIndex={routeIndex} />

      <div className="stream">
        {prev !== null && (
          <a className="sr-only" href={`/${chapters[prev].slug}`}>
            Newer: {chapters[prev].title}
          </a>
        )}

        <main
          key={routeIndex}
          className={animateIn ? "sheet page-in" : "sheet"}
          tabIndex={-1}
        >
          <IntroContext value={!entry.current.pulled}>
            <ChapterView
              index={routeIndex}
              body="suspend"
              listen={{
                onClick: listen,
                state: !listening
                  ? "idle"
                  : player.playing
                    ? "playing"
                    : "paused",
              }}
            />
          </IntroContext>
          <div className="veil" aria-hidden />
        </main>

        {next !== null ? (
          <footer className="peek">
            <div className="peek-window">
              <a
                className="peek-pill"
                href={`/${chapters[next].slug}`}
                onClick={turn("next")}
              >
                <span className="sr-only">Older: </span>
                <span className="peek-pill-title">{chapters[next].title}</span>
                <span aria-hidden>↓</span>
              </a>
              <div className="peek-card" onClick={turn("next")}>
                <div className="peek-page" inert aria-hidden>
                  <ChapterView index={next} body={ready.has(next)} />
                </div>
              </div>
            </div>
          </footer>
        ) : (
          <p className="end-of-stream">You have reached the first post.</p>
        )}
      </div>

      {listening && (
        <div
          className="listen-dock"
          role="region"
          aria-label="Listening"
          data-leaving={leaving || undefined}
          onAnimationEnd={(event) => {
            if (event.target !== event.currentTarget || !leaving) return;
            setListening(false);
            setLeaving(false);
          }}
        >
          {!player.following && player.playing && (
            <button className="listen-refollow" ref={player.refollowButton} onClick={player.refollow}>
              <span aria-hidden>{player.away === "up" ? "↑" : "↓"}</span> Follow
            </button>
          )}
          {compact ? (
            <GlassCard
              live
              tint={0.22}
              blur={0}
              optics={dark ? CAPSULE_OPTICS_DARK : CAPSULE_OPTICS}
              className="listen-capsule rounded-full"
            >
              {bar}
            </GlassCard>
          ) : (
            <GlassCard
              live
              tint={0.5}
              blur={1}
              optics={dark ? BAR_OPTICS_DARK : BAR_OPTICS}
              className="listen-band rounded-none"
            >
              {bar}
            </GlassCard>
          )}
        </div>
      )}

      {prev !== null && (
        <div className="peek-top" aria-hidden>
          <div className="peek-top-card">
            <div className="peek-page" inert>
              <ChapterView index={prev} body={ready.has(prev)} />
            </div>
          </div>
          <span className="peek-pill">
            <span className="peek-pill-title">{chapters[prev].title}</span>
            <span>↑</span>
          </span>
        </div>
      )}
    </div>
  );
}

const RATES = [1, 1.25, 1.5, 1.75, 2, 0.75];

// Small screens, where the listening controls float in a capsule. Kept in
// step with the 640px media query on .listen-capsule in app.css.
const COMPACT = "(max-width: 640px)";

function useMedia(query: string) {
  return useSyncExternalStore(
    (change) => {
      const list = matchMedia(query);
      list.addEventListener("change", change);
      return () => list.removeEventListener("change", change);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

// The band's glass: light bends straight in through a rounded rim (as in a
// glass bezel), splitting its colours a little, with a lit edge. The band
// fades out towards its top (app.css), so the bend shows as it thickens.
const BAR_OPTICS: GlassOptics = {
  bendMode: "bezel",
  // A share of half the band's height: the band is tall (its fade needs the
  // room), so this keeps the bevel about 35px deep.
  bendDepth: 0.42,
  refraction: 2.6,
  dispersion: 0.7,
  rimShine: 0.7,
  frostEdge: 0.4,
  light: 1,
  // Dark glass draws a white line inside its rim by default: with the lit
  // edge, it outlined the controls in white.
  dark: { borderAlpha: 0 },
};

// The capsule's glass (small screens): the band's, made for a short piece of
// glass, and clear rather than frosted (a light tint, no blur, set where it
// is drawn) so the page reads through it bent. Its bevel reaches most of the
// way in from the rim (the band's 0.42 of a capsule's half height is a
// sliver), bends harder, splits the colours more and magnifies the middle a
// little, as a thick lens would.
const CAPSULE_OPTICS: GlassOptics = {
  ...BAR_OPTICS,
  frostEdge: 0,
  bendDepth: 0.85,
  refraction: 3.4,
  dispersion: 1,
  zoom: 1.12,
  rimShine: 0.85,
};

// On a dark page the lit edge is a white line that reads as an outline:
// only a glint of it.
const DARK_RIM = 0.2;
const BAR_OPTICS_DARK: GlassOptics = { ...BAR_OPTICS, rimShine: DARK_RIM };
const CAPSULE_OPTICS_DARK: GlassOptics = {
  ...CAPSULE_OPTICS,
  rimShine: DARK_RIM,
};

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
  </svg>
);
const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path
      d="M6 6l12 12M18 6L6 18"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

/** A page: used for the one being read and, identically, inside the cards. */
function ChapterView({
  index,
  body,
  listen,
}: {
  index: number;
  /** "suspend" loads the content; a boolean only shows it if already loaded. */
  body: "suspend" | boolean;
  /** The Listen button: only on the page being read, if it has narration. */
  listen?: { onClick: () => void; state: "idle" | "playing" | "paused" };
}) {
  const chapter = chapters[index];
  if (chapter.kind === "home") {
    return (
      <article className="chapter home column" data-slug={chapter.slug}>
        {body && (
          <Suspense fallback={null}>
            <ChapterBody index={index} />
          </Suspense>
        )}
      </article>
    );
  }
  return (
    <article className="chapter column" data-slug={chapter.slug}>
      <header className="chapter-header">
        <p className="chapter-meta">
          <time dateTime={chapter.date}>
            {dateFormat.format(new Date(chapter.date))}
          </time>
          <span aria-hidden> · </span>
          {chapter.minutes} min read
        </p>
        <h1>{chapter.title}</h1>
        {chapter.description && (
          <p className="chapter-description">{chapter.description}</p>
        )}
        {listen && chapter.narration && (
          <button className="listen" onClick={listen.onClick}>
            {listen.state === "playing" ? <PauseIcon /> : <PlayIcon />}
            {listen.state === "idle"
              ? "Listen"
              : listen.state === "playing"
                ? "Pause"
                : "Resume"}
          </button>
        )}
      </header>
      {body && (
        <Suspense fallback={<p className="chapter-meta">Loading…</p>}>
          <ChapterBody index={index} />
        </Suspense>
      )}
    </article>
  );
}

function ChapterBody({ index }: { index: number }) {
  // Only suspends for the page the visitor landed on (during prerender and
  // hydration); everything else is preloaded before it is rendered.
  const Body = use(preload(index));
  return (
    <div className="prose">
      <Body components={mdxComponents} />
    </div>
  );
}
