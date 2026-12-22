"use client";

import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { freshWalletRead, type ReceiptSeed } from "#web/components/social/profile/wallet-snapshot.ts";
import { useRecordVisit } from "#web/components/social/history/visits.ts";
import { WalletPreview } from "#web/components/social/profile/wallet-preview.ts";
import { lazy, use, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { shortAddress } from "@blast/core/web/format.ts";

import type { WalletInterval } from "@blast/core/web/contracts/wallet-research.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import list from "#web/components/blast-ui/blocks/profile/HistoryRow.module.css";
import { PresaleListSkeleton } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { ReceiptSkeleton } from "#web/components/blast-ui/blocks/profile/ReceiptSkeleton.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PositionList, PositionListSkeleton } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { position, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import { ActivityError, EmptyActivity, ProfileBoard, ProfileIdentity, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { WalletResults, WalletSummary } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import type { PnlPeriod } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { fetchWalletInterval, walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { useAmountsHidden } from "#web/components/social/profile/use-profile-data.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";

import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { WalletCalls, WalletLaunches } from "./WalletPublicActivity.tsx";
import { WalletHistory } from "./WalletHistory.tsx";
import { WalletTrades } from "./ProfileTrades.tsx";
import { PnlCardDialog } from "#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts";

const CardSheet = lazy(() => import("#web/components/social/profile/PnlCardSheet.tsx"));

/**
 * The title already reads the short address, so the byline is the actions: copy it in full, open it
 * on the viewer’s explorer, and open the profile of the public account the naming rule gives it.
 */
function WalletByline({ address, callsign }: Readonly<{ address: string; callsign: string | null }>) {
  const explorer = useWalletExplorer(address);
  return <>
    <CopyAddress className={research.walletCopy} value={address} name="Copy address" copyLabel={shortAddress(address)} inline />
    {explorer ? <TransactionLink href={explorer.url} label={explorer.label} /> : null}
    {callsign ? <KitButtonLink className={research.walletAccount} href={`/@${callsign}`} size="xs" variant="text"><span>@{callsign}</span></KitButtonLink> : null}
  </>;
}

/** A held coin's row. Its cost lives in the PnL above, so the gain cell points there. */
function holding(coin: PortfolioCoin, hidden: boolean) {
  const row = position(coin, hidden);
  return hidden ? row : { ...row, gainMissing: { note: "This wallet’s gains are in its PnL above." } };
}

/** Everything the wallet holds now, SUI and stablecoins included, valued as a profile's positions are. */
function WalletHoldings({ coins, hidden, retry }: Readonly<{ coins: readonly PortfolioCoin[] | null | undefined; hidden: boolean; retry: () => void }>) {
  const preferences = usePositionPreferences();
  if (coins === undefined) return <PositionListSkeleton />;
  if (coins === null) return <ActivityError title="Holdings could not load" retry={retry}>
    <DiagnosticCode generic="Holdings could not load." message={diagnosticMessage("Holdings could not load.")} />
  </ActivityError>;
  return <PositionList {...preferences} coins={coins.map((coin) => holding(coin, hidden))} empty={<EmptyActivity title="No coins in this wallet" />} />;
}

const sections = ["positions", "trades", "cards", "launches", "calls"] as const;
const ownerSections = ["positions", "trades", "orders", "cards", "launches", "calls"] as const;
export type Section = (typeof ownerSections)[number];
const names = { orders: "Orders", trades: "Trades", positions: "Positions", cards: "Cards", launches: "Launches", calls: "Calls" };

export type Activity = Readonly<{ section: Section; select: (next: Section) => void }>;

export function ActivityTabs({ section, select, children, orders }: Activity & Readonly<{ children: ReactNode; orders?: boolean }>) {
  return <>
    <UnderlineTabs className={list.tabs} label="Profile sections" tabs={orders ? ownerSections : sections} tab={section} names={names} onTab={select} panelGroup="wallet" />
    <section className={research.panel} id={`wallet-${section}-panel`} role="tabpanel" aria-labelledby={`wallet-${section}`} tabIndex={0}>
      {children}
    </section>
  </>;
}

type RecordProps = Readonly<{ receipts?: ReceiptSeed; readAt?: number; month?: WalletInterval; address: string; nowMs: number; page: Loadable<SocialWalletPage>; retry: () => void }>;
type PanelProps = RecordProps & Readonly<{
  section: Section; period: PnlPeriod; pnl?: Omit<SocialPnl, "period">;
  start?: number | null; failed: boolean; hidden: boolean; pin: () => void;
}>;

function WalletPanel({ receipts, section, address, hidden, nowMs, page, retry, pnl, start, period, failed, pin }: PanelProps) {
  if (section === "launches") return <WalletLaunches address={address} />;
  if (hidden) return <ProfileListNote>Amounts hidden</ProfileListNote>;
  const wallet = page.status === "ready" ? page.value : undefined;
  if (section === "calls") {
    if (page.status === "error") return <ActivityError title="Public account unavailable" retry={retry} />;
    if (!wallet) return <SkeletonRows label="Checking public account" count={3} />;
    return <PublicCalls address={address} nowMs={nowMs} />;
  }
  if (section === "trades") return <TradePanel receipts={receipts} pin={pin} address={address} nowMs={nowMs} period={period} pnl={pnl} start={start} failed={failed} />;
  const coins = page.status === "error" ? null : wallet?.coins;
  return <>
    {section === "cards" && !pnl && !failed && <PresaleListSkeleton label="Loading cards" />}
    {section === "positions" && <WalletHoldings coins={coins} hidden={hidden} retry={retry} />}
    {pnl && (section === "cards" ? <WalletResults pnl={pnl} cards period={period} address={address} /> :
      <details className={research.extra}>
        <DisclosureSummary inline>PnL by coin</DisclosureSummary>
        <WalletResults pnl={pnl} cards={false} period={period} />
      </details>)}
  </>;
}

/** Always confirm the public mapping again before opening another account's posts. */
function PublicCalls({ address, nowMs }: Pick<RecordProps, "address" | "nowMs">) {
  const page = useQuery({ ...walletPageQuery(address), refetchOnMount: "always", refetchInterval: false }, useAppQueryClient());
  if (page.isError) return <ActivityError title="Public account unavailable" retry={() => void page.refetch()} />;
  if (!page.isFetchedAfterMount || !page.data) return <SkeletonRows label="Checking public account" count={3} />;
  const { callsign } = page.data;
  if (!callsign) return <EmptyActivity title="No public account for this wallet" />;
  return <WalletCalls key={callsign} callsign={callsign} nowMs={nowMs} showScope />;
}

function TradePanel({ receipts, address, nowMs, period, pnl, start, failed, pin }: Pick<PanelProps, "receipts" | "pin" | "address" | "nowMs" | "period" | "pnl" | "start" | "failed">) {
  if (!pnl && !failed) return <ReceiptSkeleton pendingSource />;
  if (period !== "all" && start == null) return <ProfileListNote>Trade period unavailable.</ProfileListNote>;
  return <>
    {!pnl?.wallet_sync.checkpoint && <ProfileListNote>Latest activity · PnL cutoff unavailable</ProfileListNote>}
    <WalletHistory seed={receipts} month={period === "1m"} icons={new Map(pnl?.assets.map(asset => [asset.coin_type, asset.icon_url]))}
      pin={pin} address={address} cut={pnl?.wallet_sync.checkpoint ?? undefined} start={start} end={pnl?.wallet_sync.as_of_ms} />
    {period === "all" && <SaleHistory address={address} nowMs={nowMs} />}
  </>;
}

function WalletRecord(props: RecordProps) {
  const [section, select] = useState<Section>("trades");
  const content = useWalletContent(props, section);
  const hydrated = useHydrated();
  return <div className={styles.overview} hidden={!!props.receipts && !hydrated} data-wallet-preview={props.receipts ? "" : undefined}>
    {content.summary}
    <ActivityTabs section={section} select={select}>{content.panel}</ActivityTabs>
  </div>;
}

function useWalletInterval({ address, nowMs, month }: Pick<RecordProps, "address" | "nowMs" | "month">, period: PnlPeriod, ready: boolean) {
  const hydrated = useHydrated();
  return useQuery({
    queryKey: queryKeys.wallets.read(address, period === "all" ? "1m" : period),
    queryFn: ({ signal }) => fetchWalletInterval(address, period === "1w" ? "1w" : "1m", signal),
    ...(month && period === "1m" && month.address === address ? {
      // Keep SSR and its hydration identical. A later Search navigation must
      // recheck the timestamp before starting a cursor from prefetched data.
      initialData: () => !hydrated || freshWalletRead(nowMs, Date.now(), month.pnl.wallet_sync) ? month : undefined,
      initialDataUpdatedAt: nowMs,
    } : {}),
    enabled: ready && !!address && period !== "all",
    retry: false, staleTime: 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false,
  }, useAppQueryClient());
}

// Only the matching interval can use the server's receipt seed. Other
// periods and inline profile reads wait for device visibility as before.
function useReceiptInterval({ address, nowMs, month, readAt, receipts }: Pick<RecordProps, "address" | "nowMs" | "month" | "readAt" | "receipts">,
  period: PnlPeriod, ready: boolean) {
  const hydrated = useHydrated();
  const interval = useWalletInterval({ address, nowMs: readAt ?? nowMs, month }, period, hydrated && ready);
  const slice = (hydrated || receipts) && period !== "all" && interval.isSuccess ? interval.data : undefined;
  return { interval, slice, seed: slice && slice === month ? receipts : undefined };
}

export const publicWalletPeriod = "1m";

/** Both entry points keep filters, receipts and the header on one snapshot. */
export function useWalletContent({ address, nowMs, page, retry, month, receipts, readAt }: RecordProps, section: Section, inline = false) {
  const hidden = useAmountsHidden();
  const initialPeriod = inline ? "all" : publicWalletPeriod;
  const [period, setPeriod] = useState<PnlPeriod>(initialPeriod);
  // A later public identity check must never restart an older receipt cursor.
  const [pinned, setPinned] = useState<SocialWalletPage["pnl"]>();
  const [previous, setPrevious] = useState(address);
  if (previous !== address) {
    setPrevious(address);
    setPinned(undefined);
    setPeriod(initialPeriod);
  }
  const { interval, slice, seed } = useReceiptInterval({ address, nowMs, month, readAt, receipts }, period, !hidden && previous === address);
  const wallet = page.status === "ready" ? page.value : undefined;
  const pnl = period === "all" ? pinned ?? wallet?.pnl : slice?.pnl;
  const failed = period === "all" ? !pinned && page.status === "error" : interval.isError;
  return {
    summary: <WalletSummary period={period} change={setPeriod} hidden={hidden} failed={failed} pnl={pnl}
      address={inline ? address : undefined} start={slice?.start_ms} daily={slice?.daily_usd}
      retry={() => { setPinned(undefined); retry(); if (period !== "all") void interval.refetch(); }} />,
    panel: <WalletPanel key={address} receipts={seed} address={address} page={page} nowMs={nowMs} section={section} period={period}
      pin={() => { if (period === "all") setPinned(pinned ?? wallet?.pnl); }} start={slice?.start_ms} hidden={hidden} retry={retry} failed={failed} pnl={pnl} />,
  };
}

function SaleHistory({ address, nowMs }: Readonly<{ address: string; nowMs: number }>) {
  const [open, setOpen] = useState(false);
  return <details className={research.extra} onToggle={event => setOpen(event.currentTarget.open)}>
    <DisclosureSummary inline>Sale PnL · Latest settled sales</DisclosureSummary>
    {open && <WalletTrades address={address} nowMs={nowMs} />}
  </details>;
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
        avatar={<AvatarBall decorative name={address} size="xl" toneKey={address} />}
        byline={<WalletByline address={address} callsign={query.isSuccess ? query.data.callsign : null} />}
        name={short}
      />}
      label={`Wallet ${short}`}
    >
      <PnlCardDialog value={props => <CardSheet {...props} publicOnly />}>
        <WalletRecord key={address} receipts={seed} readAt={readAt} month={month} address={address} nowMs={nowMs} page={loadableOf(query, enabled)} retry={() => void query.refetch()} />
      </PnlCardDialog>
    </ProfileBoard>
  </>;
}
