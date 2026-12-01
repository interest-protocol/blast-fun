import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { bondingAuditRun } from "@blast/core/modules/backend-api/bonding-origin-audit.ts";
import { relayConfig } from "@blast/server/private/relay-config.ts";

import { BondingScreen } from "#web/components/social/bonding/BondingScreen.tsx";
import { readBondingDetailsProbe, readBondingHeroFromBackend } from "#web/lib/backend-api/bonding.ts";

export const metadata: Metadata = { title: "Bonding curves", alternates: { canonical: "/bonding" } };

/**
 * `/bonding`: every launchpad curve by stage.
 * The featured hero is read here so it is in the first paint and the tabs below it never move.
 */
export default async function BondingPage({ searchParams }: Readonly<{
  searchParams: Promise<{ bonding_details_probe?: string | string[] }>;
}>) {
  await connection();
  const run = bondingAuditRun((await searchParams).bonding_details_probe);
  if (run && detailsProbeEnabled()) {
    return <BondingScreen
      hero={await readBondingDetailsProbe(new Headers(await headers()), run)}
      catalogBeforeDetails={run.startsWith("bdetails-priority-")}
    />;
  }
  return <BondingScreen hero={await readBondingHeroFromBackend()} />;
}

function detailsProbeEnabled() {
  try {
    return relayConfig().bondingAuditScope !== undefined;
  } catch {
    return false;
  }
}
