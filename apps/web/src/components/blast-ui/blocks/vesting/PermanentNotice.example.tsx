import type { KitExample } from "../../kit/catalog/example.ts";
import { PermanentNotice } from "./PermanentNotice.tsx";

const examples: KitExample[] = [
  { id: "vesting-permanent-recipient", title: "Permanent recipient", frame: "both",
    render: () => <PermanentNotice title="Recipient can’t be changed">Only this wallet can ever claim these coins. Check it before you continue.</PermanentNotice> },
  { id: "vesting-permanent-irrevocable", title: "Irrevocable schedule", frame: "both",
    render: () => <PermanentNotice title="Irrevocable">Nobody can stop this schedule, including you. Every coin goes to the recipient on schedule.</PermanentNotice> },
];
export default examples;
