import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { FilterSheetExample } from "./FilterSheet.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-filter-sheet", title: "Every choice of a list, behind its funnel", frame: "both", render: () => <FilterSheetExample /> },
];

export default examples;
