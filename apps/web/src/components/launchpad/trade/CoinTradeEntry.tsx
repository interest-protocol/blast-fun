"use client";

import { defineBlastDeployment, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import { createContext, lazy, Suspense, use, useState, type ReactNode } from "react";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import type { TradeAvailability } from "./server-availability";

// A phone may never open the ticket. Keep the signer behind the mounted, configured rail.
const ConnectedExecution = lazy(() => import("./CoinTrade.tsx").then(module => ({ default: module.ConnectedExecution })));

export type CoinTradeConnection = Readonly<{
  privyAppId: string | null;
  nonce: string;
  migrationPosition: string | null;
}>;
export const TradeOutlet = createContext<ReactNode>(null);

/** Only the rail is conditional. Its signer and active controllers live above CoinExecution. */
export function CoinTrade() {
  return <>{use(TradeOutlet)}</>;
}

export function CoinTradeExecution({
  page,
  availability,
  connection,
  children,
}: Readonly<{
  page: CoinPage;
  availability: TradeAvailability;
  connection: CoinTradeConnection;
  children: ReactNode;
}>) {
  const config =
    availability.status === "available" ? availability.config : null;
  const [retainedConfig, setRetainedConfig] = useState(config);
  if (!retainedConfig && config) setRetainedConfig(config);
  if (!retainedConfig) return children;
  return (
    <Suspense fallback={<SkeletonLine label="Loading trading" />}>
      <ConnectedExecution
        page={page}
        config={retainedConfig}
        enabled={
          config !== null &&
          deploymentFingerprint(defineBlastDeployment(config.manifest)) ===
            deploymentFingerprint(defineBlastDeployment(retainedConfig.manifest))
        }
        connection={connection}
      >
        {children}
      </ConnectedExecution>
    </Suspense>
  );
}
