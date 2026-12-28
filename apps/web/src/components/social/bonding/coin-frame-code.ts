import { createElement, type ComponentProps, type ReactNode } from "react";

import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";

import type { CoinPicture, OpeningChart } from "./CoinOpening.tsx";

// Not a Suspense boundary: React holds a boundary's late content back for up to 300 ms, and this is only worth drawing now.
let loaded: ((props: Omit<ComponentProps<typeof CoinPicture>, "chart">) => ReactNode) | undefined;
let withChart = false;
let show: (() => void) | undefined;

export const coinFrame = () => loaded;
export const noFrame = () => undefined;

export function onCoinFrame(onLoad: () => void) {
  show = onLoad;
  return () => { show = undefined; };
}

/** The page's own code, which its first press otherwise waits for after the server has answered. Code only, no coin is read. */
function warmCoinScreen() {
  void import("./coin-page-code.ts").catch(noFrame);
}

/** The code a coin page needs whichever coin it is: the frame of a pressed row, the chart's renderer and the page itself. */
export function warmCoinPage() {
  warmCoinChart();
  if (withChart) return;
  const frame = import("./CoinOpening.tsx").then(({ CoinOpening, CoinPicture }) => {
    const draw = (chart?: OpeningChart) => {
      loaded = ({ cover, ...props }) => cover ? createElement(CoinOpening, { ...props, chart }) : createElement(CoinPicture, { ...props, chart });
      show?.();
    };
    if (!loaded) draw();
    // The press's own reads of a pool coin's candles start in here, so its code must not wait for the press.
    void import("./pressed-coin-candles.ts").catch(noFrame);
    // The chart's code is larger, so the frame never waits for it. One that fails to load is asked for at the next press.
    void import("#web/components/social/coins/OpeningPoolChart.tsx").then(({ OpeningPoolChart }) => {
      if (withChart) return;
      withChart = true;
      draw(OpeningPoolChart);
    }).catch(noFrame);
  });
  void frame.catch(noFrame).then(() => idleCode(warmCoinScreen));
}
