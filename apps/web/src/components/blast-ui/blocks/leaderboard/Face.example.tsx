import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { Face } from "./Face.tsx";
import { players, winner } from "./example-board.ts";
const examples: KitExample[] = [
  {
    id: "leaderboard-face",
    title: "Public and anonymous accounts",
    frame: "both",
    render: () => (
      <>
        <Face p={winner} />
        <Face p={players[1]!} />
      </>
    ),
  },
];
export default examples;
