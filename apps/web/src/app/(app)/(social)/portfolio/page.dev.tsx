import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { LiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { TradePage } from "#web/components/social/trade-page/TradePage.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { webConfig } from "#web/lib/server-config.ts";

export const metadata: Metadata = { title: "Portfolio", robots: { index: false, follow: false } };

/**
 * `/portfolio`, on dev alone until it is finished: production has no such page (`pageExtensions` in the Next config).
 * The browser reads the wallet, the coin and its market; the server passes only what is the same for everyone.
 */
export default async function Portfolio() {
  await connection();
  const { trading, liveScreen } = await requestLaunchFlags();
  return <LiveScreen enabled={liveScreen}><Suspense><TradePage expected={webConfig().expectedDeployment} trading={trading} /></Suspense></LiveScreen>;
}
