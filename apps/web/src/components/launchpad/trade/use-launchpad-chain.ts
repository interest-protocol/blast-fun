"use client";

import { SuiGrpcClient } from "@mysten/sui/grpc";
import { useState } from "react";

import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import type { LaunchpadChain } from "../transaction/preflight";

/** One node client per mounted execution, built from the server's signing config. */
export function useLaunchpadChain(config: SigningChainConfig): LaunchpadChain {
  const [chain] = useState<LaunchpadChain>(() => ({
    client: new SuiGrpcClient({
      network: config.network,
      baseUrl: config.baseUrl,
      format: "text",
    }),
    manifest: config.manifest,
    mode: config.mode,
  }));
  return chain;
}
