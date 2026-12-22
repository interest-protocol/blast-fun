"use client";

import { lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PresaleListSkeleton } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import { PositionListSkeleton } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { ActivityError, EmptyActivity, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { PresaleRowsSkeleton } from "#web/components/presale-pages/PresalesSkeleton.tsx";
import { WalletFiguresSkeleton, WalletResults } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useQuery } from "@tanstack/react-query";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { OwnPositions, PublicPositions, type PositionPortfolio } from "./ProfilePositions.tsx";
import { ProfileSales, SalesSkeleton, useProfileSales } from "./ProfileTrades.tsx";
import { WalletHistory } from "./WalletHistory.tsx";
import { pricedTotals } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { receiptDay, utc } from "#web/components/blast-ui/blocks/profile/wallet-research.ts";
import { WalletCalls, WalletLaunches } from "./WalletPublicActivity.tsx";
import { ActivityTabs, useWalletContent, type Activity, type Section } from "./WalletView.tsx";

const ProfileOrders = lazy(() => import("#web/components/launchpad/trade/orders/OrderBook.tsx"));
const CreatedPresales = lazy(async () => ({ default: (await import("./ProfilePresales.tsx")).Created }));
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

type Period = ReturnType<typeof import("#web/components/social/profile/use-profile-data.ts").usePeriodPnl>;

type Props = Readonly<{
  callsign: string; holdings: ProfileHoldings | null; nowMs: number; own: boolean;
  period?: Period;
  loading?: boolean; preview?: boolean; publicTrading?: boolean; record?: (snapshot: Loadable<SocialPnl>, period?: Period) => ReactNode; crewCard?: ReactNode;
  trades?: Readonly<{ avatar?: string | null; pnl: Loadable<SocialPnl>; hidden: boolean }>;
}>;

function useActivity({ own, callsign, trades, preview }: Props): Activity {
  const first = own || !trades ? "positions" : "trades";
  const key = (own ? "own:" : "visitor:") + callsign;
  const section = useSyncExternalStore(subscribe, () => remembered.get(key) ?? first, () => first);
  function select(next: Section) {
    remembered.set(key, next);
    for (const listener of listeners) listener();
  }
  return { section: section === "orders" && (!own || preview) ? first : section, select };
}

type Sales = ReturnType<typeof useProfileSales>;

function publicAddresses(props: Props, sales: Sales) {
  if (!props.publicTrading || props.loading || props.trades?.hidden || !sales.isSuccess || !sales.isFetchedAfterMount) return [];
  return sales.data.publicWallets ?? [];
}

function useWalletSelection(props: Props, sales: Sales, rejected: ReadonlySet<string>) {
  const [choice, choose] = useState<string>();
  const addresses = publicAddresses(props, sales).filter(item => !rejected.has(item));
  const initial = !props.own && addresses.length === 1 ? addresses[0] : "";
  const selectable = !props.own || addresses.length > 1;
  const selected = choice === undefined ? initial : selectable && addresses.includes(choice) ? choice : "";
  if (choice && !selected && sales.isSuccess && sales.isFetchedAfterMount) choose("");
  return { addresses, selected, choose, choice };
}

function preferProfile(account: SocialPnl, wallet: SocialPnl) {
  if (!account.assets.length || account.wallet_sync.status !== "ready") return false;
  const total = pricedTotals(account)?.totals.total_usd ?? account.totals.total_usd;
  return total !== null && (!wallet.history_complete || wallet.totals.total_usd === null);
}

function ProfileReceipts({ address, pnl, pin, refresh, period }: Pick<Props, "period"> & Readonly<{ address: string; pnl: SocialPnl; pin: () => void; refresh?: () => void }>) {
  const { as_of_ms, checkpoint } = pnl.wallet_sync;
  const interval = period && period.range !== "all" ? period.result : undefined;
  if (interval?.status === "loading") return <SkeletonRows label="Loading trades" count={3} />;
  if (interval && interval.status !== "ready") return <ProfileListNote>Period unavailable</ProfileListNote>;
  const slice = interval?.value;
  if (!as_of_ms || !checkpoint) return <ProfileListNote>Cutoff unavailable</ProfileListNote>;
  const end = Math.min(as_of_ms, slice?.end_ms ?? as_of_ms);
  if (slice && slice.start_ms >= end) return <ProfileListNote>Trades unavailable for this period</ProfileListNote>;
  return <>
    <details className={research.receipts}>
      <DisclosureSummary inline>{shortAddress(address)} · {receiptDay(end)} {utc(end).slice(11, 16)} UTC · Fees</DisclosureSummary>
      {refresh && <KitButton size="sm" variant="text" onClick={refresh}>Show latest</KitButton>}
      <div>{utc(end)}</div>
      <div>Trades for this wallet only · Profile PnL across wallets</div>
      <div>Fees in settlements · Total unavailable</div>
      <div>Gas and swaps excluded</div>
    </details>
    {slice && slice.end_ms > end && <ProfileListNote>Trades through {utc(end)}</ProfileListNote>}
    <WalletHistory start={slice?.start_ms} pin={pin} address={address} cut={checkpoint} end={end} icons={new Map(pnl.assets.map(asset => [asset.coin_type, asset.icon_url]))} />
  </>;
}

