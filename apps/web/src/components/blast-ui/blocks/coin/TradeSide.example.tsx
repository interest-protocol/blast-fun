import type { KitExample } from "../../kit/catalog/example.ts";
import { TradeSide } from "./TradeSide.tsx";

const examples: KitExample[] = [{
  id: "coin-trade-side", title: "A buy and a sell", frame: "both",
  render: () => <><TradeSide side="buy" /> <TradeSide side="sell" /></>,
}];
export default examples;
