import type { KitExample } from "../../../kit/catalog/example.ts";
import { AddColumnExample } from "./AddColumn.example.client.tsx";

const examples: KitExample[] = [
  { id: "add-column", title: "One more column: only the lists that are not on the board", frame: "desktop", height: 420, render: () => <AddColumnExample initialColumns={["new", "graduating", "graduated"]} /> },
  { id: "add-column-full", title: "Six columns: no more fit", frame: "desktop", height: 120, render: () => <AddColumnExample initialColumns={["new", "graduating", "graduated", "positions", "live", "movers"]} /> },
];

export default examples;
