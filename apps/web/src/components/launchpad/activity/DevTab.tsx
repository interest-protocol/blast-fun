"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { PadHolder } from "@blast/core/modules/launchpad-contract/pad-people.ts";
import type { PadDevCoin } from "@blast/core/modules/launchpad-contract/pad-dev.ts";
import type { DevCoin } from "#web/components/blast-ui/blocks/coin/dev-coins.ts";
import { DevCoins, DevCoinsSkeleton } from "#web/components/blast-ui/blocks/coin/DevCoins.tsx";
import { dollars, spanText, supplyText } from "#web/components/blast-ui/blocks/coin/people.ts";
import { PersonCell } from "#web/components/blast-ui/blocks/coin/PersonCell.tsx";
import { TabFigures, type TabFigure } from "#web/components/blast-ui/blocks/coin/TabFigures.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { Explained } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { readHolder, UNKNOWN_PERSON } from "#web/components/social/bonding/coin-people.ts";
import { useVestingsOf } from "#web/components/social/bonding/PoolVestingPanel.tsx";
import { usePeople } from "#web/components/social/bonding/use-coin-people.ts";
import { useCommitMinute } from "#web/components/social/commit/commit-clock.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { holdingOf, sideUsd, useLiveCap, useWalletInCoin } from "./wallet-in-coin.ts";
import { readDevCoins } from "./dev-coins-read.ts";
import { useSure } from "./name-age.ts";
import styles from "./DevTab.module.css";

/** A server that does not have the answer (null) is not asked for it over and over. */
const LIVE = { staleTime: 15_000, retry: false, refetchInterval: (query: Parameters<typeof pollInterval>[1] & Readonly<{ state: { data?: unknown } }>) => query.state.data !== null && pollInterval(60_000, query) } as const;

/** `old`: what the dev still has of it was read too long ago to say. */
const devCoin = (old: boolean) => (coin: PadDevCoin): DevCoin => ({
  coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url, launchedMs: coin.launched_ms, graduated: coin.status === "graduated",
  capUsd: coin.market_cap_usd, highUsd: coin.ath_market_cap_usd, bag: old ? null : coin.dev?.status ?? null,
  soldBps: coin.dev?.sold_bps ? Number(coin.dev.sold_bps) : null, lastSellMs: coin.dev?.last_sell_ms ?? null,
});

type DevOf = Readonly<{
  /** The coin's dev, or whoever launched it while nobody else is known. */
  dev: string;
  coinType: string;
  /** The launch or sale behind the coin; null for one launched elsewhere. */
  launchId: string | null;
  /** The sale behind it, where that is what `launchId` names. */
  presaleId?: string | null;
  /** Another wallet launched the coin for them. */
  launchedByOther?: boolean;
}>;

/** Who made the coin: what they hold, have locked and sold of it, the vestings they are in, what else they made, and whether they stayed in each. */
export function DevTab({ dev, coinType, launchId, presaleId = null, launchedByOther = false }: DevOf) {
  const now = useCommitMinute();
  const made = useQuery({ ...LIVE, queryKey: [...queryKeys.home.all, "dev-coins", dev], queryFn: ({ signal }) => readDevCoins(dev, signal) }, useAppQueryClient());
  const oldCoins = !useSure([made.dataUpdatedAt])(made.dataUpdatedAt), hidden = useOwnAmounts().hides(dev), { figures: holding, lastMs } = useHolding(dev, launchId, hidden);
  const wallets = useMemo(() => new Set([dev]), [dev]), vestings = useVestingsOf(wallets, coinType, presaleId);
  const locked = { label: "Dev locked", name: <Explained note="Coins of theirs still locked in a vesting. What they hold leaves these out.">Dev locked</Explained>, value: vestings.locked, pending: vestings.pending };
  const coins = made.data?.coins, sales = coins?.map(coin => coin.dev?.last_sell_ms ?? null) ?? [];
  const here = coins?.find(coin => coin.coin_type === coinType || coin.launch_id === launchId);
  // They may have sold any of the others from its launch on; where that is not known, nobody is named beside it.
  const maker = { dev, firstMs: coins && Math.min(...coins.filter(coin => coin !== here).map(coin => coin.launched_ms ?? 0)), waiting: made.isPending };
  const rest = [locked, ...totals(made.data, made.isPending)];
  return <div className={styles.dev}>
    <div className={styles.maker}>
      {holding ? <Maker {...maker} doneMs={[lastMs, ...sales]} /> : <MakerByTrades {...maker} coinType={coinType} sales={sales} />}
      {here && <span className={styles.made}>{launchedText(here, launchedByOther, now)}</span>}
    </div>
    {holding ? <TabFigures figures={[...holding, ...rest]} /> : <HoldingByTrades dev={dev} coinType={coinType} rest={rest} />}
    {vestings.list && <section className={styles.others}><h3 className={styles.heading}>Vestings by or for this dev</h3>{vestings.list}</section>}
    {made.data !== null && <section className={styles.others}><OtherCoins coins={coins} old={oldCoins} here={here} hidden={hidden} now={now} waiting={vestings.pending} retry={made.isError ? () => void made.refetch() : null} /></section>}
  </div>;
}

