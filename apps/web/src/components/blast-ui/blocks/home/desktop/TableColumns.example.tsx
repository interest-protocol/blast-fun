import type { KitExample } from "../../../kit/catalog/example.ts";
import { TableColumnsExample } from "./TableColumns.example.client.tsx";
import { blastColumns, TABLE_COLUMNS } from "./table-columns.ts";

const examples: KitExample[] = [
  { id: "table-columns", title: "Blast’s columns", frame: "desktop", render: () => <TableColumnsExample initialOwn={null} /> },
  { id: "table-columns-own", title: "The reader’s own columns", frame: "desktop", render: () => <TableColumnsExample initialOwn={blastColumns(new Set(TABLE_COLUMNS.slice(0, 5)))} /> },
];

export default examples;
