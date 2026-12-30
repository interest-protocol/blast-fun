"use client";

import { useLayoutEffect, useState } from "react";

import { instantFeedback } from "#web/components/blast-ui/feedback-motion.ts";
import { EASE_OUT, T2 } from "#web/components/blast-ui/motion-tokens.ts";

/** Under this height a chart says nothing, so a very short phone keeps its page as it was. */
const LEAST_PX = 72;

/**
 * While a phone's trade sheet is open, the page's live chart stands in the room above it: the page scrolls until the
 * plot meets the coin's small header, and the plot takes exactly the height the sheet leaves. The plot keeps its old
 * room on the page, so nothing after it moves, and closing puts both the height and the scroll back. Answers whether
 * there is a chart to see there, so the sheet leaves it undimmed.
 */
export function useChartAbove(sheet: HTMLElement | null, open: boolean): boolean {
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const plot = document.querySelector<HTMLElement>("[data-coin-page] [data-kline-plot]");
    if (!sheet || !open || !plot) return;
    const bar = document.querySelector("[data-coin-bar]");
    const was = { scroll: window.scrollY, height: plot.offsetHeight };
    const place = () => {
      // Where the sheet rests: it may still be on its way there.
      const layer = sheet.parentElement!.getBoundingClientRect();
      const top = bar?.getBoundingClientRect().height ?? 0;
      const room = Math.floor(layer.bottom - sheet.offsetHeight - top);
      const fits = room >= LEAST_PX;
      setShown(fits);
      if (!fits) return release();
      plot.style.setProperty("--kline-grow", `calc(${room}px - var(--kline-base, 0px))`);
      plot.style.marginBlockEnd = `${was.height - room}px`;
      window.scrollTo({ top: window.scrollY + plot.getBoundingClientRect().top - top, behavior: "instant" });
    };
    const release = () => {
      plot.style.removeProperty("--kline-grow");
      plot.style.removeProperty("margin-block-end");
      window.scrollTo({ top: was.scroll, behavior: "instant" });
    };
    const glide = (move: () => void) => {
      const from = plot.getBoundingClientRect().top;
      move();
      const by = from - plot.getBoundingClientRect().top;
      if (by !== 0 && !instantFeedback()) plot.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: T2, easing: EASE_OUT });
    };
    glide(place);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      if (plot.isConnected) glide(release);
      setShown(false);
    };
  }, [sheet, open]);
  return shown;
}
