import type { CSSProperties } from "react";

type Props = {
  /** A Mac window cropped by the bottom edge, or an iPhone. */
  device: "desktop" | "phone";
  /** Screenshot for light mode, e.g. "/made/chat-light.png". Left out: nothing is drawn. */
  light?: string;
  /** Screenshot for dark mode; falls back to the light one. */
  dark?: string;
  /** Any CSS background; the default is stone in light mode and neutral in dark (--shot-bg in app.css). */
  bg?: string;
  alt?: string;
};

/**
 * A slide for the carousel, put together in the browser rather than baked
 * into one image: the background, the screenshot and the device around it
 * are separate layers, so each can be swapped on its own. The screenshot
 * follows the system theme, like the rest of the site.
 */
export function Shot({ device, light, dark, bg, alt = "" }: Props) {
  // No screenshot yet: leave the card its plain grey placeholder.
  if (!light) return null;
  const style = bg ? ({ "--shot-bg": bg } as CSSProperties) : undefined;
  return (
    <div className="shot" data-device={device} style={style}>
      <div className="shot-device">
        {/* A window capture brings its own title bar; a phone capture its
            own status bar, under the island drawn here. */}
        <picture>
          {dark && <source srcSet={dark} media="(prefers-color-scheme: dark)" />}
          {/* Not lazy: the carousel shows copies of each slide in turn, and a
              copy that loads late would flash in as it scrolls into view. */}
          <img src={light} alt={alt} decoding="async" draggable={false} />
        </picture>
        {device === "phone" && <div className="shot-island" aria-hidden />}
      </div>
    </div>
  );
}
