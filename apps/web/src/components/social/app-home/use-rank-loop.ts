import AutoScroll from "embla-carousel-auto-scroll";
import useEmblaCarousel, { type UseEmblaCarouselType } from "embla-carousel-react";
import { WheelGesturesPlugin } from "embla-carousel-wheel-gestures";
import { type RefObject, useEffect, useRef, useState } from "react";

import { prefersReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { BUY_MODE_COIN } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";

/** In Buy mode a mouse press on a card is a trade, held or not, so it never drags the strip. A button on it is not the card. */
function dragsStrip(_: unknown, event: MouseEvent | TouchEvent): boolean {
  if (event.type !== "mousedown" || !(event.target instanceof Element)) return true;
  return !event.target.closest(`button, [${BUY_MODE_COIN}]`)?.hasAttribute(BUY_MODE_COIN);
}

/** `trades`: Buy mode is on. The strip stops on whole cards and moves only by hand. */
export function useRankLoop(paused: boolean, trades: boolean) {
  const [plugins] = useState(() => [
    AutoScroll({ speed: 0.8, startDelay: 0, playOnInit: false }),
    WheelGesturesPlugin(),
  ]);
  const [viewport, api] = useEmblaCarousel({
    align: "start", loop: true, dragFree: true, dragThreshold: 5, watchDrag: dragsStrip,
  }, plugins);

  // The same hold that freezes live rank changes pauses autoplay. Let a
  // manual fling settle before handing the track back to Auto Scroll.
  const moving = useRef(false);
  const stopped = paused || trades;
  useEffect(() => bindPlayback(api, stopped, moving), [api, stopped]);
  useEffect(() => {
    if (trades) api?.scrollTo(api.selectedScrollSnap(), prefersReducedMotion());
  }, [api, trades]);
  return viewport;
}

function bindPlayback(api: UseEmblaCarouselType[1], paused: boolean, moving: RefObject<boolean>) {
  if (!api) {
    moving.current = false;
    return;
  }
  const sync = () => {
    const auto = api.plugins().autoScroll;
    if (paused || document.hidden || behindModal(api.rootNode()) || api.scrollSnapList().length < 2) auto.stop();
    else if (!moving.current) auto.play();
  };
  const scroll = () => { moving.current = true; };
  const settle = () => { moving.current = false; sync(); };
  sync();
  api.on("reInit", settle);
  api.on("scroll", scroll);
  api.on("settle", settle);
  document.addEventListener("visibilitychange", sync);
  document.addEventListener(modalFocusChange, sync);
  return () => {
    api.off("reInit", settle);
    api.off("scroll", scroll);
    api.off("settle", settle);
    document.removeEventListener("visibilitychange", sync);
    document.removeEventListener(modalFocusChange, sync);
  };
}
