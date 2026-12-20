// A small mechanical tick, synthesised rather than loaded: a few
// milliseconds of filtered noise, like a detent on a dial.

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let last = 0;

/**
 * Browsers only let sound start after a click or key press (scrolling does
 * not count), so call this from one of those; `tick` is silent until then.
 */
export function unlockTick() {
  if (!ctx) {
    const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!Ctx) return;
    const made: AudioContext = new Ctx();
    ctx = made;
    const length = Math.floor(made.sampleRate * 0.03);
    noise = made.createBuffer(1, length, made.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") void ctx.resume();
}

export function tick() {
  if (!ctx || !noise || ctx.state !== "running") return;
  const now = ctx.currentTime;
  // A fast flick passes many titles; keep the ticks apart so they stay
  // distinct instead of smearing into a buzz.
  if (now - last < 0.028) return;
  last = now;

  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  // A little variation, so repeats do not sound stamped out.
  filter.frequency.value = 2300 + Math.random() * 500;
  filter.Q.value = 2.5;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.22, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(now);
  source.stop(now + 0.03);
}
