import type { KitExample } from "../../kit/catalog/example.ts";
import { ScheduleBadge } from "./ScheduleBadge.tsx";

const examples: KitExample[] = [
  { id: "vesting-schedule-badge", title: "History events: started, claimed, canceled, closed", frame: "both",
    render: () => <>
      <ScheduleBadge state="paid" icon="total">Created</ScheduleBadge>
      <ScheduleBadge state="firm" icon="paid">Claimed</ScheduleBadge>
      <ScheduleBadge state="canceled">Canceled</ScheduleBadge>
      <ScheduleBadge state="paid">Closed</ScheduleBadge>
    </> },
];
export default examples;
