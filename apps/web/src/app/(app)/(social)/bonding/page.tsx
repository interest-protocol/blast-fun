import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";

import { BondingScreen } from "#web/components/social/bonding/BondingScreen.tsx";
import { readBondingCatalogSeed, readBondingHeroFromBackend } from "#web/lib/backend-api/bonding.ts";

export const metadata: Metadata = { title: "Bonding curves", alternates: { canonical: "/bonding" } };

/**
 * `/bonding`: every launchpad curve by stage.
 * The featured hero is read here so it is in the first paint and the tabs below it never move.
 */
export default async function BondingPage() {
  await connection();
  const catalogSeed = headers().then((requestHeaders) => readBondingCatalogSeed(requestHeaders));
  return <BondingScreen hero={await readBondingHeroFromBackend()} catalogSeed={catalogSeed} />;
}
