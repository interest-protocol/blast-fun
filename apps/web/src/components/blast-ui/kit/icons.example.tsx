import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LeaderboardIcon, LockIcon } from "./icons.tsx";
const examples: KitExample[] = [
  { id: "vesting-lock-icon", title: "Closed padlock", frame: "both", render: () => <LockIcon /> },
  { id: "leaderboard-icon", title: "Crowned podium", frame: "both", render: () => <LeaderboardIcon /> },
];
export default examples;
