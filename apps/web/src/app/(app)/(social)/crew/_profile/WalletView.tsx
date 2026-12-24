"use client";

import { lazy, use, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import type { WalletInterval } from "@blast/core/web/contracts/wallet-research.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { ActivityError, ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import { PnlCardDialog } from "#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts";
import { assetIcons } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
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
import { ActivityTabs, type Section } from "./ActivityTabs.tsx";
import { ProfileCalls } from "./ProfileCalls.tsx";
import { ProfileLaunches } from "./ProfileLaunches.tsx";
import { ProfilePositions } from "./ProfilePositions.tsx";
import { ProfileTheses } from "./ProfileTheses.tsx";
import { AMOUNTS_HIDDEN, TradesFrame } from "./ProfileTrades.tsx";
import { useWalletRead } from "./use-profile-read.ts";
import type { ProfileWallets } from "./use-profile-wallets.ts";
import { WalletHistory } from "./WalletHistory.tsx";

const CardSheet = lazy(() => import("#web/components/social/profile/PnlCardSheet.tsx"));

/** Its address to copy, its explorer page, and the public account it belongs to when there is one. */
function WalletByline({ address, callsign }: Readonly<{ address: string; callsign: string | null }>) {
  const explorer = useWalletExplorer(address);
  return <>
    <CopyAddress className={styles.walletCopy} value={address} name="Copy address" copyLabel={shortAddress(address)} inline />
    {explorer ? <TransactionLink href={explorer.url} label={explorer.label} /> : null}
    {callsign ? <KitButtonLink className={styles.walletAccount} href={`/@${callsign}`} size="xs" variant="text"><span>@{callsign}</span></KitButtonLink> : null}
  </>;
}

/** The account's own words behind a wallet. Always confirm the public mapping again before opening another account's posts. */
function PublicAccount({ address, failed, children }: Readonly<{ address: string; failed: string; children: (callsign: string | null) => ReactNode }>) {
  const page = useQuery({ ...walletPageQuery(address), refetchOnMount: "always", refetchInterval: false }, useAppQueryClient());
  if (page.isError) return <ActivityError title={failed} retry={() => readAgain(page)} />;
  if (!page.isFetchedAfterMount || !page.data) return children(null);
  const { callsign } = page.data;
  return callsign ? children(callsign) : <EmptyState compact title="No public profile behind this wallet" />;
}

type RecordProps = Readonly<{
  address: string; nowMs: number; page: Loadable<SocialWalletPage>; retry: () => void;
  /** What the server already read: the month, and the first trades as of its end. */
  month?: WalletInterval; receipts?: ReceiptSeed; readAt?: number;
}>;

function WalletRecord({ address, nowMs, page, retry, month, receipts, readAt = nowMs }: RecordProps) {
  const [section, select] = useState<Section>("trades");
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
    <ProfileRecordCard hidden={hidden} period={period} pnl={read.pnl} retry={retry} wallet worth={read.worth} />
    <ActivityTabs section={section} select={select}>
      {section === "positions" ? <ProfilePositions hidden={hidden} read={read} /> : null}
      {section === "trades" ? hidden ? <TradesFrame empty={AMOUNTS_HIDDEN} />
        : pnl || page.status === "error" ? <WalletHistory address={address} icons={assetIcons(pnl)} nowMs={nowMs} seed={receipts} sync={pnl?.wallet_sync} />
        : <TradesFrame pending /> : null}
      {section === "theses" ? <PublicAccount address={address} failed="Theses did not load">{(callsign) => <ProfileTheses callsign={callsign} />}</PublicAccount> : null}
      {section === "launches" ? <ProfileLaunches nowMs={nowMs} wallets={scope} /> : null}
      {section === "calls" ? <PublicAccount address={address} failed="Calls could not load">
        {(callsign) => <ProfileCalls callsign={callsign ?? ""} key={callsign} loading={callsign === null} nowMs={nowMs} />}
      </PublicAccount> : null}
    </ActivityTabs>
  </div>;
}

/**
 * `/wallet/<address>`: a wallet's profile, whoever holds it. What is on chain shows for every
 * address: its PnL in Blast coins, what it holds now, and its indexed trades. Only a public, sharing account's
 * wallet names that account, as Holders does.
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
  return <>
    <PageBack header />
    <ProfileBoard
      identity={<ProfileIdentity
        avatar={<AvatarBall decorative name={address.slice(2)} size="xl" toneKey={address} />}
        byline={<WalletByline address={address} callsign={query.isSuccess ? query.data.callsign : null} />}
        name={<span title={address}>{short}</span>}
      />}
      label={`Wallet ${short}`}
    >
      <PnlCardDialog value={props => <CardSheet {...props} publicOnly />}>
        <WalletRecord key={address} receipts={seed} readAt={readAt} month={month} address={address} nowMs={nowMs} page={loadableOf(query, enabled)} retry={() => void query.refetch()} />
      </PnlCardDialog>
    </ProfileBoard>
  </>;
}
