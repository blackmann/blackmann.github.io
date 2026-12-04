# newsite-poc

Proof of concept: MDX pages, each with its own URL, that you move between by
scrolling past the end (or the top) of a page.

```sh
npm run dev      # develop
npm run build    # static site in build/client (one HTML file per page)
npx serve build/client
```

## How it works

- `content/*.md(x)` — one file per page. Frontmatter: `title`, `description`,
  `pubDate`, optional `slug` (defaults to the file name). Newest first.
- `content.ts` — reads the folder at build time. Feeds the prerender list in
  `react-router.config.ts` and the `virtual:chapters` manifest in
  `vite.config.ts` (metadata for every page + a lazy import per page).
- `app/routes.ts` — a layout route holds the reader; `/` and `/:slug` are
  empty children that only provide `<title>` and meta tags. The reader
  therefore stays mounted across page turns.
- `app/components/Reader.tsx` — shows one page at a time inside its own
  scroll container (`.scroller`), so the scrollbar is that page's alone and
  the browser never rubber-bands the document. A card of the next page peeks
  below the end of the page; a card of the previous page waits above the top.
  Both cards render the real page, so when one covers the view the route can
  change underneath it without anything visibly changing. Because the document
  itself does not scroll, the reader also saves and restores scroll positions
  per history entry.
- `app/lib/pull.ts` — the page turn, modelled on agentiquette.dev:
  - pushing past an edge drags the neighbouring card in along a rubber-band
    curve, chased by a spring; the page being left rides along, shrinks and
    fades;
  - trackpad momentum (input that is dying away) never starts or feeds a
    pull, only input that is being driven;
  - a pull is held for a second after the last input, then springs back;
  - past the commit distance the card flies in, starting at the speed the
    pull already had, and the route changes when it lands;
  - the tail of the gesture is swallowed so it does not scroll the new page.
  All tunables are named constants at the top of the file. It sets inline
  styles frame by frame; `app/app.css` only holds the resting positions.
- `app/entry.server.tsx` — waits for the full page before writing HTML, so the
  prerendered files contain the post body without needing JavaScript.

## Not done yet

- `.md` files drop raw HTML (needs `rehype-raw`); MDX components and images
  from the old site were not ported.
- No syntax highlighting, heading anchors, RSS or 404 page for static hosts.
- Not yet tried on a real phone or with a real trackpad, only with simulated
  wheel and touch input.