function useVerifiedWallet(props: Props, sales: Sales, section: Section) {
  const [rejected, reject] = useState(() => new Set<string>());
  const { addresses, selected, choose, choice } = useWalletSelection(props, sales, rejected);
  // A single publicly attributed address is not proof of the account's entire trading history.
  const candidate = selected || (addresses.length === 1 ? addresses[0]! : "");
  const query = useQuery({
    ...walletPageQuery(candidate), staleTime: 0,
    enabled: !!candidate && (!props.own || !!selected || section === "trades" || section === "launches"),
    refetchOnMount: "always", refetchOnWindowFocus: "always",
  }, useAppQueryClient());
  const checked = !!candidate && query.isSuccess && query.isFetchedAfterMount;
  if (checked && query.data.callsign !== props.callsign) reject(new Set(rejected).add(candidate));
  const verified = checked && query.data.callsign === props.callsign ? candidate : "";
  return { query, verified, selected, choice, choose, addresses };
}

// Refresh membership independently. Pin both the public headline and receipts while
// paging, dropping the pin immediately on loss of either public permission.
function intervalEnd(period?: Period) {
  return period && period.range !== "all" && period.result.status === "ready" ? period.result.value.end_ms : 0;
}

type ProfileCut = { address: string; pnl: SocialPnl; period?: Period };

function currentCut(address: string, account?: SocialPnl, period?: Period): ProfileCut | null {
  if (!address || !account?.wallet_sync.checkpoint || !account.wallet_sync.as_of_ms) return null;
  return { address, pnl: account, period };
}

function matchesCut(held: ProfileCut, current: ProfileCut) {
  return held.address === current.address && held.period?.range === current.period?.range &&
    (!intervalEnd(held.period) || !!intervalEnd(current.period));
}

function useProfileCut(address: string, account?: SocialPnl, period?: Period) {
  const [held, hold] = useState<ProfileCut>();
  const current = currentCut(address, account, period);
  const pinned = held && current && matchesCut(held, current) ? held : undefined;
  if (held && !pinned) hold(undefined);
  if (!current) return null;
  const snapshot = pinned ?? current;
  const newer = BigInt(current.pnl.wallet_sync.checkpoint!) > BigInt(snapshot.pnl.wallet_sync.checkpoint!) ||
    intervalEnd(period) > intervalEnd(snapshot.period);
  return { ...snapshot, pin: () => hold(snapshot), refresh: newer ? () => hold(undefined) : undefined };
}

function useTradingWallet(props: Props, sales: Sales, section: Section) {
  const wallet = useVerifiedWallet(props, sales, section);
  const { verified, query, choice } = wallet;
  const record = props.trades?.pnl;
  const account = record?.status === "ready" ? record.value : undefined;
  const [preferred, prefer] = useState("");
  const profile = !props.own && !!verified && choice === undefined && account && query.isSuccess &&
    (preferred === verified || preferProfile(account, query.data.pnl));
  if (profile && preferred !== verified) prefer(verified);
  const selected = profile ? "" : wallet.selected;
  const address = selected && verified;
  const cut = useProfileCut(selected ? "" : verified, account, props.period);
  const content = useWalletContent({
    address, nowMs: props.nowMs, page: loadableOf(query, !!address), retry: () => void query.refetch(),
  }, section, true);
  return { ...wallet, selected, address, content, cut };
}

type Trading = ReturnType<typeof useTradingWallet>;

function RecordArea({ wallet, record, trades, own }: Pick<Props, "record" | "trades" | "own"> & { wallet: Trading }) {
  const { addresses, selected, choose, address, content, query, cut } = wallet;
  const pending = query.isError
    ? <KitButton size="sm" onClick={() => void query.refetch()}>Retry wallet</KitButton>
    : <WalletFiguresSkeleton label="Checking wallet" />;
  const snapshot = cut ? { status: "ready" as const, value: cut.pnl } : trades?.pnl ?? { status: "none" as const };
  return <div className={address ? research.record : cut && !own ? research.account : styles.overview}>
    {(addresses.length > 1 || (!own && addresses.length === 1)) && <SelectField className={research.scope} aria-label="Profile or trading wallet" variant="toolbar"
      value={selected} onChange={event => choose(event.target.value)}>
      <option value="">Profile</option>
      {addresses.map(item => <option key={item} value={item}>{shortAddress(item)}</option>)}
    </SelectField>}
    {address ? content.summary : selected ? pending : record?.(snapshot, cut?.period)}
  </div>;
}

function ActivePanel({ wallet, section, sales, ...props }: Props & { wallet: Trading; section: Section; sales: Sales }) {
  const { content, address, cut } = wallet;
  if (section === "launches") return <LaunchPanel wallet={wallet} sales={sales} own={props.own} />;
  if (address && section === "calls") return <WalletCalls callsign={props.callsign} nowMs={props.nowMs} showScope />;
  if (address) return content.panel;
  if (section === "trades") return <AccountTrades {...props} wallet={wallet} sales={sales} />;
  if (section === "cards" && cut && !props.trades?.hidden) return <WalletResults callsign={props.callsign} pnl={cut.pnl} period="all" cards />;
  return <AccountSection {...props} section={section} sales={sales} />;
}

