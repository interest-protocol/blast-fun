import type { KitExample } from "../../kit/catalog/example.ts";
import { LinkedHolders, WalletName } from "./LinkedHolders.tsx";
import { crowdedFixture, evidenceFixture, LINKED_DEV, LINKED_NAMES, LINKED_UNITS, linksFixture, presaleNoHistoryFixture } from "./linked-holders.example-data.ts";

/** A fixed read time, so the server and client renders agree. */
const READ_AT = 1_790_235_049_218;

const examples: KitExample[] = [
  { id: "linked-holders-identity", title: "Wallet name, developer tag and copy control", frame: "both", render: () => <>
    <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="15" fill="currentColor" />
    </svg>
    <WalletName address={LINKED_DEV} dev={LINKED_DEV} names={LINKED_NAMES} copy />
  </> },
  { id: "linked-holders-crowded", title: "Two hundred holders and ten groups", frame: "both", render: () => <LinkedHolders links={crowdedFixture()} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev="0x000000000000000000000000000000000000000000000000000000000000000c" /> },
  { id: "linked-holders-clusters", title: "Three clusters of possibly linked wallets", frame: "both", render: () => <LinkedHolders links={linksFixture([[0, 3, 7, 11], [1, 4, 19], [6, 30]])} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
  { id: "linked-holders-small", title: "One small cluster", frame: "both", render: () => <LinkedHolders links={linksFixture([[40, 55]])} units={LINKED_UNITS} /> },
  { id: "linked-holders-evidence", title: "Groups, weaker ties, services, funders and transfers in", frame: "both", render: () => <LinkedHolders links={evidenceFixture()} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
  { id: "linked-holders-capped", title: "A capped answer: links and weaker ties left out", frame: "both", render: () => <LinkedHolders links={{ ...evidenceFixture(), linksOmitted: 12, mediumGroupsOmitted: 340, inflowsTruncated: true }} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
  { id: "linked-holders-capped-all", title: "Every link and weaker tie left out", frame: "both", render: () => <LinkedHolders links={{ ...evidenceFixture(), links: [], mediumGroups: [], linksOmitted: 900, mediumGroupsOmitted: 340 }} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
  { id: "linked-holders-capped-ties", title: "No groups, every weaker tie left out", frame: "both", render: () => <LinkedHolders links={{ ...evidenceFixture({ groups: [] }), mediumGroups: [], mediumGroupsOmitted: 340 }} units={LINKED_UNITS} updatedAt={READ_AT} /> },
  { id: "linked-holders-weaker-only", title: "Only weaker ties, history still reading", frame: "both", render: () => <LinkedHolders links={evidenceFixture({ groups: [], pending: 40 })} units={LINKED_UNITS} updatedAt={READ_AT} /> },
  { id: "linked-holders-presale-none", title: "Presale with no holder history", frame: "both", render: () => <LinkedHolders links={presaleNoHistoryFixture()} units={LINKED_UNITS} updatedAt={READ_AT} /> },
  { id: "linked-holders-none-few", title: "No linked wallets, five holders", frame: "both", render: () => <LinkedHolders links={linksFixture([], 5)} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
  { id: "linked-holders-none", title: "No linked wallets, nine specks not drawn", frame: "both", render: () => <LinkedHolders links={linksFixture([], 31, 9)} units={LINKED_UNITS} updatedAt={READ_AT} names={LINKED_NAMES} dev={LINKED_DEV} /> },
];

export default examples;
