import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { indexOfSlug, preload } from "~/lib/chapters";
import { Bleed, Wide } from "../mdx/bleed";
import { ArcCarousel, type ArcItem } from "./arc-carousel";
import { HelloSvg } from "./hello";
import { ProudlyGhanaian } from "./proudly-ghanaian";

/** Placeholders until there are thumbnails: projects, and CAD drawings. */
const MADE: ArcItem[] = [
  { label: "chat" },
  { label: "CAD" },
  { label: "tables" },
  { label: "OTR" },
  { label: "CAD" },
  { label: "gitflow" },
  { label: "Adeton" },
  { label: "CAD" },
];

/**
 * The home page: a hello that writes itself and leaves a dot behind, two
 * cells about me, and a curved carousel of things I've made.
 * Rendered from app/pages/home.mdx.
 */
export function Home() {
  return (
    <div className="home-page">
      <Wide>
        <Hello />
        <div className="home-cells">
          <section>
            <h2 className="home-lead">
              I'm fascinated by the universe 🌠. Its vastness and infinity;{" "}
              <span className="home-pink">let me show you</span>.{" "}
              <span className="home-muted">Anyways,</span> my name is De-Great.
              A super-creative ex-programmer now frying plantain and exploring
              electrical engineering.
            </h2>
            <p className="home-muted">
              Welcome to my site. Over here, you'd find posts on anything I'm
              interested in. In an attempt to still keep this relic of a skill
              called <span className="home-underline">programming</span>, this
              site is 100% hand-written — no AI <Bolt />.
            </p>
            <ProudlyGhanaian />
          </section>

          <section>
            <h2 className="home-lead">
              My compass <CompassIcon />
            </h2>
            <p className="home-muted">
              Over the years, I've put so much thought into why some people have
              no direction in life — more especially in my country, Ghana 🇬🇭.
              I've debated it severally with different people. And the
              conclusion still stands
            </p>
            <p>
              Inspiration <Fire />
              <span className="home-muted">— people lack this</span>.{" "}
              <span className="home-muted">
                Even worse, we have very few people in the business of
                inspiring.
              </span>
            </p>
            <p className="home-muted">
              From inspiration, people can learn what they're capable of. They
              begin to understand how nothing is impossible as everything around
              us was made by someone just like them.
            </p>
            <PageLink slug="gravitate-to-purpose" className="home-case">
              <NotesIcon />
              Here's my case —
            </PageLink>
          </section>
        </div>
      </Wide>

      <Bleed className="home-made">
        <ArcCarousel items={MADE} arc="smile" />
      </Bleed>

    </div>
  );
}

/**
 * The hello writes in and out over 6s, fades, and the dot takes its place.
 * Both clocks are restarted on mount: the SVG's runs from document load and
 * CSS animations from first paint, so a later visit would otherwise skip
 * straight to the dot. Clicking the dot plays it again.
 */
function Hello() {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);

  const restart = () => {
    svg.current?.setCurrentTime(0);
    svg.current?.unpauseAnimations();
    for (const animation of box.current?.getAnimations({ subtree: true }) ?? []) {
      animation.cancel();
      animation.play();
    }
  };

  useLayoutEffect(restart, []);

  return (
    <div ref={box} className="hello">
      <HelloSvg ref={svg} />
      <button type="button" className="hello-dot" aria-label="Say hello again" onClick={restart} />
    </div>
  );
}

/** Loads the page before switching, so this one stays until it can show. */
function PageLink({
  slug,
  className,
  children,
}: {
  slug: string;
  className?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const index = indexOfSlug(slug);
  const open = async (event: MouseEvent) => {
    if (index < 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.button)
      return;
    event.preventDefault();
    await preload(index);
    navigate(`/${slug}`);
  };
  return (
    <a href={`/${slug}`} className={className} onClick={open}>
      {children}
    </a>
  );
}

const Bolt = () => (
  <svg className="home-icon" viewBox="0 0 24 24" fill="#22c55e" aria-hidden>
    <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
  </svg>
);

const CompassIcon = () => (
  <svg className="home-icon" viewBox="0 0 24 24" aria-hidden>
    <rect x="2" y="2" width="20" height="20" rx="6" fill="#fca5a5" />
    <path d="m15.5 8.5-2 5-5 2 2-5z" fill="#ef4444" />
  </svg>
);

const Fire = () => (
  <svg className="home-icon" viewBox="0 0 24 24" fill="#f97316" aria-hidden>
    <path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-4 1-6 1-9z" />
  </svg>
);

const NotesIcon = () => (
  <svg className="home-icon" viewBox="0 0 24 24" fill="none" aria-hidden>
    <rect x="4" y="3" width="16" height="18" rx="4" fill="currentColor" opacity=".3" />
    <path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);
