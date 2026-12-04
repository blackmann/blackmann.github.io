import { useEffect, useState, type MouseEvent } from "react";
import { useNavigate } from "react-router";
import { chapters, preload } from "~/lib/chapters";

export function PagesMenu({ currentIndex }: { currentIndex: number }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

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
        Pages
        <span className="pages-count">
          {currentIndex + 1}/{chapters.length}
        </span>
      </button>

      {open && (
        <>
          <div className="pages-backdrop" onClick={() => setOpen(false)} />
          <ol className="pages-list">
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
