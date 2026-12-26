import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PoolFeeSkeleton } from "./PoolFeeSkeleton.tsx";

const examples: KitExample[] = [
  { id: "coin-split-loading", title: "Loading pool fee split", frame: "both", render: () => <PoolFeeSkeleton /> },
];

export default examples;
