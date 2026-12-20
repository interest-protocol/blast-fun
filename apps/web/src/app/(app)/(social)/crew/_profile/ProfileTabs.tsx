"use client";

import { lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { WalletResults } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useQuery } from "@tanstack/react-query";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { OwnPositions, PublicPositions, type PositionPortfolio } from "./ProfilePositions.tsx";
import { ProfileSales, useProfileSales } from "./ProfileTrades.tsx";
import { WalletCalls } from "./WalletPublicActivity.tsx";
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
  loading?: boolean; preview?: boolean; publicTrading?: boolean; record?: ReactNode;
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
  if (choice === undefined && initial) choose(initial);
  if (choice && !selected && sales.isSuccess && sales.isFetchedAfterMount) choose("");
  return { addresses, selected, choose };
}

function useTradingWallet(props: Props, sales: Sales, section: Section) {
  const [rejected, reject] = useState(() => new Set<string>());
  const { addresses, selected, choose } = useWalletSelection(props, sales, section, rejected);
  const query = useQuery({
    ...walletPageQuery(selected), enabled: !!selected, staleTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
  }, useAppQueryClient());
  const checked = !!selected && query.isSuccess && query.isFetchedAfterMount;
  if (checked && query.data.callsign !== props.callsign) reject(new Set(rejected).add(selected));
  const address = checked && query.data.callsign === props.callsign ? selected : "";
  const content = useWalletContent({
    address, nowMs: props.nowMs, page: loadableOf(query, !!address), retry: () => void query.refetch(),
  }, section, true);
  return { addresses, selected, choose, address, content, query };
}

function useSalesForSection({ callsign, trades, loading, own, publicTrading }: Props, section: Section) {
  return useProfileSales(callsign, !!trades && !loading && !trades.hidden && (!own || !!publicTrading || section !== "positions"));
}

export function ProfileTabs(props: Props) {
  const activity = useActivity(props);
  const { section } = activity;
  const sales = useSalesForSection(props, section);
  const { addresses, selected, choose, address, content, query } = useTradingWallet(props, sales, section);
  const checking = !!selected && !address;
  const panel = address && section !== "calls" ? content.panel :
    <AccountSection {...props} section={section} sales={sales} hasWallet={!!addresses.length} />;
  const pending = query.isError
    ? <KitButton size="sm" onClick={() => void query.refetch()}>Retry wallet</KitButton>
    : <ProfileListNote>Checking wallet…</ProfileListNote>;
  return <>
    <div className={address ? research.record : styles.overview}>
      {addresses.length > 0 && <SelectField className={research.scope} aria-label="Profile or trading wallet" variant="toolbar"
        value={selected} onChange={event => choose(event.target.value)}>
        <option value="">Profile</option>
        {addresses.map(item => <option key={item} value={item}>{shortAddress(item)}</option>)}
      </SelectField>}
      {checking ? pending : address ? content.summary : props.record}
    </div>
    <ActivityTabs {...activity}>
      {props.loading && <ProfileListNote>Reading {section}…</ProfileListNote>}
      {!checking && !props.loading && <>
        {panel}
        {(address || section === "launches") && <ProfileExtras key={section} {...props} section={section} sales={sales} />}
      </>}
    </ActivityTabs>
  </>;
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
  return <Suspense fallback={<ProfileListNote>Reading presales…</ProfileListNote>}>
    <Presales {...props} />
  </Suspense>;
}

function AccountSection({ section, trades, sales, callsign, nowMs, hasWallet, holdings }: Props & { section: Section; sales: Sales; hasWallet: boolean }) {
  if (section === "positions" && holdings) return <HoldingsList holdings={holdings} />;
  if (section === "launches") {
    if (sales.isError) return <KitButton size="sm" onClick={() => void sales.refetch()}>Retry wallets</KitButton>;
    return <ProfileListNote>{hasWallet ? "Choose a trading wallet" : sales.isFetching ? "Checking wallets…" : "No public trading wallet"}</ProfileListNote>;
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
