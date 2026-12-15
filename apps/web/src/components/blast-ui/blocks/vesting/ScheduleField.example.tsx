import { ScheduleField } from "./ScheduleField.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-schedule-field", title: "Release date", frame: "both", render: () => <ScheduleField id="vesting-example" label="Start" value="2030-01-01T12:00" onChange={() => {}} onBlur={() => {}} /> },
];
export default examples;
