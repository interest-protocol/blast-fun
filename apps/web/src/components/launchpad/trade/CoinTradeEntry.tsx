"use client";

import { latePart, partFailed } from "#web/components/blast-ui/late-code.tsx";
import dynamic from "next/dynamic";

// Said in the ticket's own place: a trader must see that the form is missing.
const TradingFailed = partFailed("The trade form");

// Flight must resolve a component, not another lazy reference. Each slot shares
// one module and suspends at the ticket boundary when it actually mounts.
export const CoinTradeExecution = dynamic(() => latePart(() => import("./CoinTrade.tsx").then(module => module.CoinTradeExecution), TradingFailed));
export const CoinTrade = dynamic(() => latePart(() => import("./CoinTrade.tsx").then(module => module.CoinTrade), TradingFailed));
export const GraduatedCoinTrade = dynamic(() => latePart(() => import("./CoinTrade.tsx").then(module => module.GraduatedCoinTrade), TradingFailed));
