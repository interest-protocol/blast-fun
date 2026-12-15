import { AssetResults } from "./AssetResults.tsx";
import { SampleDialog } from "./PnlCardButton.example.client.tsx";
import { pnl } from "./example-pnl.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "asset-results-owner", title: "Filter open and closed trades", frame: "both", height: 530, render: () => <SampleDialog><AssetResults assets={pnl.assets} complete owner="kai" /></SampleDialog> },
  { id: "asset-results-public", title: "Public coin results", frame: "both", height: 480, render: () => <AssetResults assets={pnl.assets} complete /> },
  { id: "asset-results-no-price", title: "Unpriced position", frame: "both", height: 480, render: () => <AssetResults assets={[
    { ...pnl.assets[0]!, basis_usd: null, total_usd: null, unrealized_usd: null },
    pnl.assets[1]!,
  ]} complete={false} /> },
];

export default examples;
