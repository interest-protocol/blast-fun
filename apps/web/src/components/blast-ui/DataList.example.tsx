import { ExampleDays, ExampleList, type ExampleRow } from "./DataList.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const rows: readonly ExampleRow[] = [
  { id: "a1", name: "KITE", verified: true, tag: { text: "Bought", tone: "up" }, minutesAgo: 2, value: "$52.80", note: "12.5 SUI" },
  { id: "b2", name: "SWARMNETWORK", verified: true, tag: { text: "Sold", tone: "down" }, minutesAgo: 18, value: "$1,212,480.55", gain: { usd: "+$1.12M", pct: "+1,245%" }, noteTone: "up" },
  { id: "c3", name: "TIDE", tag: { text: "Sold", tone: "down" }, minutesAgo: 180, value: "$18.20", gain: { usd: "−$4.10", pct: "−18.4%" }, noteTone: "down" },
  { id: "d4", name: "NOVA", tag: { text: "Claimed", tone: "claim" }, minutesAgo: 1_440, value: "$310.00", note: "400 NOVA" },
  { id: "e5", name: "X", tag: { text: "Bought", tone: "up" }, minutesAgo: 5_760, value: "—", note: "0.2 SUI" },
  { id: "f6", name: "ZERO", tag: { text: "Bought", tone: "up" }, minutesAgo: 12_960, value: "<$0.01", note: "0.001 SUI" },
];

const examples: KitExample[] = [
  { id: "data-list-rows", title: "Search, a switch and rows, long and short", frame: "both", height: 560, render: () => <ExampleList rows={rows} /> },
  { id: "data-list-few", title: "Two rows keep the frame of five", frame: "both", height: 480, render: () => <ExampleList rows={rows.slice(0, 2)} /> },
  { id: "data-list-missing", title: "Some rows could not load", frame: "both", height: 480, render: () => <ExampleList missing rows={rows.slice(0, 3)} /> },
  { id: "data-list-pending", title: "Loading, in the final shape", frame: "both", height: 480, render: () => <ExampleList pending rows={[]} /> },
  { id: "data-list-days", title: "Rows under their day", frame: "both", height: 560, render: () => <ExampleDays rows={rows} /> },
  { id: "data-list-empty", title: "Nothing yet, in the same frame", frame: "both", height: 480, render: () => <ExampleList rows={[]} /> },
];

export default examples;
