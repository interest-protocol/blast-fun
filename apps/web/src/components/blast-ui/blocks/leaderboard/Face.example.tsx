import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { Face } from "./Face.tsx";
const examples: KitExample[] = [
  {
    id: "leaderboard-face",
    title: "Public and anonymous accounts",
    frame: "both",
    render: () => (
      <>
        <Face callsign="mira" avatarUrl={null} />
        <Face callsign={null} avatarUrl={null} />
      </>
    ),
  },
];
export default examples;
