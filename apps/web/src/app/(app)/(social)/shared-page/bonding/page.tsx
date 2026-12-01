import type { Metadata } from "next";

import { BondingScreen } from "#web/components/social/bonding/BondingScreen.tsx";
import { readSharedBondingHero } from "#web/lib/backend-api/bonding.ts";

/**
 * The shared copy of `/bonding` (docs/security/page-cache.md). The proxy sends
 * an anonymous visit here only while `BLAST_PAGE_CACHE` lists `bonding`, and
 * answers 404 to anyone else asking for this address. Built with no request:
 * it must read no viewer data, cookie or request header.
 */
export const dynamic = "force-static";
export const revalidate = 10;

export const metadata: Metadata = { title: "Bonding curves", alternates: { canonical: "/bonding" } };

export default async function SharedBondingPage() {
  return <BondingScreen hero={await readSharedBondingHero()} />;
}
