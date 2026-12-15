import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LeaderboardIcon, LockIcon, ScheduleIcon } from "./icons.tsx";
const examples: KitExample[] = [
  { id: "schedule-symbols", title: "Schedule states and amounts", frame: "both", render: () => <>{(["firm", "risk", "canceled", "paid", "next", "send", "open", "ready", "total", "refund"] as const).map(name => <ScheduleIcon key={name} name={name} />)}</> },
  { id: "vesting-lock-icon", title: "Closed padlock", frame: "both", render: () => <LockIcon /> },
  { id: "leaderboard-icon", title: "Crowned podium", frame: "both", render: () => <LeaderboardIcon /> },
];
export default examples;
