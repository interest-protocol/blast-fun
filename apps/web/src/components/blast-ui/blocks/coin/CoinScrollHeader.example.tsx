import type { KitExample } from "../../kit/catalog/example.ts";
import { SmallCoinHeader } from "./CoinScrollHeader.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-scroll-header", title: "A phone's small coin header, as it stands over the scrolled page or an open table", frame: "phone", height: 120, render: () => <SmallCoinHeader /> },
  { id: "coin-scroll-header-delayed", title: "The same while live prices are away: the mark stands beside the figure", frame: "phone", height: 120, render: () => <SmallCoinHeader delayed /> },
];

export default examples;
