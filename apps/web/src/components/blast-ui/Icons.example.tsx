import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BookIcon, BurnIcon, CreatorIcon, CollectIcon, DocIcon, GlobeIcon } from "./Icons.tsx";

const examples: KitExample[] = [
  { id: "coin-creator-icons", title: "Creator and claim", frame: "both", render: () => <div><CreatorIcon /> Creator <CollectIcon /> Claim</div> },
  { id: "coin-resource-icons", title: "Website, docs and audit", frame: "both", render: () => <div><GlobeIcon /> Website <BookIcon /> Docs <DocIcon /> Audit</div> },
  { id: "coin-sell-burn-icon", title: "Sell burn", frame: "both", render: () => <div><BurnIcon /> Sell burn</div> },
];

export default examples;
