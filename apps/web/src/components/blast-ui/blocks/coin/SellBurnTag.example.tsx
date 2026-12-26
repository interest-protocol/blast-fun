import type { KitExample } from "../../kit/catalog/example.ts";
import { SellBurnTag } from "./SellBurnTag.tsx";

const examples: KitExample[] = [
  { id: "sell-burn-tag", title: "Sell burn with its total", frame: "both", height: 160, render: () => <SellBurnTag rate="10%" symbol="KAMI" burned="1.25M KAMI" /> },
  { id: "sell-burn-tag-fraction", title: "Fractional rate, supply not read yet", frame: "both", height: 160, render: () => <SellBurnTag rate="0.5%" symbol="HOHODL" burned={null} /> },
];

export default examples;
