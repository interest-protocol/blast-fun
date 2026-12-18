import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BookIcon, BurnIcon, CreatorIcon, CollectIcon, DocIcon, FlagIcon, GlobeIcon, LinkIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon, ReplayIcon, TrashIcon } from "./Icons.tsx";

const examples: KitExample[] = [
  { id: "coin-creator-icons", title: "Creator and claim", frame: "both", render: () => <div><CreatorIcon /> Creator <CollectIcon /> Claim</div> },
  { id: "coin-resource-icons", title: "Website, docs and audit", frame: "both", render: () => <div><GlobeIcon /> Website <BookIcon /> Docs <DocIcon /> Audit <LinkIcon /> Link</div> },
  { id: "coin-sell-burn-icon", title: "Sell burn", frame: "both", render: () => <div><BurnIcon /> Sell burn</div> },
  { id: "thesis-action-icons", title: "Thesis actions", frame: "both", render: () => <div><LinkIcon /> Copy link <FlagIcon /> Report <TrashIcon /> Delete</div> },
  { id: "zoom-control-icons", title: "Zoom controls", frame: "both", render: () => <div><PlusIcon /> Zoom in <MinusIcon /> Zoom out</div> },
  { id: "replay-control-icons", title: "Replay controls", frame: "both", render: () => <div><PlayIcon /> Play <PauseIcon /> Pause <ReplayIcon /> Replay</div> },
];

export default examples;
