import type { KitExample } from "./kit/catalog/example.ts";
import { MoreRowsExample } from "./MoreRows.example.client.tsx";

const examples: KitExample[] = [
  { id: "more-rows", title: "More to read, reading, and a page that failed", frame: "both", height: 180, render: () => <MoreRowsExample /> },
];

export default examples;
