import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleHistory } from "./trades.example.client.tsx";

const examples: KitExample[] = [
  { id: "leaderboard-trades-loading", title: "Loading trade history", frame: "both", render: () => <ExampleHistory state="loading" /> },
  {
    id: "leaderboard-trades-holding",
    title: "Nothing sold yet",
    frame: "both",
    render: () => <ExampleHistory state="holding" />,
  },
  {
    id: "leaderboard-trades-account",
    title: "Wins, losses and coins still held",
    frame: "both",
    render: () => <ExampleHistory state="account" />,
  },
  {
    id: "leaderboard-trades-long",
    title: "More wins than an open row shows at first",
    frame: "both",
    render: () => <ExampleHistory state="long" />,
  },
];
export default examples;
