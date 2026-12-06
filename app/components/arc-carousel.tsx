import { useLayoutEffect, useRef, type ReactNode } from "react";

export type ArcItem = {
  /** Short label on the card. */
  label: string;
  href?: string;
  /** What goes on the card; a grey placeholder until there is one. */
  thumb?: ReactNode;
};

type Props = {
  items: ArcItem[];
  /** "smile": the sides rise; "wheel": the sides fall away. */
  arc?: "smile" | "wheel";
  label?: string;
  /** Fade in and spin on entry; without it the row is in place at once. */
  intro?: boolean;
};

const IDLE_MS = 140;

/**
 * A looping row of cards laid on an arc, centred card first. It is a plain
 * horizontal scroller with snapping (so wheel, trackpad, touch and keys all
 * work), and the arc is CSS: each card's place in the row drives its own
 * lift and tilt (see .arc-shot in app.css). The radius (--arc-k) and the
 * direction are set there too.
 *
 * What CSS can't do is left here: the loop (the items are rendered three
 * times and the scroll is quietly moved back to the middle copy whenever
 * it settles in an outer one), dragging with a mouse, the arrows, and the
 * arc itself in browsers without scroll-driven animations (Firefox).
 */
export function ArcCarousel({
  items,
  arc = "smile",
  label = "Things I've made",
  intro = true,
}: Props) {
  const track = useRef<HTMLDivElement>(null);
  const n = items.length;

  // A layout effect: the row is placed and shown before the first paint.
  useLayoutEffect(() => {
    const el = track.current!;
    const cards = [...el.children] as HTMLElement[];
    const sign = arc === "smile" ? -1 : 1;
    const cssArc = CSS.supports("animation-timeline: view()");
    let frame = 0;
    let idle = 0;

    const step = () => cards[1].offsetLeft - cards[0].offsetLeft;

    // The same arc as the CSS, the radius a multiple (--arc-k) of the row's
    // width plus a card. `important` puts it above the CSS animation.
    const place = (important = false) => {
      const k = parseFloat(getComputedStyle(el).getPropertyValue("--arc-k")) || 1.3;
      const R = k * (el.clientWidth + cards[0].offsetWidth);
      const mid = el.scrollLeft + el.clientWidth / 2;
      for (const card of cards) {
        const x = card.offsetLeft + card.offsetWidth / 2 - mid;
        const cx = Math.max(-R + 1, Math.min(R - 1, x));
        const lift = R - Math.sqrt(R * R - cx * cx);
        const tilt = (Math.asin(cx / R) * 180) / Math.PI;
        // On the inner layer: the card itself is the snap target, and the
        // browser measures snap points on the transformed box.
        (card.firstElementChild as HTMLElement).style.setProperty(
          "transform",
          `translateY(${sign * lift}px) rotate(${sign * tilt}deg)`,
          important ? "important" : "",
        );
      }
    };

    // Where CSS draws the arc, the frame after a jump in scroll position
    // still has the old scroll timelines: the cards just brought into view
    // were off-screen a moment ago and would flash at their full tilt. So
    // the script holds them in place itself until the timelines catch up:
    // one frame to draw the jump, and the next.
    let pinned = 0;
    const unpin = () => {
      pinned = 0;
      for (const card of cards) (card.firstElementChild as HTMLElement).style.removeProperty("transform");
    };
    const pin = () => {
      place(true);
      cancelAnimationFrame(pinned);
      pinned = requestAnimationFrame(() => {
        pinned = requestAnimationFrame(unpin);
      });
    };

    // Only where CSS can't place the cards, or while they're pinned.
    const layout = () => {
      frame = 0;
      if (!cssArc) place();
      else if (pinned) place(true);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(layout);
    };

    // A finger on the track: a pause mid-swipe is not the scroll settling.
    let touching = false;

    // Settled in an outer copy: jump to the same card in the middle one.
    // The copies are identical, so the jump cannot be seen, as long as the
    // arc is redrawn for the new position in the same frame; never while
    // a finger or the mouse is still holding the row.
    const recentre = () => {
      if (touching || drag) return;
      const set = step() * n;
      let by = 0;
      if (el.scrollLeft < set * 0.5) by = set;
      else if (el.scrollLeft > set * 1.5) by = -set;
      if (!by) return;
      el.scrollLeft += by;
      cancelAnimationFrame(frame);
      if (cssArc) pin();
      else layout();
    };
    const onScroll = () => {
      schedule();
      window.clearTimeout(idle);
      idle = window.setTimeout(recentre, IDLE_MS);
    };
    const onTouchStart = () => {
      touching = true;
    };
    const onTouchEnd = () => {
      touching = false;
      // Momentum and snapping scroll on from here and re-arm it; if the
      // row was already still, there is nothing more coming.
      window.clearTimeout(idle);
      idle = window.setTimeout(recentre, IDLE_MS);
    };

    // Start on the first item of the middle copy, so there are cards on both
    // sides and the arc is whole. The first time the row comes into view it
    // spins a whole set forward, to the same item in the last copy, to show
    // it can be spun; settled there, it is moved back to the middle copy
    // like any other scroll. Any touch, wheel, key or click on it ends the
    // spin where it is.
    const centre = (card: HTMLElement) =>
      card.offsetLeft + card.offsetWidth / 2 - el.clientWidth / 2;
    const section = el.parentElement!;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let spin = 0;
    let seen: IntersectionObserver | null = null;
    let stopped = false;
    const stopSpin = () => {
      stopped = true;
      seen?.disconnect();
      seen = null;
      cancelAnimationFrame(spin);
      spin = 0;
      el.removeAttribute("data-spinning");
      section.removeEventListener("pointerdown", enter, true);
      section.removeEventListener("wheel", enter, true);
      section.removeEventListener("keydown", enter, true);
      el.removeEventListener("touchstart", enter);
    };
    // Entry over, finished or cut short: bring in the arrows (app.css).
    const enter = () => {
      stopSpin();
      el.setAttribute("data-entered", "");
    };
    if (reduceMotion || !intro) {
      el.scrollLeft = centre(cards[n]);
      el.setAttribute("data-entered", "");
    } else {
      el.removeAttribute("data-entered");
      section.addEventListener("pointerdown", enter, true);
      section.addEventListener("wheel", enter, { capture: true, passive: true });
      section.addEventListener("keydown", enter, true);
      el.addEventListener("touchstart", enter, { passive: true });
      el.scrollLeft = centre(cards[n]);
      const run = () => {
        el.setAttribute("data-spinning", "");
        const from = centre(cards[n]);
        const to = centre(cards[2 * n]);
        const ms = 1800;
        let t0 = 0;
        const tick = (now: number) => {
          t0 ||= now;
          const t = Math.min(1, (now - t0) / ms);
          const ease = 1 - Math.pow(1 - t, 4); // fast off the mark, long settle
          el.scrollLeft = from + (to - from) * ease;
          if (t < 1) spin = requestAnimationFrame(tick);
          else {
            enter();
            recentre();
          }
        };
        spin = requestAnimationFrame(tick);
      };
      seen = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          seen?.disconnect();
          seen = null;
          // Along with its delayed fade-in (see .arc-track in app.css): if
          // that hasn't begun yet, wait for it to.
          const fade = el.getAnimations()[0];
          const delay = Number(fade?.effect?.getTiming().delay ?? 0);
          if (fade?.playState === "running" && Number(fade.currentTime ?? 0) < delay) {
            // Its own, not one bubbling up from a card's scroll animation.
            const start = (e: AnimationEvent) => {
              if (e.target !== el) return;
              el.removeEventListener("animationstart", start);
              if (!stopped) run();
            };
            el.addEventListener("animationstart", start);
          } else run();
        },
        { threshold: 0.4 },
      );
      seen.observe(el);
    }
    layout();
    // Placed: show it (see .arc-track in app.css).
    el.setAttribute("data-ready", "");

    // Dragging with a mouse or pen spins it (touch already scrolls natively).
    // Snapping is off while held, so the row follows the pointer; on release
    // it keeps going with the throw and settles on the nearest card.
    let drag: { id: number; x: number; t: number; v: number; moved: number } | null = null;
    let settle = 0;

    const snapOn = () => {
      window.clearTimeout(settle);
      el.removeEventListener("scrollend", snapOn);
      el.removeAttribute("data-dragging");
    };
    const nearest = (left: number) => {
      let best = left;
      let gap = Infinity;
      for (const card of cards) {
        const at = card.offsetLeft + card.offsetWidth / 2 - el.clientWidth / 2;
        if (Math.abs(at - left) < gap) {
          gap = Math.abs(at - left);
          best = at;
        }
      }
      return best;
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.button !== 0) return;
      // A drag here is a spin, never a selection; drop any left over.
      getSelection()?.removeAllRanges();
      snapOn();
      drag = { id: event.pointerId, x: event.clientX, t: event.timeStamp, v: 0, moved: 0 };
    };
    const onMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      const dt = Math.max(1, event.timeStamp - drag.t);
      drag.moved += Math.abs(dx);
      if (drag.moved > 4 && !el.hasAttribute("data-dragging")) {
        el.setAttribute("data-dragging", "");
        el.setPointerCapture(drag.id);
      }
      if (!el.hasAttribute("data-dragging")) return;
      el.scrollLeft -= dx;
      // Smoothed px/ms, for the throw.
      drag.v = 0.8 * (dx / dt) + 0.2 * drag.v;
      drag.x = event.clientX;
      drag.t = event.timeStamp;
    };
    const onUp = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { v, t, moved } = drag;
      drag = null;
      if (moved <= 4) return;
      // A pause before letting go is not a throw.
      const throwV = event.timeStamp - t > 80 ? 0 : v;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({
        left: nearest(el.scrollLeft - throwV * 260),
        behavior: reduce ? "auto" : "smooth",
      });
      el.addEventListener("scrollend", snapOn);
      settle = window.setTimeout(snapOn, 900); // where scrollend is missing
    };
    // A drag is not a click on the card under it.
    const onClick = (event: MouseEvent) => {
      if (el.hasAttribute("data-dragging")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    // No native drag or selection from inside the row: dragging spins it.
    const noNativeDrag = (event: Event) => event.preventDefault();

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("click", onClick, true);
    el.addEventListener("dragstart", noNativeDrag);
    el.addEventListener("selectstart", noNativeDrag);
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);

    el.addEventListener("scroll", onScroll, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(pinned);
      window.clearTimeout(idle);
      stopSpin();
      snapOn();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("click", onClick, true);
      el.removeEventListener("dragstart", noNativeDrag);
      el.removeEventListener("selectstart", noNativeDrag);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("scroll", onScroll);
      resize.disconnect();
    };
  }, [arc, n, intro]);

  const move = (by: number) => () => {
    const el = track.current!;
    const cards = el.children;
    const step = (cards[1] as HTMLElement).offsetLeft - (cards[0] as HTMLElement).offsetLeft;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: by * step, behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <section className="arc" data-arc={arc} aria-roledescription="carousel" aria-label={label}>
      <button type="button" className="arc-arrow arc-prev" aria-label="Previous" onClick={move(-1)}>
        <Chevron d="m15 6-6 6 6 6" />
      </button>
      <button type="button" className="arc-arrow arc-next" aria-label="Next" onClick={move(1)}>
        <Chevron d="m9 6 6 6-6 6" />
      </button>

      {/* Without the entry the arrows are there from the first frame, not
          faded in once the effect has run. */}
      <div
        ref={track}
        className="arc-track"
        tabIndex={0}
        data-entered={intro ? undefined : ""}
      >
        {[0, 1, 2].flatMap((copy) =>
          items.map((item, i) => {
            const clone = copy !== 1;
            const body = (
              <div className="arc-shot">
                {item.thumb}
                <span className="arc-label">{item.label}</span>
              </div>
            );
            return item.href ? (
              <a
                key={`${copy}-${i}`}
                className="arc-card"
                href={item.href}
                aria-hidden={clone || undefined}
                tabIndex={clone ? -1 : undefined}
              >
                {body}
              </a>
            ) : (
              <div key={`${copy}-${i}`} className="arc-card" aria-hidden={clone || undefined}>
                {body}
              </div>
            );
          }),
        )}
      </div>
    </section>
  );
}

function Chevron({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
