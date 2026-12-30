"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { PadHolder } from "@blast/core/modules/launchpad-contract/pad-people.ts";
import { padDevCoinsSchema, type PadDevCoin } from "@blast/core/modules/launchpad-contract/pad-dev.ts";
import { DevCoins, DevCoinsSkeleton, type DevCoin } from "#web/components/blast-ui/blocks/coin/DevCoins.tsx";
import { dollars, spanText, supplyText, type PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { PersonCell } from "#web/components/blast-ui/blocks/coin/PersonCell.tsx";
import { TabFigures, type TabFigure } from "#web/components/blast-ui/blocks/coin/TabFigures.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { Explained } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { readHolder, UNKNOWN_PERSON } from "#web/components/social/bonding/coin-people.ts";
import { usePeople } from "#web/components/social/bonding/use-coin-people.ts";
import { useCommitMinute } from "#web/components/social/commit/commit-clock.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { MARKET_ROUTE_PREFIX } from "../blast-infra-browser.ts";
import styles from "./DevTab.module.css";

/** The most coins one answer holds. A dev with more has a `+` on their totals. */
const MOST = 100;
const LIVE = { staleTime: 15_000, retry: false, refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(60_000, query) } as const;

/** Every coin this wallet launched on Blast, newest first. Coins of other launchpads are not shown on Blast yet. */
export async function readDevCoins(dev: string, signal: AbortSignal, request: typeof fetch = gatedFetch) {
  const response = await request(`${MARKET_ROUTE_PREFIX}/pads/coins?pad=blast&creator=${dev}&limit=${MOST}`, {
    credentials: "same-origin", headers: { accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!response.ok) throw new Error("Could not load");
  const { coins, next_offset } = padDevCoinsSchema.parse(await response.json());
  return { coins: coins.filter(({ pad }) => pad === "blast"), more: next_offset !== null };
}

const devCoin = (coin: PadDevCoin): DevCoin => ({
  coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url, launchedMs: coin.launched_ms, graduated: coin.status === "graduated",
  capUsd: coin.market_cap_usd, highUsd: coin.ath_market_cap_usd, bag: coin.dev?.status ?? null,
  soldBps: coin.dev?.sold_bps ? Number(coin.dev.sold_bps) : null, lastSellMs: coin.dev?.last_sell_ms ?? null,
});

type DevOf = Readonly<{
  /** The coin's dev, or whoever launched it while nobody else is known. */
  dev: string;
  coinType: string;
  /** The launch or sale behind the coin; null for one launched elsewhere. */
  launchId: string | null;
  /** Another wallet launched the coin for them. */
  launchedByOther?: boolean;
}>;

/** Who made the coin: what they hold and sold of it, what else they made, and whether they stayed in each. */
export function DevTab({ dev, coinType, launchId, launchedByOther = false }: DevOf) {
  const now = useCommitMinute(), maker = useMaker(dev);
  const made = useQuery({ ...LIVE, queryKey: [...queryKeys.home.all, "dev-coins", dev], queryFn: ({ signal }) => readDevCoins(dev, signal) }, useAppQueryClient());
  const holding = useHolding(dev, launchId, maker.own === true);
  const coins = made.data?.coins;
  const here = coins?.find(coin => coin.coin_type === coinType || coin.launch_id === launchId);
  return <div className={styles.dev}>
    <div className={styles.maker}>
      <PersonCell wallet={dev} profile={maker.profile} name={maker.name} tags={maker.tags} />
      {here && <span className={styles.made}>{launchedText(here, launchedByOther, now)}</span>}
    </div>
    <TabFigures figures={[...holding, ...totals(made.data, made.isPending)]} />
    <section className={styles.others}>
      {coins && coins.length <= (here ? 1 : 0) ? <EmptyState compact title={here ? "This is their only coin on Blast" : "No other coins on Blast"} />
        : made.isError && !coins ? <EmptyState compact role="alert" title="This dev’s coins couldn’t load" action={<KitButton size="sm" onClick={() => void made.refetch()}>Try again</KitButton>} />
        : <><h3 className={styles.heading}>Other coins by this dev</h3>{coins ? <DevCoins rows={coins.filter(coin => coin !== here).map(devCoin)} now={now} /> : <DevCoinsSkeleton />}</>}
    </section>
  </div>;
}

const launchedText = ({ launched_ms: at }: PadDevCoin, byOther: boolean, now: number) =>
  at !== null && now ? `${byOther ? "This coin launched" : "Made this coin"} ${spanText(now - at)} ago` : null;

/** What the dev has and sold of the coin on the page. A coin launched elsewhere has no such count. */
function useHolding(dev: string, launchId: string | null, own: boolean): readonly TabFigure[] {
  const hidden = useShellPrefs().amountsHidden && own;
  const { data, isPending: pending } = useQuery({
    ...LIVE, queryKey: [...queryKeys.home.all, "dev-holding", launchId, dev], queryFn: ({ signal }) => readHolder(launchId!, dev, signal), enabled: launchId !== null && !hidden,
  }, useAppQueryClient());
  if (launchId === null) return [];
  if (hidden) return [{ label: "Dev holds", value: HIDDEN_AMOUNT }, { label: "Dev sold", value: HIDDEN_AMOUNT }];
  return [
    { label: "Dev holds", value: data ? shareOf(data.wallet) : null, pending },
    { label: "Dev sold", value: data ? dollars(data.wallet ? data.wallet.sold_usd : "0") : null, pending },
  ];
}

function totals(made: Awaited<ReturnType<typeof readDevCoins>> | undefined, pending: boolean): readonly TabFigure[] {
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

/** The dev as every tab names them. */
function useMaker(dev: string): PersonRow {
  const asked = useMemo(() => [{ ...UNKNOWN_PERSON, key: dev, wallet: dev, rank: null, profile: null, tags: ["deployer" as const] }], [dev]);
  const seen = useMemo(() => new Set([dev]), [dev]);
  return usePeople(asked, seen)[0]!;
}
