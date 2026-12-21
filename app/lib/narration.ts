// The words of a rendered page, as the narrator will speak them, and where
// each one sits in the DOM. Highlighting uses the CSS Custom Highlight API
// (Ranges over the text nodes), so the page's own markup is never touched.

export type Word = {
  node: Text;
  start: number;
  end: number;
  text: string;
  /** Index of the sentence the word belongs to. */
  sentence: number;
  /** Index of the paragraph, heading or list item it belongs to. */
  block: number;
};

// Not spoken: footnote markers and their copies, media, decoration, and
// text that changes on its own (the ticker).
const SKIP = [
  ".sidenote",
  "sup",
  ".footnotes",
  ".chapter-meta",
  ".ticker",
  ".listen",
  "figure",
  "svg",
  "script",
  "style",
  "[aria-hidden='true']",
].join(", ");

const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, td, th, dt, dd, pre";

const SENTENCE_END = /[.!?…]["'”’)\]]*$/;

/**
 * The spoken words under `root`, in reading order. Plain recursion over
 * childNodes (no TreeWalker), so it runs the same on a server-side DOM
 * (narrate.ts) as in the browser: both must find the same words.
 */
export function collectWords(root: Element, { code = false } = {}): Word[] {
  const skip = code ? SKIP : `${SKIP}, pre`;
  const words: Word[] = [];
  let sentence = -1;
  let block = -1;
  let lastBlock: Element | null = null;
  let fresh = true;

  const visit = (el: Element, blockEl: Element) => {
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 1) {
        const e = child as Element;
        if (e.matches(skip)) continue;
        visit(e, e.matches(BLOCK) ? e : blockEl);
      } else if (child.nodeType === 3) {
        const node = child as Text;
        for (const m of node.data.matchAll(/\S+/g)) {
          if (blockEl !== lastBlock) {
            block++;
            lastBlock = blockEl;
            fresh = true;
          }
          if (fresh) {
            sentence++;
            fresh = false;
          }
          const text = m[0];
          const start = m.index!;
          words.push({ node, start, end: start + text.length, text, sentence, block });
          if (SENTENCE_END.test(text)) fresh = true;
        }
      }
    }
  };
  visit(root, root);
  return words;
}

/** The text Kokoro is given: one chunk per paragraph, heading or item. */
export function chunksOf(words: Pick<Word, "text" | "block">[]): string[] {
  const chunks: string[] = [];
  let last = -1;
  for (const w of words) {
    if (w.block !== last) chunks.push(w.text);
    else chunks[chunks.length - 1] += " " + w.text;
    last = w.block;
  }
  return chunks;
}

/** Letters and digits only, lowercased: what alignment compares. */
export const bare = (s: string) =>
  s.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/**
 * Pairs stored words (from the narration file) with the words found in the
 * page now. Usually identical; if the page renders a little differently,
 * matching words are paired and the rest left out (-1).
 */
export function alignWords(stored: string[], live: string[]): number[] {
  const map = new Array<number>(stored.length).fill(-1);
  let j = 0;
  for (let i = 0; i < stored.length; i++) {
    const want = bare(stored[i]);
    for (let k = j; k < Math.min(live.length, j + 25); k++) {
      if (bare(live[k]) === want) {
        map[i] = k;
        j = k + 1;
        break;
      }
    }
  }
  return map;
}

export function wordRange(w: Word): Range {
  const r = new Range();
  r.setStart(w.node, w.start);
  r.setEnd(w.node, w.end);
  return r;
}

/** Ranges covering words[from..to], joined across spaces within a text node. */
export function spanRanges(words: Word[], from: number, to: number): Range[] {
  const ranges: Range[] = [];
  let i = from;
  while (i <= to) {
    let j = i;
    while (j < to && words[j + 1].node === words[i].node) j++;
    const r = new Range();
    r.setStart(words[i].node, words[i].start);
    r.setEnd(words[j].node, words[j].end);
    ranges.push(r);
    i = j + 1;
  }
  return ranges;
}

/** First and last word of the sentence containing word `i`. */
export function sentenceBounds(words: Word[], i: number): [number, number] {
  const s = words[i].sentence;
  let a = i;
  let b = i;
  while (a > 0 && words[a - 1].sentence === s) a--;
  while (b < words.length - 1 && words[b + 1].sentence === s) b++;
  return [a, b];
}

/** The word under a point on screen, or -1. */
export function wordAtPoint(words: Word[], x: number, y: number): number {
  let node: Node | null = null;
  let offset = 0;
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    node = p?.offsetNode ?? null;
    offset = p?.offset ?? 0;
  } else {
    const r = document.caretRangeFromPoint?.(x, y);
    node = r?.startContainer ?? null;
    offset = r?.startOffset ?? 0;
  }
  if (!node) return -1;
  return words.findIndex(
    (w) => w.node === node && offset >= w.start && offset <= w.end,
  );
}

/** Indices of the first and last word a selection touches, or null. */
export function wordsInRange(words: Word[], range: Range): [number, number] | null {
  let first = -1;
  let last = -1;
  words.forEach((w, i) => {
    let overlaps = false;
    try {
      overlaps =
        range.comparePoint(w.node, w.end) >= 0 &&
        range.comparePoint(w.node, w.start) <= 0;
    } catch {}
    if (overlaps) {
      if (first === -1) first = i;
      last = i;
    }
  });
  return first === -1 ? null : [first, last];
}

export const formatTime = (s: number) => {
  const total = Math.max(0, Math.round(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

// Kokoro-82M v1.0 English voices. The prefix is language + gender.
export const VOICES: { group: string; voices: [id: string, name: string][] }[] = [
  {
    group: "American English",
    voices: [
      ["af_heart", "Heart"],
      ["af_bella", "Bella"],
      ["af_nicole", "Nicole"],
      ["af_sarah", "Sarah"],
      ["af_sky", "Sky"],
      ["af_nova", "Nova"],
      ["af_aoede", "Aoede"],
      ["af_kore", "Kore"],
      ["af_jessica", "Jessica"],
      ["af_river", "River"],
      ["af_alloy", "Alloy"],
      ["am_michael", "Michael"],
      ["am_fenrir", "Fenrir"],
      ["am_puck", "Puck"],
      ["am_adam", "Adam"],
      ["am_echo", "Echo"],
      ["am_eric", "Eric"],
      ["am_liam", "Liam"],
      ["am_onyx", "Onyx"],
    ],
  },
  {
    group: "British English",
    voices: [
      ["bf_emma", "Emma"],
      ["bf_isabella", "Isabella"],
      ["bf_alice", "Alice"],
      ["bf_lily", "Lily"],
      ["bm_george", "George"],
      ["bm_fable", "Fable"],
      ["bm_lewis", "Lewis"],
      ["bm_daniel", "Daniel"],
    ],
  },
];
