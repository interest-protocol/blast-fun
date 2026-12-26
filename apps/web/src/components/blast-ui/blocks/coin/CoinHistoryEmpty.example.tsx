import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinHistoryEmpty } from "./CoinHistoryEmpty.tsx";

const examples: KitExample[] = [
  { id: "coin-empty-history", title: "No chart history", frame: "both", render: () => <CoinHistoryEmpty /> },
  { id: "coin-opening-history", title: "Before the first trade", frame: "both", render: () => <CoinHistoryEmpty opening="Opening market cap $4.2K" /> },
];

export default examples;
