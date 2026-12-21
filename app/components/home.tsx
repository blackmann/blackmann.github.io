import {
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router";
import { indexOfSlug, preload } from "~/lib/chapters";
import { IntroContext } from "~/lib/intro";
import { Bleed, Wide } from "./bleed";
import { ArcCarousel, type ArcItem } from "./arc-carousel";
import { DitherArt } from "./dither-art";
import { HelloSvg } from "./hello";
import { ProudlyGhanaian } from "./proudly-ghanaian";
import { Shot } from "./shot";

/**
 * Apps I've made. An app's slide is a <Shot>: its screenshots go in
 * public/made/ as <name>-light.png and <name>-dark.png (pass them as
 * light/dark); until then the card stays a grey placeholder. `bg` takes any CSS
 * background to replace the default gradient for one slide.
 */
const MADE: ArcItem[] = [
  {
    label: "chat",
    thumb: <Shot device="desktop" light="/made/chat-light.png" dark="/made/chat-dark.png" alt="Chat, a coding agent IDE" />,
  },
  {
    label: "tables",
    thumb: <Shot device="desktop" light="/made/tables-light.png" dark="/made/tables-dark.png" alt="Tables, a database client" />,
  },
  {
    label: "OTR",
    thumb: <Shot device="phone" light="/made/otr-light.png" dark="/made/otr-dark.png" alt="OTR, a map of people and events nearby" />,
  },
  {
    label: "gitflow",
    thumb: <Shot device="desktop" light="/made/gitflow-light.png" dark="/made/gitflow-dark.png" alt="Gitflow, a GitHub client" />,
  },
  {
    label: "clean-sheet",
    thumb: <Shot device="phone" light="/made/clean-sheet-light.png" dark="/made/clean-sheet-dark.png" alt="Clean Sheet, a bookkeeping app for small businesses" />,
  },
  {
    label: "ussdk",
    thumb: <Shot device="desktop" light="/made/ussdk-light.png" dark="/made/ussdk-dark.png" alt="USSDK, a visual builder for USSD apps" />,
  },
];

/**
 * The home page: a dithered black hole at the top right, a hello that writes
 * itself and leaves a dot behind, two cells about me, and a curved carousel
 * of things I've made.
 * Rendered from app/pages/home.mdx.
 *
 * The entry (the hello, the text fading up, the carousel's spin) plays once
 * per visit to the site. The page is mounted again every time you come back
 * to it, and in the cards either side of a post: those mounts are settled
 * from the first frame (data-settled in app.css), so nothing blinks.
 */
export function Home() {
  const allowed = use(IntroContext);
  // Decided once per mount, so it holds while the entry is playing.
  const [intro] = useState(() => allowed && !introPlayed);
  useEffect(() => {
    if (intro) introPlayed = true;
  }, [intro]);

  return (
    <div className="home-page" data-settled={intro ? undefined : ""}>
      <DitherArt />
      <Wide>
        <Hello intro={intro} />
        <div className="home-cells">
          <section>
            <h2 className="home-lead">
              <Backed>
                I'm fascinated by the universe 🌠. Its vastness and infinity;{" "}
                <span className="home-pink">let me show you</span>.{" "}
                <span className="home-muted">Anyways,</span> my name is
                De-Great. A super-creative ex-programmer exploring
                electrical/robotics engineering.
              </Backed>
            </h2>
            <p className="home-muted">
              <Backed>
                Welcome to my site. Over here, you'd find posts on anything I'm
                interested in or working on. <Bolt />
              </Backed>
            </p>
            <ProudlyGhanaian />
          </section>

          
        </div>
      </Wide>

      <Bleed className="home-made">
        <ArcCarousel items={MADE} arc="smile" intro={intro} />
      </Bleed>

    </div>
  );
}

/**
 * Text over the artwork: the page's colour behind each line of it, soft at
 * the edges, so it takes the shape of the paragraph. The inner span lifts the
 * words above the backing of the lines after them (see .home-backed).
 */
const Backed = ({ children }: { children: ReactNode }) => (
  <span className="home-backed">
    <span>{children}</span>
  </span>
);

/** The entry has played since the document loaded. */
let introPlayed = false;

/**
 * The hello writes in and out over 6s, fades, and the dot takes its place.
 * Both clocks are restarted on mount: the SVG's runs from document load and
 * CSS animations from first paint. Without `intro` they are run to their
 * end instead, leaving the dot. Clicking the dot plays it again.
 */
function Hello({ intro }: { intro: boolean }) {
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

  useLayoutEffect(() => {
    if (intro) return restart();
    svg.current?.setCurrentTime(60);
    for (const animation of box.current?.getAnimations({ subtree: true }) ?? []) {
      animation.finish();
    }
  }, [intro]);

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
