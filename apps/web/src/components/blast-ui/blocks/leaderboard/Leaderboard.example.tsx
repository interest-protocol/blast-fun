import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleBoard } from "./Leaderboard.example.client.tsx";
const examples: KitExample[] = [
  {
    id: "leaderboard-podium",
    title: "PnL leaderboard, all time",
    frame: "both",
    render: () => <ExampleBoard state="podium" />,
  },
  {
    id: "leaderboard-pending",
    title: "Waiting for rankings",
    frame: "both",
    render: () => <ExampleBoard state="pending" />,
  },
  {
    id: "leaderboard-empty",
    title: "No ranked accounts",
    frame: "both",
    render: () => <ExampleBoard state="empty" />,
  },
  {
    id: "leaderboard-retry",
    title: "Rankings unavailable",
    frame: "both",
    render: () => <ExampleBoard state="retry" />,
  },
];
export default examples;
