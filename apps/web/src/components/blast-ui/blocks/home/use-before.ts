import { useState } from "react";

type Change = Readonly<{ text: string }>;

type Figures = Readonly<{ marketCap?: string; change?: string }>;

/**
 * The market cap and change as they stood before the latest `tick`, so a live update rolls only
 * the digits that changed. Derived during render: no effect, no extra paint.
 */
export function useBefore(coin: Readonly<{ tick?: number; marketCap: string | null; change: Change | null }>): Figures {
  const tick = coin.tick ?? 0;
  const now: Figures = { marketCap: coin.marketCap ?? undefined, change: coin.change?.text };
  const [seen, setSeen] = useState<Readonly<{ tick: number; now: Figures; before: Figures }>>({ tick, now, before: {} });
  if (seen.tick !== tick) {
    const next = { tick, now, before: seen.now };
    setSeen(next);
    return next.before;
  }
  return seen.before;
}
