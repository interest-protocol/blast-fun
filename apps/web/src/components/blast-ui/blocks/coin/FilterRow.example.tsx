import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { FilterRowExample } from "./FilterRow.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-filter-row", title: "Choices, an order and a search", frame: "both", render: () => <FilterRowExample /> },
];

export default examples;
