import { CoinRow } from "./CoinRow.tsx";
import { DataList } from "./DataList.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const type = (symbol: string) => "0x" + "c".repeat(64) + "::coin::" + symbol;
const coins = [
  { symbol: "KITE", verified: true, sub: "Kite", value: "62%", note: "6h 12m left", tag: { text: "Open", tone: null } },
  { symbol: "SWARMNETWORK", verified: true, sub: "Swarm Network of Networks", value: "$1,212,480", note: "Ready to claim", noteTone: "claim", tag: { text: "Trading", tone: null } },
  { symbol: "X", sub: "X", value: "—" },
] as const;

const list = (inset: boolean) => <DataList columns={["Coin", "Value · Status"]} inset={inset} items={coins} itemKey={coin => coin.symbol} label="Presales"
  row={({ symbol, verified, ...row }: (typeof coins)[number] & { verified?: boolean }) => <CoinRow {...row} coin={{ type: type(symbol), symbol, verified }} href="/" />} />;

const examples: KitExample[] = [
  { id: "coin-row", title: "One coin, one row: mark, ticker, copy and figures", frame: "both", height: 440, render: () => list(false) },
  { id: "coin-row-inset", title: "A few rows inside a panel that names them", frame: "both", height: 260, render: () => list(true) },
];

export default examples;
