import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { Face } from "./Face.tsx";
const examples: KitExample[] = [
  {
    id: "leaderboard-face",
    title: "Public and anonymous accounts",
    frame: "both",
    render: () => (
      <>
        <Face name="Nova Tiger" callsign="mira" avatarUrl={null} />
        <Face name="@mira" callsign="mira" avatarUrl={null} />
        <Face name="0x123…abc" callsign={null} avatarUrl={null} />
      </>
    ),
  },
];
export default examples;
