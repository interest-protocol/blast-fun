"use client";

import { lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PositionListSkeleton } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { PresaleRowsSkeleton } from "#web/components/presale-pages/PresalesSkeleton.tsx";
import { WalletFiguresSkeleton, WalletResults } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useQuery } from "@tanstack/react-query";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { OwnPositions, PublicPositions, type PositionPortfolio } from "./ProfilePositions.tsx";
import { ProfileSales, SalesSkeleton, useProfileSales } from "./ProfileTrades.tsx";
import { WalletHistory } from "./WalletHistory.tsx";
import { pricedTotals } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { receiptDay, utc } from "#web/components/blast-ui/blocks/profile/wallet-research.ts";
import { WalletCalls, WalletLaunches } from "./WalletPublicActivity.tsx";
import { ActivityTabs, useWalletContent, type Activity, type Section } from "./WalletView.tsx";

const Presales = lazy(() => import("./ProfilePresales.tsx"));
/** Whose positions this page shows, and on whose terms; null when there are none to show. */
export type ProfileHoldings =
  | Readonly<{ kind: "own"; portfolio?: PositionPortfolio; pnl: Loadable<SocialPnl>; callsign: string }>
  | Readonly<{ kind: "public"; name: string; retry?: () => void; hidden?: boolean; portfolio: Loadable<SocialPortfolio> }>;

/** The tab each profile was left on, for this visit (the route never carries it). */
const remembered = new Map<string, Section>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

type Props = Readonly<{
  callsign: string; holdings: ProfileHoldings | null; nowMs: number; own: boolean;
  loading?: boolean; preview?: boolean; publicTrading?: boolean; record?: (snapshot: Loadable<SocialPnl>) => ReactNode; crewCard?: ReactNode;
  trades?: Readonly<{ avatar?: string | null; pnl: Loadable<SocialPnl>; hidden: boolean }>;
}>;

function useActivity({ own, callsign, trades }: Props): Activity {
  const first = own || !trades ? "positions" : "trades";
  const key = (own ? "own:" : "visitor:") + callsign;
  const section = useSyncExternalStore(subscribe, () => remembered.get(key) ?? first, () => first);
  function select(next: Section) {
    remembered.set(key, next);
    for (const listener of listeners) listener();
  }
  return { section, select };
}

type Sales = ReturnType<typeof useProfileSales>;

function publicAddresses(props: Props, sales: Sales) {
  if (!props.publicTrading || props.loading || props.trades?.hidden || !sales.isSuccess || !sales.isFetchedAfterMount) return [];
  return sales.data.publicWallets ?? [];
}

function useWalletSelection(props: Props, sales: Sales, section: Section, rejected: ReadonlySet<string>) {
  const [choice, choose] = useState<string>();
  const addresses = publicAddresses(props, sales).filter(item => !rejected.has(item));
  const auto = !props.own || section === "trades" || section === "launches";
  const initial = auto && addresses.length === 1 ? addresses[0] : "";
  const selected = choice === undefined ? initial : addresses.includes(choice) ? choice : "";
  if (choice === undefined && initial && props.own) choose(initial);
  if (choice && !selected && sales.isSuccess && sales.isFetchedAfterMount) choose("");
  return { addresses, selected, choose, choice };
}

function preferProfile(account: SocialPnl, wallet: SocialPnl) {
  if (!account.assets.length || account.wallet_sync.status !== "ready") return false;
  const total = pricedTotals(account)?.totals.total_usd ?? account.totals.total_usd;
  return total !== null && (!wallet.history_complete || wallet.totals.total_usd === null);
}

function ProfileReceipts({ address, pnl, pin, refresh }: Readonly<{ address: string; pnl: SocialPnl; pin: () => void; refresh?: () => void }>) {
  const { as_of_ms: end, checkpoint } = pnl.wallet_sync;
  if (!end || !checkpoint) return null;
  return <>
    <details className={research.receipts}>
      <summary>{shortAddress(address)} · {receiptDay(end)} {utc(end).slice(11, 16)} UTC · Fees</summary>
      {refresh && <KitButton size="sm" variant="text" onClick={refresh}>Show latest</KitButton>}
      <div>{utc(end)}</div>
      <div>Trades for this wallet only. Profile PnL covers all linked wallets.</div>
      <div>Settlements include recorded fees. Total fees unavailable. Gas and swaps excluded from PnL.</div>
    </details>
    <WalletHistory pin={pin} address={address} cut={checkpoint} end={end} icons={new Map(pnl.assets.map(asset => [asset.coin_type, asset.icon_url]))} />
  </>;
}

