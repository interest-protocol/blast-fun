"use client";

import { useEffect } from "react";
import { shortAddress } from "@blast/core/lib/format.ts";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { TabFigures } from "#web/components/blast-ui/blocks/coin/TabFigures.tsx";
import { CoinOrdersSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { setShellPref, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { Explained } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { useOwnWallets } from "#web/components/social/app-home/use-own-wallets.ts";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { useMarketFigures } from "../trade/orders/order-store.ts";
import { WalletTradeRows } from "./TraderPanel.tsx";
import { tradeWorth } from "./trade-worth.ts";
import { useInspection } from "./trade-view.ts";
import { TradeListSkeleton } from "./TradeRow.tsx";
import { averageWorth, fillFacts, holdingOf, sideUsd, useWalletFills, useWalletPage } from "./wallet-in-coin.ts";
import styles from "./YouTab.module.css";

/** The index has a trade of the viewer's own a few seconds after the wallet does. */
const INDEXED_MS = [2_000, 8_000];

/** The viewer in this coin: what they hold and made, their open orders with Cancel, and their own trades. */
export function YouTab() {
  const { signedIn, sessionPending } = useSocialViewer();
  const { amountsHidden } = useShellPrefs();
  const active = useActiveWallet(!amountsHidden);
  if (!signedIn && !sessionPending) return <EmptyState compact title="Sign in to see your position, orders and trades" action={<SignInLink />} />;
  if (amountsHidden) return <EmptyState compact title="Your amounts are hidden" action={<KitButton size="sm" onClick={() => setShellPref("amountsHidden", false)}>Show amounts</KitButton>} />;
  const address = active.wallet?.address;
  if (address) return <You key={address} address={address} />;
  if (active.wallet) return <EmptyState compact title="You have no wallet to trade with yet" />;
  if (active.isError) return <EmptyState compact role="alert" title="Your wallet couldn’t load" action={<KitButton size="sm" onClick={() => void active.refetch()}>Try again</KitButton>} />;
  return <TradeListSkeleton count={6} />;
}

function You({ address }: Readonly<{ address: string }>) {
  const view = useInspection();
  const coin = view?.coin ?? null, supply = view?.supply;
  const wallet = useWalletPage(address), history = useWalletFills(address, coin);
  useOwnTrades([wallet.refetch, history.read.refetch]);
  return <ChartMarketCapSupply value={supply}><div className={styles.you}>
    <Position coin={coin} supply={supply} wallet={wallet} history={history} />
    <CoinOrdersSlot />
    <Trades address={address} supply={supply} {...history} />
    <OneWallet address={address} />
  </div></ChartMarketCapSupply>;
}

/** After a trade of the viewer's own, reads again once the index can have it. */
function useOwnTrades(reads: readonly (() => unknown)[]) {
  const revision = useWalletBalanceRevision();
  const [page, fills] = reads;
  useEffect(() => {
    if (!revision) return;
    const timers = INDEXED_MS.map(ms => setTimeout(() => { page?.(); fills?.(); }, ms));
    return () => timers.forEach(clearTimeout);
  }, [revision, page, fills]);
}

function Position({ coin, supply, wallet, history: { read, totals } }: Readonly<{
  coin: string | null; supply: MarketCapSupply | null | undefined; wallet: ReturnType<typeof useWalletPage>; history: ReturnType<typeof useWalletFills>;
}>) {
  const market = useMarketFigures(coin);
  const bought = totals?.find(total => total.kind === "trade_buy"), sold = totals?.find(total => total.kind === "trade_sell");
  const { value, profit, tone } = holdingOf(wallet.page, coin, bought?.usd_value, market && supply && { usd: String(market.cap), atoms: supply.atoms });
  const reading = coin !== null && read.isPending;
  return <TabFigures figures={[
    { label: "You hold", value, pending: wallet.pending, lead: true },
    { label: "Profit", name: <Explained note="What you sold for and what you still hold, less what you paid.">Profit</Explained>, value: profit, tone, pending: wallet.pending, lead: true },
    { label: `Average buy ${tradeWorth(supply)}`, value: averageWorth(bought, supply), pending: reading },
    { label: "Bought", value: sideUsd(totals, bought), pending: reading },
    { label: "Sold", value: sideUsd(totals, sold), pending: reading },
  ]} />;
}

function Trades({ address, supply, read, fills, totals }: Readonly<{ address: string; supply: MarketCapSupply | null | undefined }> & ReturnType<typeof useWalletFills>) {
  const { explorer } = useDevicePrefs();
  const count = totals?.reduce((sum, side) => sum + side.count, 0) ?? 0;
  const none = read.isSuccess && !fills.length;
  return <section aria-label="Your trades" className={styles.trades}>
    <h3 className={styles.heading}>{none ? "You haven’t traded this coin yet" : "Your trades"}{count > 0 && <span>{count.toLocaleString("en-US")}</span>}</h3>
    {read.isPending ? <TradeListSkeleton count={4} /> : <WalletTradeRows label="Your trades" supply={supply} rows={fills.map(fill => fillFacts(fill, address, supply, explorer))} />}
    {read.isError && <p className={styles.note} role="alert">Your trades couldn’t load.</p>}
    <HistoryMore label="Loading trades" loading={!read.isPending && read.isFetchingNextPage} retry={read.isError ? "Try again" : undefined}
      load={read.isError ? () => void (read.data ? read.fetchNextPage() : read.refetch()) : read.hasNextPage ? () => void read.fetchNextPage() : undefined} />
  </section>;
}

/** An account can have several wallets; these figures are the one it trades with. */
function OneWallet({ address }: Readonly<{ address: string }>) {
  return useOwnWallets().size > 1 ? <p className={styles.note}>For {shortAddress(address)}, the wallet you trade with. Your position card counts all your wallets.</p> : null;
}
