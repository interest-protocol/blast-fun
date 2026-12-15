"use client";

import dynamic from "next/dynamic";

// Flight must resolve a component, not another lazy reference. Each slot shares
// one module and suspends at the ticket boundary when it actually mounts.
export const CoinTradeExecution = dynamic(() => import("./CoinTrade.tsx").then(module => module.CoinTradeExecution));
export const CoinTrade = dynamic(() => import("./CoinTrade.tsx").then(module => module.CoinTrade));
export const GraduatedCoinTrade = dynamic(() => import("./CoinTrade.tsx").then(module => module.GraduatedCoinTrade));
