import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleHistory } from "./Leaderboard.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "leaderboard-trades",
    title: "Wallet with no realized sales",
    frame: "both",
    render: () => <ExampleHistory />,
  },
];
export default examples;
