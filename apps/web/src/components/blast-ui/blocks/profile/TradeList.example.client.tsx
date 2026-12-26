"use client";

import { useState } from "react";
import { EmptyActivity } from "./ProfileBoard.tsx";
import { ListSwitch } from "../../DataList.tsx";
import { TradeList } from "./TradeList.tsx";
import { matchingTrades, TRADE_VIEWS, type SaleResult, type TradeRow, type TradeView } from "./trade-rows.ts";

/** The list with its search and switch, as the profile and a wallet's page use it. */
export function ExampleTrades({ rows, results = [], nowMs, pending = false }: Readonly<{
  rows: readonly TradeRow[]; results?: readonly (readonly [string, SaleResult])[]; nowMs: number; pending?: boolean;
}>) {
  const [view, setView] = useState<TradeView>("all");
  const [query, setQuery] = useState("");
  return <TradeList nowMs={nowMs} pending={pending} results={new Map(results)} rows={matchingTrades(rows, view, query)}
    search={{ placeholder: "Search trades", value: query, onChange: setQuery }}
    filter={<ListSwitch aria-label="Trades shown" items={TRADE_VIEWS} value={view} onValueChange={setView} />}
    empty={<EmptyActivity title={rows.length ? "No matching trades" : "No trades yet"} />} />;
}
