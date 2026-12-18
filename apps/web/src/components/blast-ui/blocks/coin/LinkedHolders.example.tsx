import type { KitExample } from "../../kit/catalog/example.ts";
import { LinkedHolders } from "./LinkedHolders.tsx";
import { LINKED_DEV, LINKED_NAMES, LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";

/** A fixed read time, so the server and client renders agree. */
const READ_AT = 1_790_235_049_218;

const examples: KitExample[] = [
  { id: "linked-holders-clusters", title: "Three clusters of possibly linked wallets", frame: "both", render: () => <LinkedHolders links={linksFixture([[0, 3, 7, 11], [1, 4, 19], [6, 30]])} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
  { id: "linked-holders-small", title: "One small cluster", frame: "both", render: () => <LinkedHolders links={linksFixture([[40, 55]])} units={LINKED_UNITS} /> },
  { id: "linked-holders-none", title: "No linked wallets, nine specks not drawn", frame: "both", render: () => <LinkedHolders links={linksFixture([], 31, 9)} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
];

export default examples;
