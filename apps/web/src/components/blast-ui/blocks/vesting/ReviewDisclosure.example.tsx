import { ReviewDisclosure } from "./ReviewDisclosure.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-review-disclosure", title: "Release details", frame: "both", render: () => <ReviewDisclosure label="Show schedule">12 monthly releases</ReviewDisclosure> },
];
export default examples;
