import { CoinVestingSummary } from "./CoinVesting.tsx";
import { rows, now } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-coin-vesting", title: "Coin supply", frame: "both", render: () => <CoinVestingSummary rows={rows} now={now} partial={false} /> },
];
export default examples;
