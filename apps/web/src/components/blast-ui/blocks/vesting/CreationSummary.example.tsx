import { LiveSummary } from "./CreationSummary.tsx";
import { draft, coin } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-creation-summary", title: "Scheduled releases", frame: "both", render: () => <LiveSummary draft={draft} coin={coin} /> },
];
export default examples;
