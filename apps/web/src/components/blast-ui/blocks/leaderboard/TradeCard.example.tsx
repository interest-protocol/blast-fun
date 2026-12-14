import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleCard } from "./Leaderboard.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "leaderboard-card-owner",
    title: "Share my trade",
    frame: "both",
    render: () => <ExampleCard state="owner" />,
  },
  {
    id: "leaderboard-card-sale",
    title: "Winning trade",
    frame: "both",
    render: () => <ExampleCard state="win" />,
  },
  {
    id: "leaderboard-card-loss",
    title: "Losing trade",
    frame: "both",
    render: () => <ExampleCard state="loss" />,
  },
];
export default examples;
