"use client";

import { useLayoutEffect, useState } from "react";

import { instantFeedback } from "#web/components/blast-ui/feedback-motion.ts";
import { EASE_OUT, T2 } from "#web/components/blast-ui/motion-tokens.ts";

/** Under this height a chart says nothing, so a very short phone keeps its page as it was. */
const LEAST_PX = 72;

/**
 * While a phone's trade sheet is open, the page's live chart stands in the room above it: the page scrolls until the
 * plot meets the coin's small header, and the plot takes exactly the height the sheet leaves. The plot keeps its old
 * room on the page, so nothing after it moves, and closing puts both the height and the scroll back. The page carries
 * the measures and the chart's own styles read them, so a chart that is drawn anew meanwhile stands there too. Answers
 * whether there is a chart to see there, so the sheet leaves it undimmed.
 */
export function useChartAbove(sheet: HTMLElement | null, open: boolean): boolean {
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const page = document.querySelector<HTMLElement>("[data-coin-page]");
    const plotNow = () => page?.querySelector<HTMLElement>("[data-kline-plot]") ?? null;
    const first = plotNow();
    if (!sheet || !open || !page || !first) return;
    const bar = document.querySelector("[data-coin-bar]");
    const was = { scroll: window.scrollY, width: window.innerWidth, top: first.getBoundingClientRect().top };
    const clear = () => {
      page.removeAttribute("data-chart-above");
      page.style.removeProperty("--chart-above");
      page.style.removeProperty("--chart-above-left");
    };
    let placedFor = "";
    const place = () => {
      const plot = plotNow();
      const sizes = [window.innerWidth, sheet.offsetHeight, sheet.parentElement!.offsetHeight].join();
      if (!plot || sizes === placedFor) return;
      placedFor = sizes;
      clear();
      // Read each time: a phone on its side has a chart of another height.
      const own = plot.offsetHeight;
      // Where the sheet rests, with any gap under it: it may still be on its way there, which its place in the layout leaves out.
      const layer = sheet.parentElement!;
      const rest = sheet.offsetParent === layer ? sheet.offsetTop : layer.offsetHeight - sheet.offsetHeight;
      const top = bar?.getBoundingClientRect().height ?? 0;
      const room = Math.floor(layer.getBoundingClientRect().top + rest - top);
      const fits = room >= LEAST_PX;
      setShown(fits);
      if (!fits) return back();
      page.style.setProperty("--chart-above", `${room}px`);
      page.style.setProperty("--chart-above-left", `${own - room}px`);
      page.setAttribute("data-chart-above", "");
      window.scrollTo({ top: window.scrollY + plot.getBoundingClientRect().top - top, behavior: "instant" });
    };
    /** The page as it was. A phone turned since has other heights over its chart, so the chart itself goes back to its place. */
    const back = () => {
      clear();
      const plot = window.innerWidth === was.width ? null : plotNow();
      window.scrollTo({ top: plot ? window.scrollY + plot.getBoundingClientRect().top - was.top : was.scroll, behavior: "instant" });
    };
    const glide = (move: () => void) => {
      const from = plotNow()?.getBoundingClientRect().top;
      move();
      const plot = plotNow();
      const by = plot && from !== undefined ? from - plot.getBoundingClientRect().top : 0;
      if (plot && by !== 0 && !instantFeedback()) plot.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: T2, easing: EASE_OUT });
    };
    glide(place);
    // A turned phone gives the sheet its new height a moment after the window has its own.
    const resized = new ResizeObserver(place);
    resized.observe(sheet);
    resized.observe(sheet.parentElement!);
    return () => {
      resized.disconnect();
      if (page.isConnected) glide(back);
      setShown(false);
    };
  }, [sheet, open]);
  return shown;
}
