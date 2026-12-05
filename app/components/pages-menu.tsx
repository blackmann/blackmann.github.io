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
    list.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "center" });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
    <nav className="pages-menu" aria-label="Pages">
      <button
        type="button"
        className="pages-button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="sr-only">Pages: </span>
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
