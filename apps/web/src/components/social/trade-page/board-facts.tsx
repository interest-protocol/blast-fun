import type { ReactNode } from "react";

import { atomsValue, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { deltaDir, formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import { orderPrices, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { capText } from "#web/components/launchpad/trade/orders/order-math.ts";
import { boughtAtoms } from "#web/lib/bought-part.ts";

import { worthDollars } from "../app-home/desktop/desktop-home-model.ts";
import {
  amountText, awayText, type BoardItem, dcaDone, dcaResult, dcaWaits, endOf, limitAway, nextText, priceText, stopOf,
} from "./board-model.ts";
import { Caution, Gain, type Telling } from "./board-rows.tsx";

export type Fact = Readonly<{ key: string; label: string; value: ReactNode; /** One of the few a phone has room for. */ first?: boolean }>;

const money = (usd: number | null, hidden: boolean) => hidden ? HIDDEN_AMOUNT : usd === null ? "Unpriced" : worthDollars(usd);
const Toned = ({ tone, children }: Readonly<{ tone: string | null | undefined; children: ReactNode }>) => <span data-tone={tone ?? "flat"}>{children}</span>;
const capped = (text: string | null) => text === null ? null : text.startsWith("$") ? `${text} cap` : text;

function dcaFacts(order: Order, { board, now, hidden }: Telling): readonly Fact[] {
  const { overview } = order.dca!;
  const units = board.orderUnits(order);
  const { quote } = units;
  const average = units.asset && quote ? orderPrices(order, units.asset.decimals, quote.decimals).average : null;
  const verb = order.buy ? "buy" : "sell";
  const result = dcaResult(order, units);
  const waits = dcaWaits(order, units);
  const got = quote && order.received > 0n ? atomsValue(String(order.received), quote.decimals) : null;
  return [
    { key: "done", label: order.buy ? "Buys done" : "Sells done", value: `${dcaDone(overview)} of ${overview.totalTrades}`, first: true },
    { key: "next", label: `Next ${verb}`, value: waits ? <Caution>Waits {waits}</Caution> : nextText(overview, now), first: true },
    ...(average ? [{ key: "average", label: `Average ${verb}`, value: capped(priceText(average, units)) }] : []),
    ...(result ? [{ key: "since", label: "Coin since then", value: <Toned tone={deltaDir(result.move * 100)}>{formatPercentChange(result.move * 100)}</Toned> }] : []),
    ...(order.buy && result && quote ? [{ key: "result", label: "Result so far", value: <Toned tone={hidden ? null : deltaDir(result.made)}>{hidden ? "" : result.made < 0 ? "−" : "+"}{amountText(result.made, quote, hidden)}</Toned>, first: true }] : []),
    ...(!order.buy && quote && got !== null ? [{ key: "result", label: "Sold for", value: amountText(got, quote, hidden), first: true }] : []),
    { key: "inside", label: "Still inside", value: money(board.worthOf(order.remaining, order.buy ? order.quote : order.asset), hidden) },
  ];
}

function limitFacts(order: Order, { board, now, hidden }: Telling): readonly Fact[] {
  const units = board.orderUnits(order);
  const { text, soon } = endOf(order.limit!.expiryTimestamp, now);
  const end = text ?? (soon ? "now" : "Never");
  const stop = priceText(stopOf(order), units);
  return [
    { key: "cap", label: units.cap ? "Market cap now" : "Price now", value: units.cap ? capText(units.cap) : priceText(units.price, units) ?? "No price" },
    { key: "away", label: "Distance", value: awayText(limitAway(order, units)), first: true },
    ...(stop ? [{ key: "stop", label: "Stop loss", value: capped(stop), first: true }] : []),
    // A phone has room for three: with a stop loss, an end that is far off waits for a wider screen.
    { key: "end", label: "Ends in", value: soon ? <Caution>{end}</Caution> : end, first: !stop || soon },
    { key: "inside", label: "Inside this order", value: money(board.worthOf(order.remaining, order.buy ? order.quote : order.asset), hidden), first: true },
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
  const on = (kind: "dca" | "limit") => board.lists[kind].filter((item) => item.coinType === coinType).length;
  const orders = [...count(on("dca"), "DCA", "DCAs"), ...count(on("limit"), "limit", "limits")].join(" · ");
  return [
    { key: "worth", label: "Worth now", value: position?.value || "Unpriced", first: true },
    ...(position?.cost ? [{ key: "paid", label: "Paid", value: position.cost, first: true }] : []),
    { key: "gain", label: "Gain", value: <Gain amount position={position} />, first: true },
    ...(entry && !hidden ? [{ key: "entry", label: "Your entry", value: `${capText(entry)} cap` }] : []),
    ...(orders ? [{ key: "orders", label: "Orders on it", value: orders }] : []),
  ];
}

export function factsOf({ kind, coinType, order }: BoardItem, telling: Telling): readonly Fact[] {
  if (kind === "coin" || !order) return coinFacts(coinType, telling);
  return kind === "dca" ? dcaFacts(order, telling) : limitFacts(order, telling);
}
