import type { KitExample } from "./kit/catalog/example.ts";
import { Ticker } from "./Ticker.tsx";

const examples: KitExample[] = [
  { id: "ticker-short", title: "Short", frame: "both", render: () => (<Ticker symbol="SUI"  />) },
  { id: "ticker-bare", title: "Bare", frame: "both", render: () => (<Ticker symbol="JOEY" bare />) },
  { id: "ticker-long", title: "Long", frame: "both", render: () => (<Ticker symbol="VERYVERYVERYLONGTICKER"  />) },
];

export default examples;
