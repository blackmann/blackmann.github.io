import { useEffect, useRef, type ReactNode } from "react";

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
  /** Radius of the arc in px: larger is flatter. */
  radius?: number;
  label?: string;
};

const IDLE_MS = 140;

/**
 * A looping row of cards laid on an arc, centred card first. It is a plain
 * horizontal scroller with snapping (so wheel, trackpad, touch and keys all
 * work); on every scroll, each card's distance x from the centre places it
 * on a circle of radius R: lifted by R − √(R² − x²), tilted by asin(x / R).
 *
 * The items are rendered three times and the scroll is quietly moved back
 * to the middle copy whenever it settles in an outer one, so it never ends.
 */
export function ArcCarousel({
  items,
  arc = "smile",
  radius = 2400,
  label = "Things I've made",
}: Props) {
  const track = useRef<HTMLDivElement>(null);
  const n = items.length;

  useEffect(() => {
    const el = track.current!;
    const cards = [...el.children] as HTMLElement[];
    const sign = arc === "smile" ? -1 : 1;
    const R = radius;
    let frame = 0;
    let idle = 0;

    const step = () => cards[1].offsetLeft - cards[0].offsetLeft;

    const layout = () => {
      frame = 0;
      const mid = el.scrollLeft + el.clientWidth / 2;
      for (const card of cards) {
        const x = card.offsetLeft + card.offsetWidth / 2 - mid;
        const cx = Math.max(-R + 1, Math.min(R - 1, x));
        const lift = R - Math.sqrt(R * R - cx * cx);
        const tilt = (Math.asin(cx / R) * 180) / Math.PI;
        card.style.transform = `translateY(${sign * lift}px) rotate(${sign * tilt}deg)`;
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(layout);
    };

    // Settled in an outer copy: jump to the same card in the middle one.
    // The copies are identical, so the jump cannot be seen.
    const recentre = () => {
      const set = step() * n;
      if (el.scrollLeft < set * 0.5) el.scrollLeft += set;
      else if (el.scrollLeft > set * 1.5) el.scrollLeft -= set;
    };
    const onScroll = () => {
      schedule();
      window.clearTimeout(idle);
      idle = window.setTimeout(recentre, IDLE_MS);
    };

    // Start on the first item of the middle copy.
    const first = cards[n];
    el.scrollLeft = first.offsetLeft + first.offsetWidth / 2 - el.clientWidth / 2;
    layout();

    el.addEventListener("scroll", onScroll, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(idle);
      el.removeEventListener("scroll", onScroll);
      resize.disconnect();
    };
  }, [arc, radius, n]);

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

      <div ref={track} className="arc-track" tabIndex={0}>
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
