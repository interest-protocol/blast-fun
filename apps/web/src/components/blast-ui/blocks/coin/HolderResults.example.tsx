import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { HolderResults } from "./HolderResults.tsx";
import { holder } from "./HoldersTape.example.tsx";

const page = { holders: [holder], as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } };

const examples: KitExample[] = [
  { id: "coin-holders-more-pending", title: "Loading another page", frame: "both", render: () => <HolderResults data={page} isPending={false} isError={false} loadingMore /> },
  { id: "coin-holders-more-retry", title: "Retry the next page", frame: "both", render: () => <HolderResults data={page} isPending={false} isError moreFailed retry={() => {}} /> },
  { id: "coin-holders-recovery", title: "Waiting for the next read", frame: "both", render: () => <HolderResults data={undefined} isPending={false} isError /> },
];

export default examples;
