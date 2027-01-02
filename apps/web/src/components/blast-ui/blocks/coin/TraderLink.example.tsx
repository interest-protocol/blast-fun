import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { TraderLink } from "./TraderLink.tsx";

const address = "0x" + "a".repeat(64);

/** Off a coin page a name is a link to their page. On one, the same name opens the trader: see `coin-activity-page`. */
const examples: KitExample[] = [
  { id: "trader-link", title: "A trader's name", frame: "both", render: () => <TraderLink address={address} name="nova" href="/@nova">nova</TraderLink> },
];
export default examples;
