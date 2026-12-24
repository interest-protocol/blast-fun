import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BookIcon, BoostedIcon, BurnIcon, CoinsIcon, CollectIcon, DocIcon, FlagIcon, FomoIcon, GlobeIcon, LinkIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon, PumpFunIcon, ReplayIcon, TelegramIcon, TrashIcon, YouTubeIcon } from "./Icons.tsx";

const examples: KitExample[] = [
  { id: "coin-creator-icons", title: "Claim", frame: "both", render: () => <div><CollectIcon /> Claim</div> },
  { id: "my-coins-icon", title: "My coins", frame: "both", render: () => <div><CoinsIcon /> My coins</div> },
  { id: "coin-resource-icons", title: "Website, docs and audit", frame: "both", render: () => <div><GlobeIcon /> Website <BookIcon /> Docs <DocIcon /> Audit <LinkIcon /> Link</div> },
  { id: "boosted-icon", title: "Boosted: someone paid for the place", frame: "both", render: () => <div><BoostedIcon /> Boosted</div> },
  { id: "coin-sell-burn-icon", title: "Sell burn", frame: "both", render: () => <div><BurnIcon /> Sell burn</div> },
  { id: "thesis-action-icons", title: "Thesis actions", frame: "both", render: () => <div><LinkIcon /> Copy link <FlagIcon /> Report <TrashIcon /> Delete</div> },
  { id: "zoom-control-icons", title: "Zoom controls", frame: "both", render: () => <div><PlusIcon /> Zoom in <MinusIcon /> Zoom out</div> },
  { id: "replay-control-icons", title: "Video controls", frame: "both", render: () => <div><PlayIcon /> Play <PauseIcon /> Pause <ReplayIcon /> Play again</div> },
  { id: "profile-site-icons", title: "Profile links", frame: "both", render: () => <div><TelegramIcon /> Telegram <YouTubeIcon /> YouTube <PumpFunIcon /> Pump.fun <FomoIcon /> Fomo</div> },
];

export default examples;
