// Pull-to-turn, modelled on how agentiquette.dev does it.
//
// At the end (or top) of a page, input that keeps pushing past the edge drags
// the neighbouring page's card in. The page being left rides along, shrinks
// and fades; the card grows towards full size. Let go early and it springs
// back. Push far enough and the card carries on, with the speed it already
// had, until it covers the view, at which point the route changes underneath
// it. The card renders the real page, so that swap cannot be seen.
//
// Three things make it feel physical rather than scripted:
//  - the distance shown is a rubber-band curve of the distance pushed, and a
//    spring chases it, so nothing ever moves in steps;
//  - trackpad momentum (input that is dying away) never starts or feeds a
//    pull, only input that someone is actively driving;
//  - the commit animation starts at the pull's current velocity.

import { scrollEvents, scrollView, scrollingBox } from "~/lib/page-scroll";

export type Dir = "next" | "prev";

/** Push distance (px of input) that commits to the turn. */
const COMMIT = 560;
/** One wheel event counts for at most this much. */
const STEP_MAX = 140;
/** Rubber-band stiffness: shown = R·x·h / (h + R·x) for a view of height h. */
const RUBBER = 0.7;
/** How much the page being left shrinks, and fades, by the commit point. */
const RECEDE = 0.06;
const DIM = 0.75;
/** How far towards full size the incoming card grows by the commit point. */
const APPROACH = 0.45;
/** After committing, the old page drifts this much further and smaller. */
const LEAVE_RISE = 56;
const LEAVE_RECEDE = 0.12;
const VEIL_MS = 180;
/** Angular frequency (1/s) of the critically damped rise; ~600ms long. */
const RISE_W = 15;
/** A pull is held this long after the last input before it lets go. */
const HOLD_MS = 1000;
/** Wheel events further apart than this belong to different gestures. */
const CHAIN_GAP_MS = 110;
/** A gesture that starts this close to the edge may pull straight away. */
const NEAR_EDGE = 48;
/** No pulling for this long after a page arrives. */
const ARM_MS = 400;
/** Finger travel (px) that commits on touch screens. */
const TOUCH_COMMIT = 200;
/** Space left under the previous page's header (title and description) at
    its card's bottom edge. Raise it to reveal more of that page. */
const HEADER_FOOT = 80;

export type PullOptions = {
  can: (dir: Dir) => boolean;
  /** Resolve once the target page is ready to render. */
  prepare: (dir: Dir) => Promise<unknown>;
  /** Swap the page. The owner calls `arrive()` once the new page is in. */
  commit: (dir: Dir) => void;
};

type Sample = { t: number; a: number };

/**
 * Is this wheel input being driven, or is it momentum dying away? Compares
 * the last 40ms with the stretch 80–180ms ago. Until there is that much
 * history, falls back to the last two events.
 */
function trend(samples: Sample[], now: number) {
  let recent = 0;
  let recentCount = 0;
  let older = 0;
  let olderCount = 0;
  for (const sample of samples) {
    const age = now - sample.t;
    if (age <= 40) {
      recent += sample.a;
      recentCount += 1;
    } else if (age >= 80 && age <= 180) {
      older += sample.a;
      olderCount += 1;
    }
  }
  if (olderCount && recentCount) {
    return {
      ratio: recent / recentCount / (older / olderCount),
      settled: true,
    };
  }
  const last = samples[samples.length - 1].a;
  const before = samples.length > 1 ? samples[samples.length - 2].a : last;
  return { ratio: last / before, settled: false };
}

/** A stiff, slightly overdamped spring, integrated in 2ms steps. */
function spring(x: number, v: number, target: number, dt: number) {
  for (let left = dt; left > 0; left -= 0.002) {
    const step = Math.min(left, 0.002);
    v += (1500 * (target - x) - 200 * v) * step;
    x += v * step;
  }
  return { x, v };
}

/**
 * Progress 0→1 of a critically damped move over `distance` that starts at
 * `velocity` (px/s), so the commit continues the pull instead of restarting.
 */
