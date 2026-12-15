import { UnlockLinks } from "./UnlockLinks.tsx";
import { rows } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-unlock-links", title: "Claim reminders", frame: "both", render: () => <UnlockLinks rows={rows} /> },
];
export default examples;
