"use client";

import { useState } from "react";
import { CurrencyContext, type Currency } from "./price-currency.ts";
import { PriceCurrencySelect } from "./PriceCurrencySelect.tsx";

export function CurrencyExample({ available = true, size }: Readonly<{ available?: boolean; size?: "sm" | "md" }>) {
  const [currency, setCurrency] = useState<Currency>(available ? "usd" : "quote");
  const rate = available ? "1.54" : null;
  return <CurrencyContext value={{ currency, setCurrency, rate, quoteSymbol: "SUI", quoteType: "0x2::sui::SUI",
    quoteUsd: currency === "usd" ? rate : null, unit: currency === "usd" ? "USD" : "SUI", pending: false, reading: false }}>
    {size === "sm" ? <PriceCurrencySelect size="sm" /> : <PriceCurrencySelect size="md" />}
  </CurrencyContext>;
}