function rise(distance: number, velocity: number) {
  const o =
    distance > 1
      ? Math.max(0, RISE_W - Math.max(0, velocity) / distance)
      : RISE_W;
  return {
    seconds: 9 / RISE_W,
    at: (t: number) => 1 - (1 + o * t) * Math.exp(-RISE_W * t),
  };
}

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function createPull(root: HTMLElement, options: PullOptions) {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector);
  // The page scrolls the document (see page-scroll.ts).
  const scroller = scrollingBox();

  // The pull: `target` is how far input has pushed, `shown` chases it.
  let dir: Dir | null = null;
  let target = 0;
  let shown = 0;
  let velocity = 0;
  let mode: "idle" | "follow" | "drain" = "idle";
  let held = false; // a finger is down
  let going = false;
  let lastInput = 0;
  let frame = 0;
  let lastFrame = 0;
  let previousShown = 0;
  let rest = 0.965; // the cards' resting scale, read from CSS
  let seat = 0; // offset that puts the previous page's header in view

  // Wheel gesture tracking.
  let lastWheel = 0;
  let lastSign = 0;
  let armed = false;
  let samples: Sample[] = [];
  let armAt = performance.now() + ARM_MS;

  let giveUp = 0;
  let stopTail: (() => void) | null = null;

  const view = () => scrollView().height;
  const rubber = (x: number) => {
    const h = view();
    return (RUBBER * x * h) / (h + RUBBER * x);
  };
  const rubberSlope = (x: number) => {
    const h = view();
    return (RUBBER * h * h) / ((h + RUBBER * x) * (h + RUBBER * x));
  };
  const toEdge = (which: Dir) =>
    which === "next"
      ? scroller.scrollHeight - view() - scroller.scrollTop
      : scroller.scrollTop;
  const cssPx = (name: string) =>
    parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0;

  const parts = () => ({
    sheet: find(".sheet"),
    veil: find(".veil"),
    card: find(".peek-card"),
    pill: find(".peek .peek-pill"),
    layer: find(".peek-top"),
    topCard: find(".peek-top-card"),
    topInner: find(".peek-top-card .peek-page"),
    topPill: find(".peek-top .peek-pill"),
    toc: find(".toc"),
  });
  let p = parts();

  const can = (which: Dir) =>
    options.can(which) && !!(which === "next" ? p.card : p.topCard);

  const lock = (on: boolean) => {
    scroller.style.overflowY = on ? "hidden" : "";
  };

  /**
   * Lift the next page's card out of the document onto the screen, where it
   * sits now. At rest it is clipped at the end of the content, so it never
   * adds scroll; but mobile Safari keeps a strip under the end for its tool
   * bar, and a card rising from there would show its cut edge. Fixed, it
   * runs on under the bar, as the previous page's card (.peek-top) does.
   */
  const pin = () => {
    const card = p.card;
    if (!card) return;
    const live = card.style.transform;
    card.style.position = card.style.top = card.style.left = "";
    card.style.right = card.style.width = "";
    card.style.transform = "none";
    const { top, left, width } = card.getBoundingClientRect();
    card.style.transform = live;
    card.style.position = "fixed";
    card.style.top = `${top}px`;
    card.style.left = `${left}px`;
    card.style.right = "auto";
    card.style.width = `${width}px`;
  };

  /** Remove every inline style a pull set, returning to the CSS rest state. */
  const clear = () => {
    if (p.card) {
      p.card.style.position = p.card.style.top = p.card.style.left = "";
      p.card.style.right = p.card.style.width = "";
    }
    for (const el of [p.sheet, p.card, p.topCard, p.topInner]) {
      if (!el) continue;
      el.style.transform = "";
      el.style.transformOrigin = "";
      el.style.borderRadius = "";
      el.style.willChange = "";
      el.style.zIndex = "";
    }
    if (p.veil) p.veil.style.opacity = "";
    for (const pill of [p.pill, p.topPill]) {
      if (!pill) continue;
      pill.style.translate = "";
      pill.style.opacity = "";
      pill.style.removeProperty("--progress");
    }
    if (p.layer) p.layer.style.visibility = "";
    p.toc?.style.removeProperty("--toc-pull");
    p.topPill?.removeAttribute("data-shown");
    syncPill();
  };

  function syncPill() {
    p.pill?.toggleAttribute(
      "data-shown",
      toEdge("next") <= 12 || (dir === "next" && shown > 0.5),
    );
  }

  /** Start (or continue) pulling towards `which`. */
  const begin = (which: Dir) => {
    if (dir === which) return true;
    if (shown > 0.5) return false; // still letting go of the other side
    cancelAnimationFrame(frame);
    frame = 0;
    if (dir) clear();
    p = parts();
    dir = which;
    target = shown = velocity = 0;
    rest = cssPx("--peek-rest") || 0.965;
    root.style.setProperty("--content-w", `${scroller.clientWidth}px`);

    if (which === "next") {
      if (p.sheet) p.sheet.style.transformOrigin = "50% 100%";
      pin();
    } else {
      if (p.sheet) p.sheet.style.transformOrigin = "50% 0";
      // Show the previous page's whole header (title and description) with
      // some room under it, rather than the blank space above the title.
      const title = p.topInner?.querySelector(".chapter-header");
      if (p.topCard && p.topInner && title) {
        p.topInner.style.transform = "";
        const below =
          title.getBoundingClientRect().bottom -
          p.topInner.getBoundingClientRect().top;
        const scale =
          p.topCard.getBoundingClientRect().width / p.topCard.offsetWidth || 1;
        seat = Math.max(0, p.topCard.offsetHeight - HEADER_FOOT - below / scale);
        p.topInner.style.transform = `translate3d(0, ${seat}px, 0)`;
      }
    }
    for (const el of [p.sheet, p.card, p.topCard]) {
      if (el) el.style.willChange = "transform";
    }
    return true;
  };

  /**
   * Draw one state. `travel` is how far the cards have moved (px); `leave`
   * and `arrive` run 0→1 after committing and are 0 while pulling.
   */
  const draw = (travel: number, ratio: number, leave = 0, arrive = 0) => {
    if (!dir) return;
    const sign = dir === "next" ? -1 : 1;
    const near = Math.min(1, ratio);
    const radius = cssPx("--peek-r");

    const pageShift = sign * (rubber(shown) + LEAVE_RISE * leave);
    const pageScale = 1 - RECEDE * ratio - LEAVE_RECEDE * leave;
    if (p.sheet) {
      p.sheet.style.transform = `translate3d(0, ${pageShift.toFixed(2)}px, 0) scale(${pageScale.toFixed(5)})`;
      if (dir === "prev") {
        const top = Math.min(radius, Math.abs(pageShift));
        p.sheet.style.borderRadius = `${top}px ${top}px ${radius}px ${radius}px`;
      }
    }

    const card = dir === "next" ? p.card : p.topCard;
    const cardScale = rest + (1 - rest) * APPROACH * near;
    if (card) {
      const scale = cardScale + (1 - cardScale) * arrive;
      card.style.transform = `translate3d(0, ${(sign * travel).toFixed(2)}px, 0) scale(${scale.toFixed(5)})`;
      const corner = `${(radius * (1 - arrive)).toFixed(1)}px`;
      card.style.borderRadius =
        dir === "next" ? `${corner} ${corner} 0 0` : `0 0 ${corner} ${corner}`;
    }
    if (dir === "prev" && p.topInner) {
      p.topInner.style.transform = `translate3d(0, ${(seat * (1 - arrive)).toFixed(2)}px, 0)`;
    }
    if (dir === "prev" && p.layer) p.layer.style.visibility = "visible";

    // The contents stay fixed over the page, so they fade out with the pull.
    p.toc?.style.setProperty("--toc-pull", near.toFixed(4));

    const pill = dir === "next" ? p.pill : p.topPill;
    if (pill) {
      pill.style.translate = `-50% calc(-50% + ${pageShift.toFixed(2)}px)`;
      pill.style.setProperty("--progress", near.toFixed(4));
      pill.toggleAttribute("data-shown", shown > 0.5 || toEdge(dir) <= 12);
    }
  };

  const paintPull = () => {
    const shownPx = rubber(shown);
    const full = rubber(COMMIT);
    const ratio = full > 0 ? shownPx / full : 0;
    draw(shownPx, Math.min(1.6, ratio));
    if (p.veil) p.veil.style.opacity = (DIM * Math.min(1, ratio)).toFixed(4);
  };

  const tick = (now: number) => {
    frame = 0;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;

    if (mode === "follow" && !held && performance.now() - lastInput > HOLD_MS) {
      mode = "drain";
    }

    if (held) {
      // Under a finger, track it almost directly.
      const gap = target - shown;
      shown =
        Math.abs(gap) < 0.1
          ? target
          : shown + gap * (1 - Math.exp((-1000 * dt) / 40));
      velocity += ((shown - previousShown) / dt - velocity) * 0.4;
    } else {
      const next = spring(shown, velocity, mode === "drain" ? 0 : target, dt);
      shown = Math.max(0, next.x);
      velocity = shown === 0 ? Math.max(0, next.v) : next.v;
    }

    if (mode === "drain") {
      target = shown;
      if (shown < 0.3 && Math.abs(velocity) < 8) {
        shown = target = velocity = 0;
        mode = "idle";
      }
    }

    previousShown = shown;
    paintPull();

    if (mode !== "idle") frame = requestAnimationFrame(tick);
    else if (shown === 0 && !going) {
      clear();
      dir = null;
    }
  };

  const run = () => {
    if (frame) return;
    previousShown = shown;
    lastFrame = performance.now();
    frame = requestAnimationFrame(tick);
  };

  const drain = () => {
    if (going || mode === "idle") return;
    mode = "drain";
    run();
  };

  /** Past the point of no return: fly the card in, then swap the page. */
  const commit = (which: Dir, startVelocity: number) => {
    if (going || !can(which) || !begin(which)) return;
    going = true;
    held = false;
    cancelAnimationFrame(frame);
    frame = 0;
    mode = "idle";
    lock(true);
    root.dataset.stage = "going";

    const ready = options.prepare(which);
    const finish = () => {
      void ready.then(() => options.commit(which));
      // If the swap never comes (navigation failed), do not stay stuck.
      giveUp = window.setTimeout(() => going && arrive(false), 10_000);
    };

    if (reducedMotion()) return finish();

    const from = rubber(shown);
    const full = rubber(COMMIT);
    const ratio = Math.min(1, full > 0 ? from / full : 0);
    const frameTop = scrollView().top;

    // How much further the card has to travel to cover the view exactly.
    let remaining: number;
    if (which === "next") {
      const card = p.card!;
      const live = card.style.transform;
      card.style.transform = "none";
      const natural = card.getBoundingClientRect().top;
      card.style.transform = live;
      remaining = natural - frameTop - from;
    } else {
      remaining = view() + cssPx("--peek-gap") - from;
    }

    // From here the card passes over the pill rather than under it.
    const rising = which === "next" ? p.card : p.topCard;
    if (rising) rising.style.zIndex = "2";

    const curve = rise(remaining, startVelocity);
    const veilFrom = DIM * ratio;
    const pill = which === "next" ? p.pill : p.topPill;
    const start = performance.now();

    const step = (now: number) => {
      const ms = now - start;
      const done = ms / 1000 >= curve.seconds;
      let progress = done ? 1 : curve.at(ms / 1000);
      if ((1 - progress) * remaining <= 0.5) progress = 1;

      draw(from + remaining * progress, ratio, progress, progress);
      if (p.veil) {
        p.veil.style.opacity = (
          veilFrom +
          (1 - veilFrom) * Math.min(1, ms / VEIL_MS)
        ).toFixed(4);
      }
      if (pill) pill.style.opacity = Math.max(0, 1 - ms / 320).toFixed(3);

      if (progress < 1) frame = requestAnimationFrame(step);
      else {
        frame = 0;
        finish();
      }
    };
    frame = requestAnimationFrame(step);
  };

  const onWheel = (event: WheelEvent) => {
    if (going || event.ctrlKey || reducedMotion()) return;
    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= view();
    if (!delta || Math.abs(event.deltaX) > Math.abs(delta)) return;

    const now = event.timeStamp;
    const amount = Math.abs(delta);
    const sign = delta > 0 ? 1 : -1;
    const which: Dir = sign > 0 ? "next" : "prev";
    const fresh = now - lastWheel > CHAIN_GAP_MS || sign !== lastSign;
    lastWheel = now;
    lastSign = sign;

    // Scrolling back the other way undoes a pull, faster than it was made.
    if (dir && which !== dir && target > 0) {
      const back = Math.min(shown, amount * 1.5);
      shown -= back;
      target = shown;
      velocity = Math.min(velocity, -back / 0.016);
      samples = [];
      drain();
      return;
    }
    if (!can(which)) return;

    const edge = toEdge(which);
    if (fresh) {
      samples = [];
      armed = edge <= NEAR_EDGE && now >= armAt;
    }
    samples.push({ t: now, a: amount });
    while (samples[0].t < now - 200) samples.shift();

    const { ratio, settled } = trend(samples, now);
    if (!armed) {
      // Arrived here mid-scroll. Only a clear new push at the edge arms it.
      if (!(
        edge <= 1 &&
        settled &&
        ratio >= 1.3 &&
        amount >= 3 &&
        now >= armAt
      )) {
        return;
      }
      armed = true;
    }
    if (ratio < (settled ? 0.85 : 0.98)) return; // momentum dying away

    const beyond = amount - Math.max(0, edge);
    if (beyond <= 0 || !begin(which)) return;

    target = Math.min(COMMIT, target + Math.min(beyond, STEP_MAX));
    lastInput = performance.now();
    if (mode === "drain") velocity = Math.max(0, velocity);
    mode = "follow";
    if (target >= COMMIT)
      commit(which, Math.max(0, velocity) * rubberSlope(shown));
    else run();
  };

  const onScroll = () => {
    if (dir === "next" && !going) pin(); // the page moved under the card
    syncPill();
    if (!going && !held && mode === "follow" && dir && toEdge(dir) > 2) drain();
  };

  // Touch: the finger drags the card directly; letting go decides.
  const TOUCH_GAIN = COMMIT / TOUCH_COMMIT;
  let touchY = 0;
  let touchBase = 0;
  let touchScroll = 0;
  let touchSamples: { t: number; c: number }[] = [];

  const onTouchMove = (event: TouchEvent) => {
    if (going) return;
    if (event.touches.length !== 1) return endTouch(false);
    const moved = touchY - event.touches[0].clientY; // + is towards "next"
    const first = !held;

    if (!held) {
      const which: Dir | null =
        moved > 0 && toEdge("next") <= 2 && can("next")
          ? "next"
          : moved < 0 && toEdge("prev") <= 2 && can("prev")
            ? "prev"
            : null;
      if (!which) {
        if (Math.abs(moved) > 4) endTouch(false);
        return;
      }
      if (!begin(which)) return endTouch(false);
      held = true;
      touchBase = target;
      touchSamples = [];
    }
    if (event.cancelable) event.preventDefault();

    const along = dir === "next" ? moved : -moved;
    const pushed = touchBase + along * TOUCH_GAIN;
    if (pushed < 0) {
      // The finger came back past where it started: scroll the page instead.
      // Instant: the scroller is smooth for #links (app.css).
      scroller.scrollTo({
        top: touchScroll + (dir === "next" ? along : -along),
        behavior: "instant",
      });
      target = shown = 0;
    } else {
      const change = pushed - target;
      target = pushed;
      if (!first) shown = Math.max(0, Math.min(target, shown + change));
    }

    touchSamples.push({ t: event.timeStamp, c: Math.max(0, pushed) });
    while (
      touchSamples.length > 2 &&
      touchSamples[0].t < event.timeStamp - 120
    ) {
      touchSamples.shift();
    }
    lastInput = performance.now();
    mode = "follow";
    run();
  };

  function endTouch(released: boolean, at = 0) {
    root.removeEventListener("touchmove", onTouchMove);
    root.removeEventListener("touchend", onTouchEnd);
    root.removeEventListener("touchcancel", onTouchCancel);
    const was = held;
    held = false;
    if (!was || going || !dir) return;

    let flick = 0; // px of push per second
    const last = touchSamples[touchSamples.length - 1];
    if (touchSamples.length > 1 && at - last.t < 60) {
      const first = touchSamples[0];
      if (last.t > first.t)
        flick = ((last.c - first.c) / (last.t - first.t)) * 1000;
    }
    touchSamples = [];

    const projected = target + (Math.max(0, flick) / 1000) * 99;
    if (
      released &&
      (target >= COMMIT || (target >= COMMIT * 0.3 && projected >= COMMIT))
    ) {
      commit(dir, Math.max(0, flick) * rubberSlope(shown));
    } else {
      velocity = flick;
      drain();
    }
  }
  const onTouchEnd = (event: TouchEvent) => endTouch(true, event.timeStamp);
  const onTouchCancel = () => endTouch(false);

  const onTouchStart = (event: TouchEvent) => {
    if (going || held || reducedMotion() || event.touches.length !== 1) return;
    if (event.timeStamp < armAt) return;
    // A drag on a slider (the listening scrubber) is not a pull on the page.
    if (event.target instanceof HTMLInputElement && event.target.type === "range") return;
    const atEdge =
      (toEdge("next") <= 2 && can("next")) ||
      (toEdge("prev") <= 2 && can("prev"));
    if (!atEdge) return;
    touchY = event.touches[0].clientY;
    touchScroll = scroller.scrollTop;
    root.addEventListener("touchmove", onTouchMove, { passive: false });
    root.addEventListener("touchend", onTouchEnd, { passive: true });
    root.addEventListener("touchcancel", onTouchCancel, { passive: true });
  };

  /**
   * After a turn, the gesture that caused it is usually still producing
   * momentum. Keep the new page still until that has died away, or until the
   * reader clearly starts something new.
   */
  const holdStill = () => {
    stopTail?.();
    const began = performance.now();
    let last = began;
    let sawDecay = false;
    let tail: Sample[] = [];
    let quiet = 0;

    const release = () => {
      scrollEvents().removeEventListener("wheel", onTail as EventListener);
      for (const type of ["keydown", "pointerdown", "touchstart"]) {
        window.removeEventListener(type, release);
      }
      window.clearTimeout(quiet);
      window.clearTimeout(cap);
      lock(false);
      stopTail = null;
    };
    const waitForQuiet = () => {
      window.clearTimeout(quiet);
      quiet = window.setTimeout(
        release,
        Math.max(250, 400 - (performance.now() - began)),
      );
    };
    function onTail(event: WheelEvent) {
      const now = event.timeStamp;
      const early = performance.now() - began < 400;
      if (!early && now - last > 250) return release();
      last = now;
      const amount = Math.abs(event.deltaY);
      tail.push({ t: now, a: amount });
      while (tail[0].t < now - 200) tail.shift();
      const { ratio, settled } = trend(tail, now);
      if (settled && ratio < 0.85) sawDecay = true;
      else if (!early && sawDecay && settled && ratio >= 1.3 && amount >= 3) {
        return release(); // a fresh push after the momentum: let it scroll
      }
      waitForQuiet();
    }
    const cap = window.setTimeout(release, 3000);
    scrollEvents().addEventListener("wheel", onTail as EventListener, {
      passive: true,
    });
    for (const type of ["keydown", "pointerdown", "touchstart"]) {
      window.addEventListener(type, release, { passive: true });
    }
    waitForQuiet();
    stopTail = release;
  };

  /** The new page has rendered: drop every trace of the pull. */
  function arrive(viaPull: boolean) {
    window.clearTimeout(giveUp);
    cancelAnimationFrame(frame);
    frame = 0;
    clear();
    p = parts();
    clear();
    dir = null;
    target = shown = velocity = 0;
    mode = "idle";
    held = false;
    armed = false;
    samples = [];
    armAt = performance.now() + ARM_MS;
    delete root.dataset.stage;
    root.style.setProperty("--content-w", `${scroller.clientWidth}px`);
    if (going && viaPull) holdStill();
    else if (!stopTail) lock(false);
    going = false;
    syncPill();
  }

  const onResize = () => {
    root.style.setProperty("--content-w", `${scroller.clientWidth}px`);
    if (dir === "next" && !going) pin();
    syncPill();
  };
  const onHidden = () => {
    if (!document.hidden || going) return;
    endTouch(false);
    cancelAnimationFrame(frame);
    frame = 0;
    target = shown = velocity = 0;
    mode = "idle";
    clear();
    dir = null;
  };

  root.addEventListener("wheel", onWheel, { passive: true });
  root.addEventListener("touchstart", onTouchStart, { passive: true });
  scrollEvents().addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onHidden);
  onResize();

  return {
    /** Turn without pulling, e.g. from a click on the card. */
    go: (which: Dir) => commit(which, 0),
    arrive,
    destroy() {
      window.clearTimeout(giveUp);
      cancelAnimationFrame(frame);
      stopTail?.();
      endTouch(false);
      lock(false);
      root.removeEventListener("wheel", onWheel);
      root.removeEventListener("touchstart", onTouchStart);
      scrollEvents().removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onHidden);
    },
  };
}
