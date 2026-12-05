import { Bleed, Wide } from "./bleed";
import { Highlight } from "./highlight";
import { Ticker } from "./ticker";

/**
 * Components every page can use without importing them. Pages may also
 * import any other component themselves, like any MDX file.
 */
export const mdxComponents = { Bleed, Highlight, Ticker, Wide };
