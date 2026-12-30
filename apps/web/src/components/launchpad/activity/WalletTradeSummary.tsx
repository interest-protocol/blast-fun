import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { exactAtoms, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { ChartMarketCapSupply } from "../chart/chart-market-cap.ts";
import { filledAt, tradeWorth } from "./trade-worth.ts";
import { ActivityAmount } from "./CompactTradeList.tsx";
import styles from "./inspection.module.css";

type Totals = NonNullable<WalletTrades["summary"]>;

function SideTotal({ total, buy, symbol, hidden }: Readonly<{ total?: Totals[number]; buy: boolean; symbol: string; hidden: boolean }>) {
  const count = total?.count ?? 0;
  const noun = buy ? "buy" : "sell";
  return <div>
    <dt>{count} {noun}{count === 1 ? "" : "s"}{total?.gross && " · Gross"}</dt>
    <dd>{hidden ? HIDDEN_AMOUNT : !total ? "$0" : total.usd_value ? readableUsd(total.usd_value) : "—"}</dd>
    {!hidden && total && <FillDetails total={total} buy={buy} symbol={symbol} />}
  </div>;
}

function FillDetails({ total, buy, symbol }: Readonly<{ total: Totals[number]; buy: boolean; symbol: string }>) {
  const supply = useContext(ChartMarketCapSupply);
  const usd = exactDecimal(total.usd_value);
  const units = exactAtoms(total.coin_atoms, total.decimals);
  const average = usd && units?.n ? filledAt(usd, units, supply) : null;
  return <>
    <dd><ActivityAmount compact amount={total.coin_atoms ? BigInt(total.coin_atoms) : undefined} decimals={total.decimals} symbol={symbol} /></dd>
    {total.quote_type && total.quote_atoms && <dd>{buy ? "Paid" : "Received"} <ActivityAmount compact amount={BigInt(total.quote_atoms)}
      decimals={total.quote_decimals} symbol={total.quote_symbol ?? total.quote_type.split("::").at(-1)!} /></dd>}
    <dd>Avg {tradeWorth(supply)} {average ?? "—"}</dd>
  </>;
}

function signed(value: string) {
  if (value.startsWith("-")) return "−" + readableUsd(value.slice(1));
  return (value === "0.00" ? "" : "+") + readableUsd(value);
}

function position(page: WalletPageAnswer | undefined, coin: string) {
  const holding = page?.coins?.find(item => item.coin_type === coin);
  const balance = page?.coins ? holding?.balance ?? "0" : null;
  const asset = page?.pnl.assets.find(item => item.coin_type === coin);
  const pnl = page?.pnl.wallet_sync.status === "ready" &&
    asset && asset.tracked_balance === balance ? asset.total_usd : null;
  const direction = !pnl || pnl === "0.00" ? undefined : pnl.startsWith("-") ? "down" : "up";
  return { holding, balance, direction, profit: pnl ? signed(pnl) : "—" };
}

/** Positions include transfers and full exits. Never infer a balance or profit from the trade rows. */
export function WalletTradeSummary({ address, coin, totals, symbol, decimals }: Readonly<{
  address: string; coin: string; totals: Totals; symbol: string; decimals: number | null;
}>) {
  const hidden = useHidesOwn()(address);
  const wallet = useQuery({ ...walletPageQuery(address), enabled: !hidden }, useAppQueryClient());
  const page = hidden || wallet.isError ? undefined : wallet.data;
  const { holding, balance, direction, profit } = position(page, coin);
  return <dl className={styles.walletTotals} aria-label="Wallet totals for this coin">
    <SideTotal buy total={totals.find(side => side.kind === "trade_buy")} symbol={symbol} hidden={hidden} />
    <SideTotal buy={false} total={totals.find(side => side.kind === "trade_sell")} symbol={symbol} hidden={hidden} />
    <div><dt>Holding</dt>
      <dd>{hidden ? HIDDEN_AMOUNT : <ActivityAmount compact amount={balance === null ? undefined : BigInt(balance)} decimals={balance === "0" ? 0 : holding?.decimals ?? decimals} symbol={holding?.symbol ?? symbol} />}</dd>
      {holding?.value_usd && <dd>{readableUsd(holding.value_usd)}</dd>}
    </div>
    <div><dt>Total P&amp;L</dt><dd data-direction={direction}>{hidden ? HIDDEN_AMOUNT : profit}</dd></div>
  </dl>;
}
