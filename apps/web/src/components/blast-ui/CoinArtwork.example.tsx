import { CoinArtwork } from "./CoinArtwork.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "coin-artwork-logo", title: "Issuer artwork", frame: "both", render: () =>
    <CoinArtwork fallbackId="nova" src="/examples/nova.svg" size={44} /> },
  { id: "coin-artwork-initial", title: "No logo", frame: "both", render: () =>
    <CoinArtwork fallbackId="nova" symbol="NOVA" src={null} size={80} /> },
];
export default examples;
