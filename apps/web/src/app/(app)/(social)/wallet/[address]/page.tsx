import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { isSuiAddress, isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { requestNow } from "#web/app/(app)/(social)/crew/[callsign]/profile-reads.ts";
import { WalletView } from "#web/app/(app)/(social)/crew/_profile/WalletView.tsx";
import { readWalletSnapshotFromBackend, readWalletPageFromBackend } from "#web/lib/backend-api/social-reads.ts";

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
 * Keep this page scoped to the requested address. A public account is linked
 * in the byline so its other wallets never change the meaning of this history.
 */
export default async function WalletPage({ params }: Readonly<{ params: Params }>) {
  const { address: raw } = await params;
  const address = canonical(raw);
  if (!address || !isSuiAddress(address)) notFound();
  if (address !== raw) redirect(walletPagePath(address));
  await connection();
  const nowMs = requestNow();
  const signal = AbortSignal.timeout(SERVER_READ_MS);
  // Holdings need a fullnode. Stream that answer independently so only the
  // month sets the earliest point at which the browser can read receipts.
  const initial = readWalletPageFromBackend(address, signal).catch(() => null);
  const snapshot = await readWalletSnapshotFromBackend(address, signal).catch(() => undefined);
  return <WalletView address={address} initial={initial} {...snapshot} nowMs={nowMs} />;
}
