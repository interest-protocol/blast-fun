import type { KitExample } from "../../kit/catalog/example.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { SheetNote, SheetResult } from "./CoinResultSheet.tsx";
import { ExampleCoinResultSheet } from "./CoinResultSheet.example.client.tsx";

const mark = <Tile decorative size="xl" symbol="KITE" toneKey="kite" />;
const actions = <><KitButton block variant="line">Transaction</KitButton><KitButton block variant="primary">Trade</KitButton></>;

const examples: KitExample[] = [
  { id: "coin-sheet-result", title: "A sale, its result and its record", frame: "both", height: 560, render: () => <ExampleCoinResultSheet actions={actions} label="Sold 18m ago" mark={mark} title="KITE" value="$1,240.10"
    result={<SheetResult amount="+$310.20" pct="+33.4%" tone="up" />}
    lines={[{ key: "coins", label: "Sold", value: "1,204,118.55 KITE" }, { key: "quote", label: "Received", value: "301.22 SUI" }, { key: "time", label: "Time", value: "2026-12-22 14:02 UTC" }]} /> },
  { id: "coin-sheet-note", title: "No result, and why", frame: "both", height: 480, render: () => <ExampleCoinResultSheet actions={actions} label="Value" mark={mark} title="KITE" value="$52.80"
    result={<SheetNote>No price or cost for this coin yet.</SheetNote>}
    facts={[{ key: "amount", label: "Amount", value: "20 KITE" }, { key: "cost", label: "Cost", value: "—" }]} /> },
];

export default examples;
