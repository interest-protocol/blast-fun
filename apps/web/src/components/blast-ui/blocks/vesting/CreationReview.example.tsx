import { DemoTrigger, ReviewExample } from "./CreationReview.example.client.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-dialog", title: "Confirmation dialog", frame: "both", render: () => <DemoTrigger /> },
  { id: "vesting-creation-review", title: "Review before signing", frame: "both", render: () => <ReviewExample /> },
];
export default examples;
