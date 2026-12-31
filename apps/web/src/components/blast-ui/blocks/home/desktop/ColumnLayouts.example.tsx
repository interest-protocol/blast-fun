import type { KitExample } from "../../../kit/catalog/example.ts";
import { ColumnLayoutsExample } from "./ColumnLayouts.example.client.tsx";

const examples: KitExample[] = [
  { id: "column-layouts", title: "How more than three columns are laid out: one row, two rows, all in one row", frame: "desktop", height: 120, render: () => <ColumnLayoutsExample /> },
];

export default examples;
