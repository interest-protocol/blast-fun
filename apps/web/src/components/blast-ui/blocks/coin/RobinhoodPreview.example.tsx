import type { KitExample } from "../../kit/catalog/example.ts";
import { exampleTerms } from "./robinhood-example-terms.ts";
import { RobinhoodCampaign, RobinhoodEntry, RobinhoodPanel, RobinhoodPreview } from "./RobinhoodPreview.tsx";

const examples: KitExample[] = [
  {
    id: "robinhood-entry",
    title: "Open community funding",
    frame: "both",
    height: 100,
    render: () => <RobinhoodEntry enabled launchId={"0x" + "1".repeat(64)} />,
  },
  {
    id: "robinhood-loading",
    title: "Checking the vault",
    frame: "both",
    height: 640,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released terms={exampleTerms} refreshing />,
  },
  {
    id: "robinhood-failed",
    title: "Unavailable vault",
    frame: "both",
    height: 640,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released terms={exampleTerms} failed />,
  },
  {
    id: "robinhood-funding",
    title: "Partially funded",
    frame: "both",
    height: 640,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released terms={exampleTerms} result={{ state: "funding", raised: 123_450_000n }} />,
  },
  {
    id: "robinhood-refresh",
    title: "Refreshing a balance",
    frame: "both",
    height: 640,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released terms={exampleTerms} refreshing result={{ state: "funding", raised: 123_450_000n }} />,
  },
  {
    id: "robinhood-settled",
    title: "Verified pool",
    frame: "both",
    height: 640,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released terms={exampleTerms} result={{ state: "settled", raised: 325_000_000n, token: "0x" + "2".repeat(40), pool: "0x" + "3".repeat(40) }} />,
  },
  {
    id: "robinhood-pending",
    title: "Awaiting verified liquidity",
    frame: "both",
    height: 480,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released terms={exampleTerms} result={{ state: "funded", raised: 325_000_000n }} />,
  },
  {
    id: "robinhood-dispatched",
    title: "Worker paid with wrapped ETH",
    frame: "both",
    height: 480,
    render: () => <RobinhoodPanel symbol="MEME" launchId={"0x" + "1".repeat(64)} released
      terms={{ payment: { symbol: "WETH", decimals: 8 }, budget: { minimum: 1n, liquidity: 2_000_000_000n, trading: 0n, serviceFee: 100n } }}
      result={{ state: "dispatched", raised: 2_000_000_100n }} />,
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
