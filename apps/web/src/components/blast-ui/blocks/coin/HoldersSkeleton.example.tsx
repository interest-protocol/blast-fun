import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";

const examples: KitExample[] = [
  { id: "coin-holders-pending", title: "Loading holders", frame: "both", render: () => <HoldersSkeleton /> },
];

export default examples;
