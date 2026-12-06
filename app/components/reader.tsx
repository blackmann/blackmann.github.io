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

// Marks a navigation that came from pulling a card in, so the new page does
// not play its own entrance on top of the card animation.
const VIA_PULL = "pull";
const POSITIONS_KEY = "reader-scroll";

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

  // Neighbours whose content has arrived, so their cards can show it. Kept in
  // state (not read from the cache) so the server and first client render
  // agree: cards start with the header only.
  const [ready, setReady] = useState<ReadonlySet<number>>(new Set());

  const current = useRef(routeIndex);
  current.current = routeIndex;
  const key = useRef(location.key);
  key.current = location.key;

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
    el.scrollTop = positions.current[key.current] ?? 0;
    el.focus({ preventScroll: true }); // so arrow keys and space scroll it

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
    };
  }, []);

  // A new page is in. Before the browser paints: place the scroll, and send
  // the cards home. After a pull the card was covering the view showing this
  // page's top, so starting there makes the swap invisible.
  const viaPull = location.state === VIA_PULL;
  useLayoutEffect(() => {
    if (location.key === firstKey.current && navigationType !== "POP") return;
    const el = scroller.current!;
    el.scrollTop =
      navigationType === "POP" ? (positions.current[location.key] ?? 0) : 0;
    pull.current?.arrive(viaPull && navigationType !== "POP");
    el.focus({ preventScroll: true });
  }, [location.key, navigationType, viaPull]);

  const turn = (dir: Dir) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button)
      return;
    event.preventDefault();
    pull.current?.go(dir);
  };

  const animateIn =
    location.key !== firstKey.current && !(viaPull && navigationType !== "POP");

  return (
    <div ref={root} className="reader">
      <PagesMenu currentIndex={routeIndex} />
      <PagesDial currentIndex={routeIndex} />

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
          <IntroContext value={!(viaPull && navigationType !== "POP")}>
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
