import { useState } from "react";

import { leadFigure } from "./desktop/coin.ts";

type Figures = Readonly<{ marketCap?: string; change?: string }>;
/** `tick` counts the updates that changed a figure, so its parity alternates and each roll replays. */
type Before = Figures & Readonly<{ tick: number }>;

/**
 * The lead figure (market cap, else price) and change as they stood before the latest update that wrote another one, so
 * it rolls only the digits that changed. Over another period (`changePeriod`) nothing moved, so nothing rolls.
 * `covered`: a trade is popping on the row, which is the signal then. A roll it covers is over and never plays later.
 * Derived during render: no effect, no extra paint.
 */
export function useBefore(coin: Readonly<{ marketCap: string | null; soloPrice?: string | null; change: Readonly<{ text: string }> | null; changePeriod?: string }>, covered = false): Before {
  const now = { marketCap: leadFigure(coin)?.text, change: coin.change?.text, period: coin.changePeriod };
  const [seen, setSeen] = useState<Readonly<{ now: typeof now; before: Before }>>({ now, before: { tick: 0 } });
  const same = seen.now.marketCap === now.marketCap && seen.now.change === now.change && seen.now.period === now.period;
  const played = seen.before.marketCap === undefined && seen.before.change === undefined;
  if (same && (!covered || played)) return seen.before;
  const tick = seen.before.tick + (same ? 0 : 1);
  const before = !covered && seen.now.period === now.period ? { marketCap: seen.now.marketCap, change: seen.now.change, tick } : { tick };
  setSeen({ now, before });
  return before;
}
