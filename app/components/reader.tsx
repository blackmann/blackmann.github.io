import {
  Suspense,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { chapters, preload } from "~/lib/chapters";
import { IntroContext } from "~/lib/intro";
import { createPull, type Dir } from "~/lib/pull";
import { mdxComponents } from "./mdx";
import { PagesDial } from "./pages-dial";
import { PagesMenu } from "./pages-menu";
import { PageToc } from "./page-toc";

// Marks a navigation that came from pulling a card in, so the new page does
// not play its own entrance on top of the card animation.
const VIA_PULL = "pull";
const POSITIONS_KEY = "reader-scroll";

// Puts the page at a spot at once: the scroller itself is smooth, for
// #links (app.css), but the reader's own moves must not be.
function jump(el: HTMLElement, top: number) {
  el.scrollTo({ top, behavior: "instant" });
}

// Where the URL's #fragment is in the page, if it names something there.
function fragmentTop(el: HTMLElement): number | null {
  const id = decodeURIComponent(window.location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (!target || !el.contains(target)) return null;
  return (
    target.getBoundingClientRect().top -
    el.getBoundingClientRect().top +
    el.scrollTop -
    (parseFloat(getComputedStyle(target).scrollMarginTop) || 0)
  );
}

const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

/**
 * One page at a time, in its own scroll container, so the scrollbar is that
 * page's alone and the browser never rubber-bands the document. A card of the
 * next page peeks below the end, one of the previous page waits above the
 * top, and `createPull` turns pushing past either edge into a page turn.
 */
export function Reader({ routeIndex }: { routeIndex: number }) {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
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
    const el = scroller.current!;
    let frame = 0;
    let jumpTimer = 0;
    const measure = () => {
      frame = 0;
      const sheet = el.querySelector<HTMLElement>(".sheet");
      if (!sheet) return;
      const end =
        sheet.getBoundingClientRect().bottom -
        el.getBoundingClientRect().top +
        el.scrollTop -
        el.clientHeight;
      const read = end <= 0 ? 1 : Math.min(1, Math.max(0, el.scrollTop / end));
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
    el.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(jumpTimer);
      el.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [routeIndex]);

  // The page scrolls inside our own element, so remember where each history
  // entry was and put it back on Back, Forward and reload.
  useEffect(() => {
    const el = scroller.current!;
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
    const returning = visit?.type === "reload" || visit?.type === "back_forward";
    const saved = returning ? positions.current[key.current] : undefined;
    jump(el, saved ?? fragmentTop(el) ?? 0);
    if (!window.history.state?.key) rekey();
    el.focus({ preventScroll: true }); // so arrow keys and space scroll it
    // The page can still change height as fonts and images come in, and
    // Safari may briefly swap the page's body out while hydrating (cutting
    // the scroll short): hold the spot until the reader takes over (or a few
    // seconds pass).
    let release = () => {};
    const sheet = el.querySelector(".sheet");
    if (sheet && (saved !== undefined || fragmentTop(el) !== null)) {
      const pin = () => {
        const top = saved ?? fragmentTop(el);
        if (top !== null && Math.abs(el.scrollTop - top) >= 1) jump(el, top);
      };
      const watch = new ResizeObserver(pin);
      watch.observe(sheet);
      const inputs = ["wheel", "touchstart", "pointerdown", "keydown"];
      const timer = window.setTimeout(() => release(), 3000);
      release = () => {
        watch.disconnect();
        window.clearTimeout(timer);
        for (const type of inputs) el.removeEventListener(type, release);
      };
      for (const type of inputs)
        el.addEventListener(type, release, { passive: true });
    }

    // Links to a spot on this page (#…: the contents, footnotes) go through
    // the router, so each gets its own history entry and remembered place;
    // the reader then glides there (below).
    const follow = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const link = (event.target as Element).closest?.("a[href^='#']");
      if (!link || link.closest(".peek, .peek-top")) return;
      event.preventDefault();
      const hash = link.getAttribute("href")!;
      if (hash === window.location.hash) {
        const top = fragmentTop(el);
        if (top !== null) el.scrollTo({ top });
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
    el.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      el.removeEventListener("scroll", remember);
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
    const el = scroller.current!;
    const saved = positions.current[location.key];
    if (samePage) {
      // Only the #fragment changed. Back and Forward return to where that
      // entry was; following a link glides to its spot (the scroller is
      // smooth, app.css).
      if (rekeying.current) {
        // The same entry under its new key: stay put.
        rekeying.current = false;
        positions.current[location.key] = el.scrollTop;
        return;
      }
      if (navigationType === "POP" && !window.history.state?.key) {
        // A new entry the browser made: a #fragment typed into the address.
        el.scrollTo({ top: fragmentTop(el) ?? el.scrollTop });
        rekey();
        return;
      }
      if (navigationType === "POP") jump(el, saved ?? fragmentTop(el) ?? 0);
      else el.scrollTo({ top: fragmentTop(el) ?? 0 });
      return;
    }
    jump(el, navigationType === "POP" ? (saved ?? 0) : 0);
    pull.current?.arrive(viaPull && navigationType !== "POP");
    el.focus({ preventScroll: true });
  }, [location.key, navigationType, viaPull, routeIndex]);

  const turn = (dir: Dir) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button)
      return;
    event.preventDefault();
    pull.current?.go(dir);
  };

  const animateIn =
    entry.current.key !== firstKey.current && !entry.current.pulled;

  return (
    <div ref={root} className="reader">
      <PagesMenu currentIndex={routeIndex} />
      <PagesDial currentIndex={routeIndex} />
      <PageToc routeIndex={routeIndex} scroller={scroller} />

      <div ref={scroller} className="scroller" tabIndex={-1}>
        {prev !== null && (
          <a className="sr-only" href={`/${chapters[prev].slug}`}>
            Newer: {chapters[prev].title}
          </a>
        )}

        <main
          key={routeIndex}
          className={animateIn ? "sheet page-in" : "sheet"}
        >
          <IntroContext value={!entry.current.pulled}>
            <ChapterView index={routeIndex} body="suspend" />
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

/** A page: used for the one being read and, identically, inside the cards. */
function ChapterView({
  index,
  body,
}: {
  index: number;
  /** "suspend" loads the content; a boolean only shows it if already loaded. */
  body: "suspend" | boolean;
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
