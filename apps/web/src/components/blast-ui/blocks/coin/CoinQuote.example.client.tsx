"use client";

import { useId, useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinQuote } from "./CoinQuote.tsx";

export function QuoteExample({ state }: Readonly<{ state: "loading" | "buy" | "sell" }>) {
  const [open, setOpen] = useState(state === "sell");
  const sell = state === "sell";
  const loading = state === "loading";
  const facts = loading ? {
    minimum: null, blastFee: null, network: null, rate: null, impact: null, route: null, slippage: null,
  } : {
    minimum: sell ? { text: "0.262 USDC", exact: "0.262996 USDC" } : { text: "473.8 KSTL", exact: "473.809523 KSTL" },
    blastFee: "0.5%", network: sell ? "≈ 0.00257 SUI" : "Paid by Blast",
    rate: sell ? "1 KSTL = 0.0021 USDC" : "1 USDC = 476.19 KSTL",
    impact: { value: "<0.01%", tone: null }, slippage: "0.5%",
    route: sell ? "KSTL → SUI → USDC · Sui pools" : "USDC → KSTL · Cetus",
  };
  return <CoinQuote id={useId()} facts={facts} open={open} onOpenChange={setOpen}>
    <KitButton block size="xl" variant="primary" disabled loading={loading} loadingLabel="Finding the best price">
      {sell ? "Sell 125.5 KSTL" : "Buy 476.19 KSTL"}
    </KitButton>
  </CoinQuote>;
}
