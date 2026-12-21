import AutoScroll from "embla-carousel-auto-scroll";
import useEmblaCarousel from "embla-carousel-react";
import { WheelGesturesPlugin } from "embla-carousel-wheel-gestures";
import { useEffect, useRef, useState } from "react";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";

export function useRankLoop(paused: boolean) {
  const [plugins] = useState(() => [
    AutoScroll({ speed: 0.8, startDelay: 0, playOnInit: false }),
    WheelGesturesPlugin(),
  ]);
  const [viewport, api] = useEmblaCarousel({
    align: "start", loop: true, dragFree: true, dragThreshold: 5,
  }, plugins);

  // The same hold that freezes live rank changes pauses autoplay. Let a
  // manual fling settle before handing the track back to Auto Scroll.
  const moving = useRef(false);
  useEffect(() => {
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
    api.on("reInit", settle).on("scroll", scroll).on("settle", settle);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener(modalFocusChange, sync);
    return () => {
      api.off("reInit", settle).off("scroll", scroll).off("settle", settle);
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener(modalFocusChange, sync);
    };
  }, [api, paused]);
  return viewport;
}
