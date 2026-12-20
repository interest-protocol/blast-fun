import { HistorySkeleton } from "./trades.tsx";
import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleHistory } from "./Leaderboard.example.client.tsx";

const examples: KitExample[] = [
  { id: "leaderboard-trades-loading", title: "Loading trade history", frame: "both", render: () => <HistorySkeleton /> },
  {
    id: "leaderboard-trades",
    title: "Wallet with no realized sales",
    frame: "both",
    render: () => <ExampleHistory state="wallet" />,
  },
  {
    id: "leaderboard-trades-account",
    title: "Account’s closed trades",
    frame: "both",
    render: () => <ExampleHistory state="account" />,
  },
];
export default examples;
