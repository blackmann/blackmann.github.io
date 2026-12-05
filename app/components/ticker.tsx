import { useEffect, useState } from "react";

type Props = { words: string[]; interval?: number };

/**
 * Cycles through words in place. Rendered with the first word on the server,
 * so it proves MDX components hydrate and keep state on the client.
 */
export function Ticker({ words, interval = 2200 }: Props) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || words.length < 2) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(
      () => setIndex((i) => (i + 1) % words.length),
      interval,
    );
    return () => clearInterval(id);
  }, [paused, words.length, interval]);

  return (
    <button
      type="button"
      className="ticker"
      title={paused ? "Resume" : "Pause"}
      onClick={() => setPaused((p) => !p)}
    >
      <span key={index} className="ticker-word">
        {words[index]}
      </span>
    </button>
  );
}
