import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleOwnerCard, TradeCard } from "./Leaderboard.example.client.tsx";
import { winner, sale, loss } from "./example-board.ts";
const examples: KitExample[] = [
  {
    id: "leaderboard-card-owner",
    title: "Share my trade",
    frame: "both",
    render: () => <ExampleOwnerCard />,
  },
  {
    id: "leaderboard-card-sale",
    title: "Winning trade",
    frame: "both",
    render: () => <TradeCard p={winner} t={sale} />,
  },
  {
    id: "leaderboard-card-loss",
    title: "Losing trade",
    frame: "both",
    render: () => <TradeCard p={winner} t={loss} />,
  },
];
export default examples;
