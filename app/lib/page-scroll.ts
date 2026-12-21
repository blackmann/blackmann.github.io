// The reader scrolls the document itself, not an element of its own: only
// then does mobile Safari tuck its bars away and run the page under the
// status bar. These measure that scroll, or an element's when one is given
// (the voice studio's pane), in the same terms.

/** What scrolls: scrollTop, scrollHeight, scrollTo. */
export const scrollingBox = (pane?: HTMLElement | null) =>
  pane ?? (document.scrollingElement as HTMLElement);

/** Where the scrolled view sits in the window. */
export function scrollView(pane?: HTMLElement | null) {
  if (!pane) return { top: 0, height: window.innerHeight };
  const { top, height } = pane.getBoundingClientRect();
  return { top, height };
}

/** Where its scroll (and wheel, touch, key) events can be heard. */
export const scrollEvents = (pane?: HTMLElement | null): EventTarget =>
  pane ?? window;
