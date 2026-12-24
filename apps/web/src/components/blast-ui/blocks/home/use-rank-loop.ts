import AutoScroll from "embla-carousel-auto-scroll";
import useEmblaCarousel, { type UseEmblaCarouselType } from "embla-carousel-react";
import { WheelGesturesPlugin } from "embla-carousel-wheel-gestures";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";
import { BUY_MODE_COIN } from "./desktop/buy-mode.ts";

type Strip = NonNullable<UseEmblaCarouselType[1]>;
type Measured = ReturnType<Strip["internalEngine"]>;

/** In Buy mode a mouse press on a card is a trade, held or not, so it never drags the strip. A button on it is not the card. */
function dragsStrip(_: unknown, event: MouseEvent | TouchEvent): boolean {
  if (event.type !== "mousedown" || !(event.target instanceof Element)) return true;
  return !event.target.closest(`button, [${BUY_MODE_COIN}]`)?.hasAttribute(BUY_MODE_COIN);
}

/**
 * Home's Top 10 as an endless strip, for the desktop row and the phone's line under the header: it drifts by itself,
 * and #1 follows #10. `strip` goes on the box around the list. `trades`: Buy mode is on, so it moves only by hand.
 * `onHand` runs on every step a hand gave it, the glide after a swipe included, and never on a step of its own.
 * `again`: the coins are wider than the box and too few to go round without a gap, so the list needs them twice.
 */
export function useRankLoop(paused: boolean, trades: boolean, onHand?: () => void) {
  const [plugins] = useState(() => [
    AutoScroll({ speed: 0.8, startDelay: 0, playOnInit: false }),
    WheelGesturesPlugin(),
  ]);
  // The same hold that freezes live rank changes pauses autoplay. Let a
  // manual fling settle before handing the track back to Auto Scroll.
  const motion = useRef(STILL);
  const [strip, api] = useEmblaCarousel({
    align: "start", loop: true, dragFree: true, dragThreshold: 5, watchDrag: dragsStrip,
    // A new measure takes the strip out of the hand, so a figure that grows meanwhile waits for the strip to rest.
    watchResize: () => {
      if (motion.current.hand) motion.current = { ...motion.current, resized: true };
      return !motion.current.hand;
    },
  }, plugins);
  const [again, setAgain] = useState(false);

  const byHand = useEffectEvent(() => onHand?.());
  const stopped = paused || trades;
  useEffect(() => bindPlayback(api, stopped, motion, () => byHand()), [api, stopped]);
  useEffect(() => bindLaps(api, setAgain), [api]);
  return { strip, again };
}

/** `moving`: Embla draws steps. `hand`: a hand gave them, not the strip itself. `resized`: a coin changed its width meanwhile. */
const STILL = { moving: false, hand: false, resized: false };

function bindPlayback(api: Strip | undefined, paused: boolean, motion: RefObject<typeof STILL>, byHand: () => void) {
  if (!api) {
    motion.current = STILL;
    return;
  }
  let seen = true;
  const sync = () => {
    const auto = api.plugins().autoScroll;
    // Embla leaves the loop out when the coins cannot go round: they all fit, and stand still. Auto Scroll leaves a
    // single stop alone, and breaks when it is played there.
    const round = api.internalEngine().options.loop && api.scrollSnapList().length > 1;
    if (paused || !round || !seen || document.hidden || behindModal(api.rootNode())) auto.stop();
    else if (motion.current.moving) return;
    else if (motion.current.hand) settle();
    else auto.play();
  };
  const press = () => { motion.current = { ...motion.current, hand: true }; };
  const scroll = () => {
    motion.current = { ...motion.current, moving: true };
    if (motion.current.hand) byHand();
  };
  const settle = () => {
    const { resized } = motion.current;
    motion.current = STILL;
    if (resized) api.reInit();
    else sync();
  };
  // A press that moved nothing draws no step, and only a step can tell that the strip rests.
  const lift = () => api.internalEngine().animation.start();
  const screen = new IntersectionObserver((entries) => {
    seen = entries.at(-1)!.isIntersecting;
    sync();
  });
  sync();
  screen.observe(api.rootNode());
  api.on("reInit", settle);
  api.on("pointerDown", press);
  api.on("pointerUp", lift);
  api.on("scroll", scroll);
  api.on("settle", settle);
  // The Tab key brings a coin into view in one step, and Embla does not say that the strip rests after it.
  api.on("slideFocus", settle);
  document.addEventListener("visibilitychange", sync);
  document.addEventListener(modalFocusChange, sync);
  return () => {
    screen.disconnect();
    api.off("reInit", settle);
    api.off("pointerDown", press);
    api.off("pointerUp", lift);
    api.off("scroll", scroll);
    api.off("settle", settle);
    api.off("slideFocus", settle);
    document.removeEventListener("visibilitychange", sync);
    document.removeEventListener(modalFocusChange, sync);
  };
}

/** Each time Embla measures the coins again: the strip stays where it was, and `again` follows their width. */
function bindLaps(api: Strip | undefined, setAgain: (again: boolean) => void) {
  if (!api) return;
  let was = api.internalEngine();
  const measured = () => {
    const now = api.internalEngine();
    keepPlace(was, now);
    was = now;
    setAgain(needsSecondLap(api, now));
  };
  setAgain(needsSecondLap(api, was));
  api.on("reInit", measured);
  return () => { api.off("reInit", measured); };
}

/** Embla starts a new measure at a coin's edge. A new order or a longer figure would make the strip jump there. */
function keepPlace(was: Measured, now: Measured) {
  const at = was.index.get();
  const [from, to] = [was.slideRects[at], now.slideRects[at]];
  if (!from || !to || !now.options.loop) return;
  // Near the end of a lap the coin is seen one lap further on, and that lap may have a new length too.
  const laps = was.options.loop ? Math.round(-(was.location.get() + from.left) / was.limit.length) : 0;
  const place = now.limit.removeOffset(was.location.get() + from.left - to.left + laps * (was.limit.length - now.limit.length));
  for (const point of [now.location, now.previousLocation, now.offsetLocation, now.target]) point.set(place);
  now.index.set(at);
  now.translate.to(place);
  now.slideLooper.loop();
}

/**
 * Embla goes round only when the coins still fill the box with any one of them away. The gaps are left out, so
 * this never says once is enough where Embla would stop.
 */
function needsSecondLap(api: Strip, { containerRect, slideRects }: Measured): boolean {
  const lap = slideRects.slice(0, api.slideNodes().filter((coin) => !coin.hasAttribute("aria-hidden")).length);
  const first = lap[0];
  if (!first || lap.at(-1)!.right - first.left <= containerRect.width) return false;
  const widths = lap.map((coin) => coin.width);
  return widths.reduce((sum, width) => sum + width, -Math.max(...widths)) < containerRect.width;
}
