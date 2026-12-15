type Market = "sui" | "robinhood";

// Both legs must be executable quotes for the same coin size in shared-decimal
// atoms. USDC values use conservative conversion bounds, including pool fees
// and price impact. The sell leg uses inventory already on the destination.
export type Quote = Readonly<{
  market: Market;
  coin: string;
  amount: bigint;
  observedMs: number;
  expiresMs: number;
  buyMaxUsdc: bigint;
  sellMinUsdc: bigint;
  availableUsdc: bigint;
  availableCoin: bigint;
}>;

export type Costs = Readonly<{
  gasUsdc: bigint;
  rebalanceUsdc: bigint;
  bufferUsdc: bigint;
}>;

export function evaluate(buy: Quote, sell: Quote, costs: Costs, now: number, maxAgeMs: number) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0 ||
      !buy.coin || buy.coin !== sell.coin || buy.amount !== sell.amount || buy.amount <= 0n ||
      !((buy.market === "sui" && sell.market === "robinhood") ||
        (sell.market === "sui" && buy.market === "robinhood")) ||
      buy.buyMaxUsdc <= 0n || sell.sellMinUsdc <= 0n ||
      costs.gasUsdc < 0n || costs.rebalanceUsdc < 0n || costs.bufferUsdc < 0n) {
    return { status: "invalid" } as const;
  }
  for (const quote of [buy, sell]) {
    if (!Number.isSafeInteger(quote.observedMs) || !Number.isSafeInteger(quote.expiresMs) ||
        quote.observedMs > now || now - quote.observedMs > maxAgeMs || quote.expiresMs <= now) {
      return { status: "stale" } as const;
    }
  }
  const expenses = costs.gasUsdc + costs.rebalanceUsdc;
  if (buy.availableUsdc < buy.buyMaxUsdc + expenses || sell.availableCoin < sell.amount) {
    return { status: "insufficient-inventory" } as const;
  }
  const netUsdc = sell.sellMinUsdc - buy.buyMaxUsdc - expenses;
  return {
    status: netUsdc > costs.bufferUsdc ? "opportunity" : "skip",
    buy: buy.market, sell: sell.market, netUsdc,
  } as const;
}
