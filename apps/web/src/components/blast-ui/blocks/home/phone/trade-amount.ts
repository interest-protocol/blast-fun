import { tickerAmount } from "#web/lib/market-format.ts";

import type { PhoneTickerBuy } from "./PhoneTicker.tsx";

/** What a trade paid: its dollars, and in `detail` the exact quote beside them. Null when no read has either. */
export function tradeAmount({ amount, pay, worth }: Pick<PhoneTickerBuy, "amount" | "pay" | "worth">, display: "standard" | "compact" | "detail"): string | null {
  const quote = amount === undefined || pay === undefined ? null : tickerAmount(amount, pay, display);
  if (display === "detail" && worth && quote) return `${worth} (${quote})`;
  return worth ?? quote;
}
