import type { ReactNode } from "react";

type Props = { children: ReactNode; className?: string };

/**
 * Lets MDX content step out of the reading column. Both centre on the
 * page, so they work anywhere in a column, and size from --content-w (the
 * page's width without its scrollbar), so they fit the cards too.
 *
 *   <Wide>   up to 760px wide, for layouts a little roomier than prose.
 *   <Bleed>  the page's full width, edge to edge.
 */
export function Wide({ children, className }: Props) {
  return <div className={cx("wide", className)}>{children}</div>;
}

export function Bleed({ children, className }: Props) {
  return <div className={cx("bleed", className)}>{children}</div>;
}

const cx = (base: string, extra?: string) => (extra ? `${base} ${extra}` : base);
