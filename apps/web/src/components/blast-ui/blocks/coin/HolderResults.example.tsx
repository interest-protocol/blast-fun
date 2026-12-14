import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { HolderResults } from "./HolderResults.tsx";

const examples: KitExample[] = [
  { id: "coin-holders-recovery", title: "Waiting for the next read", frame: "both", render: () => <HolderResults data={undefined} isPending={false} isError /> },
];

export default examples;
