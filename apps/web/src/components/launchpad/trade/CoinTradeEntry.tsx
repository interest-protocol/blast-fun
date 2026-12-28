"use client";

import { latePart } from "#web/components/blast-ui/late-code.ts";
import { TradeFormFailed } from "#web/components/blast-ui/LateParts.tsx";
import dynamic from "next/dynamic";

// Flight must resolve a component, not another lazy reference. Each slot shares
// one module and suspends at the ticket boundary when it actually mounts.
export const CoinTradeExecution = dynamic(() => latePart(() => import("./CoinTrade.tsx").then(module => module.CoinTradeExecution), TradeFormFailed));
export const CoinTrade = dynamic(() => latePart(() => import("./CoinTrade.tsx").then(module => module.CoinTrade), TradeFormFailed));
export const GraduatedCoinTrade = dynamic(() => latePart(() => import("./CoinTrade.tsx").then(module => module.GraduatedCoinTrade), TradeFormFailed));
