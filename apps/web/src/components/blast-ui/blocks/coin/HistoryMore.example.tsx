import type { KitExample } from "../../kit/catalog/example.ts";
import { HistoryMore } from "./HistoryMore.tsx";

const examples: KitExample[] = [
  { id: "coin-history-more", title: "More rows available", frame: "both", render: () => <HistoryMore load={() => {}} label="Loading trades" /> },
  { id: "coin-history-loading", title: "Loading another page", frame: "both", render: () => <HistoryMore loading label="Loading holders" /> },
  { id: "coin-history-retry", title: "Retry older trades", frame: "both", render: () => <HistoryMore load={() => {}} label="Loading trades" retry="Retry older trades" /> },
];

export default examples;
