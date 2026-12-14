import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { Leaderboard } from "./Leaderboard.tsx";
import { sample } from "./example-board.ts";
const examples: KitExample[] = [
  {
    id: "leaderboard-podium",
    title: "PnL leaderboard",
    frame: "both",
    render: () => <Leaderboard load={async () => sample} />,
  },
  {
    id: "leaderboard-pending",
    title: "Waiting for rankings",
    frame: "both",
    render: () => <Leaderboard load={() => new Promise(() => {})} />,
  },
  {
    id: "leaderboard-empty",
    title: "No ranked wallets",
    frame: "both",
    render: () => (
      <Leaderboard load={async () => ({ ...sample, wallets: [] })} />
    ),
  },
  {
    id: "leaderboard-retry",
    title: "Rankings unavailable",
    frame: "both",
    render: () => (
      <Leaderboard
        load={async () => {
          throw Error("Unavailable");
        }}
      />
    ),
  },
];
export default examples;
