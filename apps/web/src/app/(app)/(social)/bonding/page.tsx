import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { relayConfig } from "@blast/server/private/relay-config.ts";
import { bondingAuditRun } from "@blast/core/modules/backend-api/bonding-origin-audit.ts";

import { BondingScreen } from "#web/components/social/bonding/BondingScreen.tsx";
import { readBondingControlHero, readBondingHeroFromBackend } from "#web/lib/backend-api/bonding.ts";
import { readBondingFirstScreen } from "#web/lib/backend-api/bonding-first-screen.ts";

export const metadata: Metadata = { title: "Bonding curves", alternates: { canonical: "/bonding" } };

function auditRun(value: unknown) {
  const run = bondingAuditRun(value);
  if (!run) return undefined;
  try {
    return relayConfig().bondingAuditScope === undefined ? undefined : run;
  } catch {
    return undefined;
  }
}

/** The featured market snapshot is shown in the first paint when available. */
export default async function BondingPage({ searchParams }: Readonly<{
  searchParams: Promise<{ bonding_cache_probe?: string | string[] }>;
}>) {
  await connection();
  const run = auditRun((await searchParams).bonding_cache_probe);
  if (!run) return <BondingScreen hero={await readBondingHeroFromBackend()} />;

  const ingress = new Headers(await headers());
  if (run.startsWith("bcache-control-")) return <BondingScreen hero={await readBondingControlHero(ingress, run)} />;

  const { hero, catalog } = readBondingFirstScreen(ingress, run);
  return <BondingScreen hero={await hero} catalogSeed={catalog} />;
}
