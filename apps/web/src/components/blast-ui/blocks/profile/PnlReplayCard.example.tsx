import { PnlReplayCard } from "./PnlReplayCard.tsx";
import { gainReplay, lossReplay, portfolioReplay } from "./example-replay.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "replay-trade-gain", title: "Trade replay, open in profit", frame: "both", render: () => <PnlReplayCard replay={gainReplay} /> },
  { id: "replay-trade-loss", title: "Trade replay, closed at a loss", frame: "both", render: () => <PnlReplayCard replay={lossReplay} /> },
  { id: "replay-portfolio-approx", title: "Portfolio replay, approximate total", frame: "both", render: () => <PnlReplayCard replay={portfolioReplay} /> },
  { id: "replay-final-frame", title: "Final frame (Reduce Motion, PNG)", frame: "both", render: () => <PnlReplayCard replay={gainReplay} autoPlay={false} /> },
];

export default examples;
