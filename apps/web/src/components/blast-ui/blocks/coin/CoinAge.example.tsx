import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinAge } from "./CoinAge.tsx";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17, 12);

const examples: KitExample[] = [
  { id: "coin-age-days", title: "Launched days ago", frame: "both", render: () => <CoinAge at={NOW - 26 * DAY} now={NOW} /> },
  { id: "coin-age-fresh", title: "Launched just now", frame: "both", render: () => <CoinAge at={NOW} now={NOW} /> },
  { id: "coin-age-pending", title: "Before the clock starts", frame: "both", render: () => <CoinAge at={NOW - 26 * DAY} now={null} /> },
];

export default examples;