function useVerifiedWallet(props: Props, sales: Sales, section: Section) {
  const [rejected, reject] = useState(() => new Set<string>());
  const { addresses, selected, choose, choice } = useWalletSelection(props, sales, section, rejected);
  // A single publicly attributed address is not proof of the account's entire trading history.
  const candidate = selected || (!props.own && addresses.length === 1 ? addresses[0]! : "");
  const query = useQuery({
    ...walletPageQuery(candidate), enabled: !!candidate, staleTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
  }, useAppQueryClient());
  const checked = !!candidate && query.isSuccess && query.isFetchedAfterMount;
  if (checked && query.data.callsign !== props.callsign) reject(new Set(rejected).add(candidate));
  const verified = checked && query.data.callsign === props.callsign ? candidate : "";
  return { query, verified, selected, choice, choose, addresses };
}

// Refresh membership independently. Pin both the public headline and receipts while
// paging, dropping the pin immediately on loss of either public permission.
function useProfileCut(address: string, account?: SocialPnl) {
  const [held, hold] = useState<{ address: string; pnl: SocialPnl }>();
  if (held && (!account || address !== held.address)) hold(undefined);
  if (!address || !account?.wallet_sync.checkpoint || !account.wallet_sync.as_of_ms) return null;
  const pnl = held?.address === address ? held.pnl : account;
  const newer = BigInt(account.wallet_sync.checkpoint) > BigInt(pnl.wallet_sync.checkpoint ?? "0");
  return { address, pnl, pin: () => hold({ address, pnl }), refresh: newer ? () => hold(undefined) : undefined };
}

function useTradingWallet(props: Props, sales: Sales, section: Section) {
  const wallet = useVerifiedWallet(props, sales, section);
  const { verified, query, choice } = wallet;
  const record = props.trades?.pnl;
  const account = !props.own && record?.status === "ready" ? record.value : undefined;
  const [preferred, prefer] = useState("");
  const profile = !!verified && choice === undefined && account && query.isSuccess &&
    (preferred === verified || preferProfile(account, query.data.pnl));
  if (profile && preferred !== verified) prefer(verified);
  const selected = profile ? "" : wallet.selected;
  const address = selected && verified;
  const cut = useProfileCut(selected ? "" : verified, account);
  const content = useWalletContent({
    address, nowMs: props.nowMs, page: loadableOf(query, !!address), retry: () => void query.refetch(),
  }, section, true);
  return { ...wallet, selected, address, content, cut };
}

type Trading = ReturnType<typeof useTradingWallet>;

function RecordArea({ wallet, record, trades }: Pick<Props, "record" | "trades"> & { wallet: Trading }) {
  const { addresses, selected, choose, address, content, query, cut } = wallet;
  const pending = query.isError
    ? <KitButton size="sm" onClick={() => void query.refetch()}>Retry wallet</KitButton>
    : <WalletFiguresSkeleton label="Checking wallet" />;
  const snapshot = cut ? { status: "ready" as const, value: cut.pnl } : trades?.pnl ?? { status: "none" as const };
  return <div className={address ? research.record : cut ? research.account : styles.overview}>
    {addresses.length > 0 && <SelectField className={research.scope} aria-label="Profile or trading wallet" variant="toolbar"
      value={selected} onChange={event => choose(event.target.value)}>
      <option value="">Profile</option>
      {addresses.map(item => <option key={item} value={item}>{shortAddress(item)}</option>)}
    </SelectField>}
    {address ? content.summary : selected ? pending : record?.(snapshot)}
  </div>;
}

function ActivePanel({ wallet, section, sales, ...props }: Props & { wallet: Trading; section: Section; sales: Sales }) {
  const { content, address, verified, cut, addresses } = wallet;
  if (section === "trades" && cut) return <>
    <ProfileReceipts key={cut.address} {...cut} />
    <AccountSalesDetails {...props} sales={sales} />
  </>;
  if (address && section !== "calls") return content.panel;
  if (section === "launches" && verified) return <WalletLaunches address={verified} />;
  if (section === "cards" && cut) return <WalletResults pnl={cut.pnl} period="all" cards />;
  return <AccountSection {...props} section={section} sales={sales} hasWallet={!!addresses.length} />;
}

