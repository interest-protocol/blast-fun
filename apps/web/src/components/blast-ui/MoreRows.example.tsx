import type { KitExample } from "./kit/catalog/example.ts";
import { MoreRowsExample } from "./MoreRows.example.client.tsx";

const examples: KitExample[] = [
  { id: "more-rows", title: "More to read, reading, a page that failed, and the press alone", frame: "both", height: 230, render: () => <MoreRowsExample /> },
];

export default examples;
