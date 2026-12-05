import type { ReactNode } from "react";

type Props = {
  badge: ReactNode;
  children: ReactNode;
  tone?: "green" | "yellow" | "fire";
};

/** A marker-pen highlight with a tilted badge; colour comes in on hover. */
export function Highlight({ badge, children, tone = "green" }: Props) {
  return (
    <span className={`highlight highlight--${tone}`} tabIndex={0}>
      <span className="highlight-text">{children}</span>
      <span className="highlight-badge" aria-hidden>
        {badge}
      </span>
    </span>
  );
}
