import type { KitExample } from "../../kit/catalog/example.ts";
import { FilterExample } from "./VestingFilters.example.client.tsx";

const examples: KitExample[] = [
  { id: "vesting-all-filters", title: "All vestings", frame: "both", render: () => <FilterExample active={false} /> },
  { id: "vesting-dev-filters", title: "Cancelable developer vestings", frame: "both", render: () => <FilterExample active /> },
];
export default examples;
