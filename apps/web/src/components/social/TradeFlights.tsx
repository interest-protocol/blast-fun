"use client";

import { useEffect } from "react";

import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { flyTrades } from "./trade-flights.ts";

/** Draws nothing itself: the money of a one-tap trade flies over the page. */
export function TradeFlights() {
  const { scopeRef } = useFeel();
  useEffect(() => flyTrades(() => scopeRef.current), [scopeRef]);
  return null;
}