/** What else they made. `waiting`: something over the list is still being read, and would push it down. */
function OtherCoins({ coins, old, here, hidden, now, waiting, retry }: Readonly<{
  coins: readonly PadDevCoin[] | undefined; old: boolean; here: PadDevCoin | undefined; hidden: boolean; now: number; waiting: boolean; retry: (() => void) | null;
}>) {
  if (!coins && retry) return <EmptyState compact role="alert" title="This dev’s coins couldn’t load" action={<KitButton size="sm" onClick={retry}>Try again</KitButton>} />;
  const others = coins?.filter(coin => coin !== here).map(devCoin(old));
  if (others?.length === 0) return <EmptyState compact title={here ? "This is their only coin on Blast" : "No other coins on Blast"} />;
  return <>
    <h3 className={styles.heading}>Other coins by this dev</h3>
    {others && !waiting ? <DevCoins rows={hidden ? others.map(coin => ({ ...coin, soldBps: null })) : others} now={now} /> : <DevCoinsSkeleton />}
  </>;
}

const launchedText = ({ launched_ms: at }: PadDevCoin, byOther: boolean, now: number) =>
  at !== null && now ? `${byOther ? "This coin launched" : "Made this coin"} ${spanText(now - at)} ago` : null;

/** What the dev has and sold of the coin on the page, until six minutes after the last answer; null from a server without the read. A coin launched elsewhere has no such count. */
function useHolding(dev: string, launchId: string | null, hidden: boolean): Readonly<{ figures: readonly TabFigure[] | null; /** Their last trade that these count. */ lastMs: number | null }> {
  const { data, dataUpdatedAt, isPending: pending } = useQuery({
    ...LIVE, queryKey: [...queryKeys.home.all, "dev-holding", launchId, dev], queryFn: ({ signal }) => readHolder(launchId!, dev, signal), enabled: launchId !== null && !hidden,
  }, useAppQueryClient());
  const sure = useSure([dataUpdatedAt])(dataUpdatedAt);
  if (launchId === null) return { figures: [], lastMs: null };
  if (hidden) return { figures: [{ label: "Dev holds", value: HIDDEN_AMOUNT }, { label: "Dev sold", value: HIDDEN_AMOUNT }], lastMs: null };
  if (data === null) return { figures: null, lastMs: null };
  return { lastMs: data?.wallet?.last_action_ms ?? null, figures: [
    { label: "Dev holds", value: data && sure ? shareOf(data.wallet) : null, pending },
    { label: "Dev sold", value: data && sure ? soldOf(data.wallet) : null, pending },
  ] };
}

/** The same from the wallet's own page and trades, in dollars, which every server has. What they answered without saying is left out. */
function HoldingByTrades({ dev, coinType, rest }: Readonly<{ dev: string; coinType: string; rest: readonly TabFigure[] }>) {
  const { pending, page, trades, old } = useWalletInCoin(dev, coinType);
  const holds = holdingOf(page, coinType, undefined, useLiveCap(coinType)).value, sold = sideUsd(trades?.totals, trades?.totals?.find(({ kind }) => kind === "trade_sell"));
  return <TabFigures figures={[
    ...(page && holds === null ? [] : [{ label: "Dev holds", value: holds, pending }]),
    ...(trades && !old && sold === null ? [] : [{ label: "Dev sold", value: sold, pending }]),
    ...rest,
  ]} />;
}

/** `made`: null from a server that cannot say, which gets no line. */
function totals(made: Awaited<ReturnType<typeof readDevCoins>> | undefined, pending: boolean): readonly TabFigure[] {
  if (made === null) return [];
  const count = (coins: readonly PadDevCoin[]) => coins.length.toLocaleString("en-US") + (made?.more ? "+" : "");
  return [
    { label: "Coins made", name: <Explained note="Every coin this dev launched on Blast.">Coins made</Explained>, value: made ? count(made.coins) : null, pending },
    ...(made?.coins.length === 0 ? [] : [{ label: "Graduated", value: made ? `${count(made.coins.filter(({ status }) => status === "graduated"))} of ${count(made.coins)}` : null, pending }]),
  ];
}

/** `0.04%`. A wallet that never had any holds none. */
function shareOf(holder: PadHolder | null): string | null {
  if (!holder || holder.balance === "0") return "0%";
  return supplyText({ shareBps: holder.share_bps === null ? null : Number(holder.share_bps) });
}

/** What they sold in all, only where every trade of theirs is known. A wallet that never had any sold none. */
const soldOf = (holder: PadHolder | null): string | null => !holder ? "$0" : holder.history_known ? dollars(holder.sold_usd) : null;

type MakerOf = Readonly<{ dev: string; /** When the first of their other coins launched. */ firstMs: number | undefined; /** What else they made is not read yet. */ waiting: boolean }>;

/**
 * The dev as every tab names them. What they sold since the launch stands beside it, here and in their other coins, so
 * the wallet must have been theirs from the first of it to the last. `doneMs`: when each was.
 */
function Maker({ dev, firstMs, waiting, doneMs }: MakerOf & Readonly<{ doneMs: readonly (number | null)[] }>) {
  const actionMs = Math.max(0, ...doneMs.map(Number)) || null;
  const asked = useMemo(() => [{ ...UNKNOWN_PERSON, key: dev, wallet: dev, rank: null, profile: null, namedFrom: "launch" as const, tags: ["deployer" as const], actionMs, firstMs }], [dev, actionMs, firstMs]);
  const seen = useMemo(() => new Set(waiting ? [] : [dev]), [dev, waiting]), { profile, name, tags } = usePeople(asked, seen)[0]!;
  return <PersonCell wallet={dev} profile={profile} name={name} tags={tags} />;
}

/** The same beside what `HoldingByTrades` tells. */
function MakerByTrades({ coinType, sales, ...maker }: MakerOf & Readonly<{ coinType: string; sales: readonly (number | null)[] }>) {
  const newest = useWalletInCoin(maker.dev, coinType).trades?.fills[0];
  return <Maker {...maker} doneMs={[newest ? Number(newest.timestamp_ms) : null, ...sales]} />;
}