function AccountTrades({ wallet, sales, ...props }: Props & { wallet: Trading; sales: Sales }) {
  const { verified, cut, addresses } = wallet;
  if (addresses.length === 1 && !verified) return wallet.query.isError
    ? <KitButton size="sm" onClick={() => void wallet.query.refetch()}>Retry wallet</KitButton>
    : <SkeletonRows label="Checking wallet" count={3} />;
  if (cut) return <>
    <ProfileReceipts key={cut.address} {...cut} />
    {(!props.period || props.period.range === "all") && <AccountSalesDetails {...props} sales={sales} />}
  </>;
  if (props.period && props.period.range !== "all") return <ProfileListNote>Trade period unavailable</ProfileListNote>;
  if (verified && props.own) {
    if (props.trades?.pnl.status === "loading") return <SkeletonRows label="Loading trades" count={3} />;
    return <>
      <ProfileListNote>Latest trades · PnL cutoff unavailable</ProfileListNote>
      <WalletHistory key={verified} address={verified} />
    </>;
  }
  return <AccountSection {...props} section="trades" sales={sales} />;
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
    <RecordArea own={props.own} wallet={wallet} record={props.record} trades={props.trades} />
    <ActivityTabs {...activity} orders={props.own && !props.preview}>
      {props.loading && <SectionSkeleton section={section} own={props.own} />}
      {section === "cards" && props.crewCard}
      {section === "orders" && props.own && !props.preview && !props.loading && (props.trades?.hidden
        ? <ProfileListNote>Amounts hidden</ProfileListNote>
        : <Suspense fallback={<SkeletonRows label="Loading orders" count={3} />}><ProfileOrders /></Suspense>)}
      {!checking && !props.loading && section !== "orders" && <>
        <ActivePanel wallet={wallet} {...props} sales={sales} section={section} />
        {wallet.address && section === "cards" && <AccountSalesDetails {...props} sales={sales} />}
      </>}
    </ActivityTabs>
  </>;
}

function AccountSalesDetails({ callsign, sales, trades, nowMs }: Props & { sales: Sales }) {
  const [open, setOpen] = useState(false);
  return <details className={research.extra} onToggle={event => setOpen(event.currentTarget.open)}>
    <DisclosureSummary inline>Profile sales · All time</DisclosureSummary>
    {open && <ProfileSales callsign={callsign} query={sales} avatar={trades?.avatar} nowMs={nowMs} />}
  </details>;
}

function SectionSkeleton({ section, own }: Readonly<{ section: Section; own: boolean }>) {
  if (section === "positions") return <PositionListSkeleton action={own} />;
  if (section === "trades") return <SalesSkeleton />;
  return <PresaleListSkeleton label={`Loading ${section}`} />;
}

function LaunchPanel({ wallet, sales, own }: Readonly<{ wallet: Trading; sales: Sales; own: boolean }>) {
  const { verified, addresses, query } = wallet;
  const created = own && !wallet.selected;
  return <div className={research.launches}>
    {verified ? <WalletLaunches address={verified} bondingOnly={created} /> :
      sales.isError || query.isError ? <ActivityError title="Wallets could not load" retry={() => void (sales.isError ? sales : query).refetch()} /> :
      addresses.length <= 1 && (sales.isFetching || addresses.length > 0) ? <SkeletonRows label="Checking wallets" count={3} /> :
      addresses.length > 1 ? <ProfileListNote>Choose a trading wallet</ProfileListNote> :
      <EmptyActivity title="No public trading wallet" />}
    {created && <section>
      <h3>Presales</h3>
      <Suspense fallback={<PresaleRowsSkeleton />}><CreatedPresales /></Suspense>
    </section>}
  </div>;
}

function AccountSection({ section, trades, sales, callsign, nowMs, holdings }: Props & { section: Section; sales: Sales }) {
  if (section === "positions" && holdings) return <HoldingsList holdings={holdings} />;
  if (trades?.hidden) return <ProfileListNote>Amounts hidden</ProfileListNote>;
  if (section === "calls") return <WalletCalls callsign={callsign} nowMs={nowMs} />;
  if (section === "cards" && trades?.pnl.status === "ready") return <WalletResults callsign={callsign} pnl={trades.pnl.value} period="all" cards />;
  return <ProfileSales callsign={callsign} query={sales} avatar={trades?.avatar} nowMs={nowMs} />;
}

export function HoldingsList({ holdings }: Readonly<{ holdings: ProfileHoldings }>) {
  return holdings.kind === "own" ? <OwnPositions portfolio={holdings.portfolio} pnl={holdings.pnl} callsign={holdings.callsign} />
    : <PublicPositions retry={holdings.retry} hidden={holdings.hidden} name={holdings.name} portfolio={holdings.portfolio} />;
}
