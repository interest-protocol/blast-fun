import type { ReactNode } from "react";

import { atomsValue } from "@blast/core/lib/format.ts";
import { deltaDir, formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import { orderPrices, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { capText } from "#web/components/launchpad/trade/orders/order-math.ts";
import { boughtAtoms } from "#web/lib/bought-part.ts";

import { holdingUsd } from "../app-home/desktop/desktop-home-model.ts";
import { dollarCoin } from "../coins/swap-model.ts";
import {
  amountText, type BoardItem, dcaDone, dcaFailed, dcaResult, dcaWaits, endOf, nextText, type OrderUnits, priceText, stopOf,
} from "./board-model.ts";
import { Away, Caution, DcaResult, Gain, type Telling } from "./board-rows.tsx";
import { moneyText } from "./trade-money.ts";

export type Fact = Readonly<{ key: string; label: string; value: ReactNode }>;

const Toned = ({ tone, children }: Readonly<{ tone: string | null | undefined; children: ReactNode }>) => <span data-tone={tone ?? "flat"}>{children}</span>;
const capped = (text: string | null) => text === null ? null : text.startsWith("$") ? `${text} cap` : text;

/** Bought with SUI, a market cap of then would need the SUI price of every trade: the average stays in SUI, or it would move with today's. */
function averageText(order: Order, units: OrderUnits): string | null {
  const { asset, quote } = units;
  if (!asset || !quote) return null;
  const { average } = orderPrices(order, asset.decimals, quote.decimals);
  return capped(priceText(average, dollarCoin(order.quote) ? units : { ...units, cap: null }));
}

function dcaFacts(order: Order, { board, now, hidden }: Telling): readonly Fact[] {
  const { overview } = order.dca!;
  const units = board.orderUnits(order);
  const { quote } = units;
  const average = averageText(order, units);
  const verb = order.buy ? "buy" : "sell";
  const result = dcaResult(order, units);
  const waits = dcaWaits(order, units);
  const got = quote && order.received > 0n ? atomsValue(String(order.received), quote.decimals) : null;
  return [
    { key: "done", label: order.buy ? "Buys done" : "Sells done", value: `${dcaDone(overview)} of ${overview.totalTrades}` },
    { key: "next", label: `Next ${verb}`, value: waits ? <Caution>Waits {waits}</Caution> : nextText(overview, now) },
    ...(dcaFailed(order) ? [{ key: "failed", label: `Last ${verb}`, value: <Caution>Failed</Caution> }] : []),
    ...(average ? [{ key: "average", label: `Average ${verb}`, value: average }] : []),
    ...(result ? [{ key: "since", label: "Coin since then", value: <Toned tone={deltaDir(result.move * 100)}>{formatPercentChange(result.move * 100)}</Toned> }] : []),
    ...(order.buy && (result || (units.old && average)) ? [{ key: "result", label: "Result so far", value: <DcaResult board={board} hidden={hidden} order={order} /> }] : []),
    ...(!order.buy && quote && got !== null ? [{ key: "result", label: "Sold for", value: amountText(got, quote, hidden) }] : []),
    { key: "inside", label: "Still inside", value: moneyText(board.worthOf(order.remaining, order.buy ? order.quote : order.asset), hidden) },
  ];
}

function limitFacts(order: Order, { board, now, hidden }: Telling): readonly Fact[] {
  const units = board.orderUnits(order);
  const { text, soon } = endOf(order.limit!.expiryTimestamp, now);
  const end = text ?? (soon ? "now" : "Never");
  const stop = priceText(stopOf(order), units);
  return [
    { key: "cap", label: `${units.cap ? "Market cap" : "Price"} ${units.old ? "before" : "now"}`, value: units.cap ? capText(units.cap) : priceText(units.price, units) ?? "No price" },
    { key: "away", label: "Distance", value: <Away order={order} units={units} /> },
    ...(stop ? [{ key: "stop", label: "Stop loss", value: capped(stop) }] : []),
    { key: "end", label: "Ends in", value: soon ? <Caution>{end}</Caution> : end },
    { key: "inside", label: "Inside this order", value: moneyText(board.worthOf(order.remaining, order.buy ? order.quote : order.asset), hidden) },
  ];
}

const count = (many: number, one: string, more: string) => many ? [`${many} ${many === 1 ? one : more}`] : [];

function coinFacts(coinType: string, { board, positions, hidden }: Telling): readonly Fact[] {
  const position = positions.get(coinType);
  const coin = board.holdingOf(coinType);
  const cap = board.capNow(coinType);
  const usd = board.usdOf(coinType);
  // What came in as a gift cost nothing and is no part of the price paid.
  const units = coin && atomsValue(boughtAtoms(coin).toString(), coin.decimals);
  const entry = coin?.basis_complete && units && usd && cap && Number(coin.basis_usd) > 0 ? Number(coin.basis_usd) / units / usd * cap : null;
  const on = (kind: "dca" | "limit") => board.items.filter((item) => item.kind === kind && item.coinType === coinType).length;
  const orders = [...count(on("dca"), "DCA", "DCAs"), ...count(on("limit"), "limit", "limits")].join(" · ");
  return [
    { key: "worth", label: "Worth now", value: moneyText(coin ? holdingUsd(coin) : null, hidden) },
    ...(position?.cost ? [{ key: "paid", label: "Paid", value: position.cost }] : []),
    { key: "gain", label: "Gain", value: <Gain amount position={position} /> },
    ...(entry && !hidden ? [{ key: "entry", label: "Your entry", value: `${capText(entry)} cap` }] : []),
    ...(orders ? [{ key: "orders", label: "Orders on it", value: orders }] : []),
  ];
}

export function factsOf(item: BoardItem, telling: Telling): readonly Fact[] {
  const { kind, coinType, order } = item;
  if (kind === "cash") return [{ key: "worth", label: "Worth now", value: moneyText(telling.board.valueOf(item), telling.hidden) }];
  if (!order) return coinFacts(coinType, telling);
  return kind === "dca" ? dcaFacts(order, telling) : limitFacts(order, telling);
}
