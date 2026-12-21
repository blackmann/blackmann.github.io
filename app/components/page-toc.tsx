import { useEffect, useRef, useState } from "react";
import { scrollingBox, scrollView } from "~/lib/page-scroll";

type Heading = { id: string; text: string; level: 2 | 3 };

// The contents are gone once something is this close (px), and fade in
// over the FADE px beyond that.
const CLEARANCE = 16;
const FADE = 160;
// Where reading happens: a heading is current once it rises above this
// fraction of the window.
const READ_LINE = 0.3;
// Things in the page that reach out to the right side.
const OBSTACLES = ".sheet .sidenote, .sheet .bleed";

/**
 * The page's headings as plain #links (reader.tsx follows them, so each is a
 * history entry), fixed in the sidenote column (wide screens only). The
 * one being read is marked. It fades as a sidenote or full-width block comes
 * near: the closer, the fainter, gone just before they would touch.
 */
export function PageToc({ routeIndex }: { routeIndex: number }) {
  const nav = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [active, setActive] = useState<string | null>(null);

  // Read the headings from the page; its content may arrive after the route.
  useEffect(() => {
    const read = () => {
      const found = [
        ...document.querySelectorAll<HTMLHeadingElement>(".sheet .prose :is(h2, h3)[id]:not(.footnotes *)"),
      ].map((h) => ({
        id: h.id,
        text: h.textContent?.trim() ?? "",
        level: h.tagName === "H2" ? 2 : 3,
      })) as Heading[];
      setHeadings((was) =>
        was.length === found.length && was.every((h, i) => h.id === found[i].id)
          ? was
          : found,
      );
    };
    read();
    const sheet = document.querySelector(".sheet");
    if (!sheet) return;
    const watch = new MutationObserver(read);
    watch.observe(sheet, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [routeIndex]);

  // Follow the scroll: which heading is current, and whether to step aside.
  useEffect(() => {
    const page = scrollingBox();
    const box = nav.current;
    if (!box || headings.length < 2) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const view = scrollView();
      const line = view.top + view.height * READ_LINE;
      let current: string | null = null;
      for (const { id } of headings) {
        const h = document.getElementById(id);
        if (h && h.getBoundingClientRect().top <= line) current = id;
        else break;
      }
      // At the very end, the last heading may never reach the line.
      if (page.scrollTop + view.height >= page.scrollHeight - 2)
        current = headings.at(-1)!.id;
      setActive(current);

      // The gap to the nearest thing in the same column, above or below.
      const r = box.getBoundingClientRect();
      let gap = Infinity;
      for (const o of document.querySelectorAll<HTMLElement>(OBSTACLES)) {
        const b = o.getBoundingClientRect();
        if (b.width === 0 || b.right <= r.left || b.left >= r.right) continue;
        gap = Math.min(gap, Math.max(0, b.top - r.bottom, r.top - b.bottom));
      }
      const clear = Math.min(1, Math.max(0, (gap - CLEARANCE) / FADE));
      box.style.setProperty("--toc-clear", clear.toFixed(3));
      box.toggleAttribute("data-faint", clear < 0.4);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [headings]);

  if (headings.length < 2) return null;

  return (
    <nav ref={nav} key={routeIndex} className="toc" aria-label="On this page">
      <ol>
        {headings.map((h) => (
          <li key={h.id} data-level={h.level}>
            <a
              href={`#${h.id}`}
              aria-current={h.id === active ? "location" : undefined}
            >
              {h.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
