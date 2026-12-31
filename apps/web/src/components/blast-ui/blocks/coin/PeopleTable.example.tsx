import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PeopleExample, RecentPeopleExample } from "./PeopleTable.example.client.tsx";
import { PeopleSkeleton } from "./PeopleTable.tsx";

const examples: KitExample[] = [
  { id: "coin-people-holders", title: "Holders: worth, share, profit, entry, how long, what they did lately, and wallets likely of one owner", frame: "both", render: () => <PeopleExample kind="holders" /> },
  { id: "coin-people-traders", title: "Top traders, the viewer’s own place on top", frame: "both", render: () => <PeopleExample kind="traders" /> },
  { id: "coin-people-recent", title: "Top traders of a coin launched elsewhere: its latest swaps, by volume", frame: "both", render: () => <RecentPeopleExample /> },
  { id: "coin-people-counted", title: "Holders of a coin launched elsewhere: only what is known", frame: "both", render: () => <PeopleExample kind="holders" facts="few" /> },
  { id: "coin-people-stale", title: "Another order on its way", frame: "both", render: () => <PeopleExample kind="holders" stale /> },
  { id: "coin-people-pending", title: "Holders on their way, in a row’s own columns", frame: "both", render: () => <PeopleSkeleton kind="holders" /> },
  { id: "coin-people-traders-pending", title: "Top traders on their way", frame: "both", render: () => <PeopleSkeleton kind="traders" /> },
];

export default examples;
