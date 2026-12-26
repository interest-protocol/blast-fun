import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { sampleCoin } from "../../example-coins.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinFacts } from "./CoinFacts.tsx";
import { FailedFacts } from "./CoinFacts.example.client.tsx";

const PIP = sampleCoin(0xc03f, "PIP");

const examples: KitExample[] = [
  { id: "vesting-coin-facts", title: "Exact balance, decimals and address", frame: "both",
    render: () => <CoinFacts symbol="PIP" decimals={6} coinType={PIP} balance={{ status: "ready", exact: "1,767.791436" }} /> },
  { id: "vesting-coin-facts-long", title: "Nine decimals, a long balance", frame: "both",
    render: () => <CoinFacts symbol="SUI" decimals={9} coinType={SUI_COIN_TYPE} balance={{ status: "ready", exact: "124,968,397.112711982" }} /> },
  { id: "vesting-coin-facts-loading", title: "Balance loading", frame: "both",
    render: () => <CoinFacts symbol="PIP" decimals={6} coinType={PIP} balance={{ status: "loading" }} /> },
  { id: "vesting-coin-facts-hidden", title: "Balance hidden", frame: "both",
    render: () => <CoinFacts symbol="PIP" decimals={6} coinType={PIP} balance={{ status: "hidden" }} /> },
  { id: "vesting-coin-facts-failed", title: "No metadata, balance failed", frame: "both",
    render: () => <FailedFacts coinType={PIP} /> },
];
export default examples;
