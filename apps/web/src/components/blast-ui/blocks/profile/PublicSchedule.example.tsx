import { PublicSchedule } from "./PublicSchedule.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "claims-schedule", title: "Public schedule lookup", frame: "both", height: 300, render: () => <PublicSchedule /> },
];

export default examples;
