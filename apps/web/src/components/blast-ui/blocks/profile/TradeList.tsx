"use client";

import { useState, type ReactNode } from "react";
import { ago, NO_VALUE } from "@blast/core/web/format.ts";
import { venueName } from "@blast/core/lib/format.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import type { RoutedReceipt } from "@blast/core/web/contracts/routed-trades.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { DataList, DataRow, RowGain, type DataListProps } from "../../DataList.tsx";
import { useDevicePrefs } from "../../device-prefs.ts";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { TransactionLink } from "../../TransactionLink.tsx";
import { CoinResultSheet, SheetResult, type SheetFact } from "./CoinResultSheet.tsx";
import { coinCopy } from "./coin-copy.ts";
import { assetAmount, assetSymbol, coinAmount, fullDollars, quantity, quoteAmount, saleFigures, tradeFigures, type Fill, type SaleResult, type TradeRow } from "./trade-rows.ts";
import { utc } from "./wallet-research.ts";

const TONE = { Bought: "up", Sold: "down", Swapped: null, Routed: null } as const;
const COLUMNS = ["Coin", "Amount · PnL"] as const;

function since(at: number, nowMs: number) {
  const age = ago(at, nowMs);
  return age === "now" ? "now" : age + " ago";
}

type Line = (key: string, label: string, value: ReactNode) => SheetFact;
const line: Line = (key, label, value) => ({ key, label, value });

/** The dollars, only when the sheet's headline does not already say them: unknown, or shortened ("$1.25K"). */
function worthLines(usd: string | null): SheetFact[] {
  if (usd === null) return [line("usd", "Worth then", "No price at the time")];
  const full = fullDollars(usd);
  return full ? [line("usd", "Worth then", full)] : [];
}

function fillLines(fill: Fill): SheetFact[] {
  const buy = fill.kind === "trade_buy";
  // A gross amount is the trade's own, before fees. A wallet amount is what moved in the wallet.
  const gross = fill.settlement === "gross" ? " before fees" : "";
  return [
    line("coins", buy ? "Bought" : "Sold", coinAmount(fill, true) ?? NO_VALUE),
    line("quote", (buy ? "Paid" : "Received") + gross, quoteAmount(fill, true) ?? NO_VALUE),
    ...worthLines(fill.usd_value),
    line("venue", "Traded on", fill.venue ? venueName(fill.venue) : "Unknown"),
  ];
}

const ZERO = "0x" + "0".repeat(64);

function recipientLines(route: RoutedReceipt): SheetFact[] {
  const { recipient, payer } = route;
  if (recipient === null) return [line("to", "Delivered to", "Unknown: no matching credit was found")];
  if (recipient === payer) return [line("to", "Delivered to", "This wallet")];
  if (recipient === ZERO) return [line("to", "Delivered to", "0x0")];
  return [line("to", "Delivered to", <><CopyAddress value={recipient} copyLabel="Copy destination address" inline /> <IntentLink href={walletPagePath(recipient)}>Open</IntentLink></>)];
}

/** What the router proved. It sits beside the fill when both came from one transaction. */
function routeLines(route: RoutedReceipt): SheetFact[] {
  const rebate = route.net_gas_mist.startsWith("-");
  const gas = quantity(rebate ? route.net_gas_mist.slice(1) : route.net_gas_mist, 9, true);
  const extra = "evidence" in route && route.evidence === "extra_credit" ? route : null;
  const amount = (asset: RoutedReceipt["input"]) => coreCoin(asset.coin_type) ? assetAmount(asset, true)
    : <span title={asset.coin_type}>{assetAmount(asset, true)} · {assetSymbol(asset)}</span>;
  return [
    line("in", "Routed in", amount(route.input)),
    line("out", "Routed out", amount(route.output)),
    ...(extra ? [
      line("debit", "Paid before gas", amount({ ...extra.input, atoms: extra.paid_atoms })),
      line("credit", "Extra credit", amount(extra.extra_credit)),
      line("credited", "Credited to", <CopyAddress value={extra.extra_recipient} copyLabel="Copy credit recipient" inline />),
    ] : []),
    ...recipientLines(route),
    line("gas", rebate ? "Gas rebate" : "Gas", gas + " SUI"),
  ];
}

