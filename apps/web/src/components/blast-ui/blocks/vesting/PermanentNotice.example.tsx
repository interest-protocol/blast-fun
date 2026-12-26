import type { KitExample } from "../../kit/catalog/example.ts";
import { PermanentNotice } from "./PermanentNotice.tsx";

const examples: KitExample[] = [
  { id: "vesting-permanent-recipient", title: "Permanent recipient", frame: "both",
    render: () => <PermanentNotice title="Recipient can’t be changed">Only this wallet can ever claim these coins.</PermanentNotice> },
  { id: "vesting-permanent-irrevocable", title: "Irrevocable schedule", frame: "both",
    render: () => <PermanentNotice title="Irrevocable">Nobody can stop this schedule, including you.</PermanentNotice> },
];
export default examples;
