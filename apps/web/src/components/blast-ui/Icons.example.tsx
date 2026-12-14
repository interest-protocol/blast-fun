import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CreatorIcon, CollectIcon } from "./Icons.tsx";

const examples: KitExample[] = [
  { id: "coin-creator-icons", title: "Creator and claim", frame: "both", render: () => <div><CreatorIcon /> Creator <CollectIcon /> Claim</div> },
];

export default examples;
