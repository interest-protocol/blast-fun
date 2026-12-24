import { useState } from "react";

import { leadFigure } from "./desktop/coin.ts";

type Change = Readonly<{ text: string }>;

type Figures = Readonly<{ marketCap?: string; change?: string }>;
/** `tick` counts the updates that changed a figure, so its parity alternates and each roll replays. */
type Before = Figures & Readonly<{ tick: number }>;

/**
 * The lead figure (market cap, else price) and change as they stood before the latest `tick`, so a live update rolls only
 * the digits that changed. Derived during render: no effect, no extra paint.
 */
export function useBefore(coin: Readonly<{ tick?: number; marketCap: string | null; soloPrice?: string | null; change: Change | null }>): Before {
  const tick = coin.tick ?? 0;
  const now: Figures = { marketCap: leadFigure(coin)?.text, change: coin.change?.text };
  const [seen, setSeen] = useState<Readonly<{ tick: number; now: Figures; before: Before }>>({ tick, now, before: { tick: 0 } });
  if (seen.tick !== tick) {
    const moved = seen.now.marketCap !== now.marketCap || seen.now.change !== now.change;
    const next = { tick, now, before: { ...seen.now, tick: seen.before.tick + Number(moved) } };
    setSeen(next);
    return next.before;
  }
  return seen.before;
}
