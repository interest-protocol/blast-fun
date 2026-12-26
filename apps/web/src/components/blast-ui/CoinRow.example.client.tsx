"use client";

import { CoinRow } from "./CoinRow.tsx";
import { DataList } from "./DataList.tsx";

const type = (symbol: string) => "0x" + "c".repeat(64) + "::coin::" + symbol;
const coins = [
  { symbol: "KITE", verified: true, sub: "Kite", value: "62%", note: "6h 12m left", tag: { text: "Open", tone: null } },
  { symbol: "SWARMNETWORK", verified: true, sub: "Swarm Network of Networks", value: "$1,212,480", note: "Ready to claim", noteTone: "claim", tag: { text: "Trading", tone: null } },
  { symbol: "X", sub: "X", value: "—" },
] as const;

/** Catalog only: three coins in the shared list. */
export function ExampleCoinRows({ inset = false }: Readonly<{ inset?: boolean }>) {
  return <DataList columns={["Coin", "Value · Status"]} inset={inset} items={coins} itemKey={coin => coin.symbol} label="Presales"
  row={({ symbol, verified, ...row }: (typeof coins)[number] & { verified?: boolean }) => <CoinRow {...row} coin={{ type: type(symbol), symbol, verified }} href="/" />} />;
}
