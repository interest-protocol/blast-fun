import type { KitExample } from "../../kit/catalog/example.ts";
import { RobinhoodCampaign, RobinhoodPanel, RobinhoodPreview } from "./RobinhoodPreview.tsx";

const examples: KitExample[] = [
  {
    id: "robinhood-pending",
    title: "Awaiting verified liquidity",
    frame: "both",
    height: 480,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released result={{ state: "funded", raised: 325_000_000n }} refresh={() => {}} />,
  },
  {
    id: "robinhood-empty",
    title: "Simulate donations",
    frame: "both",
    height: 820,
    render: () => <RobinhoodCampaign symbol="MEME" launchId={"0x" + "1".repeat(64)} />,
  },
  {
    id: "robinhood-final",
    title: "Last fraction of a USDC",
    frame: "both",
    height: 600,
    render: () => <RobinhoodPreview symbol="MEME" initial={324_750_000n} />,
  },
  {
    id: "robinhood-funded",
    title: "Simulation funded",
    frame: "both",
    height: 600,
    render: () => <RobinhoodPreview symbol="MEME" initial={325_000_000n} />,
  },
];

export default examples;