function useSalesForSection({ callsign, trades, loading, own, publicTrading }: Props, section: Section) {
  return useProfileSales(callsign, !!trades && !loading && !trades.hidden && (!own || !!publicTrading || section !== "positions"));
}

export function ProfileTabs(props: Props) {
  const activity = useActivity(props);
  const { section } = activity;
  const sales = useSalesForSection(props, section);
  const wallet = useTradingWallet(props, sales, section);
  const checking = !!wallet.selected && !wallet.address;
  return <>
    <RecordArea wallet={wallet} record={props.record} trades={props.trades} />
    <ActivityTabs {...activity}>
      {props.loading && <SectionSkeleton section={section} own={props.own} />}
      {section === "cards" && props.crewCard}
      {!checking && !props.loading && <>
        <ActivePanel wallet={wallet} {...props} sales={sales} section={section} />
        {(wallet.address || section === "launches") && <ProfileExtras key={section} {...props} section={section} sales={sales} />}
      </>}
    </ActivityTabs>
  </>;
}

function AccountSalesDetails({ callsign, sales, trades, nowMs }: Props & { sales: Sales }) {
  const [open, setOpen] = useState(false);
  return <details className={research.extra} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Profile sales · All time</summary>
    {open && <ProfileSales callsign={callsign} query={sales} avatar={trades?.avatar} nowMs={nowMs} />}
  </details>;
}

function SectionSkeleton({ section, own }: Readonly<{ section: Section; own: boolean }>) {
  if (section === "positions") return <PositionListSkeleton action={own} />;
  if (section === "trades") return <SalesSkeleton />;
  return <SkeletonRows label={`Loading ${section}`} count={3} />;
}

function ProfileExtras({ section, sales, callsign, nowMs, own, preview, trades }: Props & { section: Section; sales: Sales }) {
  const [open, setOpen] = useState(false);
  if (section !== "launches" && section !== "cards") return null;
  return <details className={research.extra} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{section === "cards" ? "Profile sale cards · All time" : "Presales"}</summary>
    {open && (section === "cards" ? <ProfileSales callsign={callsign} query={sales} avatar={trades?.avatar} nowMs={nowMs} /> :
      <PresaleSection callsign={callsign} nowMs={nowMs} own={own} preview={preview} />)}
  </details>;
}

function PresaleSection(props: Pick<Props, "callsign" | "nowMs" | "own" | "preview">) {
  return <Suspense fallback={<PresaleRowsSkeleton />}>
    <Presales {...props} />
  </Suspense>;
}

function AccountSection({ section, trades, sales, callsign, nowMs, hasWallet, holdings }: Props & { section: Section; sales: Sales; hasWallet: boolean }) {
  if (section === "positions" && holdings) return <HoldingsList holdings={holdings} />;
  if (section === "launches") {
    if (sales.isError) return <KitButton size="sm" onClick={() => void sales.refetch()}>Retry wallets</KitButton>;
    if (!hasWallet && sales.isFetching) return <SkeletonRows label="Checking wallets" count={3} />;
    return <ProfileListNote>{hasWallet ? "Choose a trading wallet" : "No public trading wallet"}</ProfileListNote>;
  }
  if (trades?.hidden) return <ProfileListNote>Amounts hidden</ProfileListNote>;
  if (section === "calls") return <WalletCalls callsign={callsign} nowMs={nowMs} />;
  if (section === "cards" && trades?.pnl.status === "ready") return <WalletResults pnl={trades.pnl.value} period="all" cards />;
  return <ProfileSales callsign={callsign} query={sales} avatar={trades?.avatar} nowMs={nowMs} />;
}

export function HoldingsList({ holdings }: Readonly<{ holdings: ProfileHoldings }>) {
  return holdings.kind === "own" ? <OwnPositions portfolio={holdings.portfolio} pnl={holdings.pnl} callsign={holdings.callsign} />
    : <PublicPositions retry={holdings.retry} hidden={holdings.hidden} name={holdings.name} portfolio={holdings.portfolio} />;
}
