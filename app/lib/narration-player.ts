// Plays a narration over the page it was made from: drives an <audio>,
// highlights the spoken word (and its sentence) and keeps it in view. Used
// by the reader and the voice studio.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  alignWords,
  sentenceBounds,
  spanRanges,
  wordRange,
  type Word,
} from "./narration";
import { scrollEvents, scrollView, scrollingBox } from "~/lib/page-scroll";

/** When word `i` of the page is spoken. */
export type Cue = { i: number; start: number; end: number };
export type Track = { src: string; cues: Cue[]; duration: number };

type NarrationFile = {
  key: string;
  voice: string;
  speed: number;
  duration: number;
  audio: string;
  words: [text: string, start: number, end: number][];
};

/** Loads a narration .json and lines its words up with the page's. */
export async function loadNarration(url: string, words: Word[]) {
  const file: NarrationFile = await fetch(url).then((r) => {
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  });
  const map = alignWords(
    file.words.map((w) => w[0]),
    words.map((w) => w.text),
  );
  const cues = file.words.flatMap(([, start, end], k) =>
    map[k] >= 0 ? [{ i: map[k], start, end }] : [],
  );
  const track: Track = {
    src: new URL(file.audio, new URL(url, location.href)).pathname,
    cues,
    duration: file.duration,
  };
  return { track, file };
}

const NAMES = ["tts-word", "tts-sentence"] as const;

