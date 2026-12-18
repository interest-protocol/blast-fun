import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { isSuiAddress, isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { requestNow } from "#web/app/(app)/(social)/crew/[callsign]/profile-reads.ts";
import { WalletView } from "#web/app/(app)/(social)/crew/_profile/WalletView.tsx";

type Params = Promise<{ address: string }>;

/** A whole address in either case reads as its canonical lowercase form; anything else is no wallet. */
function canonical(raw: string): string | null {
  const value = decodeURIComponent(raw).trim();
  return isWholeSuiAddressInput(value) ? value.toLowerCase() : null;
}

export async function generateMetadata({ params }: Readonly<{ params: Params }>): Promise<Metadata> {
  const address = canonical((await params).address);
  if (!address) return { title: "Page not found" };
  return { title: `Wallet ${shortAddress(address)}`, alternates: { canonical: walletPagePath(address) }, robots: { index: false } };
}

/**
 * `/wallet/<address>`: any wallet's page. The figures, and whether an account names the address,
 * come from one public read in the browser (`GET /api/social/wallets/{address}`), so the HTML is
 * the same for every reader and every address.
 */
export default async function WalletPage({ params }: Readonly<{ params: Params }>) {
  const { address: raw } = await params;
  const address = canonical(raw);
  if (!address || !isSuiAddress(address)) notFound();
  if (address !== raw) redirect(walletPagePath(address));
  await connection();
  return <WalletView address={address} nowMs={requestNow()} />;
}
