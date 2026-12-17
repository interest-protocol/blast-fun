import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinFacts } from "./CoinFacts.tsx";
import { FailedFacts } from "./CoinFacts.example.client.tsx";

const ONE = "0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP";
const SUI = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";

const examples: KitExample[] = [
  { id: "vesting-coin-facts", title: "Exact balance, decimals and address", frame: "both",
    render: () => <CoinFacts symbol="ONE" decimals={6} coinType={ONE} balance={{ status: "ready", exact: "1,767.791436" }} /> },
  { id: "vesting-coin-facts-long", title: "Nine decimals, a long balance", frame: "both",
    render: () => <CoinFacts symbol="SUI" decimals={9} coinType={SUI} balance={{ status: "ready", exact: "124,968,397.112711982" }} /> },
  { id: "vesting-coin-facts-loading", title: "Balance loading", frame: "both",
    render: () => <CoinFacts symbol="ONE" decimals={6} coinType={ONE} balance={{ status: "loading" }} /> },
  { id: "vesting-coin-facts-hidden", title: "Balance hidden", frame: "both",
    render: () => <CoinFacts symbol="ONE" decimals={6} coinType={ONE} balance={{ status: "hidden" }} /> },
  { id: "vesting-coin-facts-failed", title: "No metadata, balance failed", frame: "both",
    render: () => <FailedFacts coinType={ONE} /> },
];
export default examples;