/** One trade in full, opened from its row: what it was worth, what it made, then its record. */
function TradeSheet({ row, result, nowMs, open, onClose, onClosed }: Readonly<{
  row: TradeRow; result?: SaleResult | null; nowMs: number; open: boolean; onClose: () => void; onClosed: () => void;
}>) {
  const { explorer } = useDevicePrefs();
  const url = explorerTransactionUrl(explorer, row.digest);
  const { value, under } = tradeFigures(row);
  const made = saleFigures(result);
  return <CoinResultSheet
    title={row.coin.symbol}
    mark={<CoinMark showInitial size={55} coin={{ key: row.coin.type, coinType: row.coin.type, symbol: row.coin.symbol, iconUrl: row.coin.icon }} />}
    label={row.side + " " + since(row.at, nowMs)}
    value={value ?? NO_VALUE}
    result={made ? <SheetResult amount={made.amount} pct={made.pct} tone={made.tone} /> : under ? <SheetResult amount={under} tone={null} /> : null}
    lines={[
      ...(row.fill ? fillLines(row.fill) : []),
      ...(row.route ? routeLines(row.route) : []),
      line("time", "Time", utc(row.at)),
      line("wallet", "Wallet", <CopyAddress value={row.wallet} copyLabel="Copy wallet address" inline fullValueTip />),
    ]}
    actions={<>
      {url ? <KitButtonLink block href={url} rel="noopener noreferrer" target="_blank" variant="line">Transaction</KitButtonLink> : null}
      <KitButtonLink block href={coinPagePath(row.coin.type)} variant="primary">Trade</KitButtonLink>
    </>}
    open={open}
    onClose={onClose}
    onClosed={onClosed}
  />;
}

function Row({ row, result, nowMs, url, onOpen }: Readonly<{ row: TradeRow; result?: SaleResult | null; nowMs: number; url: string | null; onOpen: () => void }>) {
  const { value, under } = tradeFigures(row);
  const made = saleFigures(result);
  return <DataRow
    action={url ? <TransactionLink href={url} label={`View the ${row.coin.symbol} transaction`} /> : null}
    copy={coinCopy(row.coin.type, row.coin.symbol)}
    mark={<CoinMark showInitial size={40} coin={{ key: row.coin.type, coinType: row.coin.type, symbol: row.coin.symbol, iconUrl: row.coin.icon }} />}
    name={row.coin.symbol}
    note={made ? <RowGain usd={made.amount} pct={made.pct} /> : under}
    noteTone={made?.tone}
    onOpen={onOpen}
    sub={<time dateTime={Number.isFinite(row.at) ? new Date(row.at).toISOString() : undefined} title={utc(row.at)}>{since(row.at, nowMs)}</time>}
    tag={{ text: row.side, tone: TONE[row.side] }}
    value={<span {...{ elementtiming: "wallet-trade" }}>{value ?? NO_VALUE}</span>}
  />;
}

/** Every trade, newest first. A row opens the whole record; its arrow opens the transaction. */
export function TradeList({ rows, wallets, results, nowMs, ...list }: Readonly<{
  rows: readonly TradeRow[];
  /** The wallets the page shows. An open trade goes with its wallet. */
  wallets?: readonly string[];
  /** What each sale made, by trade id. */
  results?: ReadonlyMap<string, SaleResult>;
  nowMs: number;
}> & Pick<DataListProps<TradeRow>, "search" | "filter" | "pending" | "empty" | "end">) {
  const { explorer } = useDevicePrefs();
  // The sheet keeps its trade through the closing motion; `open` drops first.
  const [opened, setOpened] = useState<Readonly<{ row: TradeRow; open: boolean }> | null>(null);
  if (opened && wallets && !wallets.includes(opened.row.wallet)) setOpened(null);
  return <>
    <DataList {...list} action columns={COLUMNS} items={rows} itemKey={row => row.id} label="Trades" virtual
      row={row => <Row nowMs={nowMs} onOpen={() => setOpened({ row, open: true })} result={results?.get(row.id)} row={row} url={explorerTransactionUrl(explorer, row.digest)} />} />
    {opened ? <TradeSheet nowMs={nowMs} onClose={() => setOpened({ ...opened, open: false })} onClosed={() => setOpened(null)}
      open={opened.open} result={results?.get(opened.row.id)} row={opened.row} /> : null}
  </>;
}
