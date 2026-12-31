import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PersonCell, PersonSkeleton } from "./PersonCell.tsx";

const wallet = "0x615d" + "0".repeat(56) + "fffb";
const nova = { callsign: "nova", avatarUrl: null };

const examples: KitExample[] = [
  { id: "coin-person", title: "A named trader with tags", frame: "both", render: () => <PersonCell wallet={wallet} profile={nova} tags={["deployer", "smart-money"]} /> },
  { id: "coin-person-wallet", title: "A wallet nobody named", frame: "both", render: () => <PersonCell wallet={wallet} profile={null} /> },
  { id: "coin-person-sui-name", title: "A wallet with a .sui name", frame: "both", render: () => <PersonCell wallet={wallet} profile={null} name="luna.sui" /> },
  { id: "coin-person-pending", title: "On the way", frame: "both", render: () => <PersonSkeleton /> },
];

export default examples;
