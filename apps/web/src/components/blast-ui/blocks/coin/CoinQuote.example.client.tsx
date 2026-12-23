"use client";

import { useId, useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinQuote } from "./CoinQuote.tsx";

const SUI = { coinType: "0x2::sui::SUI", symbol: "SUI", iconUrl: null };
const USDC = { coinType: "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC", symbol: "USDC", iconUrl: null };
const stop = (symbol: string) => ({ coinType: `0x${symbol.toLowerCase()}`, symbol, iconUrl: null });
const KSTL = stop("KSTL");

function routeOf(...coins: (typeof SUI)[]) {
  const venues = ["Cetus", "Bluefin", "Aftermath"];
  return {
    label: `${coins.map((coin) => coin.symbol).join(" → ")} · Sui pools`, coins,
    steps: coins.slice(1).map((to, index) => ({ from: coins[index]!, to, venue: venues[index % venues.length]! })),
  };
}

export function QuoteExample({ state }: Readonly<{ state: "loading" | "buy" | "sell" | "long-route" }>) {
  const [open, setOpen] = useState(state === "sell" || state === "long-route");
  const sell = state === "sell";
  const loading = state === "loading";
  const facts = loading ? {
    minimum: null, blastFee: null, network: null, rate: null, impact: null, route: null, slippage: null,
  } : {
    minimum: sell ? { text: "0.262 USDC", exact: "0.262996 USDC" } : { text: "473.8 KSTL", exact: "473.809523 KSTL" },
    blastFee: "0.5%", network: sell ? "≈ 0.00257 SUI" : "Paid by Blast",
    rate: sell ? "1 KSTL = 0.0021 USDC" : "1 USDC = 476.19 KSTL",
    impact: { value: "<0.01%", tone: null }, slippage: "0.5%",
    route: state === "long-route" ? routeOf(USDC, stop("DEEP"), stop("WAL"), SUI, stop("BLUE"), KSTL) : sell ? routeOf(KSTL, SUI, USDC) : routeOf(USDC, KSTL),
  };
  return <CoinQuote id={useId()} facts={facts} open={open} onOpenChange={setOpen}>
    <KitButton block size="xl" variant="primary" disabled loading={loading} loadingLabel="Finding the best price">
      {sell ? "Sell 125.5 KSTL" : "Buy 476.19 KSTL"}
    </KitButton>
  </CoinQuote>;
}
