"use client";

import { lazy } from "react";

// The phone ticket can stay closed for the whole visit. Keep both references behind
// the same import so the action slot cannot fetch a second copy of the trade code.
const loadTrade = () => import("./CoinTrade.tsx");
export const CoinTradeExecution = lazy(() => loadTrade().then(module => ({ default: module.CoinTradeExecution })));
export const CoinTrade = lazy(() => loadTrade().then(module => ({ default: module.CoinTrade })));
export const GraduatedCoinTrade = lazy(() => loadTrade().then(module => ({ default: module.GraduatedCoinTrade })));
