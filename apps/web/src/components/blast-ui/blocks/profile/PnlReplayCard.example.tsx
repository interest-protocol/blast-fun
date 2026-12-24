import { PnlReplayArt, PnlReplayCard, PnlReplayFrame } from "./PnlReplayCard.tsx";
import { amountsReplay, gainReplay, lossReplay, portfolioReplay, skippedReplay } from "./example-replay.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "replay-loading", title: "Its place while the trades load", frame: "both", render: () => <PnlReplayFrame loading="Loading your trades" /> },
  { id: "replay-trade-gain", title: "Trade video, open in profit", frame: "both", render: () => <PnlReplayCard replay={gainReplay} /> },
  { id: "replay-trade-loss", title: "Trade video, closed at a loss", frame: "both", render: () => <PnlReplayCard replay={lossReplay} /> },
  { id: "replay-trade-amounts", title: "Trade video, no prices to draw", frame: "both", render: () => <PnlReplayCard replay={amountsReplay} /> },
  { id: "replay-portfolio-approx", title: "Portfolio video, approximate total", frame: "both", render: () => <PnlReplayCard replay={portfolioReplay} /> },
  { id: "replay-portfolio-skips", title: "Portfolio video, total skips several coins", frame: "both", render: () => <PnlReplayCard replay={skippedReplay} autoPlay={false} /> },
  { id: "replay-art-midway", title: "One frame, part way (the head mid-line)", frame: "both", render: () => <PnlReplayArt replay={portfolioReplay} progress={0.55} /> },
  { id: "replay-final-frame", title: "Final frame (Reduce Motion, PNG)", frame: "both", render: () => <PnlReplayCard replay={gainReplay} autoPlay={false} /> },
];

export default examples;
