import { CoinMark } from "./CoinMark.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "coin-mark-native", title: "Native SUI", frame: "both", render: () =>
    <CoinMark coin={{ key: "sui", iconUrl: null }} size={44} /> },
  { id: "coin-mark-symbol", title: "Missing artwork", frame: "both", render: () =>
    <CoinMark showInitial coin={{ key: "nova", symbol: "NOVA", iconUrl: null }} size={44} /> },
  { id: "coin-mark-logo", title: "Coin with artwork", frame: "both", render: () =>
    <CoinMark showInitial coin={{ key: "nova", symbol: "NOVA", iconUrl: "/examples/nova.svg" }} size={44} /> },
];
export default examples;
