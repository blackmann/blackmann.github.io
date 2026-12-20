import { useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent } from "react";
import { useNavigate } from "react-router";
import { chapters, preload } from "~/lib/chapters";
import { tick, unlockTick } from "~/lib/tick";

const ITEM = 36; // px; keep in sync with .dial-item height
const RETURN_MS = 1400; // after the pointer leaves, swing back to the current page

/**
 * Every page as a list at the left edge (wide screens only). A dot holds
 * still in the middle and the titles scroll past it: it is lit when the
 * current page is there, grey when browsing others. The ends fade out.
 * Scrolling over it browses without navigating; clicking a title goes there.
 */
export function PagesDial({ currentIndex }: { currentIndex: number }) {
  const navigate = useNavigate();
  const dial = useRef<HTMLElement>(null);
  const track = useRef<HTMLOListElement>(null);
  const first = useRef(true);
  const hovering = useRef(false);
  const current = useRef(currentIndex);
  current.current = currentIndex;
  // A page that was clicked and is loading: the dot treats it as current
  // already, so it does not go dark between the click and the route change.
  const opening = useRef<number | null>(null);
  const glide = useRef<(index: number, animate: boolean) => void>(() => {});

  // A layout effect, so `glide` exists before the first centring below.
  useLayoutEffect(() => {
    const el = track.current!;
    let frame = 0;
    let still = false; // the next scroll is a jump (see `glide`)

    // Light the dot only while the current page is the one in the middle.
    const mark = (centred: number) => {
      const on = centred === (opening.current ?? current.current);
      dial.current!.toggleAttribute("data-on", on);
      // Home wears a little house instead of the dot.
      dial.current!.toggleAttribute("data-home", centred === 0);
    };
    // During a glide the dot already shows where it is going (set in
    // `glide`), rather than flickering at each title that passes.
    // A tick for each title that passes the dot while the reader scrolls;
    // the dial's own glides stay quiet.
    let centred = -1;
    const sync = () => {
      const now = Math.round(el.scrollTop / ITEM);
      if (!frame) {
        if (centred !== -1 && now !== centred) tick();
        mark(now);
      }
      centred = now;
    };

    const stopGlide = () => {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
      el.style.scrollSnapType = "";
    };

    // Our own ease rather than scroll-behavior: smooth, so the move has a
    // consistent feel and snapping cannot cut it short.
    let goingTo = -1;
    glide.current = (index, animate) => {
      const to = index * ITEM;
      // Already on its way there (a click, then the route change it causes).
      if (frame && goingTo === to) return;
      stopGlide();
      goingTo = to;
      const from = el.scrollTop;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!animate || reduce || Math.abs(to - from) < 1) {
        still = true; // a jump into place, not movement to show
        el.scrollTop = to;
        sync();
        return;
      }
      const steps = Math.abs(to - from) / ITEM;
      const ms = Math.min(720, 280 + 90 * Math.sqrt(steps));
      const start = performance.now();
      el.style.scrollSnapType = "none";
      mark(index);
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / ms);
        const eased = 1 - Math.pow(1 - t, 4); // ease-out quart
        el.scrollTop = from + (to - from) * eased;
        if (t < 1) frame = requestAnimationFrame(step);
        else {
          frame = 0;
          el.style.scrollSnapType = "";
          sync();
        }
      };
      frame = requestAnimationFrame(step);
    };

    // While the titles move, the dot is pulled into a pill, longer the
    // faster they go; once they rest it springs back to a circle (app.css).
    const nav = dial.current!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let lastTop = el.scrollTop;
    let lastTime = -Infinity;
    let settle = 0;
    const rest = () => {
      window.clearTimeout(settle);
      delete nav.dataset.moving;
      nav.style.removeProperty("--stretch");
    };
    const stretch = () => {
      const time = performance.now();
      const top = el.scrollTop;
      const speed = Math.abs(top - lastTop) / Math.max(8, time - lastTime); // px/ms
      const jumped = still || time - lastTime > 200; // no speed to speak of
      still = false;
      lastTop = top;
      lastTime = time;
      if (calm.matches || jumped) return;
      nav.dataset.moving = "";
      nav.style.setProperty("--stretch", (1 + Math.min(2, speed * 2.2)).toFixed(3));
      window.clearTimeout(settle);
      settle = window.setTimeout(rest, 90);
    };

    // Wheel over the dial scrolls the dial, never the page behind it, and
    // takes over from any glide in progress.
    const onWheel = (event: WheelEvent) => {
      event.stopPropagation();
      stopGlide();
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("scroll", stretch, { passive: true });
    el.addEventListener("scroll", sync, { passive: true });
    // Sound may only start after a click or key press anywhere on the page.
    window.addEventListener("pointerdown", unlockTick);
    window.addEventListener("keydown", unlockTick);
    el.dataset.ready = "";
    return () => {
      stopGlide();
      rest(); // never leave the dot stretched
      el.removeEventListener("scroll", stretch);
      window.removeEventListener("pointerdown", unlockTick);
      window.removeEventListener("keydown", unlockTick);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("scroll", sync);
    };
  }, []);

  const centre = (animate: boolean) => glide.current(current.current, animate);

  useLayoutEffect(() => {
    opening.current = null;
    centre(!first.current);
    first.current = false;
  }, [currentIndex]);

  useEffect(() => {
    let timer = 0;
    const el = track.current!;
    const enter = () => {
      hovering.current = true;
      window.clearTimeout(timer);
    };
    const leave = () => {
      hovering.current = false;
      timer = window.setTimeout(() => centre(true), RETURN_MS);
    };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("focusout", leave);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("focusout", leave);
    };
  });

  // Load the page before switching, so the old one stays up until the new
  // one can be shown in full.
  const open = (index: number) => async (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button)
      return;
    event.preventDefault();
    opening.current = index;
    glide.current(index, true); // move right away; the page follows
    if (index === currentIndex) return;
    await preload(index);
    navigate(`/${chapters[index].slug}`);
  };

  return (
    <nav ref={dial} className="dial" aria-label="Pages">
      <span className="dial-dot" aria-hidden>
        <svg
          className="dial-home"
          viewBox="0 0 12 12"
          fill="currentColor"
        >
          {/* A solid house with a door cut out; corners softened. */}
          <path
            fillRule="evenodd"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinejoin="round"
            d="M6 1.5 1.5 5.25V10.5h3.25V8a1.25 1.25 0 0 1 2.5 0v2.5h3.25V5.25Z"
          />
        </svg>
      </span>
      <ol ref={track} className="dial-track">
        {chapters.map((chapter, index) => (
          <li
            key={chapter.slug}
            className="dial-item"
            // Order of entry: out from the current page, a few steps deep
            // (the rest are faded out at the ends anyway).
            style={{ "--i": Math.min(Math.abs(index - currentIndex), 6) } as CSSProperties}
          >
            <a
              href={`/${chapter.slug}`}
              aria-current={index === currentIndex ? "page" : undefined}
              onClick={open(index)}
              onFocus={() => glide.current(index, true)}
            >
              <span className="dial-title">{chapter.title}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
