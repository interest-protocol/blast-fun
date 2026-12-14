import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleCelebration } from "./Leaderboard.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "leaderboard-celebration",
    title: "Fireworks, music and pause",
    frame: "both",
    render: () => <ExampleCelebration />,
  },
];
export default examples;
