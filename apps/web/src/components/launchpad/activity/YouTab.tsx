"use client";

import { useEffect, useMemo } from "react";
import { shortAddress } from "@blast/core/lib/format.ts";
import { TabFigures } from "#web/components/blast-ui/blocks/coin/TabFigures.tsx";
import { CoinOrdersSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { setShellPref, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { Explained } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { useVestingsOf } from "#web/components/social/bonding/PoolVestingPanel.tsx";
import { useOwnWallets } from "#web/components/social/app-home/use-own-wallets.ts";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { useMarketFigures } from "../trade/orders/order-store.ts";
import { WalletTradeRows, WalletTradesEnd } from "./TraderPanel.tsx";
import { tradeWorth } from "./trade-worth.ts";
import { useInspection } from "./trade-view.ts";
import { TradeListSkeleton } from "./TradeRow.tsx";
import { averageWorth, fillFacts, holdingOf, sideUsd, useWalletInCoin, type WalletInCoin } from "./wallet-in-coin.ts";
import styles from "./YouTab.module.css";

/** The index has a trade of the viewer's own a few seconds after the wallet does. */
const INDEXED_MS = [2_000, 8_000];

/** The viewer in this coin: what they hold and made, their open orders with Cancel, their vestings, and their own trades. */
export function YouTab({ presaleId = null }: Readonly<{ /** The sale behind the coin. */ presaleId?: string | null }>) {
  const { signedIn, sessionPending } = useSocialViewer();
  const { amountsHidden } = useShellPrefs();
  const active = useActiveWallet(!amountsHidden);
  if (!signedIn && !sessionPending) return <EmptyState compact title="Sign in to see your position, orders and trades" action={<SignInLink />} />;
  if (amountsHidden) return <EmptyState compact title="Your amounts are hidden" action={<KitButton size="sm" onClick={() => setShellPref("amountsHidden", false)}>Show amounts</KitButton>} />;
  const address = active.wallet?.address;
  if (address) return <You key={address} address={address} presaleId={presaleId} />;
  if (active.wallet) return <EmptyState compact title="You have no wallet to trade with yet" />;
  if (active.isError) return <EmptyState compact role="alert" title="Your wallet couldn’t load" action={<KitButton size="sm" onClick={() => void active.refetch()}>Try again</KitButton>} />;
  return <TradeListSkeleton count={6} />;
}

function You({ address, presaleId }: Readonly<{ address: string; presaleId: string | null }>) {
  const view = useInspection();
  const coin = view?.coin ?? null, supply = view?.supply;
  const wallet = useWalletInCoin(address, coin), type = view?.type ?? coin;
  const linked = useOwnWallets(), own = useMemo(() => new Set(linked).add(address), [linked, address]);
  const vestings = useVestingsOf(own, type ?? "", presaleId), late = type !== null && vestings.pending;
  useOwnTrades(wallet.refresh);
  return <ChartMarketCapSupply value={supply}><div className={styles.you}>
    <Position coin={coin} type={type} supply={supply} wallet={wallet} />
    <CoinOrdersSlot />
    {vestings.list && <section aria-label="Your vestings"><h3 className={styles.heading}>Your vestings</h3>{vestings.list}</section>}
    {coin ? <Trades address={address} supply={supply} wallet={wallet} late={late} /> : <TradesOnPage address={address} supply={supply} />}
    <OneWallet address={address} />
  </div></ChartMarketCapSupply>;
}

/** After a trade of the viewer's own, reads again once the index can have it. */
function useOwnTrades(read: () => unknown) {
  const revision = useWalletBalanceRevision();
  useEffect(() => {
    if (!revision) return;
    const timers = INDEXED_MS.map(ms => setTimeout(read, ms));
    return () => timers.forEach(clearTimeout);
  }, [revision, read]);
}

/** `type`: the coin on the page; `coin`: the same where Blast has its whole history, and so what was paid and made. */
function Position({ coin, type, supply, wallet: { pending, page, trades } }: Readonly<{ coin: string | null; type: string | null; supply: MarketCapSupply | null | undefined; wallet: WalletInCoin }>) {
  const market = useMarketFigures(type), totals = trades?.totals;
  const bought = totals?.find(total => total.kind === "trade_buy"), sold = totals?.find(total => total.kind === "trade_sell");
  const { value, profit, tone } = holdingOf(page, type, trades, market && supply && { usd: String(market.cap), atoms: supply.atoms });
  const holds = { label: "You hold", value, pending, lead: true };
  if (!coin) return <TabFigures figures={[holds]} />;
  return <TabFigures figures={[
    holds,
    { label: "Profit", name: <Explained note="What you sold for and what you still hold, less what you paid.">Profit</Explained>, value: profit, tone, pending, lead: true },
    { label: `Average buy ${tradeWorth(supply)}`, value: averageWorth(bought, supply), pending },
    { label: "Bought", value: sideUsd(totals, bought), pending },
    { label: "Sold", value: sideUsd(totals, sold), pending },
  ]} />;
}

function Trades({ address, supply, wallet, late }: Readonly<{ address: string; /** What stands over them is not read yet, and would push them down. */ late: boolean; supply: MarketCapSupply | null | undefined; wallet: WalletInCoin }>) {
  const { explorer } = useDevicePrefs();
  const { trades } = wallet, fills = trades?.fills ?? [], count = trades?.totals?.reduce((sum, side) => sum + side.count, 0) ?? 0;
  return <section aria-label="Your trades" className={styles.trades}>
    <h3 className={styles.heading}>{trades && !fills.length ? "You haven’t traded this coin yet" : "Your trades"}{count > 0 && <span>{count.toLocaleString("en-US")}</span>}</h3>
    {wallet.pending || late ? <TradeListSkeleton count={4} /> : <WalletTradeRows label="Your trades" supply={supply} rows={fills.map(fill => fillFacts(fill, address, supply, explorer))} />}
    <WalletTradesEnd wallet={wallet} whose="Your" />
  </section>;
}

/** On a coin launched elsewhere Blast has only its latest trades: the viewer's own among them, and it says so. */
function TradesOnPage({ address, supply }: Readonly<{ address: string; supply: MarketCapSupply | null | undefined }>) {
  const view = useInspection(), watch = view?.watch;
  useEffect(() => { watch?.(address); return () => watch?.(null); }, [watch, address]);
  const rows = view?.watched?.address === address ? view.watched.rows : [];
  return <section aria-label="Your trades" className={styles.trades}>
    <h3 className={styles.heading}>Your trades</h3>
    <WalletTradeRows label="Your trades" supply={supply} rows={rows} partial={rows.length ? "loaded" : "none"} />
  </section>;
}

/** An account can have several wallets; these figures are the one it trades with. */
function OneWallet({ address }: Readonly<{ address: string }>) {
  return useOwnWallets().size > 1 ? <p className={styles.note}>For {shortAddress(address)}, the wallet you trade with. Your position card counts all your wallets.</p> : null;
}
