"use client";

import Link from "next/link";
import { use, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import { profileWalletPath } from "@blast/core/modules/social/contracts/profiles.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import type { WalletInterval } from "@blast/core/web/contracts/wallet-research.ts";
import { ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import { assetIcons } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { CopyLabel, CopyStatus, useCopy } from "#web/components/blast-ui/CopyButton.tsx";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useRecordVisit } from "#web/components/social/history/visits.ts";
import { useAmountsHidden } from "#web/components/social/profile/use-profile-data.ts";
import { useWalletPeriod } from "#web/components/social/profile/use-wallet-period.ts";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { WalletPreview } from "#web/components/social/profile/wallet-preview.ts";
import type { ReceiptSeed } from "#web/components/social/profile/wallet-snapshot.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";
import { ActivityTabs } from "./ActivityTabs.tsx";
import type { Section } from "./profile-sections.ts";
import { ProfileLaunches } from "./ProfileLaunches.tsx";
import { ProfilePositions } from "./ProfilePositions.tsx";
import { AMOUNTS_HIDDEN, TradesFrame } from "./ProfileTrades.tsx";
import { useWalletRead } from "./use-profile-read.ts";
import type { ProfileWallets } from "./use-profile-wallets.ts";
import { WalletHistory } from "./WalletHistory.tsx";

/** Where Follow and Share stand on a profile: its address to copy, and its page on the explorer. */
export function WalletActions({ address }: Readonly<{ address: string }>) {
  const explorer = useWalletExplorer(address);
  const { copied, copy } = useCopy(async () => {
    await navigator.clipboard.writeText(address);
    return true;
  }, "Copying is blocked here. Copy the address from the bar.");
  return <>
    <KitButton aria-label={copied ? "Address copied" : "Copy address"} onClick={() => void copy()} size="sm">
      <CopyLabel center copied={copied}>Copy</CopyLabel>
    </KitButton>
    <CopyStatus copied={copied} />
    {explorer ? <KitButtonLink aria-label={explorer.label} href={explorer.url} rel="noopener noreferrer" size="sm" target="_blank" icon={<ExternalIcon />}>{explorer.name}</KitButtonLink> : null}
  </>;
}

/**
 * Trades first when the server already read some, so they are on screen at once. Every other wallet opens on
 * what it holds, as a profile does. The server decides it, so no late read moves the tab.
 */
function firstSection(receipts: ReceiptSeed | undefined): Section {
  return receipts?.direct?.trades.length || receipts?.routes?.trades.length ? "trades" : "positions";
}

type RecordProps = Readonly<{
  address: string; nowMs: number; page: Loadable<SocialWalletPage>; retry: () => void;
  /** What the server already read: the month, and the first trades as of its end. */
  month?: WalletInterval; receipts?: ReceiptSeed; readAt?: number;
}>;

function WalletRecord({ address, nowMs, page, retry, month, receipts, readAt = nowMs }: RecordProps) {
  const [section, select] = useState(() => firstSection(receipts));
  useListContent("wallet:section", section, select, { restoreOnMount: true });
  const hydrated = useHydrated();
  const hidden = useAmountsHidden();
  const period = useWalletPeriod(address, { initial: "1m", enabled: !hidden, seed: { month, readAt } });
  const read = useWalletRead(page, retry, hidden);
  const wallet = page.status === "ready" ? page.value : undefined;
  // The month the server read is on screen first. The wallet's own read then carries the list on.
  const pnl = wallet?.pnl ?? period.interval?.pnl;
  const scope: ProfileWallets = { addresses: [address], selected: "", choose: () => {}, scope: [address], pending: false, failed: false, retry };
  return <div className={styles.overview} hidden={!!receipts && !hydrated} data-wallet-preview={receipts ? "" : undefined}>
    <ProfileRecordCard hidden={hidden} period={period} pnl={read.pnl} retry={retry} worth={read.worth} />
    <ActivityTabs wallet section={section} select={select}>
      {section === "positions" ? <ProfilePositions hidden={hidden} read={read} /> : null}
      {section === "trades" ? hidden ? <TradesFrame empty={AMOUNTS_HIDDEN} />
        : pnl || page.status === "error" ? <WalletHistory address={address} icons={assetIcons(pnl)} nowMs={nowMs} seed={receipts} sync={pnl?.wallet_sync} />
        : <TradesFrame pending /> : null}
      {section === "launches" ? <ProfileLaunches nowMs={nowMs} wallets={scope} /> : null}
    </ActivityTabs>
  </div>;
}

/**
 * `/wallet/<address>`: a wallet no public account holds, in the profile's shape. What is on chain shows
 * for every address: its PnL in Blast coins, what it holds now, and its indexed trades.
 */
export function WalletView({ address, initial, month, nowMs, receipts, readAt }: Readonly<{ receipts?: string; readAt?: number; month?: WalletInterval; address: string; initial: Promise<WalletPageAnswer | null>; nowMs: number }>) {
  const enabled = useHydrated();
  const seed = useMemo<ReceiptSeed | undefined>(() => receipts ? JSON.parse(receipts) : undefined, [receipts]);
  const preview = use(WalletPreview);
  useRecordVisit(preview ? null : { kind: "wallet", key: address });
  const query = useQuery({
    ...walletPageQuery(address, { answer: initial, nowMs }),
    enabled,
    refetchOnWindowFocus: "always",
  }, useAppQueryClient());
  const short = shortAddress(address);
  // The server opens a public account's wallet on its profile. Its name shows here only when that read failed.
  const callsign = query.isSuccess ? query.data.callsign : null;
  return <>
    <PageBack header />
    <ProfileBoard
      identity={<ProfileIdentity
        actions={<WalletActions address={address} />}
        avatar={<AvatarBall decorative name={address} size="xl" />}
        byline={callsign ? <Link href={profileWalletPath(callsign, address)}>@{callsign}</Link> : "Sui wallet"}
        name={<span title={address}>{short}</span>}
      />}
      label={`Wallet ${short}`}
    >
      <WalletRecord key={address} receipts={seed} readAt={readAt} month={month} address={address} nowMs={nowMs} page={loadableOf(query, enabled)} retry={() => void query.refetch()} />
    </ProfileBoard>
  </>;
}
