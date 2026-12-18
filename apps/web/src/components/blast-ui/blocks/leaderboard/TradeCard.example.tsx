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
  {
    id: "leaderboard-card-account",
    title: "Account’s trade",
    frame: "both",
    render: () => <ExampleCard state="account" />,
  },
  {
    id: "leaderboard-card-account-owner",
    title: "Share my account’s trade",
    frame: "both",
    render: () => <ExampleCard state="account-owner" />,
  },
];
export default examples;