// A tenth of a second of silence (8 kHz, 8-bit mono WAV).
const SILENCE = (() => {
  const n = 800;
  const bytes = new Uint8Array(44 + n);
  const view = new DataView(bytes.buffer);
  const text = (at: number, t: string) => [...t].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + n, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, n, true);
  bytes.fill(128, 44);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(bin)}`;
})();

export function useNarrationPlayer({
  words,
  scroller,
  follow = true,
  sentence = true,
  onEnded,
}: {
  words: Word[];
  /** The pane the words scroll in; the document when left out. */
  scroller?: RefObject<HTMLElement | null>;
  follow?: boolean;
  sentence?: boolean;
  onEnded?: () => void;
}) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [track, setTrack] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [following, setFollowing] = useState(true);
  const until = useRef<number | null>(null);
  const ended = useRef(onEnded);
  ended.current = onEnded;

  const el = () => (audio.current ??= new Audio());
  const rateRef = useRef(1);
  const primed = useRef(false);
  // A finger (or mouse) is dragging the scrubber: `time` is where it points,
  // not where the audio is, until it lets go.
  const dragging = useRef(false);
  // The audio's own position can't be trusted while it is dragged or still
  // seeking: phones report the old position (or one from an earlier seek)
  // for a while, which would pull the scrubber and the highlight back.
  const settled = (a: HTMLAudioElement) => !dragging.current && !a.seeking;

  useEffect(() => {
    const a = el();
    a.preload = "auto";
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnd = () => {
      setPlaying(false);
      ended.current?.();
    };
    const onSeeked = () => {
      if (settled(a)) setTime(a.currentTime);
    };
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnd);
    a.addEventListener("seeked", onSeeked);
    return () => {
      a.pause();
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnd);
      a.removeEventListener("seeked", onSeeked);
    };
  }, []);

  // The clock: read the audio's position every frame while it plays.
  useEffect(() => {
    if (!playing) return;
    const a = el();
    let frame = requestAnimationFrame(function tick() {
      const t = a.currentTime;
      if (settled(a)) {
        if (until.current !== null && t >= until.current) {
          until.current = null;
          a.pause();
          ended.current?.();
        }
        setTime(t);
      }
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const load = useCallback((next: Track | null) => {
    const a = el();
    a.pause();
    until.current = null;
    if (next) a.src = next.src;
    else a.removeAttribute("src");
    a.playbackRate = rateRef.current;
    setTrack(next);
    setTime(0);
    setPlaying(false);
  }, []);

  /**
   * Call inside a click or change handler when audio will start later
   * (after a fetch): Safari only lets an element play from a user gesture,
   * and once it has, lets it play again later.
   */
  const prime = useCallback(() => {
    const a = el();
    if (primed.current || !a.paused) return;
    primed.current = true;
    const src = a.getAttribute("src");
    a.src = SILENCE;
    a.play().then(
      () => {
        if (a.src !== SILENCE) return; // something real started meanwhile
        a.pause();
        if (src) a.src = src;
      },
      () => {
        primed.current = false;
      },
    );
  }, []);

  /** Swaps in a track's cues for the audio already loaded (no reload). */
  const attach = useCallback((next: Track) => setTrack(next), []);

  /** Plays from `from` seconds (default: where it is), stopping at `to`. */
  const play = useCallback((from?: number, to?: number) => {
    const a = el();
    if (from !== undefined) a.currentTime = from;
    else if (a.ended) a.currentTime = 0;
    until.current = to ?? null;
    setFollowing(true);
    void a.play();
  }, []);

  const pause = useCallback(() => el().pause(), []);

  /** Listening speed, on top of the speed the audio was made at. */
  const [rate, setRateState] = useState(1);
  const setRate = useCallback((r: number) => {
    el().playbackRate = r;
    rateRef.current = r;
    setRateState(r);
  }, []);

  const seekTime = useCallback((t: number) => {
    el().currentTime = t;
    setTime(t);
    setFollowing(true);
  }, []);

  /**
   * Handlers for a range input over the track. Dragging only previews (the
   * time, the highlight, the page); the audio seeks once, on letting go.
   * The keyboard, which has no drag, seeks on every change.
   */
  const scrubber = useMemo(() => {
    const drop = (e: PointerEvent<HTMLInputElement>) => {
      if (!dragging.current) return;
      dragging.current = false;
      seekTime(Number(e.currentTarget.value));
    };
    return {
      onPointerDown: () => {
        dragging.current = true;
      },
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const t = Number(e.currentTarget.value);
        if (!dragging.current) return seekTime(t);
        setTime(t);
        setFollowing(true);
      },
      onPointerUp: drop,
      onPointerCancel: drop,
    };
  }, [seekTime]);

  // ---- where in the page the audio is ----
  const byWord = useMemo(() => {
    const m = new Map<number, Cue>();
    for (const c of track?.cues ?? []) m.set(c.i, c);
    return m;
  }, [track]);

  const index = useMemo(() => {
    const cues = track?.cues ?? [];
    let lo = 0;
    let hi = cues.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= time + 0.02) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found >= 0 ? cues[found].i : -1;
  }, [track, time]);

  const active = index >= 0 && (playing || time > 0);

  /** The first cue at or after word `i`. */
  const cueFrom = useCallback(
    (i: number) => {
      for (let k = i; k < words.length; k++) {
        const c = byWord.get(k);
        if (c) return c;
      }
      return undefined;
    },
    [byWord, words.length],
  );

  const seekWord = useCallback(
    (i: number) => {
      const c = cueFrom(i);
      if (c) seekTime(c.start);
    },
    [cueFrom, seekTime],
  );

  const step = useCallback(
    (dir: -1 | 1) => {
      if (!words.length) return;
      const i = Math.max(0, index);
      const [a, b] = sentenceBounds(words, i);
      if (dir === 1) return seekWord(Math.min(words.length - 1, b + 1));
      if (i - a > 2 || a === 0) return seekWord(a);
      seekWord(sentenceBounds(words, a - 1)[0]);
    },
    [words, index, seekWord],
  );

  // ---- highlights ----
  // One Highlight per name, registered once, its ranges swapped in place:
  // Safari doesn't repaint text whose Highlight is replaced or deleted from
  // the registry (old sentences stay lit), but does when a range is removed
  // from a Highlight.
  const marks = useRef<Record<(typeof NAMES)[number], Highlight> | null>(null);
  useEffect(() => {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    if (!registry || typeof Highlight === "undefined") return;
    const word = new Highlight();
    // Above the sentence (they overlap), so the word's own text colour shows.
    word.priority = 1;
    const sentence = new Highlight();
    registry.set("tts-word", word);
    registry.set("tts-sentence", sentence);
    marks.current = { "tts-word": word, "tts-sentence": sentence };
    return () => {
      word.clear();
      sentence.clear();
      for (const n of NAMES) registry.delete(n);
      marks.current = null;
    };
  }, []);

  useEffect(() => {
    const m = marks.current;
    if (!m) return;
    const word = m["tts-word"];
    const line = m["tts-sentence"];
    word.clear();
    line.clear();
    const w = words[index];
    if (!active || !w || !w.node.isConnected) return;
    word.add(wordRange(w));
    if (sentence) {
      const [a, b] = sentenceBounds(words, index);
      for (const r of spanRanges(words, a, b)) line.add(r);
    }
  }, [active, index, words, sentence]);

  // ---- follow along: keep the spoken word in the reading band ----
  useEffect(() => {
    const pane = scroller?.current;
    const w = words[index];
    if (scroller && !pane) return;
    if (!follow || !following || !active || !w?.node.isConnected) return;
    const box = scrollingBox(pane);
    const rect = wordRange(w).getBoundingClientRect();
    const view = scrollView(pane);
    if (rect.top < view.top + view.height * 0.15 || rect.bottom > view.top + view.height * 0.7) {
      box.scrollTo({
        top: box.scrollTop + rect.top - view.top - view.height * 0.35,
        // Smooth scrolls started on every move of a drag never get anywhere.
        behavior: dragging.current ? "instant" : "smooth",
      });
    }
  }, [index, active, words, follow, following, scroller]);

  // Once it has stopped following: is the spoken word above or below the
  // Follow button (the middle of the view until the button is attached)?
  const [away, setAway] = useState<"up" | "down">("down");
  const refollowButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const pane = scroller?.current;
    const w = words[index];
    if (scroller && !pane) return;
    if (following || !w?.node.isConnected) return;
    const box = scrollEvents(pane);
    const measure = () => {
      const rect = wordRange(w).getBoundingClientRect();
      const view = scrollView(pane);
      const button = refollowButton.current?.getBoundingClientRect();
      const line = button ? button.top + button.height / 2 : view.top + view.height / 2;
      setAway(rect.top < line ? "up" : "down");
    };
    measure();
    box.addEventListener("scroll", measure, { passive: true });
    return () => box.removeEventListener("scroll", measure);
  }, [index, words, following, scroller]);

  // Scrolling by hand while it plays stops the page from following.
  useEffect(() => {
    const pane = scroller?.current;
    if ((scroller && !pane) || !playing) return;
    const box = scrollEvents(pane);
    // (Dragging the scrubber is a touchmove too, but not a scroll.)
    const leave = (e?: Event) => {
      if (e?.target instanceof HTMLInputElement && e.target.type === "range") return;
      setFollowing(false);
    };
    const keys = (e: KeyboardEvent) => {
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(e.key)) leave();
    };
    box.addEventListener("wheel", leave, { passive: true });
    box.addEventListener("touchmove", leave, { passive: true });
    box.addEventListener("keydown", keys as EventListener);
    return () => {
      box.removeEventListener("wheel", leave);
      box.removeEventListener("touchmove", leave);
      box.removeEventListener("keydown", keys as EventListener);
    };
  }, [playing, scroller]);

  return {
    track,
    load,
    attach,
    prime,
    playing,
    time,
    duration: track?.duration || audio.current?.duration || 0,
    index,
    active,
    play,
    pause,
    rate,
    setRate,
    seekTime,
    scrubber,
    seekWord,
    cueFrom,
    step,
    following,
    refollow: () => setFollowing(true),
    /** Where the spoken word is, while the page is not following it. */
    away,
    /** Attach to the Follow button so `away` is measured from it. */
    refollowButton,
  };
}
