"use client";

import { normalizeStructTag } from "@mysten/sui/utils";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useContext } from "react";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { exactAtoms, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { WalletTradeSummary } from "./WalletTradeSummary.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { fetchWalletTrades } from "#web/components/social/profile/wallet-trades.ts";
import { ChartMarketCapSupply } from "../chart/chart-market-cap.ts";
import { executionUsd } from "../chart/last-trade-usd.ts";
import { filledAt, tradeWorth } from "./ActivityView.tsx";
import { ActivityAmount, CompactTradeList, CompactTradeRow, TradeListSkeleton, useTradeVisibility } from "./CompactTradeList.tsx";
import { useFillFilter } from "./TradeInspection.tsx";
import { HistoryWallet } from "./WalletAddress.tsx";

type RecordRow = WalletTrades["trades"][number] & { position: string };
const side = (row: RecordRow) => row.kind === "trade_buy" ? "buy" as const : "sell" as const;
const value = (row: RecordRow) => executionUsd(row.usd_value ?? undefined, row.quote_type, exactAtoms(row.quote_atoms, row.quote_decimals));

/** A separate pinned snapshot. Its event IDs and venue coverage differ from the live pool tape. */
export function WalletHistoryRows({ address, coin }: Readonly<{ address: string; coin: string }>) {
  const type = normalizeStructTag(coin);
  const { explorer } = useDevicePrefs();
  const supply = useContext(ChartMarketCapSupply);
  const history = useInfiniteQuery({
    queryKey: ["coin-wallet-fills", type, address],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal, undefined, type),
    getNextPageParam: page => page.next,
    gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  }, useAppQueryClient());
  const seen = new Set<string>();
  const rows = history.data?.pages.flatMap(page => page.trades.flatMap(row => {
    if (seen.has(row.id)) return [];
    seen.add(row.id);
    return [{ ...row, position: row.id }];
  })) ?? [];
  const filter = useFillFilter((row: RecordRow) => ({
    address, gross: row.settlement === "gross", id: row.id, timestampMs: Number(row.timestamp_ms), side: side(row),
    usd: value(row), atoms: row.coin_atoms, decimals: row.decimals,
  }), true);
  const visibility = useTradeVisibility(rows, undefined, () => false, [false, () => {}], filter);
  if (history.isPending) return <TradeListSkeleton count={4} />;
  const first = history.data?.pages[0];
  const worth = tradeWorth(supply);
  return <>
    {first?.summary && <WalletTradeSummary address={address} coin={type}
      totals={first.summary} symbol={first.trades[0]?.symbol ?? type.split("::").at(-1)!} decimals={first.trades[0]?.decimals ?? null} />}
    {history.data && <CompactTradeList visibility={visibility} marketSide={side} worth={worth}>
      {(row, state) => {
        const usd = value(row), tokens = exactAtoms(row.coin_atoms, row.decimals);
        return <CompactTradeRow key={row.id} {...state} timestampMs={Number(row.timestamp_ms)}
          trader={<HistoryWallet address={address} gross={row.settlement === "gross"} />} profile={null} wallet={address}
          side={side(row)} digest={row.digest} explorer={explorer}
          figures={{ worth, gross: row.settlement === "gross", value: usd ? readableUsd(usd) : "—", at: usd && tokens ? filledAt(exactDecimal(usd)!, tokens, supply) : null }}
          tokens={<ActivityAmount amount={row.coin_atoms ? BigInt(row.coin_atoms) : undefined} decimals={row.decimals} symbol={row.symbol} />}
          quote={<ActivityAmount amount={row.quote_atoms ? BigInt(row.quote_atoms) : undefined} decimals={row.quote_decimals} symbol={row.quote_symbol ?? row.quote_type.split("::").at(-1)!} />} />;
      }}
    </CompactTradeList>}
    {history.isError && <p role="alert">Couldn’t load Blast history.</p>}
    <HistoryMore label="Loading trades" loading={history.isFetching} retry={history.isError ? "Try again" : undefined}
      load={history.hasNextPage ? () => void history.fetchNextPage() : history.isError ? () => void history.refetch() : undefined} />
  </>;
}
