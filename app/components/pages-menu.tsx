import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useNavigate } from "react-router";
import { chapters, preload } from "~/lib/chapters";

export function PagesMenu({ currentIndex }: { currentIndex: number }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const list = useRef<HTMLOListElement>(null);

  // Open with the current page in view.
  useEffect(() => {
    if (!open) return;
    // Scroll the list itself: scrollIntoView would move the page too.
    const el = list.current;
    const here = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && here)
      el.scrollTop = here.offsetTop - (el.clientHeight - here.offsetHeight) / 2;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // While open, the page underneath holds still: wheel and touch scrolling
  // only move the list, and never reach the page or its pull-to-turn
  // (which listens on the whole reader). Caught on the way down, before
  // anything else sees them.
  useEffect(() => {
    if (!open) return;
    const el = list.current;
    let lastY = 0;

    // Can the list itself take a scroll of dy? If not, the browser would
    // hand the rest to the page.
    const listTakes = (target: EventTarget | null, dy: number) => {
      if (!el || !(target instanceof Node) || !el.contains(target)) return false;
      if (dy < 0) return el.scrollTop > 0;
      if (dy > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      return true;
    };

    const onWheel = (event: WheelEvent) => {
      event.stopPropagation();
      if (!listTakes(event.target, event.deltaY)) event.preventDefault();
    };
    const onTouchStart = (event: TouchEvent) => {
      event.stopPropagation();
      lastY = event.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (event: TouchEvent) => {
      event.stopPropagation();
      const y = event.touches[0]?.clientY ?? lastY;
      const dy = lastY - y; // finger up = content scrolls down
      lastY = y;
      if (!listTakes(event.target, dy)) event.preventDefault();
    };

    const capture = { capture: true, passive: false } as const;
    window.addEventListener("wheel", onWheel, capture);
    window.addEventListener("touchstart", onTouchStart, capture);
    window.addEventListener("touchmove", onTouchMove, capture);
    return () => {
      window.removeEventListener("wheel", onWheel, capture);
      window.removeEventListener("touchstart", onTouchStart, capture);
      window.removeEventListener("touchmove", onTouchMove, capture);
    };
  }, [open]);

  // Load the page before switching, so the old one stays up until the new
  // one can be shown in full.
  const openPage = (index: number) => async (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button)
      return;
    event.preventDefault();
    setOpen(false);
    await preload(index);
    navigate(`/${chapters[index].slug}`);
  };

  return (
    <nav className="pages-menu" aria-label="Pages" data-home={currentIndex === 0 || undefined}>
      <button
        type="button"
        className="pages-button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="sr-only">Pages: </span>
        {/* Home's house, or a dot for any other page: as in the dial. */}
        {currentIndex === 0 ? (
          <svg className="pages-mark" viewBox="0 0 12 12" fill="currentColor" aria-hidden>
            <path
              fillRule="evenodd"
              stroke="currentColor"
              strokeWidth="1"
              strokeLinejoin="round"
              d="M6 1.5 1.5 5.25V10.5h3.25V8a1.25 1.25 0 0 1 2.5 0v2.5h3.25V5.25Z"
            />
          </svg>
        ) : (
          <span className="pages-mark pages-dot" aria-hidden />
        )}
        <span className="pages-current">{chapters[currentIndex].title}</span>
        <svg
          className="pages-chevron"
          viewBox="0 0 16 16"
          aria-hidden
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>

      {open && (
        <>
          <div className="pages-backdrop" onClick={() => setOpen(false)} />
          <ol ref={list} className="pages-list">
            {chapters.map((chapter, index) => (
              <li key={chapter.slug}>
                <a
                  href={`/${chapter.slug}`}
                  aria-current={index === currentIndex ? "page" : undefined}
                  onClick={openPage(index)}
                >
                  {chapter.title}
                </a>
              </li>
            ))}
          </ol>
        </>
      )}
    </nav>
  );
}
