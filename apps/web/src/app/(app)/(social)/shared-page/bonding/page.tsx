import type { Metadata } from "next";

import { BondingScreen } from "#web/components/social/bonding/BondingScreen.tsx";
import { readSharedBondingHero } from "#web/lib/backend-api/bonding.ts";
import { webConfig } from "#web/lib/server-config.ts";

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
  const hero = await readSharedBondingHero();
  // A failed read on a rebuild keeps the last good copy instead of storing an
  // empty hero for every visitor. The build itself still stores one, so a
  // backend outage never fails a deploy; the next rebuild replaces it.
  if (hero === null && !webConfig().building) {
    throw new Error("The shared /bonding copy kept its last good version: the backend read failed.");
  }
  return <BondingScreen hero={hero} />;
}
