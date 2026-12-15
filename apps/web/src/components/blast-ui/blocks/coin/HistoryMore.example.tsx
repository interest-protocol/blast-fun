import type { KitExample } from "../../kit/catalog/example.ts";
import { HistoryExample } from "./HistoryMore.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-history-more", title: "More rows available", frame: "both", render: () => <HistoryExample label="Loading trades" /> },
  { id: "coin-history-loading", title: "Loading another page", frame: "both", render: () => <HistoryExample loading label="Loading trades" /> },
  { id: "coin-history-retry", title: "Retry older trades", frame: "both", render: () => <HistoryExample label="Loading trades" retry="Retry older trades" /> },
];

export default examples;
