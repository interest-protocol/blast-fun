"use client";

import { createContext, use } from "react";

import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import type { CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";

/**
 * The request's curve trading setup, from the app layout through `SocialShell`
 * and `BlastModeHost`: a coin panel mounts the coin page's curve rail for a
 * live bonding-curve coin with it. A panel without a setup uses the aggregator.
 */
export const CurveTradeSetupContext = createContext<CurveTradeSetup | null>(null);

/** The chain curves trade on here; null while curve trading is off. */
export function useCurveChain(): SigningChainConfig | null {
  const setup = use(CurveTradeSetupContext);
  return setup?.availability.status === "available" ? setup.availability.config : null;
}
