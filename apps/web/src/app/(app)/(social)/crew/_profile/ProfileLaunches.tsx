"use client";

import { useQueries } from "@tanstack/react-query";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { z } from "@blast/core/lib/zod.ts";
import type { walletLaunchesSchema } from "@blast/core/web/contracts/wallet-research.ts";
import { NO_VALUE, shortDollars, signPct } from "@blast/core/web/format.ts";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useCoinMarkets } from "#web/components/social/coin-home/use-coin-markets.ts";
import { fetchWalletLaunches } from "#web/components/social/profile/wallet-page-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { Withheld } from "./ProfileTrades.tsx";
import type { ProfileWallets } from "./use-profile-wallets.ts";

type Launch = z.infer<typeof walletLaunchesSchema>["launches"][number];

/** A coin on its own pool has graduated, whichever launch it came from. */
function graduated(market: HomeCoin | undefined) {
  return market !== undefined && market.lifecycle === "migrated" && (market.curve == null || market.curve.lifecycle === "migrated");
}

function capOf(market: HomeCoin | undefined) {
  const cap = Number(market?.mobile_market?.market_cap_usd ?? market?.fdv_usd ?? 0);
  return cap > 0 ? cap : null;
}

function LaunchRow({ launch, market, nowMs }: Readonly<{ launch: Launch; market: HomeCoin | undefined; nowMs: number }>) {
  const cap = capOf(market);
  const move = market?.change_24h_bps ?? null;
  const at = Number(launch.at_ms);
  return <CoinRow
    coin={{ type: launch.coin_type, symbol: launch.symbol, icon: market?.icon_url, verified: market?.verified_team === true }}
    href={coinPagePath(launch.coin_type)}
    note={move === null ? undefined : signPct(move / 100)}
    noteTone={move === null || move === 0 ? null : move > 0 ? "up" : "down"}
    sub={at > 0 ? <RowTime at={at} now={nowMs} /> : undefined}
    tag={graduated(market) ? { text: "Graduated", tone: "up" } : undefined}
    value={cap === null ? NO_VALUE : shortDollars(cap)}
  />;
}

/** One wallet can be both a coin's launcher and its presale's creator. The coin is one launch. */
function unique(launches: readonly Launch[]) {
  const coins = new Map<string, Launch>();
  for (const launch of launches) if (!coins.has(launch.coin_type)) coins.set(launch.coin_type, launch);
  return [...coins.values()].sort((a, b) => Number(b.at_ms) - Number(a.at_ms));
}

/** Every coin the chosen wallets launched, newest first, and what each is worth now. */
export function ProfileLaunches({ wallets, nowMs, withheld = false }: Readonly<{ wallets: ProfileWallets; nowMs: number; withheld?: boolean }>) {
  const { scope } = wallets;
  const reads = useQueries({ queries: scope.map(address => ({
    queryKey: queryKeys.wallets.read(address, "launches"),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchWalletLaunches(address, signal),
    staleTime: 60_000, retry: false,
  })) }, useAppQueryClient());
  const launches = unique(reads.flatMap(read => read.data?.launches ?? []));
  const { market } = useCoinMarkets(launches.map(launch => ({ coinType: launch.coin_type, symbol: launch.symbol })), true);
  const now = useNow(nowMs, 30_000);
  const { field, matches, clear } = useListSearch("profile:launches", "Launches");
  const pending = wallets.pending || reads.some(read => read.isPending);
  const failed = reads.find(read => read.isError);
  const shown = launches.filter(launch => matches(launch.symbol, launch.coin_type));
  return <DataList
    label="Launches"
    columns={["Coin", "Market cap · 24h"]}
    items={failed ? [] : shown}
    itemKey={launch => launch.coin_type}
    row={launch => <LaunchRow launch={launch} market={market(launch.coin_type)} nowMs={now} />}
    pending={pending}
    search={field(!pending)}
    empty={withheld ? <Withheld what="Launches" />
      : wallets.failed || failed ? <ActivityError title="Launches could not load" retry={() => wallets.failed ? wallets.retry() : failed && readAgain(failed)} />
      : launches.length ? <NoMatches what="launches" onClear={clear} />
      : <EmptyActivity title="No launches yet" />}
    end={reads.some(read => read.data?.more) ? <span>Latest 50 per wallet</span> : undefined}
    virtual={shown.length > 60}
  />;
}
