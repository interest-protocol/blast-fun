import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { isSuiAddress, isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { requestNow } from "#web/app/(app)/(social)/crew/[callsign]/profile-reads.ts";
import { WalletView } from "#web/app/(app)/(social)/crew/_profile/WalletView.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { readWalletPageFromBackend } from "#web/lib/backend-api/social-reads.ts";

type Params = Promise<{ address: string }>;

/** A whole address in either case reads as its canonical lowercase form; anything else is no wallet. */
function canonical(raw: string): string | null {
  const value = decodeURIComponent(raw).trim();
  return isWholeSuiAddressInput(value) ? value.toLowerCase() : null;
}

export async function generateMetadata({ params }: Readonly<{ params: Params }>): Promise<Metadata> {
  const address = canonical((await params).address);
  if (!address) return { title: "Page not found" };
  return { title: shortAddress(address), alternates: { canonical: walletPagePath(address) }, robots: { index: false } };
}

/** The longest the page waits for the wallet read before handing it to the browser instead. */
const SERVER_READ_MS = 3_000;

/**
 * `/wallet/<address>`: a wallet's profile. A wallet belongs to a profile, so an address a public
 * account names (and whose portfolio it shows) opens that account's profile, which shows the
 * account's figures across all its wallets. Any other address gets the profile layout with its
 * on-chain data. The read (`GET /api/social/wallets/{address}`) is made here and handed to the
 * browser; if it fails or takes longer than `SERVER_READ_MS`, the browser makes it.
 */
export default async function WalletPage({ params }: Readonly<{ params: Params }>) {
  const { address: raw } = await params;
  const address = canonical(raw);
  if (!address || !isSuiAddress(address)) notFound();
  if (address !== raw) redirect(walletPagePath(address));
  await connection();
  const initial = await readWalletPageFromBackend(address, AbortSignal.timeout(SERVER_READ_MS)).catch(() => null);
  if (initial?.callsign) redirect(profilePath(initial.callsign));
  return <WalletView address={address} initial={initial} nowMs={requestNow()} />;
}
